-- =============================================================================
-- Pack offers: automatic discounts for buying several different products.
--
-- An admin turns each offer on or off (Admin > Promotions > Pack offers). The
-- database prices them; the browser only displays what quote_offer_for_items()
-- returns, and create_order() works the figure out again.
--
--   * An offer counts DIFFERENT paid products, not quantity: ten copies of one
--     PDF are not a pack.
--   * Sellers and affiliates are paid on the full line price, so a discount
--     comes out of the platform's share. Offers therefore cover first-party and
--     house-store products only, unless include_marketplace is switched on.
--   * Offers and promotion codes do not stack; the larger saving wins.
-- =============================================================================

create table if not exists public.store_offers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 60),
  min_items integer not null check (min_items between 2 and 20),
  percent_off numeric(5, 2) not null check (percent_off > 0 and percent_off <= 90),
  include_marketplace boolean not null default false,
  is_active boolean not null default false,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);

select public.attach_touch_trigger('public.store_offers');

alter table public.store_offers enable row level security;

drop policy if exists "live offers are public" on public.store_offers;
create policy "live offers are public"
on public.store_offers for select to anon, authenticated
using (is_active and starts_at <= now() and (ends_at is null or ends_at > now()));

drop policy if exists "admins manage offers" on public.store_offers;
create policy "admins manage offers"
on public.store_offers for all to authenticated
using (public.is_admin())
with check (public.is_admin());

grant select on public.store_offers to anon, authenticated;
grant insert, update, delete on public.store_offers to authenticated;

alter table public.orders add column if not exists offer_id uuid references public.store_offers(id) on delete set null;
alter table public.orders add column if not exists offer_name text;

