create or replace function private.auto_reorder_shortfall(p_item uuid,p_total integer)
returns integer language plpgsql stable set search_path='' as $$
declare i public.items%rowtype; v_pack int; v_outstanding bigint; v_needed bigint; v_u text;
begin
 select * into i from public.items where id=p_item and is_active;
 if not found or not exists(select 1 from public.scan_reorder_settings where item_id=p_item and enabled)
    or p_total is null or p_total<0 or i.low_level is null or i.low_level<0 or i.par_level is null or i.par_level<=i.low_level then return null; end if;
 v_u:=case when upper(trim(i.unit)) in ('BX','BOX','BOXES') then 'BX' when upper(trim(i.unit)) in ('EA','EACH') then 'EA' else null end;
 if v_u is null or (v_u='EA' and (i.is_box_item or (coalesce(i.units_per_box,1)>1 and i.purchase_unit is distinct from 'BX'))) then return null; end if;
 v_pack:=case when v_u='EA' and i.purchase_unit='BX' then i.units_per_box else 1 end;
 if v_pack is null or v_pack<=0 then return null; end if;
 -- PO records lack a reliable shared quantity/unit and may overlap requests; unresolved issues also require review.
 if exists(select 1 from public.purchase_order_items o where o.item_id=p_item and o.status in ('ORDERED','BACKORDER','PARTIAL') and o.qty_ordered>coalesce(o.qty_received,0))
 or exists(select 1 from public.order_requests o where o.item_id=p_item and o.status in ('PENDING','ISSUE','ORDERED','AWAITING','BACKORDERED') and
 (o.status='ISSUE' or (case when upper(trim(o.unit)) in ('BX','BOX','BOXES') then 'BX' when upper(trim(o.unit)) in ('EA','EACH') then 'EA' else null end) is distinct from v_u
  or coalesce(o.qty_actual_ordered,o.qty_requested) is null or coalesce(o.qty_actual_ordered,o.qty_requested)<=0)) then return null; end if;
 select coalesce(sum(greatest(coalesce(o.qty_actual_ordered,o.qty_requested)::bigint-coalesce(o.qty_actual_received,0),0)),0) into v_outstanding
 from public.order_requests o where o.item_id=p_item and o.status in ('PENDING','ORDERED','AWAITING','BACKORDERED');
 if p_total>i.low_level then return 0; end if;
 v_needed:=ceil(greatest(i.par_level::bigint-p_total-v_outstanding,0)::numeric/v_pack)::bigint*v_pack;
 if v_needed>999999 then return null; end if;
 return v_needed::integer;
end $$;
create or replace function private.is_managed_low_draft(e jsonb)
returns boolean language sql immutable set search_path='' as $$
select coalesce(e->>'note'='Added automatically after inventory reached the saved building Low.' and e->>'review'='false' and (not (e ? 'auto_qty') or e->>'auto_qty'=e->>'qty'),false)
$$;
revoke all on function private.auto_reorder_shortfall(uuid,integer) from public,anon,authenticated;
revoke all on function private.is_managed_low_draft(jsonb) from public,anon,authenticated;
create or replace function private.reconcile_low_order_draft(p_item uuid,p_total integer)
returns void language plpgsql set search_path='' as $$
declare v_owner uuid; v_entries jsonb; v_entry jsonb; v_qty int; v_key text:=p_item::text; v_new jsonb;
begin
 select draft_user_id into v_owner from public.scan_reorder_settings where item_id=p_item and enabled;
 if not found or not exists(select 1 from public.app_user_roles where user_id=v_owner and role='admin') then return; end if;
 insert into public.order_draft_accounts(user_id) values(v_owner) on conflict do nothing;
 select entries into strict v_entries from public.order_draft_accounts where user_id=v_owner for update;
 v_entry:=v_entries->v_key;
 if v_entry is not null and not private.is_managed_low_draft(v_entry) then return; end if;
 v_qty:=private.auto_reorder_shortfall(p_item,p_total);
 if v_qty is null then return; end if;
 if v_qty=0 then v_new:=v_entries-v_key;
 else v_new:=jsonb_set(v_entries,array[v_key],jsonb_build_object('qty',v_qty::text,'note','Added automatically after inventory reached the saved building Low.','review',false,'auto_qty',v_qty::text),true); end if;
 if v_new is distinct from v_entries then update public.order_draft_accounts set entries=v_new,revision=revision+1,updated_at=now() where user_id=v_owner; end if;
end $$;

