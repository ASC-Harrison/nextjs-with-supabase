-- Lot-level stock is opt-in; old inventory is unverified until physically scanned.
alter table public.asc_scan_events drop constraint asc_scan_events_mode_check;
alter table public.asc_scan_events add constraint asc_scan_events_mode_check check(mode in ('USE','RECEIVE','REGISTER'));
drop index public.asc_scan_events_serial_once;
create unique index asc_scan_events_serial_once on public.asc_scan_events(item_id,serial,mode) where serial is not null and undone_at is null and mode in ('USE','RECEIVE');
create table public.asc_lot_stock(
 id uuid primary key references public.asc_scan_events(id),
 item_id uuid not null references public.items(id),
 area_id uuid not null references public.storage_areas(id),
 lot text, serial text, expires_on date,
 initial_qty int not null check(initial_qty>0),
 remaining int not null check(remaining>=0 and remaining<=initial_qty),
 created_at timestamptz not null default now(),
 invalidated_at timestamptz
);
create index asc_lot_stock_item_area on public.asc_lot_stock(item_id,area_id) where invalidated_at is null and remaining>0;
create index asc_lot_stock_expiry on public.asc_lot_stock(expires_on) where invalidated_at is null and remaining>0;
create unique index asc_lot_stock_serial_live on public.asc_lot_stock(item_id,serial) where serial is not null and invalidated_at is null and remaining>0;
create table public.asc_lot_allocations(event_id uuid not null references public.asc_scan_events(id),stock_id uuid not null references public.asc_lot_stock(id),qty int not null check(qty>0),primary key(event_id,stock_id));
alter table public.asc_lot_stock enable row level security;
alter table public.asc_lot_allocations enable row level security;
revoke all on public.asc_lot_stock,public.asc_lot_allocations from public,anon,authenticated;
grant select on public.asc_lot_stock to service_role;
-- No silent assignment of lots to manual removals or old transfers. Historical rows remain auditable.
create function private.asc_invalidate_manual_lots() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='UPDATE' and new.on_hand>=old.on_hand and new.item_id=old.item_id and new.storage_area_id=old.storage_area_id then return new; end if;
 if coalesce(current_setting('asc.lot_scan',true),'')<>(old.item_id::text||':'||old.storage_area_id::text) then
  update public.asc_lot_stock set invalidated_at=now() where item_id=old.item_id and area_id=old.storage_area_id and invalidated_at is null and remaining>0;
 end if;
 if TG_OP='DELETE' then return old; end if; return new;
end $$;
revoke all on function private.asc_invalidate_manual_lots() from public,anon,authenticated;
create trigger asc_manual_lot_review after update of on_hand,item_id,storage_area_id or delete on public.storage_inventory for each row execute function private.asc_invalidate_manual_lots();
create function private.asc_apply_lot_event(p_event uuid) returns void language plpgsql set search_path='' as $$
declare e public.asc_scan_events%rowtype; r public.asc_lot_stock%rowtype; tracked int; untracked int; needed int; take int; serial_unit text; n int;
begin
 select * into strict e from public.asc_scan_events where id=p_event;
 select coalesce(sum(remaining),0)::int into tracked from public.asc_lot_stock where item_id=e.item_id and area_id=e.area_id and invalidated_at is null;
 if e.mode in ('RECEIVE','REGISTER') then
  if e.mode='REGISTER' and e.lot is null and e.serial is null and e.expires_on is null then raise exception 'Enter or scan a lot, expiration, or serial to verify existing stock'; end if;
  if e.lot is null and e.serial is null and e.expires_on is null then return; end if;
  if e.area_after-tracked<e.qty then raise exception 'Not enough unverified stock; check existing lot balances'; end if;
  serial_unit:=case when e.qty=1 then e.serial else null end;
  if e.mode='REGISTER' and e.serial is not null and e.qty<>1 then raise exception 'Verify serialized units individually'; end if;
  insert into public.asc_lot_stock(id,item_id,area_id,lot,serial,expires_on,initial_qty,remaining) values(e.id,e.item_id,e.area_id,e.lot,serial_unit,e.expires_on,e.qty,e.qty);
  return;
 end if;
 -- Pre-use total equals post-use stock plus the units just removed.
 untracked:=e.area_after+e.qty-tracked;
 if untracked<0 then raise exception 'Lot balances require physical verification'; end if;
 needed:=e.qty;
 if e.serial is not null and exists(select 1 from public.asc_lot_stock where item_id=e.item_id and serial=e.serial and invalidated_at is null and remaining>0 and (area_id<>e.area_id or (e.lot is not null and lot is distinct from e.lot) or (e.expires_on is not null and expires_on is distinct from e.expires_on))) then raise exception 'Serial is tracked with a different location or label'; end if;
 -- Only allocate known matching lot/expiry or exact serial; do not guess from unrelated lots.
 for r in select * from public.asc_lot_stock where item_id=e.item_id and area_id=e.area_id and invalidated_at is null and remaining>0 and
  ((e.serial is not null and serial=e.serial and (e.lot is null or lot=e.lot) and (e.expires_on is null or expires_on=e.expires_on))
   or (serial is null and (e.lot is not null or e.expires_on is not null) and (e.lot is null or lot=e.lot) and (e.expires_on is null or expires_on=e.expires_on)))
  order by (serial is not null) desc,expires_on nulls last,created_at,id for update
 loop
  if needed=0 then exit; end if;
  -- An incomplete lot label cannot choose between recorded lots with different expiration or lot.
  if r.serial is null and (e.lot is null or e.expires_on is null) then
   select count(*) into n from (select distinct lot,expires_on from public.asc_lot_stock where item_id=e.item_id and area_id=e.area_id and invalidated_at is null and remaining>0 and serial is null and (e.lot is null or lot=e.lot) and (e.expires_on is null or expires_on=e.expires_on)) x;
   if n>1 then raise exception 'Multiple matching lots; enter the printed lot and expiration'; end if;
  end if;
  take:=least(needed,r.remaining);
  update public.asc_lot_stock set remaining=remaining-take where id=r.id;
  insert into public.asc_lot_allocations values(e.id,r.id,take);
  needed:=needed-take;
 end loop;
 if needed>untracked then raise exception 'Scanned lot does not match verified stock. Check the label/location or verify existing stock; no inventory changed.'; end if;
