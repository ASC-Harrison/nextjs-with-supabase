-- Automatic delivery follow-up: five weekdays with no delivery or new update.
alter table public.order_requests add column last_delivery_progress_at timestamptz;

create function private.asc_stamp_delivery_progress() returns trigger language plpgsql set search_path='' as $$
begin
 if coalesce(new.qty_actual_received,0)>coalesce(old.qty_actual_received,0) then
  new.last_delivery_progress_at=clock_timestamp();
 end if;
 return new;
end $$;
revoke all on function private.asc_stamp_delivery_progress() from public,anon,authenticated;
create trigger asc_track_delivery_progress before update of qty_actual_received on public.order_requests for each row execute function private.asc_stamp_delivery_progress();

create table private.asc_delivery_followup_batches (
 id uuid primary key default gen_random_uuid(),
 local_day date not null unique,
 created_at timestamptz not null default now(),
 items jsonb not null,
 state text not null default 'queued' check (state in ('queued','sent','failed')),
 attempts int not null default 1,
 lease_until timestamptz,
 email_id text,
 last_error text
);
alter table private.asc_delivery_followup_batches enable row level security;
revoke all on private.asc_delivery_followup_batches from public,anon,authenticated;

create function private.asc_delivery_followup_due(p_activity timestamptz,p_eta date,p_today date)
returns boolean language sql stable set search_path='' as $$
 select p_activity is not null and (p_eta is null or p_eta<p_today)
 and (select count(*) from generate_series(1, greatest(0, p_today-(p_activity at time zone 'America/Chicago')::date)) as d(n)
      where extract(isodow from ((p_activity at time zone 'America/Chicago')::date+d.n))<=5)>=5
$$;
revoke all on function private.asc_delivery_followup_due(timestamptz,date,date) from public,anon,authenticated;

create function public.asc_delivery_followup_claim(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 local_now timestamp := now() at time zone 'America/Chicago';
 today date := local_now::date;
 batch private.asc_delivery_followup_batches%rowtype;
 o record;
 items jsonb := '[]'::jsonb;
 stamp timestamptz := clock_timestamp();
 note text := 'Automatic delivery follow-up: no delivery or new update for at least five weekdays. Kaya, please confirm current shipping/backorder status, quantity expected, and estimated delivery date.';
begin
 perform private.asc_verify_auto_submit_token(p_token);
 if extract(isodow from local_now)>5 or local_now::time<time '09:00' or local_now::time>=time '12:00' then return null; end if;
 perform pg_advisory_xact_lock(713662902);
 -- Never retry an old payload past the provider's idempotency window.
 update private.asc_delivery_followup_batches set state='failed',last_error='Email retry window ended; follow-up remains in Order History.' where state='queued' and local_day<today;
 select * into batch from private.asc_delivery_followup_batches where local_day=today for update;
 if found then
  if batch.state<>'queued' or batch.lease_until>now() then return null; end if;
  update private.asc_delivery_followup_batches set lease_until=now()+interval '10 minutes',attempts=attempts+1 where id=batch.id;
  return jsonb_build_object('id',batch.id,'items',batch.items);
 end if;
 for o in
  select r.*, (r.last_follow_up_at is not null and nullif(btrim(r.last_follow_up_note),'') is not null and r.last_follow_up_note<>'Reminder sent to Kaya with all items that are still pending and need to be ordered.' and r.follow_up_acknowledged_at is null) as awaiting_reply
  from public.order_requests r
  where r.status in ('ORDERED','BACKORDERED','AWAITING') and r.confirmed_at is not null
   and coalesce(r.qty_actual_ordered,r.qty_requested,0)>coalesce(r.qty_actual_received,0)
   and private.asc_delivery_followup_due(
    greatest(r.confirmed_at,r.last_delivery_progress_at,r.received_at,r.last_follow_up_at,r.last_follow_up_reminder_at,r.follow_up_acknowledged_at,
    (select max(n.acknowledged_at) from public.order_acknowledgment_notes n where n.order_id=r.id and n.kind='UPDATE')),
    r.expected_delivery_date,today)
  order by r.confirmed_at,r.id limit 200 for update of r skip locked
 loop
  if o.awaiting_reply then
   update public.order_requests set last_follow_up_reminder_at=stamp,last_follow_up_reminder_by='Automatic delivery follow-up' where id=o.id;
  else
   update public.order_requests set last_follow_up_note=note,last_follow_up_by='Automatic delivery follow-up',last_follow_up_at=stamp,follow_up_count=coalesce(follow_up_count,0)+1,follow_up_acknowledged_at=null,follow_up_acknowledged_by=null where id=o.id;
  end if;
  items:=items||jsonb_build_array(jsonb_build_object('id',o.id,'item_name',o.item_name,'reference_number',o.reference_number,'vendor',o.vendor,'po_number',o.po_number,'unit',o.unit,'outstanding',coalesce(o.qty_actual_ordered,o.qty_requested,0)-coalesce(o.qty_actual_received,0),'confirmed_at',o.confirmed_at,'expected_delivery_date',o.expected_delivery_date,'reminder',o.awaiting_reply));
 end loop;
 if jsonb_array_length(items)=0 then return null; end if;
 insert into private.asc_delivery_followup_batches(local_day,items,lease_until) values(today,items,now()+interval '10 minutes') returning * into batch;
 return jsonb_build_object('id',batch.id,'items',batch.items);
end $$;

create function public.asc_delivery_followup_finish(p_token text,p_id uuid,p_email_id text,p_error text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.asc_verify_auto_submit_token(p_token);
 update private.asc_delivery_followup_batches set state=case when p_email_id is not null then 'sent' else 'queued' end,email_id=p_email_id,last_error=left(p_error,500)
 where id=p_id and state='queued';
end $$;
revoke all on function public.asc_delivery_followup_claim(text),public.asc_delivery_followup_finish(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.asc_delivery_followup_claim(text),public.asc_delivery_followup_finish(text,uuid,text,text) to service_role;
