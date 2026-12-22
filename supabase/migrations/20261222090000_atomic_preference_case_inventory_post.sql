create or replace function public.post_case_inventory(p_session_id uuid,p_lines jsonb default null)
returns text language plpgsql security definer set search_path='' as $$
declare s public.case_pull_sessions%rowtype; r record; v_count integer; v_on_hand integer;
begin
 if auth.uid() is null or not private.has_app_role(array['admin','staff','preop']::text[]) then raise exception 'Inventory access required' using errcode='42501'; end if;
 select * into s from public.case_pull_sessions where id=p_session_id for update;
 if not found then raise exception 'Case not found'; end if;
 if s.is_posted then return 'already_posted'; end if;
 if p_lines is not null then
   if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines)>500 then raise exception 'Invalid case lines'; end if;
   if exists(select 1 from public.case_pull_session_items where session_id=s.id) then raise exception 'This case already has saved pull lines. Use Admin → Pref Cards + Pulls to finalize it.'; end if;
   if exists(select 1 from jsonb_to_recordset(p_lines) as x(card_line_id uuid,area_id uuid,qty integer,unit text)
      left join public.pref_card_items c on c.id=x.card_line_id and c.pref_card_id=s.pref_card_id
      left join public.items i on i.id=c.item_id
      where c.id is null or i.is_active is not true or x.qty is null or x.qty<=0 or x.area_id is null or x.unit is distinct from i.unit) then raise exception 'An item, inventory unit, quantity or area is invalid. Refresh the case.'; end if;
   if exists(select 1 from jsonb_to_recordset(p_lines) as x(card_line_id uuid,area_id uuid,qty integer,unit text) group by card_line_id,area_id having count(*)>1) then raise exception 'Duplicate case lines'; end if;
   insert into public.case_pull_session_items(session_id,pref_card_item_id,item_id,storage_area_id,line_type,planned_qty,pulled_qty,used_qty,notes,sort_order)
   select s.id,c.id,c.item_id,x.area_id,c.status,c.qty,x.qty,x.qty,c.notes,c.sort_order
   from jsonb_to_recordset(p_lines) as x(card_line_id uuid,area_id uuid,qty integer,unit text) join public.pref_card_items c on c.id=x.card_line_id and c.pref_card_id=s.pref_card_id;
 end if;
 perform 1 from public.case_pull_session_items where session_id=s.id for update;
 if exists(select 1 from public.case_pull_session_items l left join public.items i on i.id=l.item_id where l.session_id=s.id and l.used_qty>0 and (l.storage_area_id is null or i.is_active is not true)) then raise exception 'Choose an area for every used item and verify it is active'; end if;
 select count(*) into v_count from public.case_pull_session_items where session_id=s.id and used_qty>0;
 if v_count=0 then raise exception 'Enter actual used quantities first'; end if;
 for r in select distinct item_id from public.case_pull_session_items where session_id=s.id and used_qty>0 order by item_id loop
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(r.item_id::text,9221));
 end loop;
 for r in select l.item_id,l.storage_area_id,sum(l.used_qty)::integer qty from public.case_pull_session_items l where l.session_id=s.id and l.used_qty>0 group by l.item_id,l.storage_area_id order by l.item_id,l.storage_area_id loop
   select on_hand into v_on_hand from public.storage_inventory where item_id=r.item_id and storage_area_id=r.storage_area_id for update;
   if not found or v_on_hand<r.qty then raise exception 'Not enough stock for % in %. Available: %, entered: %', (select name from public.items where id=r.item_id),(select name from public.storage_areas where id=r.storage_area_id),coalesce(v_on_hand,0),r.qty; end if;
   perform public.use_stock(r.item_id,r.storage_area_id,r.qty);
 end loop;
 update public.case_pull_sessions set is_posted=true,posted_at=now(),posted_by=coalesce((select email from auth.users where id=auth.uid()),auth.uid()::text) where id=s.id;
 return 'posted';
end $$;
revoke all on function public.post_case_inventory(uuid,jsonb) from public,anon;
grant execute on function public.post_case_inventory(uuid,jsonb) to authenticated;
