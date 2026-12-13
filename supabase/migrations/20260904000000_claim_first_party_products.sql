-- =============================================================================
-- Claim first-party products into a vendor storefront
--
-- The store operator seeds and lists first-party stock (products.vendor_id IS
-- NULL). Once they also run their own seller storefront they may want a given
-- first-party product to live under it — counted among that store's listings,
-- and with every paid order from the claim onward feeding that vendor's
-- earnings ledger through the existing book_vendor_earnings() trigger.
--
-- The "vendors update own products" policy only lets a vendor touch rows that
-- ALREADY carry their vendor_id, so a NULL -> mine transition can never go
-- through a plain client update. This SECURITY DEFINER RPC is the one
-- sanctioned path, and it is restricted to the store operator (is_admin()).
-- Earnings already booked against past first-party sales are untouched.
-- =============================================================================

create or replace function public.claim_first_party_product(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor uuid := public.current_vendor_id();
  v_row public.products;
begin
  if not public.is_admin() then
    raise exception 'Only the store operator can claim first-party products.'
      using errcode = '42501';
  end if;

  if v_vendor is null then
    raise exception 'Create your seller storefront before claiming products.'
      using errcode = '42501';
  end if;

  select * into v_row
  from public.products
  where id = p_product_id
  for update;

  if not found then
    raise exception 'That product no longer exists.' using errcode = 'P0002';
  end if;

  if v_row.vendor_id is not null then
    raise exception 'That product already belongs to a store.' using errcode = '23505';
  end if;

  if coalesce(v_row.is_ad, false) then
    raise exception 'External-link listings cannot be claimed.' using errcode = '22023';
  end if;

  update public.products
  set vendor_id = v_vendor,
      updated_at = now()
  where id = p_product_id;

  return jsonb_build_object(
    'id', p_product_id,
    'vendor_id', v_vendor,
    'title', v_row.title
  );
end;
$$;

revoke all on function public.claim_first_party_product(uuid) from public;
grant execute on function public.claim_first_party_product(uuid) to authenticated;