-- Prices the live offers against a basket. Returns the best one earned (if any)
-- and the nearest better one still to reach.
create or replace function public.quote_offer_for_items(p_items jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_best record;
  v_next record;
  v_excluded jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then
    return jsonb_build_object('discount_amount', 0);
  end if;

  with lines as (
    select p.id, p.price,
           sum(greatest(1, least(20, coalesce((i ->> 'quantity')::int, 1)))) as qty,
           (p.vendor_id is null or exists (select 1 from public.house_stores h where h.vendor_id = p.vendor_id)) as own
    from jsonb_array_elements(p_items) i
    join public.products p on p.id = (i ->> 'product_id')::uuid and p.is_published = true and p.price > 0
    group by p.id, p.price, p.vendor_id
  )
  select o.id, o.name, o.min_items, o.percent_off, o.include_marketplace,
         count(l.id) as items,
         round(coalesce(sum(l.price * l.qty), 0) * o.percent_off / 100, 2) as discount
  into v_best
  from public.store_offers o
  join lines l on o.include_marketplace or l.own
  where o.is_active and o.starts_at <= now() and (o.ends_at is null or o.ends_at > now())
  group by o.id
  having count(l.id) >= o.min_items
  order by discount desc, o.min_items
  limit 1;

  with lines as (
    select distinct p.id,
           (p.vendor_id is null or exists (select 1 from public.house_stores h where h.vendor_id = p.vendor_id)) as own
    from jsonb_array_elements(p_items) i
    join public.products p on p.id = (i ->> 'product_id')::uuid and p.is_published = true and p.price > 0
  )
  select o.name, o.min_items, o.percent_off, o.include_marketplace, count(l.id) as items
  into v_next
  from public.store_offers o
  left join lines l on o.include_marketplace or l.own
  where o.is_active and o.starts_at <= now() and (o.ends_at is null or o.ends_at > now())
    and o.percent_off > coalesce(v_best.percent_off, 0)
  group by o.id
  having count(l.id) < o.min_items
  order by o.min_items - count(l.id), o.percent_off desc
  limit 1;

  -- Basket lines the relevant offer does not cover, so the page can say so.
  if (v_best.id is not null and not v_best.include_marketplace)
     or (v_best.id is null and v_next.name is not null and not v_next.include_marketplace) then
    select jsonb_agg(distinct p.id) into v_excluded
    from jsonb_array_elements(p_items) i
    join public.products p on p.id = (i ->> 'product_id')::uuid
    where p.price <= 0
       or (p.vendor_id is not null and not exists (select 1 from public.house_stores h where h.vendor_id = p.vendor_id));
  end if;

  return jsonb_build_object(
    'offer_id', v_best.id,
    'name', v_best.name,
    'percent_off', v_best.percent_off,
    'items', v_best.items,
    'discount_amount', coalesce(v_best.discount, 0),
    'excluded_product_ids', coalesce(v_excluded, '[]'::jsonb),
    'next', case when v_next.name is null then null else jsonb_build_object(
      'name', v_next.name, 'min_items', v_next.min_items, 'percent_off', v_next.percent_off,
      'items', v_next.items, 'needed', v_next.min_items - v_next.items) end
  );
end;
$$;

revoke all on function public.quote_offer_for_items(jsonb) from public;
grant execute on function public.quote_offer_for_items(jsonb) to anon, authenticated, service_role;

-- create_order: the current body (20260826130000) plus the pack-offer step.
create or replace function public.create_order(
  p_items jsonb,
  p_promo_code text default null,
  p_billing jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_email text;
  v_name text;
  v_currency text := 'USD';
  v_subtotal numeric(12, 2) := 0;
  v_discount numeric(12, 2) := 0;
  v_order_id uuid;
  v_primary uuid;
  v_promo public.promo_codes;
  v_offer jsonb;
  v_offer_discount numeric(12, 2) := 0;
  item jsonb;
  v_product public.products;
  v_qty integer;
  v_result jsonb;
begin
  if v_user is null then
    raise exception 'Sign in before creating an order.' using errcode = '42501';
  end if;

  perform public.assert_account_active();

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one product is required.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_items) > 20 then
    raise exception 'An order may contain at most 20 line items.' using errcode = '22023';
  end if;

  select email into v_email from auth.users where id = v_user;
  select full_name into v_name from public.profiles where id = v_user;

  insert into public.orders (user_id, product_id, customer_email, customer_name, amount, currency, status, billing)
  values (v_user, null, coalesce(v_email, 'unknown@invalid'), v_name, 0, v_currency, 'pending', coalesce(p_billing, '{}'::jsonb))
  returning id into v_order_id;

  for item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := greatest(1, least(20, coalesce((item ->> 'quantity')::int, 1)));

    select * into v_product
    from public.products
    where id = (item ->> 'product_id')::uuid and is_published = true;

    if v_product.id is null then
      raise exception 'Product % is not available for purchase.', item ->> 'product_id' using errcode = '22023';
    end if;

    if v_subtotal = 0 then
      v_currency := v_product.currency;
      v_primary := v_product.id;
    elsif v_product.currency <> v_currency then
      raise exception 'All items in an order must share one currency.' using errcode = '22023';
    end if;

    insert into public.order_items (order_id, product_id, title_snapshot, unit_price, quantity, currency)
    values (v_order_id, v_product.id, v_product.title, v_product.price, v_qty, v_product.currency)
    on conflict (order_id, product_id) do update set quantity = public.order_items.quantity + excluded.quantity;

    v_subtotal := v_subtotal + (v_product.price * v_qty);
  end loop;

  if p_promo_code is not null and length(trim(p_promo_code)) > 0 then
    select * into v_promo
    from public.promo_codes pc
    where pc.code = trim(p_promo_code)
      and pc.is_active
      and pc.starts_at <= now()
      and (pc.ends_at is null or pc.ends_at > now())
      and (pc.max_redemptions is null or pc.redemption_count < pc.max_redemptions);

    if v_promo.id is not null then
      v_discount := least(
        v_subtotal,
        case when v_promo.discount_type = 'percent'
          then round(v_subtotal * v_promo.discount_value / 100, 2)
          else v_promo.discount_value
        end
      );
    end if;
  end if;

  -- Pack offers apply on their own. They never stack with a promotion code:
  -- the buyer gets whichever saves more, and a code that is not used is not
  -- recorded, so it is not counted as redeemed.
  v_offer := public.quote_offer_for_items(p_items);
  v_offer_discount := least(v_subtotal, coalesce((v_offer ->> 'discount_amount')::numeric, 0));
  if v_offer_discount > 0 and v_offer_discount >= v_discount then
    v_discount := v_offer_discount;
    v_promo := null;
  else
    v_offer := null;
  end if;

  update public.orders o
  set product_id = v_primary,
      offer_id = (v_offer ->> 'offer_id')::uuid,
      offer_name = v_offer ->> 'name',
      subtotal = v_subtotal,
      discount_amount = v_discount,
      amount = greatest(0, v_subtotal - v_discount),
      currency = v_currency,
      promo_code = case when v_discount > 0 then v_promo.code::text else null end,
      quantity = (select coalesce(sum(oi.quantity), 1) from public.order_items oi where oi.order_id = v_order_id)
  where o.id = v_order_id;

  select jsonb_build_object(
    'id', o.id,
    'order_no', o.order_no,
    'amount', o.amount,
    'currency', o.currency,
    'discount_amount', o.discount_amount,
    'subtotal', o.subtotal,
    'promo_code', o.promo_code,
    'offer_name', o.offer_name,
    'status', o.status,
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'product_id', oi.product_id,
        'title', oi.title_snapshot,
        'unit_price', oi.unit_price,
        'quantity', oi.quantity
      ) order by oi.created_at), '[]'::jsonb)
      from public.order_items oi where oi.order_id = o.id
    )
  )
  into v_result
  from public.orders o
  where o.id = v_order_id;

  perform public.record_audit('order.created', 'order', v_order_id::text,
    format('Order %s created for %s', v_result ->> 'order_no', v_email));

  return v_result;
end;
$$;

revoke all on function public.create_order(jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_order(jsonb, text, jsonb) to authenticated;

-- Starting offers. Only the festive one is live; the others wait for an admin.
insert into public.store_offers (name, min_items, percent_off, is_active)
select v.name, v.min_items, v.percent_off, v.is_active
from (values ('Festive Pack', 10, 25.00, true), ('Five Pack', 5, 15.00, false), ('Trio', 3, 10.00, false))
  as v(name, min_items, percent_off, is_active)
where not exists (select 1 from public.store_offers);
