-- Owner-configurable purchase unit for existing individually counted items.
create function public.asc_set_purchase_unit(p_item uuid,p_order_unit text,p_pack integer,p_price numeric,p_expected_unit text,p_expected_purchase text,p_expected_pack integer,p_expected_price numeric)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i public.items%rowtype; v_purchase text; v_pack integer; v_price numeric;
begin
 if auth.uid() is null or not exists(select 1 from auth.users u join public.app_user_roles r on r.user_id=u.id and r.role='admin' where u.id=auth.uid() and lower(u.email)='hogstud800@gmail.com') then raise exception 'Only the inventory owner can edit purchasing settings' using errcode='42501'; end if;
 if p_order_unit is null or p_order_unit not in ('EA','BX') then raise exception 'Choose EACH or BX'; end if;
 if p_pack is null or p_pack<1 or p_pack>100000 or (p_order_unit='EA' and p_pack<>1) or (p_order_unit='BX' and p_pack<2) then raise exception 'Enter a valid number of EACH units per purchasing package (at least 2 for BX)'; end if;
 if p_price is not null and (p_price<0 or p_price>10000000 or p_price::text='NaN') then raise exception 'Enter a valid package price or leave it blank if unknown'; end if;
 v_purchase:=case when p_order_unit='BX' then 'BX' else null end;
 v_pack:=p_pack; v_price:=round(p_price,2);
 -- Match the automatic order worker's draft -> order advisory lock ordering.
 perform 1 from public.order_draft_accounts order by user_id for update;
 perform pg_advisory_xact_lock(713662901);
 select * into i from public.items where id=p_item for update;
 if not found or not i.is_active or upper(btrim(coalesce(i.unit,''))) not in ('EA','EACH') or coalesce(i.is_box_item,false) then raise exception 'Only active individually counted items can use this purchasing editor. Box-counted items already order by box.'; end if;
 if i.unit is distinct from p_expected_unit or i.purchase_unit is distinct from p_expected_purchase or i.units_per_box is distinct from p_expected_pack or i.price is distinct from p_expected_price then raise exception 'Item settings changed. Close and reopen Edit Item before saving.'; end if;
 if i.purchase_unit is not distinct from v_purchase and i.units_per_box is not distinct from v_pack and i.price is not distinct from v_price then return jsonb_build_object('changed',false); end if;
 if exists(select 1 from public.order_draft_accounts d where d.entries ? p_item::text) or exists(select 1 from public.order_requests o where o.item_id=p_item and upper(coalesce(o.status,'')) not in ('RECEIVED','CANCELLED','CANCELED','COMPLETED')) or exists(select 1 from public.purchase_order_items o where o.item_id=p_item and o.status in ('ORDERED','BACKORDER','PARTIAL') and o.qty_ordered>coalesce(o.qty_received,0)) then raise exception 'This item has an existing order or draft. Resolve that order first so its quantities and prices are not reinterpreted.'; end if;
 update public.items set purchase_unit=v_purchase,units_per_box=v_pack,price=v_price,price_source='Purchasing settings',price_updated_at=now() where id=p_item;
 insert into public.item_price_history(item_id,previous_price,new_price,previous_units_per_box,new_units_per_box,previous_vendor,new_vendor,source,changed_by,changed_by_name) values(p_item,i.price,v_price,i.units_per_box,v_pack,i.vendor,i.vendor,'Purchasing settings',auth.uid(),'Inventory owner');
 return jsonb_build_object('changed',true);
end $$;
revoke all on function public.asc_set_purchase_unit(uuid,text,integer,numeric,text,text,integer,numeric) from public,anon;
grant execute on function public.asc_set_purchase_unit(uuid,text,integer,numeric,text,text,integer,numeric) to authenticated;
