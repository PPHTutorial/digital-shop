-- =============================================================================
-- Online tools: products that also work in the browser. The first is the budget
-- at /budget.
--
--   tool_products  which products include which tool
--   tool_states    what a person entered, one document per tool
--
-- Anyone can try a tool on their own device. Keeping it in an account, which is
-- what makes it work on a second phone, needs one of its products: bought, or
-- received as a gift and saved.
-- =============================================================================

create table if not exists public.tool_products (
  tool text not null check (tool ~ '^[a-z][a-z0-9-]{1,30}$'),
  product_id uuid not null references public.products(id) on delete cascade,
  primary key (tool, product_id)
);

create table if not exists public.tool_states (
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null check (tool ~ '^[a-z][a-z0-9-]{1,30}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1000000),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, tool)
);

alter table public.tool_products enable row level security;
alter table public.tool_states enable row level security;
revoke all on public.tool_products, public.tool_states from anon, authenticated;
grant all on public.tool_products, public.tool_states to service_role;

-- Whether the caller holds a product that includes this tool. An order bought as
-- a gift belongs to the person who received it, not to the person who paid.
create or replace function public.owns_tool(p_tool text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.tool_products t
    join public.order_items oi on oi.product_id = t.product_id
    join public.orders o on o.id = oi.order_id and o.status = 'paid'
    left join public.order_gifts g on g.order_id = o.id
    where t.tool = p_tool
      and case when g.id is null then o.user_id = auth.uid() else g.claimed_by = auth.uid() end
  );
$$;
revoke all on function public.owns_tool(text) from public, anon, authenticated;
grant execute on function public.owns_tool(text) to authenticated;

-- The products that include a tool, cheapest first: for the "keep it" panel and product pages.
create or replace function public.tool_offers(p_tool text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', p.slug, 'title', p.title, 'price', p.price,
    'currency', p.currency, 'cover_url', p.cover_url) order by p.price, p.title), '[]'::jsonb)
  from public.tool_products t join public.products p on p.id = t.product_id and p.is_published
  where t.tool = p_tool;
$$;
revoke all on function public.tool_offers(text) from public;
grant execute on function public.tool_offers(text) to anon, authenticated;

create or replace function public.my_tool(p_tool text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('owned', public.owns_tool(p_tool))
    || coalesce((select jsonb_build_object('data', s.data, 'revision', s.revision)
         from public.tool_states s where s.user_id = auth.uid() and s.tool = p_tool),
       jsonb_build_object('data', null, 'revision', 0));
$$;
revoke all on function public.my_tool(text) from public, anon, authenticated;
grant execute on function public.my_tool(text) to authenticated;

-- Saves only over the revision the device last saw. If another device saved
-- first, nothing is written and the newer document comes back to be merged.
create or replace function public.save_tool(p_tool text, p_data jsonb, p_revision integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_row public.tool_states;
begin
  if not coalesce(public.owns_tool(p_tool), false) then
    raise exception 'This needs a product that includes the online version.' using errcode = '42501';
  end if;
  perform public.assert_account_active();

  insert into public.tool_states (user_id, tool, data) values (v_user, p_tool, p_data)
  on conflict (user_id, tool) do nothing
  returning * into v_row;
  if v_row.user_id is not null then
    return jsonb_build_object('saved', true, 'revision', v_row.revision);
  end if;

  update public.tool_states s set data = p_data, revision = s.revision + 1, updated_at = now()
  where s.user_id = v_user and s.tool = p_tool and s.revision = p_revision
  returning * into v_row;
  if v_row.user_id is not null then
    return jsonb_build_object('saved', true, 'revision', v_row.revision);
  end if;

  select * into v_row from public.tool_states where user_id = v_user and tool = p_tool;
  return jsonb_build_object('saved', false, 'revision', v_row.revision, 'data', v_row.data);
end;
$$;
revoke all on function public.save_tool(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.save_tool(text, jsonb, integer) to authenticated;

-- The budget comes with the budget planners. Slugs that do not exist are skipped.
insert into public.tool_products (tool, product_id)
select 'budget', p.id from public.products p
where p.slug in (
  'biweekly-paycheck-budget-system', 'couples-budget-planner', 'young-adult-budget-worksheets',
  '30-day-money-reset-workbook', 'bill-tracker-printable-kit', 'cash-envelope-ideas-guide',
  'budget-spreadsheet-uk-guide', 'low-income-budget-playbook')
on conflict do nothing;
