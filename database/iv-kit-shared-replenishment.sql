grant execute on function private.reconcile_low_order_draft(uuid,integer),private.auto_reorder_shortfall(uuid,integer),private.is_managed_low_draft(jsonb) to service_role;
create or replace function public.fulfill_preop_iv_start_kit_with_draft(p_request uuid,p_actor text,p_user_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare v_item constant uuid:='acaded5f-6a74-4b8d-b245-12fb9796f6c0'; v_on_hand integer; v_total integer; v_needed integer; v_entry jsonb; v_owner uuid;
begin
 if not exists(select 1 from public.app_user_roles r join auth.users u on u.id=r.user_id where r.user_id=p_user_id and r.role='admin' and lower(u.email)='hogstud800@gmail.com') then raise exception 'Inventory owner required'; end if;
 v_on_hand:=public.fulfill_preop_iv_start_kit(p_request,p_actor);
 select coalesce(sum(on_hand),0)::integer into v_total from public.storage_inventory where item_id=v_item;
 select draft_user_id into v_owner from public.scan_reorder_settings where item_id=v_item and enabled;
 if v_owner is distinct from p_user_id then return jsonb_build_object('main_on_hand',v_on_hand,'draft_result','disabled'); end if;
 perform private.reconcile_low_order_draft(v_item,v_total);
 v_needed:=private.auto_reorder_shortfall(v_item,v_total);
 select entries->v_item::text into v_entry from public.order_draft_accounts where user_id=v_owner;
 return jsonb_build_object('main_on_hand',v_on_hand,'draft_result',case when v_needed is null then 'review' when v_entry is not null then 'already_in_draft' when v_needed=0 then 'not_needed' else 'review' end,'draft_qty',v_entry->>'qty');
end $$;
revoke all on function public.fulfill_preop_iv_start_kit_with_draft(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.fulfill_preop_iv_start_kit_with_draft(uuid,text,uuid) to service_role;
create or replace function public.iv_kit_replenishment_preview()
returns jsonb language sql set search_path='' as $$
select jsonb_build_object('buildingOnHand',b.building_on_hand,
 'enabled',coalesce(s.enabled,false),
 'suggested',private.auto_reorder_shortfall(i.id,b.building_on_hand))
from public.items i join public.building_totals b on b.item_id=i.id left join public.scan_reorder_settings s on s.item_id=i.id
where i.id='acaded5f-6a74-4b8d-b245-12fb9796f6c0' and i.is_active
$$;
revoke all on function public.iv_kit_replenishment_preview() from public,anon,authenticated;
grant execute on function public.iv_kit_replenishment_preview() to service_role;