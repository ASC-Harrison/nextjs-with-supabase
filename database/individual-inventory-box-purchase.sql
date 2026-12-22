alter table public.items add column if not exists purchase_unit text check (purchase_unit is null or (purchase_unit='BX' and upper(btrim(unit)) in ('EA','EACH') and units_per_box>1 and not is_box_item));
alter table public.order_requests add column if not exists purchase_pack_size integer check(purchase_pack_size is null or purchase_pack_size>1);
create or replace function private.snapshot_purchase_pack() returns trigger language plpgsql set search_path='' as $$
declare v_size integer;
begin
 if TG_OP='INSERT' then
   select case when purchase_unit='BX' then units_per_box end into v_size from public.items where id=new.item_id;
   new.purchase_pack_size:=v_size;
   if v_size is not null then
     if upper(btrim(coalesce(new.unit,''))) not in ('EA','EACH') or new.qty_requested is null or new.qty_requested<=0 or mod(new.qty_requested,v_size)<>0 then
       raise exception 'Order this item in full boxes of % inventory eaches. Refresh the Order List and enter the number of boxes.',v_size;
     end if;
     new.item_note:=concat('Purchase in full boxes of ',v_size,' anchors. Requested ',new.qty_requested/v_size,' BX (',new.qty_requested,' EA). Inventory and receiving are counted individually.',case when nullif(new.item_note,'') is not null then concat(' — ',new.item_note) else '' end);
   end if;
 else
   new.purchase_pack_size:=old.purchase_pack_size;
 end if;
 if new.purchase_pack_size is not null and new.qty_actual_ordered is not null and (new.qty_actual_ordered<=0 or mod(new.qty_actual_ordered,new.purchase_pack_size)<>0) then raise exception 'Actual quantity ordered must be a full-box quantity (% anchors per box).',new.purchase_pack_size; end if;
 return new;
