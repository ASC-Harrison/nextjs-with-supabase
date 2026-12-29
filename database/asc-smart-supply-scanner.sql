-- Opt-in barcode workflow. Existing item counts, barcodes and ordering settings are untouched.
create table public.asc_scan_codes(
 code text primary key check(length(code) between 1 and 512),
 item_id uuid not null references public.items(id),
 units_per_scan int not null check(units_per_scan between 1 and 10000),
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now()
);
create table public.asc_scan_events(
 id uuid primary key, actor_id uuid not null references auth.users(id), actor_name text not null,
 mode text not null check(mode in ('USE','RECEIVE')), item_id uuid not null references public.items(id),
 code text not null references public.asc_scan_codes(code), area_id uuid not null references public.storage_areas(id),
 order_id uuid references public.order_requests(id), qty int not null check(qty>0),
 lot text, serial text, expires_on date, created_at timestamptz not null default now(),
 area_after int not null, building_after int not null,
 undone_at timestamptz, undone_by uuid references auth.users(id)
);
create index asc_scan_events_item_history on public.asc_scan_events(item_id,created_at desc);
create unique index asc_scan_events_serial_once on public.asc_scan_events(item_id,serial,mode) where serial is not null and undone_at is null;
alter table public.asc_scan_codes enable row level security;
alter table public.asc_scan_events enable row level security;
revoke all on public.asc_scan_codes,public.asc_scan_events from public,anon,authenticated;
grant select on public.asc_scan_codes,public.asc_scan_events to service_role;