end $$;
revoke all on function private.asc_apply_lot_event(uuid) from public,anon,authenticated;
create or replace function public.asc_link_supply_barcode(p_code text,p_item uuid,p_units int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i public.items%rowtype;
begin
 if auth.uid() is null or not private.has_app_role(array['admin']::text[]) then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_code is null or length(p_code) not between 1 and 512 or p_units is null or p_units not between 1 and 10000 then raise exception 'Invalid barcode or package quantity'; end if;
 select * into i from public.items where id=p_item and is_active for share;
 if not found or lower(btrim(coalesce(i.unit,''))) not in ('each','ea','bx','box','boxes') then raise exception 'Item must already be counted in EACH or BX'; end if;
 insert into public.asc_scan_codes(code,item_id,units_per_scan,created_by) values(p_code,p_item,p_units,auth.uid());
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.asc_commit_supply_scan(p_event uuid,p_code text,p_mode text,p_packages int,p_area uuid,p_order uuid,p_lot text,p_serial text,p_expiry date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.asc_scan_events%rowtype; c public.asc_scan_codes%rowtype; i public.items%rowtype; o public.order_requests%rowtype; area public.storage_areas%rowtype; qty int; before_qty int; after_qty int; total int; actor text; receipt jsonb; remaining int;
begin
 if auth.uid() is null or not private.has_app_role(array['admin','staff','preop']::text[]) then raise exception 'Staff access required' using errcode='42501'; end if;
 if p_mode not in ('USE','RECEIVE','REGISTER') or p_mode is null or p_event is null or p_packages is null or p_packages not between 1 and 1000 then raise exception 'Invalid scan'; end if;
 if p_mode in ('RECEIVE','REGISTER') and not private.has_app_role(array['admin']::text[]) then raise exception 'Only administrators can receive or verify stock' using errcode='42501'; end if;
 if length(coalesce(p_lot,''))>120 or length(coalesce(p_serial,''))>120 then raise exception 'Lot or serial is too long'; end if;
 if nullif(btrim(p_serial),'') is not null and p_packages<>1 then raise exception 'A serialized package must be scanned individually'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_event::text, 248));
 select * into e from public.asc_scan_events where id=p_event;
 if found then
  if e.actor_id<>auth.uid() or e.code<>p_code or e.mode<>p_mode then raise exception 'Scan ID already used'; end if;
  return to_jsonb(e);
 end if;
 select * into c from public.asc_scan_codes where code=p_code for share;
 if not found then raise exception 'Barcode is not enrolled'; end if;
 select * into i from public.items where id=c.item_id and is_active;
 if not found or lower(btrim(coalesce(i.unit,''))) not in ('each','ea','bx','box','boxes') then raise exception 'Item must be counted in EACH or BX'; end if;
 qty:=p_packages*c.units_per_scan;
 if qty>10000 then raise exception 'Scan quantity too large'; end if;
 select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email,'ASC Staff') into actor from auth.users u where u.id=auth.uid();
 if nullif(btrim(p_serial),'') is not null then
  perform pg_advisory_xact_lock(hashtextextended(i.id::text||':'||btrim(p_serial)||':'||p_mode, 249));
  if p_mode<>'REGISTER' and exists(select 1 from public.asc_scan_events x where x.item_id=i.id and x.serial=btrim(p_serial) and x.mode=p_mode and x.undone_at is null) then raise exception 'This serial number has already been recorded in this mode'; end if;
 end if;
 if p_mode='USE' then
  if c.units_per_scan<>1 then raise exception 'Scan one inventory unit, not a multipack'; end if;
  select * into area from public.storage_areas where id=p_area and active;
  if not found then raise exception 'Choose an active source location'; end if;
  select on_hand into before_qty from public.storage_inventory where item_id=i.id and storage_area_id=area.id for update;
  if before_qty is null or before_qty<qty then raise exception 'Not enough units in selected location. Reconcile or choose the actual source; no stock changed.'; end if;
  perform set_config('asc.lot_scan',i.id::text||':'||area.id::text,true);
  update public.storage_inventory set on_hand=on_hand-qty,updated_at=now() where item_id=i.id and storage_area_id=area.id returning on_hand into after_qty;
  perform set_config('asc.lot_scan','',true);
  insert into public.inventory_transactions(staff,action,item_id,storage_area_id,qty,notes) values(actor,'USE',i.id,area.id,qty,'Wrapper scan '||p_event::text);
 elsif p_mode='REGISTER' then
  select * into area from public.storage_areas where id=p_area and active;
  if not found then raise exception 'Choose an active source location'; end if;
  select on_hand into after_qty from public.storage_inventory where item_id=i.id and storage_area_id=area.id for update;
  if after_qty is null then raise exception 'No existing stock at that location'; end if;
 else
  select * into o from public.order_requests where id=p_order for update;
  if not found or o.item_id is distinct from i.id or o.status not in ('ORDERED','AWAITING','BACKORDERED') or (case when lower(btrim(coalesce(o.unit,''))) in ('each','ea') then 'EA' when lower(btrim(coalesce(o.unit,''))) in ('bx','box','boxes') then 'BX' else '?' end) <> (case when lower(btrim(i.unit)) in ('each','ea') then 'EA' else 'BX' end) then raise exception 'Choose an active order for this exact item and count unit'; end if;
  remaining:=coalesce(o.qty_actual_ordered,o.qty_requested,0)-coalesce(o.qty_actual_received,0);
  if qty>remaining then raise exception 'Quantity exceeds the outstanding order balance'; end if;
  select * into area from public.storage_areas where active and is_main order by created_at limit 1;
  if not found then raise exception 'Main Supply is not configured'; end if;
  receipt:=public.receive_order_with_pricing(o.id,qty,qty=remaining,actor,case when qty<remaining then 'Partial barcode receipt; outstanding quantity remains open.' else null end);
  select on_hand into after_qty from public.storage_inventory where item_id=i.id and storage_area_id=area.id for update;
 end if;
 total:=public.refresh_building_total(i.id);
 insert into public.asc_scan_events(id,actor_id,actor_name,mode,item_id,code,area_id,order_id,qty,lot,serial,expires_on,area_after,building_after)
 values(p_event,auth.uid(),actor,p_mode,i.id,p_code,area.id,case when p_mode='RECEIVE' then p_order else null end,qty,nullif(btrim(p_lot),''),nullif(btrim(p_serial),''),p_expiry,after_qty,total) returning * into e;
 perform private.asc_apply_lot_event(e.id);
 return to_jsonb(e);
