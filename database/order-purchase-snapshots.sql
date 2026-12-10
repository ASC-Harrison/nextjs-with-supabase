-- Purchasing snapshots only. No inventory or order records are modified.
create table if not exists public.order_purchase_snapshots (
  order_id uuid primary key,
  purchase_unit text not null check (purchase_unit in ('EACH','BOX','CASE')),
  each_per_package integer not null check (each_per_package between 1 and 1000000 and (purchase_unit <> 'EACH' or each_per_package=1)),
  packages_ordered integer not null check (packages_ordered between 1 and 1000000),
  package_price numeric(14,4) not null check (package_price between 0 and 10000000),
  invoice_total numeric(14,2) check (invoice_total between 0 and 999999999999.99),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid()
);
alter table public.order_purchase_snapshots enable row level security;
revoke all on public.order_purchase_snapshots from public, anon, authenticated;
grant select on public.order_purchase_snapshots to authenticated;
grant insert (order_id,purchase_unit,each_per_package,packages_ordered,package_price,invoice_total) on public.order_purchase_snapshots to authenticated;
grant update (invoice_total) on public.order_purchase_snapshots to authenticated;
create policy order_purchase_snapshot_read on public.order_purchase_snapshots for select to authenticated using ((select private.has_app_role(array['admin']::text[])));
create policy order_purchase_snapshot_insert on public.order_purchase_snapshots for insert to authenticated with check ((select private.has_app_role(array['admin']::text[])) and created_by=(select auth.uid()) and exists (select 1 from public.order_requests o where o.id=order_id));
create policy order_purchase_snapshot_invoice on public.order_purchase_snapshots for update to authenticated using ((select private.has_app_role(array['admin']::text[]))) with check ((select private.has_app_role(array['admin']::text[])));