create function public.asc_link_supply_barcode(p_code text,p_item uuid,p_units int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i public.items%rowtype;
begin
 if auth.uid() is null or not private.has_app_role(array['admin']::text[]) then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_code is null or length(p_code) not between 1 and 512 or p_units is null or p_units not between 1 and 10000 then raise exception 'Invalid barcode or package quantity'; end if;
 select * into i from public.items where id=p_item and is_active for share;
 if not found or lower(btrim(coalesce(i.unit,''))) not in ('each','ea') then raise exception 'Pilot requires an active item already counted in EACH'; end if;
 insert into public.asc_scan_codes(code,item_id,units_per_scan,created_by) values(p_code,p_item,p_units,auth.uid());
 return jsonb_build_object('ok',true);
end $$;

create function public.asc_commit_supply_scan(p_event uuid,p_code text,p_mode text,p_packages int,p_area uuid,p_order uuid,p_lot text,p_serial text,p_expiry date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.asc_scan_events%rowtype; c public.asc_scan_codes%rowtype; i public.items%rowtype; o public.order_requests%rowtype; area public.storage_areas%rowtype; qty int; before_qty int; after_qty int; total int; actor text; receipt jsonb; remaining int;
begin
 if auth.uid() is null or not private.has_app_role(array['admin','staff','preop']::text[]) then raise exception 'Staff access required' using errcode='42501'; end if;
 if p_mode not in ('USE','RECEIVE') or p_mode is null or p_event is null or p_packages is null or p_packages not between 1 and 1000 then raise exception 'Invalid scan'; end if;
 if p_mode='RECEIVE' and not private.has_app_role(array['admin']::text[]) then raise exception 'Only administrators can receive orders' using errcode='42501'; end if;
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
 if not found or lower(btrim(coalesce(i.unit,''))) not in ('each','ea') then raise exception 'Item is no longer eligible for EACH scanning'; end if;
 qty:=p_packages*c.units_per_scan;
 if qty>10000 then raise exception 'Scan quantity too large'; end if;
 select coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'),''),u.email,'ASC Staff') into actor from auth.users u where u.id=auth.uid();
 if nullif(btrim(p_serial),'') is not null then
  perform pg_advisory_xact_lock(hashtextextended(i.id::text||':'||btrim(p_serial)||':'||p_mode, 249));
  if exists(select 1 from public.asc_scan_events x where x.item_id=i.id and x.serial=btrim(p_serial) and x.mode=p_mode and x.undone_at is null) then raise exception 'This serial number has already been recorded in this mode'; end if;
 end if;
 if p_mode='USE' then
  if c.units_per_scan<>1 then raise exception 'Scan the individual wrapper for consumption, not the carton'; end if;
  select * into area from public.storage_areas where id=p_area and active;
  if not found then raise exception 'Choose an active source location'; end if;
  select on_hand into before_qty from public.storage_inventory where item_id=i.id and storage_area_id=area.id for update;
  if before_qty is null or before_qty<qty then raise exception 'Not enough units in selected location. Reconcile or choose the actual source; no stock changed.'; end if;
  update public.storage_inventory set on_hand=on_hand-qty,updated_at=now() where item_id=i.id and storage_area_id=area.id returning on_hand into after_qty;
  insert into public.inventory_transactions(staff,action,item_id,storage_area_id,qty,notes) values(actor,'USE',i.id,area.id,qty,'Wrapper scan '||p_event::text);
 else
  select * into o from public.order_requests where id=p_order for update;
  if not found or o.item_id is distinct from i.id or o.status not in ('ORDERED','AWAITING','BACKORDERED') or lower(btrim(coalesce(o.unit,''))) not in ('each','ea') then raise exception 'Choose an active order for this exact EACH item'; end if;
  remaining:=coalesce(o.qty_actual_ordered,o.qty_requested,0)-coalesce(o.qty_actual_received,0);
  if qty>remaining then raise exception 'Quantity exceeds the outstanding order balance'; end if;
  select * into area from public.storage_areas where active and is_main order by created_at limit 1;
  if not found then raise exception 'Main Supply is not configured'; end if;
  receipt:=public.receive_order_with_pricing(o.id,qty,qty=remaining,actor,case when qty<remaining then 'Partial barcode receipt; outstanding quantity remains open.' else null end);
  after_qty:=(receipt->>'inventory_on_hand')::int;
 end if;
 total:=public.refresh_building_total(i.id);
 insert into public.asc_scan_events(id,actor_id,actor_name,mode,item_id,code,area_id,order_id,qty,lot,serial,expires_on,area_after,building_after)
 values(p_event,auth.uid(),actor,p_mode,i.id,p_code,area.id,case when p_mode='RECEIVE' then p_order else null end,qty,nullif(btrim(p_lot),''),nullif(btrim(p_serial),''),p_expiry,after_qty,total) returning * into e;
 return to_jsonb(e);
end $$;

create function public.asc_undo_supply_use(p_event uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.asc_scan_events%rowtype; total int; q int; actor text;
begin
 if auth.uid() is null or not private.has_app_role(array['admin']::text[]) then raise exception 'Administrator access required' using errcode='42501'; end if;
 select * into e from public.asc_scan_events where id=p_event for update;
 if not found or e.mode<>'USE' then raise exception 'Only wrapper usage scans can be reversed here'; end if;
 if e.undone_at is not null then return to_jsonb(e); end if;
 if not exists(select 1 from public.items where id=e.item_id and is_active and lower(btrim(coalesce(unit,''))) in ('each','ea')) then raise exception 'Item no longer uses EACH inventory'; end if;
 if not exists(select 1 from public.storage_areas where id=e.area_id and active) then raise exception 'Original location is no longer active'; end if;
 update public.storage_inventory set on_hand=on_hand+e.qty,updated_at=now() where item_id=e.item_id and storage_area_id=e.area_id returning on_hand into q;
 if not found then raise exception 'Original location inventory missing; use a documented correction'; end if;
 total:=public.refresh_building_total(e.item_id);
 select coalesce(email,'Administrator') into actor from auth.users where id=auth.uid();
 insert into public.inventory_transactions(staff,action,item_id,storage_area_id,qty,notes) values(actor,'RESTOCK',e.item_id,e.area_id,e.qty,'Reversal of incorrect wrapper scan '||p_event::text);
 update public.asc_scan_events set undone_at=now(),undone_by=auth.uid() where id=p_event returning * into e;
 return to_jsonb(e)||jsonb_build_object('restored_area',q,'restored_building',total);
end $$;
revoke all on function public.asc_link_supply_barcode(text,uuid,int),public.asc_commit_supply_scan(uuid,text,text,int,uuid,uuid,text,text,date),public.asc_undo_supply_use(uuid) from public,anon;
grant execute on function public.asc_link_supply_barcode(text,uuid,int),public.asc_commit_supply_scan(uuid,text,text,int,uuid,uuid,text,text,date),public.asc_undo_supply_use(uuid) to authenticated;