end $$;

create or replace function public.asc_undo_supply_use(p_event uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.asc_scan_events%rowtype; total int; q int; actor text;
begin
 if auth.uid() is null or not private.has_app_role(array['admin']::text[]) then raise exception 'Administrator access required' using errcode='42501'; end if;
 select * into e from public.asc_scan_events where id=p_event for update;
 if not found or e.mode<>'USE' then raise exception 'Only wrapper usage scans can be reversed here'; end if;
 if e.undone_at is not null then return to_jsonb(e); end if;
 if not exists(select 1 from public.items where id=e.item_id and is_active and lower(btrim(coalesce(unit,''))) in ('each','ea','bx','box','boxes')) then raise exception 'Item no longer uses supported inventory units'; end if;
 if not exists(select 1 from public.storage_areas where id=e.area_id and active) then raise exception 'Original location is no longer active'; end if;
 update public.storage_inventory set on_hand=on_hand+e.qty,updated_at=now() where item_id=e.item_id and storage_area_id=e.area_id returning on_hand into q;
 if not found then raise exception 'Original location inventory missing; use a documented correction'; end if;
 update public.asc_lot_stock l set remaining=l.remaining+a.qty from public.asc_lot_allocations a where a.event_id=e.id and a.stock_id=l.id and l.invalidated_at is null;
 total:=public.refresh_building_total(e.item_id);
 select coalesce(email,'Administrator') into actor from auth.users where id=auth.uid();
 insert into public.inventory_transactions(staff,action,item_id,storage_area_id,qty,notes) values(actor,'RESTOCK',e.item_id,e.area_id,e.qty,'Reversal of incorrect wrapper scan '||p_event::text);
 update public.asc_scan_events set undone_at=now(),undone_by=auth.uid() where id=p_event returning * into e;
 return to_jsonb(e)||jsonb_build_object('restored_area',q,'restored_building',total);
end $$;

-- Keep barcode factors and scan history tied to the count unit they were verified in.
alter table public.asc_scan_codes add column count_unit text check(count_unit in ('EA','BX'));
update public.asc_scan_codes c set count_unit=case when lower(btrim(i.unit)) in ('ea','each') then 'EA' when lower(btrim(i.unit)) in ('bx','box','boxes') then 'BX' end from public.items i where i.id=c.item_id;
alter table public.asc_scan_events add column count_unit text check(count_unit in ('EA','BX'));
update public.asc_scan_events e set count_unit=c.count_unit from public.asc_scan_codes c where c.code=e.code;
create function private.asc_snapshot_count_unit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_TABLE_NAME='asc_scan_codes' then
  select case when lower(btrim(i.unit)) in ('ea','each') then 'EA' when lower(btrim(i.unit)) in ('bx','box','boxes') then 'BX' end into new.count_unit from public.items i where i.id=new.item_id;
 else
  select count_unit into new.count_unit from public.asc_scan_codes where code=new.code;
  if new.count_unit is null or not exists(select 1 from public.items i where i.id=new.item_id and (case when lower(btrim(i.unit)) in ('ea','each') then 'EA' when lower(btrim(i.unit)) in ('bx','box','boxes') then 'BX' end)=new.count_unit) then raise exception 'Inventory count unit changed; barcode needs administrator review. No stock changed.'; end if;
 end if;
 return new;
end $$;
revoke all on function private.asc_snapshot_count_unit() from public,anon,authenticated;
create trigger asc_scan_code_unit_snapshot before insert on public.asc_scan_codes for each row execute function private.asc_snapshot_count_unit();
create trigger asc_scan_event_unit_snapshot before insert on public.asc_scan_events for each row execute function private.asc_snapshot_count_unit();
create function private.asc_invalidate_changed_unit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (case when lower(btrim(old.unit)) in ('ea','each') then 'EA' when lower(btrim(old.unit)) in ('bx','box','boxes') then 'BX' else old.unit end) is distinct from (case when lower(btrim(new.unit)) in ('ea','each') then 'EA' when lower(btrim(new.unit)) in ('bx','box','boxes') then 'BX' else new.unit end) then
  update public.asc_lot_stock set invalidated_at=now() where item_id=new.id and invalidated_at is null;
 end if; return new;
end $$;
revoke all on function private.asc_invalidate_changed_unit() from public,anon,authenticated;
create trigger asc_lot_review_unit_change after update of unit on public.items for each row execute function private.asc_invalidate_changed_unit();
create or replace function public.asc_undo_supply_use(p_event uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.asc_scan_events%rowtype; total int; q int; actor text;
begin
 if auth.uid() is null or not private.has_app_role(array['admin']::text[]) then raise exception 'Administrator access required' using errcode='42501'; end if;
 select * into e from public.asc_scan_events where id=p_event for update;
 if not found or e.mode<>'USE' then raise exception 'Only wrapper usage scans can be reversed here'; end if;
 if e.undone_at is not null then return to_jsonb(e); end if;
 if not exists(select 1 from public.items where id=e.item_id and is_active and (case when lower(btrim(unit)) in ('each','ea') then 'EA' when lower(btrim(unit)) in ('bx','box','boxes') then 'BX' end)=e.count_unit) then raise exception 'Item no longer uses supported inventory units'; end if;
 if not exists(select 1 from public.storage_areas where id=e.area_id and active) then raise exception 'Original location is no longer active'; end if;
 update public.storage_inventory set on_hand=on_hand+e.qty,updated_at=now() where item_id=e.item_id and storage_area_id=e.area_id returning on_hand into q;
 if not found then raise exception 'Original location inventory missing; use a documented correction'; end if;
 update public.asc_lot_stock l set remaining=l.remaining+a.qty from public.asc_lot_allocations a where a.event_id=e.id and a.stock_id=l.id and l.invalidated_at is null;
 total:=public.refresh_building_total(e.item_id);
 select coalesce(email,'Administrator') into actor from auth.users where id=auth.uid();
 insert into public.inventory_transactions(staff,action,item_id,storage_area_id,qty,notes) values(actor,'RESTOCK',e.item_id,e.area_id,e.qty,'Reversal of incorrect wrapper scan '||p_event::text);
 update public.asc_scan_events set undone_at=now(),undone_by=auth.uid() where id=p_event returning * into e;
 return to_jsonb(e)||jsonb_build_object('restored_area',q,'restored_building',total);
end $$;
