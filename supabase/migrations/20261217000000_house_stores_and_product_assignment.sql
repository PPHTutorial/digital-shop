-- =============================================================================
-- House stores + admin product assignment
--
-- The operator publishes studio-made products (tools/product-factory.mjs) and
-- wants them sold from separate storefronts rather than under the platform's
-- own first-party label. Those storefronts are ordinary vendor accounts the
-- operator controls; this migration lets an admin:
--
--   * mark a vendor as a "house store" (operator-owned) — recorded in an
--     admin-only table, never exposed through the public vendors listing;
--   * move a product between first-party (vendor_id NULL) and any approved
--     house store.
--
-- Products are never moved into, or taken out of, a genuine third-party
-- seller's store: that would reassign someone else's catalogue and earnings.
-- =============================================================================

create table if not exists public.house_stores (
  vendor_id uuid primary key references public.vendors(id) on delete cascade,
  note text,
  marked_by uuid references auth.users(id) on delete set null,
  marked_at timestamptz not null default now()
);

alter table public.house_stores enable row level security;

drop policy if exists "admins read house stores" on public.house_stores;
create policy "admins read house stores"
on public.house_stores for select to authenticated
using (public.is_admin());
-- Writes go only through admin_set_house_store() below.

comment on table public.house_stores is
  'Operator-owned vendor storefronts (admin-only). Products may be assigned between first-party and these stores via admin_assign_product().';

-- --- Mark / unmark a house store -------------------------------------------
create or replace function public.admin_set_house_store(
  p_vendor_id uuid,
  p_is_house boolean,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only the store operator can manage house stores.' using errcode = '42501';
  end if;

  if not exists (select 1 from public.vendors where id = p_vendor_id) then
    raise exception 'That store no longer exists.' using errcode = 'P0002';
  end if;

  if p_is_house then
    insert into public.house_stores (vendor_id, note, marked_by)
    values (p_vendor_id, nullif(trim(p_note), ''), auth.uid())
    on conflict (vendor_id) do update set note = excluded.note, marked_by = excluded.marked_by, marked_at = now();
  else
    if exists (select 1 from public.products where vendor_id = p_vendor_id) then
      raise exception 'Move this store''s products back to first-party or another house store before unmarking it.'
        using errcode = '23503';
    end if;
    delete from public.house_stores where vendor_id = p_vendor_id;
  end if;

  return jsonb_build_object('vendor_id', p_vendor_id, 'is_house', p_is_house);
end;
$$;

revoke all on function public.admin_set_house_store(uuid, boolean, text) from public;
grant execute on function public.admin_set_house_store(uuid, boolean, text) to authenticated;

-- --- Assign a product to first-party or a house store ---------------------
create or replace function public.admin_assign_product(
  p_product_id uuid,
  p_vendor_id uuid  -- NULL = back to first-party
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.products;
  v_target public.vendors;
begin
  if not public.is_admin() then
    raise exception 'Only the store operator can assign products.' using errcode = '42501';
  end if;

  select * into v_row from public.products where id = p_product_id for update;
  if not found then
    raise exception 'That product no longer exists.' using errcode = 'P0002';
  end if;

  if coalesce(v_row.is_ad, false) then
    raise exception 'External-link listings cannot be reassigned.' using errcode = '22023';
  end if;

  if v_row.vendor_id is not null
     and not exists (select 1 from public.house_stores where vendor_id = v_row.vendor_id) then
    raise exception 'That product belongs to an independent seller and cannot be reassigned.' using errcode = '42501';
  end if;

  if p_vendor_id is not null then
    select * into v_target from public.vendors where id = p_vendor_id;
    if not found then
      raise exception 'That store no longer exists.' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.house_stores where vendor_id = p_vendor_id) then
      raise exception 'Mark "%" as a house store first.', v_target.display_name using errcode = '42501';
    end if;
    if v_target.status <> 'approved' then
      raise exception '"%" is not an approved store.', v_target.display_name using errcode = '22023';
    end if;
  end if;

  if v_row.vendor_id is not distinct from p_vendor_id then
    return jsonb_build_object('id', p_product_id, 'title', v_row.title, 'vendor_id', p_vendor_id, 'changed', false);
  end if;

  update public.products
  set vendor_id = p_vendor_id,
      updated_at = now()
  where id = p_product_id;

  return jsonb_build_object('id', p_product_id, 'title', v_row.title, 'vendor_id', p_vendor_id, 'changed', true);
end;
$$;

revoke all on function public.admin_assign_product(uuid, uuid) from public;
grant execute on function public.admin_assign_product(uuid, uuid) to authenticated;
