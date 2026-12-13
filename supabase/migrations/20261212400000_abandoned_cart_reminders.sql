-- =============================================================================
-- Abandoned-cart reminders
--
-- Signed-in carts already live in public.cart_items. The cart-reminders Edge
-- Function (hourly) asks due_cart_reminders() who should get an email, sends
-- it, and logs it with record_cart_reminder(). Rules:
--   * only accounts with profiles.marketing_opt_in = true (and an email)
--   * stage 1 once the cart has been idle 3 hours, stage 2 after 48 hours,
--     never after 7 days idle
--   * a cart is "the same cart" while its product set is unchanged; changing
--     it starts over at stage 1 (but at most one email per user per 20 hours)
--   * products bought since the cart was last touched are left out, and a cart
--     with nothing left to buy gets no email
-- Everything here is service-role only.
-- =============================================================================

create table if not exists public.cart_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  stage smallint not null check (stage in (1, 2)),
  cart_hash text not null,
  product_ids uuid[] not null default '{}',
  provider_id text,
  sent_at timestamptz not null default now(),
  recovered_order_id uuid references public.orders(id) on delete set null
);

create index if not exists cart_reminders_user_idx on public.cart_reminders (user_id, sent_at desc);

alter table public.cart_reminders enable row level security;
revoke all on public.cart_reminders from anon, authenticated;
drop policy if exists "admins read cart reminders" on public.cart_reminders;
create policy "admins read cart reminders" on public.cart_reminders
for select to authenticated using (public.is_admin());
grant select on public.cart_reminders to authenticated;


create or replace function public.due_cart_reminders(p_limit integer default 100)
returns jsonb
language sql
stable
security definer
set search_path = public as $$
  with carts as (
    select c.user_id, max(c.added_at) as touched_at,
           md5(string_agg(c.product_id::text, ',' order by c.product_id)) as cart_hash
    from public.cart_items c
    join public.products p on p.id = c.product_id and p.is_published
    group by c.user_id
  ),
  candidates as (
    select k.*, u.email, pr.full_name,
      (select max(stage) from public.cart_reminders r where r.user_id = k.user_id and r.cart_hash = k.cart_hash) as last_stage,
      (select max(sent_at) from public.cart_reminders r where r.user_id = k.user_id) as last_sent
    from carts k
    join auth.users u on u.id = k.user_id
    join public.profiles pr on pr.id = k.user_id
    where pr.marketing_opt_in
      and coalesce(u.email, '') <> ''
      and k.touched_at < now() - interval '3 hours'
      and k.touched_at > now() - interval '7 days'
  ),
  due as (
    select c.*, case when c.last_stage is null then 1 else 2 end as stage
    from candidates c
    where (c.last_stage is null or (c.last_stage = 1 and c.touched_at < now() - interval '48 hours'))
      and (c.last_sent is null or c.last_sent < now() - interval '20 hours')
  ),
  items as (
    select d.user_id, jsonb_agg(jsonb_build_object(
             'id', p.id, 'title', p.title, 'slug', p.slug, 'price', p.price,
             'original_price', p.original_price, 'currency', p.currency,
             'cover_url', p.cover_url, 'quantity', c.quantity
           ) order by c.added_at desc) as items,
           array_agg(p.id) as product_ids
    from due d
    join public.cart_items c on c.user_id = d.user_id
    join public.products p on p.id = c.product_id and p.is_published
    where not exists (
      -- already bought since the cart was last touched (single- or multi-item orders)
      select 1 from public.orders o
      left join public.order_items oi on oi.order_id = o.id
      where o.user_id = d.user_id and o.status = 'paid' and o.created_at >= d.touched_at - interval '1 hour'
        and (o.product_id = p.id or oi.product_id = p.id)
    )
    group by d.user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', d.user_id, 'email', d.email, 'name', d.full_name, 'stage', d.stage,
    'cart_hash', d.cart_hash, 'product_ids', to_jsonb(i.product_ids), 'items', i.items
  )), '[]'::jsonb)
  from (select * from due order by touched_at limit least(greatest(coalesce(p_limit, 100), 1), 500)) d
  join items i on i.user_id = d.user_id;
$$;

revoke all on function public.due_cart_reminders(integer) from public, anon, authenticated;
grant execute on function public.due_cart_reminders(integer) to service_role;


create or replace function public.record_cart_reminder(
  p_user_id uuid, p_stage smallint, p_cart_hash text, p_product_ids uuid[], p_provider_id text
)
returns uuid
language sql
security definer
set search_path = public as $$
  insert into public.cart_reminders (user_id, stage, cart_hash, product_ids, provider_id)
  values (p_user_id, p_stage, p_cart_hash, coalesce(p_product_ids, '{}'), nullif(p_provider_id, ''))
  returning id;
$$;

revoke all on function public.record_cart_reminder(uuid, smallint, text, uuid[], text) from public, anon, authenticated;
grant execute on function public.record_cart_reminder(uuid, smallint, text, uuid[], text) to service_role;


-- Attribution: when an order is paid within 7 days of a reminder for one of
-- its products, link it (admin reporting: "recovered carts").
create or replace function public.attribute_cart_recovery()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if new.status = 'paid' and (old.status is distinct from 'paid') and new.user_id is not null then
    update public.cart_reminders r
    set recovered_order_id = new.id
    where r.id = (
      select r2.id from public.cart_reminders r2
      where r2.user_id = new.user_id and r2.recovered_order_id is null
        and r2.sent_at > now() - interval '7 days'
        and (new.product_id = any (r2.product_ids)
             or exists (select 1 from public.order_items oi where oi.order_id = new.id and oi.product_id = any (r2.product_ids)))
      order by r2.sent_at desc limit 1
    );
  end if;
  return new;
end;
$$;

drop trigger if exists orders_attribute_cart_recovery on public.orders;
create trigger orders_attribute_cart_recovery
after update of status on public.orders
for each row execute function public.attribute_cart_recovery();


-- One-click unsubscribe from the email footer / List-Unsubscribe header. The
-- Edge Function verifies the signed link before calling this.
create or replace function public.email_unsubscribe(p_user_id uuid)
returns void
language sql
security definer
set search_path = public as $$
  update public.profiles set marketing_opt_in = false where id = p_user_id;
$$;

revoke all on function public.email_unsubscribe(uuid) from public, anon, authenticated;
grant execute on function public.email_unsubscribe(uuid) to service_role;