CREATE OR REPLACE FUNCTION private.asc_guard_auto_order_duplicate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_qty int;
BEGIN
 PERFORM pg_advisory_xact_lock(713662901);
 IF NEW.item_id IS NOT NULL AND NEW.notes='Added automatically after inventory reached the saved building Low.' THEN
   SELECT private.auto_reorder_shortfall(NEW.item_id,b.building_on_hand) into v_qty FROM public.building_totals b WHERE b.item_id=NEW.item_id;
   IF v_qty IS NULL OR v_qty<=0 OR NEW.qty_requested IS DISTINCT FROM v_qty THEN RAISE EXCEPTION 'Automatic replenishment quantity has changed. Refresh the Order List and review before sending.'; END IF;
   RETURN NEW;
 END IF;
 IF NEW.item_id IS NOT NULL AND NEW.auto_submit_batch_id IS NULL AND EXISTS (
   SELECT 1 FROM public.order_requests o WHERE o.item_id=NEW.item_id AND o.status='PENDING'
    AND o.auto_submit_batch_id IS NOT NULL
 ) THEN RAISE EXCEPTION 'An automatic order request for this item is already pending. Review it in the ordering list before sending again.'; END IF;
 RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION public.asc_auto_submit_claim(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE s private.asc_auto_submit_settings%ROWTYPE; d public.order_draft_accounts%ROWTYPE; b private.asc_auto_submit_batches%ROWTYPE;
 v_ready jsonb; v_items jsonb; v_count int; v_urgent boolean; v_reason text; v_local timestamp; v_id uuid; v_remaining jsonb; v_entry record; v_quantity int; v_refreshed jsonb;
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
 -- Refresh only unedited generated drafts; never overwrite a manually edited order.
 v_refreshed:=d.entries;
 FOR v_entry IN SELECT e.key,e.value,t.building_on_hand FROM jsonb_each(d.entries) e LEFT JOIN public.building_totals t ON t.item_id::text=e.key WHERE private.is_managed_low_draft(e.value) LOOP
   v_quantity:=private.auto_reorder_shortfall(v_entry.key::uuid,v_entry.building_on_hand);
   IF v_quantity=0 THEN v_refreshed:=v_refreshed-v_entry.key;
   ELSIF v_quantity>0 THEN v_refreshed:=jsonb_set(v_refreshed,array[v_entry.key],jsonb_build_object('qty',v_quantity::text,'note','Added automatically after inventory reached the saved building Low.','review',false,'auto_qty',v_quantity::text)); END IF;
 END LOOP;
 IF v_refreshed IS DISTINCT FROM d.entries THEN
   UPDATE public.order_draft_accounts SET entries=v_refreshed,revision=revision+1,updated_at=now() WHERE user_id=s.user_id;
   RETURN NULL;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'reference_number',i.reference_number,'vendor',i.vendor,'unit',i.unit,'qty',(e.value->>'qty')::int,
 'notes',nullif(left(btrim(coalesce(e.value->>'note','')),500),''),'item_note',nullif(left(btrim(coalesce(i.alert_note,i.notes,'')),500),''))), '[]'::jsonb),
 count(*)::int, coalesce(bool_or(t.building_on_hand=0 OR coalesce(e.value->>'note','') ~* '^[[:space:]]*(urgent|stat|asap)[[:space:]:!-]'),false)
 INTO v_ready,v_count,v_urgent
 FROM jsonb_each(d.entries) e JOIN public.items i ON i.id::text=e.key LEFT JOIN public.building_totals t ON t.item_id=i.id
 WHERE i.is_active AND e.value->>'review'='false' AND e.value->>'qty' ~ '^[1-9][0-9]{0,5}$'
 AND CASE WHEN e.value->>'qty' ~ '^[1-9][0-9]{0,5}$' AND i.purchase_unit='BX' THEN mod((e.value->>'qty')::int,i.units_per_box)=0 ELSE true END
 AND CASE WHEN e.value->>'qty' ~ '^[1-9][0-9]{0,5}$' THEN (regexp_match(coalesce(e.value->>'note',''),'\m([0-9]+)[[:space:]]*(case(s)?|box(es)?|bx)\M','i') IS NULL
 OR (regexp_match(coalesce(e.value->>'note',''),'\m([0-9]+)[[:space:]]*(case(s)?|box(es)?|bx)\M','i'))[1]::numeric=(e.value->>'qty')::numeric / case when i.purchase_unit='BX' then i.units_per_box else 1 end) ELSE false END
 AND ((private.is_managed_low_draft(e.value) AND private.auto_reorder_shortfall(i.id,t.building_on_hand)=(e.value->>'qty')::int)
 OR (NOT private.is_managed_low_draft(e.value) AND NOT EXISTS (SELECT 1 FROM public.order_requests o WHERE o.item_id=i.id AND (o.status IN ('PENDING','ISSUE') OR (o.status IN ('ORDERED','AWAITING','BACKORDERED') AND (coalesce(o.qty_actual_ordered,o.qty_requested) IS NULL OR coalesce(o.qty_actual_ordered,o.qty_requested)>coalesce(o.qty_actual_received,0)))))
 AND NOT EXISTS (SELECT 1 FROM public.purchase_order_items o WHERE o.item_id=i.id AND o.status IN ('ORDERED','BACKORDER','PARTIAL') AND o.qty_ordered>coalesce(o.qty_received,0))));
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

alter function private.auto_reorder_shortfall(uuid,integer) volatile;
