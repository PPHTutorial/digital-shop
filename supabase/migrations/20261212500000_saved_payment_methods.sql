-- =============================================================================
-- Saved payment methods (Flutterwave V4 customers + payment methods)
--
-- No card data is stored here: only Flutterwave's opaque references (cus_…,
-- pmd_…) plus display info (network, last 4, expiry). A card is saved
-- `pending` when the buyer ticks "Save this card", and only becomes `active`
-- once a charge on it succeeds (trigger below), so a declined or abandoned
-- card never shows up as a saved method.
--
-- Buyers can read and remove their own methods; only the pay Edge Function
-- (service role) can create or use them.
-- =============================================================================

create table if not exists public.payment_customers (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'flutterwave' check (provider in ('flutterwave')),
  customer_ref text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, provider)
);

alter table public.payment_customers enable row level security;
revoke all on public.payment_customers from anon, authenticated;

create table if not exists public.saved_payment_methods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'flutterwave' check (provider in ('flutterwave')),
  customer_ref text not null,
  method_ref text not null unique,
  network text,
  last4 text check (last4 is null or last4 ~ '^[0-9]{4}$'),
  exp_month smallint check (exp_month is null or exp_month between 1 and 12),
  exp_year smallint,
  status text not null default 'pending' check (status in ('pending', 'active')),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists saved_payment_methods_user_idx on public.saved_payment_methods (user_id, status, last_used_at desc);

alter table public.saved_payment_methods enable row level security;
revoke all on public.saved_payment_methods from anon, authenticated;
grant select (id, provider, network, last4, exp_month, exp_year, status, created_at, last_used_at), delete
  on public.saved_payment_methods to authenticated;

drop policy if exists "owners read saved methods" on public.saved_payment_methods;
create policy "owners read saved methods" on public.saved_payment_methods
for select to authenticated using (user_id = auth.uid() and status = 'active');

drop policy if exists "owners remove saved methods" on public.saved_payment_methods;
create policy "owners remove saved methods" on public.saved_payment_methods
for delete to authenticated using (user_id = auth.uid());

-- Which saved method (if any) an attempt charged.
alter table public.payment_attempts add column if not exists saved_method_id uuid
  references public.saved_payment_methods(id) on delete set null;

create or replace function public.activate_saved_method()
returns trigger
language plpgsql
security definer
set search_path = public as $$
begin
  if new.status = 'success' and old.status is distinct from 'success' and new.saved_method_id is not null then
    update public.saved_payment_methods
    set status = 'active', last_used_at = now()
    where id = new.saved_method_id;
  end if;
  return new;
end;
$$;

drop trigger if exists payment_attempts_activate_saved_method on public.payment_attempts;
create trigger payment_attempts_activate_saved_method
after update of status on public.payment_attempts
for each row execute function public.activate_saved_method();

-- Saved-but-never-charged cards are clutter; drop them after a day.
create or replace function public.prune_pending_saved_methods()
returns integer
language sql
security definer
set search_path = public as $$
  with gone as (
    delete from public.saved_payment_methods
    where status = 'pending' and created_at < now() - interval '1 day'
      and not exists (select 1 from public.payment_attempts a where a.saved_method_id = saved_payment_methods.id and a.status = 'pending')
    returning 1
  )
  select count(*)::integer from gone;
$$;

revoke all on function public.prune_pending_saved_methods() from public, anon, authenticated;
grant execute on function public.prune_pending_saved_methods() to service_role;
