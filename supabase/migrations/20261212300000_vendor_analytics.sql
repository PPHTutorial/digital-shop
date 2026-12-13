-- =============================================================================
-- Vendor analytics
--
--   product_view_daily   per-product, per-day view counts (products.view_count
--                        stays as the lifetime total). Written only through
--                        record_product_view(); no direct table access.
--   vendor_analytics()   one call for the seller centre's Analytics tab: period
--                        totals vs the previous period, a daily series, top
--                        products with conversion, and buyer mix. Scoped to
--                        current_vendor_id(); nothing another vendor can read.
-- =============================================================================

create table if not exists public.product_view_daily (
  product_id uuid not null references public.products(id) on delete cascade,
  day date not null default (now() at time zone 'utc')::date,
  views integer not null default 0 check (views >= 0),
  primary key (product_id, day)
);

create index if not exists product_view_daily_day_idx on public.product_view_daily (day);

alter table public.product_view_daily enable row level security;
revoke all on public.product_view_daily from anon, authenticated;
-- Admins may read it directly (reporting); everyone else goes through RPCs.
drop policy if exists "admins read product views" on public.product_view_daily;
create policy "admins read product views" on public.product_view_daily
for select to authenticated using (public.is_admin());
grant select on public.product_view_daily to authenticated;

-- Same signature and grants as before; now also feeds the daily table.
create or replace function public.record_product_view(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.products set view_count = view_count + 1
  where id = p_product_id and is_published = true;
  if not found then return; end if;

  insert into public.product_view_daily (product_id, day, views)
  values (p_product_id, (now() at time zone 'utc')::date, 1)
  on conflict (product_id, day) do update set views = public.product_view_daily.views + 1;
end;
$$;

grant execute on function public.record_product_view(uuid) to anon, authenticated;


create or replace function public.vendor_analytics(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public as $$
declare
  v_vendor uuid := public.current_vendor_id();
  v_days integer := least(greatest(coalesce(p_days, 30), 7), 365);
  v_to date := (now() at time zone 'utc')::date;
  v_from date := v_to - (v_days - 1);
  v_prev_from date := v_from - v_days;
  v_currency text;
begin
  if v_vendor is null then
    raise exception 'Seller account required' using errcode = '42501';
  end if;

  select coalesce(payout_currency, 'USD') into v_currency from public.vendors where id = v_vendor;

  return (
    with earn as (
      select e.*, (e.created_at at time zone 'utc')::date as day, o.user_id as buyer_id,
             lower(o.customer_email::text) as buyer_email
      from public.vendor_earnings e
      join public.orders o on o.id = e.order_id
      where e.vendor_id = v_vendor and e.created_at >= v_prev_from
    ),
    views as (
      select d.product_id, d.day, d.views
      from public.product_view_daily d
      join public.products p on p.id = d.product_id
      where p.vendor_id = v_vendor and d.day >= v_prev_from
    ),
    totals as (
      select
        (period = 'cur') as is_current,
        coalesce(sum(gross_amount) filter (where status <> 'reversed'), 0) as gross,
        coalesce(sum(net_amount) filter (where status <> 'reversed'), 0) as net,
        count(*) filter (where status <> 'reversed') as sales,
        count(distinct order_id) filter (where status <> 'reversed') as orders,
        count(*) filter (where status = 'reversed') as refunds
      from (select earn.*, case when day >= v_from then 'cur' else 'prev' end as period from earn) x
      group by period
    ),
    view_totals as (
      select (day >= v_from) as is_current, sum(views) as views from views group by 1
    ),
    period_json as (
      select b.is_current, jsonb_build_object(
        'gross', coalesce(t.gross, 0), 'net', coalesce(t.net, 0),
        'sales', coalesce(t.sales, 0), 'orders', coalesce(t.orders, 0),
        'refunds', coalesce(t.refunds, 0), 'views', coalesce(v.views, 0),
        'conversion', case when coalesce(v.views, 0) > 0 then round(coalesce(t.sales, 0)::numeric / v.views * 100, 2) else null end,
        'aov', case when coalesce(t.orders, 0) > 0 then round(t.gross / t.orders, 2) else null end
      ) as j
      from (values (true), (false)) b(is_current)
      left join totals t on t.is_current = b.is_current
      left join view_totals v on v.is_current = b.is_current
    ),
    days as (
      select generate_series(v_from, v_to, interval '1 day')::date as day
    ),
    daily as (
      select d.day,
        coalesce((select sum(views) from views w where w.day = d.day), 0) as views,
        coalesce((select count(*) from earn e where e.day = d.day and e.status <> 'reversed'), 0) as sales,
        coalesce((select sum(gross_amount) from earn e where e.day = d.day and e.status <> 'reversed'), 0) as gross,
        coalesce((select sum(net_amount) from earn e where e.day = d.day and e.status <> 'reversed'), 0) as net
      from days d
    ),
    product_stats as (
      select p.id, p.title, p.slug, p.is_published,
        coalesce((select sum(views) from views w where w.product_id = p.id and w.day >= v_from), 0) as views,
        coalesce((select count(*) from earn e where e.product_id = p.id and e.day >= v_from and e.status <> 'reversed'), 0) as sales,
        coalesce((select sum(gross_amount) from earn e where e.product_id = p.id and e.day >= v_from and e.status <> 'reversed'), 0) as gross,
        coalesce((select sum(net_amount) from earn e where e.product_id = p.id and e.day >= v_from and e.status <> 'reversed'), 0) as net
      from public.products p
      where p.vendor_id = v_vendor
    ),
    buyers as (
      -- Buyers in this period, and how many had bought from this store before it.
      select coalesce(buyer_id::text, buyer_email) as buyer,
             min(day) filter (where day >= v_from) as first_in_period
      from earn where status <> 'reversed' group by 1
    ),
    history as (
      select coalesce(o.user_id::text, lower(o.customer_email::text)) as buyer, min(e.created_at) as first_ever
      from public.vendor_earnings e join public.orders o on o.id = e.order_id
      where e.vendor_id = v_vendor and e.status <> 'reversed'
      group by 1
    )
    select jsonb_build_object(
      'currency', v_currency,
      'range', jsonb_build_object('from', v_from, 'to', v_to, 'days', v_days),
      'current', (select j from period_json where is_current),
      'previous', (select j from period_json where not is_current),
      'daily', (select coalesce(jsonb_agg(to_jsonb(daily) order by day), '[]'::jsonb) from daily),
      'top_products', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', id, 'title', title, 'slug', slug, 'is_published', is_published,
          'views', views, 'sales', sales, 'gross', gross, 'net', net,
          'conversion', case when views > 0 then round(sales::numeric / views * 100, 2) else null end
        ) order by net desc, views desc), '[]'::jsonb)
        from (select * from product_stats where views > 0 or sales > 0 order by net desc, views desc limit 10) ps
      ),
      'buyers', (
        select jsonb_build_object(
          'total', count(*),
          'returning', count(*) filter (where h.first_ever < v_from::timestamptz)
        )
        from buyers b join history h using (buyer)
        where b.first_in_period is not null
      )
    )
  );
end;
$$;

revoke all on function public.vendor_analytics(integer) from public;
grant execute on function public.vendor_analytics(integer) to authenticated;