end $$;
create trigger asc_snapshot_purchase_pack before insert or update on public.order_requests for each row execute function private.snapshot_purchase_pack();
CREATE OR REPLACE FUNCTION private.reconcile_low_order_draft(p_item uuid, p_total integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_owner uuid;
  v_low integer;
  v_par integer;
  v_entries jsonb;
  v_pack integer;
  v_qty integer;
begin
  select s.draft_user_id,i.low_level,i.par_level,case when i.purchase_unit = 'BX' and upper(btrim(i.unit)) in ('EA','EACH') then i.units_per_box else 1 end into v_owner,v_low,v_par,v_pack
    from public.scan_reorder_settings s join public.items i on i.id=s.item_id
    where s.item_id=p_item and s.enabled and i.is_active
      and (
        upper(btrim(i.unit)) in ('BX','BOX','BOXES')
        or (upper(btrim(i.unit)) in ('EA','EACH') and (coalesce(i.units_per_box,1)<=1 or (i.purchase_unit='BX' and i.units_per_box>1))
            and not coalesce(i.is_box_item,false))
      )
    for share of s,i;
  if not found or v_low is null or v_low<0 or v_par is null or v_par<=v_low or p_total>v_low or v_par-p_total>999999 then return; end if;
  if not exists(select 1 from public.app_user_roles r where r.user_id=v_owner and r.role='admin') then return; end if;
  insert into public.order_draft_accounts(user_id) values(v_owner) on conflict do nothing;
  select entries into strict v_entries from public.order_draft_accounts where user_id=v_owner for update;
  if v_entries ? p_item::text or exists (
    select 1 from public.order_requests o where o.item_id=p_item and
      (o.status in ('PENDING','ISSUE') or (o.status in ('ORDERED','AWAITING','BACKORDERED')
        and (coalesce(o.qty_actual_ordered,o.qty_requested) is null or
          coalesce(o.qty_actual_ordered,o.qty_requested)>coalesce(o.qty_actual_received,0))))
  ) or exists (
    select 1 from public.purchase_order_items o where o.item_id=p_item
      and o.status in ('ORDERED','BACKORDER','PARTIAL') and o.qty_ordered>coalesce(o.qty_received,0)
  ) then return; end if;
  v_qty:=ceil((v_par-p_total)::numeric/v_pack)::integer*v_pack;
  if v_qty<=0 or v_qty>999999 then return; end if;
  perform public.sync_order_draft(v_owner,jsonb_build_array(jsonb_build_object(
    'id',gen_random_uuid(),'kind','patch','changes',jsonb_build_array(jsonb_build_object(
      'item_id',p_item,'qty',v_qty::text,'note','Added automatically after inventory reached the saved building Low.')))));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.asc_auto_submit_claim(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE s private.asc_auto_submit_settings%ROWTYPE; d public.order_draft_accounts%ROWTYPE; b private.asc_auto_submit_batches%ROWTYPE;
 v_ready jsonb; v_items jsonb; v_count int; v_urgent boolean; v_reason text; v_local timestamp; v_id uuid; v_remaining jsonb;
BEGIN
 PERFORM private.asc_verify_auto_submit_token(p_token);
 -- Finish notification delivery for already-created requests even if auto-submit is switched off.
 UPDATE private.asc_auto_submit_batches SET state='failed',last_error='Notification retry window expired. Requests remain pending; review in the app.'
 WHERE state='queued' AND created_at<now()-interval '23 hours' AND (lease_until IS NULL OR lease_until<now());
 SELECT * INTO b FROM private.asc_auto_submit_batches WHERE state='queued' AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF FOUND THEN
  UPDATE private.asc_auto_submit_batches SET lease_until=now()+interval '2 minutes',attempts=attempts+1 WHERE id=b.id;
  RETURN jsonb_build_object('id',b.id,'reason',b.reason,'items',b.items);
 END IF;
 IF EXISTS(SELECT 1 FROM private.asc_auto_submit_batches WHERE state='queued') THEN RETURN NULL; END IF;
 SELECT s0.* INTO s FROM private.asc_auto_submit_settings s0 JOIN auth.users u ON u.id=s0.user_id JOIN public.app_user_roles r ON r.user_id=u.id AND r.role='admin' WHERE s0.enabled AND lower(u.email)='hogstud800@gmail.com' FOR UPDATE OF s0 LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO d FROM public.order_draft_accounts WHERE user_id=s.user_id FOR UPDATE;
 IF NOT FOUND OR d.entries='{}'::jsonb THEN RETURN NULL; END IF;
 IF s.observed_revision IS DISTINCT FROM d.revision THEN
  UPDATE private.asc_auto_submit_settings SET observed_revision=d.revision,observed_at=now() WHERE user_id=s.user_id;
  RETURN NULL;
 END IF;
 IF s.observed_at IS NULL OR s.observed_at>now()-interval '50 seconds' THEN RETURN NULL; END IF;
 -- Hold the same lock as every manual insert until our pending rows are committed.
 PERFORM pg_advisory_xact_lock(713662901);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'reference_number',i.reference_number,'vendor',i.vendor,'unit',i.unit,'qty',(e.value->>'qty')::int,
 'notes',nullif(left(btrim(coalesce(e.value->>'note','')),500),''),'item_note',nullif(left(btrim(coalesce(i.alert_note,i.notes,'')),500),''))), '[]'::jsonb),
 count(*)::int, coalesce(bool_or(t.building_on_hand=0 OR coalesce(e.value->>'note','') ~* '^[[:space:]]*(urgent|stat|asap)[[:space:]:!-]'),false)
 INTO v_ready,v_count,v_urgent
 FROM jsonb_each(d.entries) e JOIN public.items i ON i.id::text=e.key LEFT JOIN public.building_totals t ON t.item_id=i.id
 WHERE i.is_active AND e.value->>'review'='false' AND e.value->>'qty' ~ '^[1-9][0-9]{0,5}$'
 AND CASE WHEN e.value->>'qty' ~ '^[1-9][0-9]{0,5}$' AND i.purchase_unit='BX' THEN mod((e.value->>'qty')::int,i.units_per_box)=0 ELSE true END
 AND CASE WHEN e.value->>'qty' ~ '^[1-9][0-9]{0,5}$' THEN (regexp_match(coalesce(e.value->>'note',''),'\m([0-9]+)[[:space:]]*(case(s)?|box(es)?|bx)\M','i') IS NULL
 OR (regexp_match(coalesce(e.value->>'note',''),'\m([0-9]+)[[:space:]]*(case(s)?|box(es)?|bx)\M','i'))[1]::numeric=(e.value->>'qty')::numeric / case when i.purchase_unit='BX' then i.units_per_box else 1 end) ELSE false END
 AND NOT EXISTS (SELECT 1 FROM public.order_requests o WHERE o.item_id=i.id AND (o.status IN ('PENDING','ISSUE') OR (o.status IN ('ORDERED','AWAITING','BACKORDERED') AND (coalesce(o.qty_actual_ordered,o.qty_requested) IS NULL OR coalesce(o.qty_actual_ordered,o.qty_requested)>coalesce(o.qty_actual_received,0)))))
 AND NOT EXISTS (SELECT 1 FROM public.purchase_order_items o WHERE o.item_id=i.id AND o.status IN ('ORDERED','BACKORDER','PARTIAL') AND o.qty_ordered>coalesce(o.qty_received,0));
 IF v_count=0 THEN RETURN NULL; END IF;
 v_local=now() AT TIME ZONE 'America/Chicago';
 IF v_urgent THEN v_reason='Urgent / out of stock'; ELSIF v_count>=5 THEN v_reason='5 or more ready items'; ELSIF extract(isodow FROM v_local)<=5 AND v_local::time>=time '15:00' THEN v_reason='Weekday end-of-day'; ELSE RETURN NULL; END IF;
 INSERT INTO private.asc_auto_submit_batches(user_id,reason,items,attempts,lease_until) VALUES(s.user_id,v_reason,'[]',1,now()+interval '2 minutes') RETURNING id INTO v_id;
 WITH inserted AS (
 INSERT INTO public.order_requests(requested_by,item_id,item_name,reference_number,vendor,unit,qty_requested,status,notes,item_note,auto_submit_batch_id)
 SELECT 'Jeremy Johnson (Auto-submit)',(j->>'id')::uuid,j->>'name',j->>'reference_number',j->>'vendor',j->>'unit',(j->>'qty')::int,'PENDING',j->>'notes',j->>'item_note',v_id FROM jsonb_array_elements(v_ready) j
 RETURNING id,item_id,item_name,reference_number,vendor,unit,qty_requested,notes,item_note,purchase_pack_size)
 SELECT jsonb_agg(to_jsonb(inserted) ORDER BY item_name,id) INTO v_items FROM inserted;
 UPDATE private.asc_auto_submit_batches SET items=v_items WHERE id=v_id;
 SELECT coalesce(jsonb_object_agg(e.key,e.value),'{}'::jsonb) INTO v_remaining FROM jsonb_each(d.entries) e WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_ready) j WHERE j->>'id'=e.key);
 UPDATE public.order_draft_accounts SET entries=v_remaining,revision=revision+1,updated_at=now() WHERE user_id=s.user_id;
 RETURN jsonb_build_object('id',v_id,'reason',v_reason,'items',v_items);
END $function$
;
