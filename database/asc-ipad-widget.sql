create table public.asc_widget_keys (
 user_id uuid primary key references auth.users(id) on delete cascade,
 token_hash text not null unique check (length(token_hash)=64),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null
);
alter table public.asc_widget_keys enable row level security;
revoke all on public.asc_widget_keys from public,anon,authenticated;
grant select,insert,update,delete on public.asc_widget_keys to service_role;

create function public.asc_widget_summary(p_hash text) returns jsonb
language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
 'low', (select count(*) from public.items i join public.building_totals b on b.item_id=i.id where i.is_active and i.par_level>0 and i.low_level>=0 and b.building_on_hand<=i.low_level),
 'on_order', (select count(*) from public.order_requests o where o.status in ('ORDERED','AWAITING','BACKORDERED') and coalesce(o.qty_actual_ordered,o.qty_requested,0)>coalesce(o.qty_actual_received,0)),
 'followups', (select count(*) from public.order_requests o where o.status in ('ORDERED','AWAITING','BACKORDERED') and coalesce(o.qty_actual_ordered,o.qty_requested,0)>coalesce(o.qty_actual_received,0) and o.last_follow_up_at is not null and nullif(btrim(o.last_follow_up_note),'') is not null and o.last_follow_up_note<>'Reminder sent to Kaya with all items that are still pending and need to be ordered.' and o.follow_up_acknowledged_at is null),
 'restock', (select count(*) from public.restock_requests where status in ('PENDING','SEEN','IN_ROUTE','DELAYED')),
 'updated_at', now()
) where exists(select 1 from public.asc_widget_keys k join public.app_user_roles r on r.user_id=k.user_id and r.role='admin' where k.token_hash=p_hash and k.expires_at>now());
$$;
revoke all on function public.asc_widget_summary(text) from public,anon,authenticated;
grant execute on function public.asc_widget_summary(text) to service_role;