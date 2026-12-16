create table public.order_acknowledgment_notes (
 id bigint generated always as identity primary key,
 order_id uuid not null,
 kind text not null check(kind in ('ISSUE','FOLLOW_UP')),
 request_at timestamptz not null,
 item_name text,
 reference_number text,
 po_number text,
 request_note text,
 response_note text not null check (char_length(btrim(response_note)) between 1 and 1500),
 acknowledged_by text not null,
 acknowledged_at timestamptz not null,
 unique(order_id,kind,request_at)
);
alter table public.order_acknowledgment_notes enable row level security;
revoke all on public.order_acknowledgment_notes from public,anon,authenticated;
grant select on public.order_acknowledgment_notes to authenticated;
grant select, insert on public.order_acknowledgment_notes to service_role;
create policy acknowledgment_notes_admin_read on public.order_acknowledgment_notes for select to authenticated using ((select private.has_app_role(array['admin']::text[])));
create function public.save_order_acknowledgment_note(p_order uuid,p_kind text,p_request_at timestamptz,p_by text,p_note text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
 saved public.order_requests%rowtype;
 stamped timestamptz := now();
begin
 if p_kind is null or p_kind not in ('ISSUE','FOLLOW_UP') or p_note is null or char_length(btrim(p_note)) not between 1 and 1500 then
  raise exception 'A response note is required';
 end if;
 if p_kind='ISSUE' then
  update public.order_requests set issue_acknowledged_at=stamped,issue_acknowledged_by=p_by
   where id=p_order and status='ISSUE' and issue_reported_at=p_request_at and issue_acknowledged_at is null returning * into saved;
 else
  update public.order_requests set follow_up_acknowledged_at=stamped,follow_up_acknowledged_by=p_by
   where id=p_order and last_follow_up_at=p_request_at and follow_up_acknowledged_at is null returning * into saved;
 end if;
 if saved.id is null then return null; end if;
 insert into public.order_acknowledgment_notes(order_id,kind,request_at,item_name,reference_number,po_number,request_note,response_note,acknowledged_by,acknowledged_at)
 values(saved.id,p_kind,p_request_at,saved.item_name,saved.reference_number,saved.po_number,case when p_kind='ISSUE' then saved.issue_note else saved.last_follow_up_note end,btrim(p_note),p_by,stamped);
 return jsonb_build_object('id',saved.id,'issue_acknowledged_at',saved.issue_acknowledged_at,'issue_acknowledged_by',saved.issue_acknowledged_by,'follow_up_acknowledged_at',saved.follow_up_acknowledged_at,'follow_up_acknowledged_by',saved.follow_up_acknowledged_by);
end; $$;
revoke all on function public.save_order_acknowledgment_note(uuid,text,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.save_order_acknowledgment_note(uuid,text,timestamptz,text,text) to service_role;