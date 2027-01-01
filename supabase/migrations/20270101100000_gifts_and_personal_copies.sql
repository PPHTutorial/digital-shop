-- =============================================================================
-- Gifts and personal copies. Everything here is digital: a gift is a private
-- link, and a personal copy is the same file with the buyer's words on its
-- cover. There are no addresses, dates or shipping anywhere.
--
--   order_gifts            one row per order bought as a gift
--   order_personal_copies  the words for one product of one order
--
-- Nobody reads or writes these tables directly. Buyers go through the functions
-- below; the gift page goes through the `gift` Edge Function, which is the only
-- caller of open_gift().
-- =============================================================================

create table if not exists public.order_gifts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- 244 random bits. Whoever holds the link can open the gift, so it is never guessable.
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  to_name text not null check (length(trim(to_name)) between 1 and 60),
  from_name text not null check (length(trim(from_name)) between 1 and 60),
  message text not null default '' check (length(message) <= 500),
  recipient_email text check (recipient_email is null
    or (length(recipient_email) <= 254 and recipient_email ~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$')),
  email_count smallint not null default 0,
  emailed_at timestamptz,
  first_opened_at timestamptz,
  download_count integer not null default 0,
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists order_gifts_user_idx on public.order_gifts (user_id, created_at desc);
create index if not exists order_gifts_claimed_idx on public.order_gifts (claimed_by) where claimed_by is not null;
select public.attach_touch_trigger('public.order_gifts');

create table if not exists public.order_personal_copies (
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  fields jsonb not null check (jsonb_typeof(fields) = 'object' and pg_column_size(fields) < 2000),
  changes smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (order_id, product_id)
);
select public.attach_touch_trigger('public.order_personal_copies');

alter table public.order_gifts enable row level security;
alter table public.order_personal_copies enable row level security;
revoke all on public.order_gifts, public.order_personal_copies from anon, authenticated;
grant all on public.order_gifts, public.order_personal_copies to service_role;

-- One line of text: no control characters, single spaces, cut to length.
create or replace function public.clean_line(p_text text, p_max integer)
returns text
language sql
immutable
set search_path = public
as $$
  select left(trim(regexp_replace(regexp_replace(coalesce(p_text, ''), '[[:cntrl:]]', ' ', 'g'), '\s+', ' ', 'g')), p_max);
$$;
revoke all on function public.clean_line(text, integer) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Gifts
-- -----------------------------------------------------------------------------

-- Marks the caller's own order as a gift. Only before it is paid: afterwards the
-- buyer may already have the files. The names, message and email can be corrected
-- until the gift is opened.
create or replace function public.set_order_gift(p_order_id uuid, p_gift jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_status public.order_status;
  v_gift public.order_gifts;
  v_to text := public.clean_line(p_gift ->> 'to_name', 60);
  v_from text := public.clean_line(p_gift ->> 'from_name', 60);
  v_email text := nullif(lower(public.clean_line(p_gift ->> 'recipient_email', 255)), '');
  v_message text := left(trim(regexp_replace(coalesce(p_gift ->> 'message', ''), '[\u0001-\u0009\u000b-\u001f\u007f]', '', 'g')), 500);
begin
  if v_user is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  perform public.assert_account_active();

  select o.status into v_status from public.orders o where o.id = p_order_id and o.user_id = v_user for update;
  if not found then
    raise exception 'Order not found.' using errcode = '22023';
  end if;
  if v_to = '' or v_from = '' then
    raise exception 'Add both names, so the gift says who it is for and who it is from.' using errcode = '22023';
  end if;
  if v_email is not null and v_email !~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$' then
    raise exception 'That email address does not look right.' using errcode = '22023';
  end if;

  select * into v_gift from public.order_gifts g where g.order_id = p_order_id for update;
  if v_gift.id is null then
    if v_status not in ('pending', 'failed') then
      raise exception 'A paid order can no longer be turned into a gift.' using errcode = '22023';
    end if;
    insert into public.order_gifts (order_id, user_id, to_name, from_name, message, recipient_email)
    values (p_order_id, v_user, v_to, v_from, v_message, v_email)
    returning * into v_gift;
  else
    if v_gift.first_opened_at is not null then
      raise exception 'This gift has been opened, so it can no longer be changed.' using errcode = '22023';
    end if;
    update public.order_gifts g
    set to_name = v_to, from_name = v_from, message = v_message, recipient_email = v_email
    where g.id = v_gift.id
    returning * into v_gift;
  end if;

  return jsonb_build_object('to_name', v_gift.to_name, 'from_name', v_gift.from_name,
    'message', v_gift.message, 'recipient_email', v_gift.recipient_email);
end;
$$;

revoke all on function public.set_order_gift(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_order_gift(uuid, jsonb) to authenticated;

-- What the order page needs beyond the files: the gift (with its link, once
-- paid) and the words for each personal copy.
create or replace function public.order_extras(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'gift', (select jsonb_build_object(
        'token', case when o.status = 'paid' then g.token end,
        'to_name', g.to_name, 'from_name', g.from_name, 'message', g.message,
        'recipient_email', g.recipient_email, 'emailed_at', g.emailed_at, 'email_count', g.email_count,
        'opened_at', g.first_opened_at, 'claimed', g.claimed_by is not null)
      from public.order_gifts g where g.order_id = o.id),
    'personal', (select coalesce(jsonb_object_agg(c.product_id, jsonb_build_object(
        'fields', c.fields, 'changes_left', greatest(0, 5 - c.changes))), '{}'::jsonb)
      from public.order_personal_copies c where c.order_id = o.id)
  )
  from public.orders o
  where o.id = p_order_id and o.user_id = auth.uid();
$$;

revoke all on function public.order_extras(uuid) from public, anon, authenticated;
grant execute on function public.order_extras(uuid) to authenticated;

-- Gifts the caller sent or keeps, newest first. Paid orders only.
create or replace function public.my_gifts()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select g.*, o.paid_at, o.id as oid, (g.claimed_by = auth.uid()) as received,
      (select coalesce(jsonb_agg(oi.title_snapshot order by oi.created_at, oi.title_snapshot), '[]'::jsonb)
        from public.order_items oi where oi.order_id = o.id) as titles
    from public.order_gifts g
    join public.orders o on o.id = g.order_id and o.status = 'paid'
    where g.user_id = auth.uid() or g.claimed_by = auth.uid()
  )
  select jsonb_build_object(
    'sent', (select coalesce(jsonb_agg(jsonb_build_object(
        'order_id', m.oid, 'token', m.token, 'to_name', m.to_name, 'titles', m.titles, 'paid_at', m.paid_at,
        'emailed_at', m.emailed_at, 'opened_at', m.first_opened_at) order by m.paid_at desc), '[]'::jsonb)
      from mine m where m.user_id = auth.uid()),
    'received', (select coalesce(jsonb_agg(jsonb_build_object(
        'token', m.token, 'from_name', m.from_name, 'titles', m.titles, 'claimed_at', m.claimed_at) order by m.claimed_at desc), '[]'::jsonb)
      from mine m where m.received)
  );
$$;

revoke all on function public.my_gifts() from public, anon, authenticated;
grant execute on function public.my_gifts() to authenticated;

-- "Save to my account": the first person to do this keeps the gift.
create or replace function public.claim_gift(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_gift public.order_gifts;
begin
  if v_user is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  perform public.assert_account_active();

  select g.* into v_gift
  from public.order_gifts g join public.orders o on o.id = g.order_id and o.status = 'paid'
  where g.token = p_token
  for update of g;

  if v_gift.id is null then
    raise exception 'This gift link does not work.' using errcode = '22023';
  end if;
  if v_gift.user_id = v_user then
    raise exception 'You sent this gift, so it stays for %.', v_gift.to_name using errcode = '22023';
  end if;
  if v_gift.claimed_by is not null and v_gift.claimed_by <> v_user then
    raise exception 'This gift is already saved to another account.' using errcode = '22023';
  end if;

  update public.order_gifts set claimed_by = v_user, claimed_at = coalesce(claimed_at, now()),
    first_opened_at = coalesce(first_opened_at, now())
  where id = v_gift.id;
  return jsonb_build_object('claimed', true);
end;
$$;

revoke all on function public.claim_gift(text) from public, anon, authenticated;
grant execute on function public.claim_gift(text) to authenticated;

-- For the gift page, through the `gift` Edge Function only: it returns file
-- paths. p_viewer is the signed-in visitor, if any, so that the giver checking
-- the link does not count as the gift being opened.
create or replace function public.open_gift(p_token text, p_viewer uuid default null, p_download boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gift public.order_gifts;
  v_status public.order_status;
  v_limit constant integer := 30; -- enough for phones, printers and mistakes; stops a link being posted in public
begin
  select g.* into v_gift from public.order_gifts g where g.token = p_token for update;
  if v_gift.id is null then
    return jsonb_build_object('state', 'missing');
  end if;
  select o.status into v_status from public.orders o where o.id = v_gift.order_id;
  if v_status <> 'paid' then
    return jsonb_build_object('state', case when v_status = 'refunded' then 'refunded' else 'missing' end);
  end if;
  if p_download and v_gift.download_count >= v_limit then
    return jsonb_build_object('state', 'limit');
  end if;

  update public.order_gifts g
  set first_opened_at = case when p_viewer is distinct from v_gift.user_id then coalesce(g.first_opened_at, now()) else g.first_opened_at end,
      download_count = g.download_count + case when p_download then 1 else 0 end
  where g.id = v_gift.id;

  return jsonb_build_object(
    'state', 'ready', 'to_name', v_gift.to_name, 'from_name', v_gift.from_name, 'message', v_gift.message,
    'claimed', v_gift.claimed_by is not null,
    'mine', p_viewer is not null and v_gift.claimed_by = p_viewer,
    'is_giver', p_viewer is not null and v_gift.user_id = p_viewer,
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'product_id', p.id, 'slug', p.slug, 'title', oi.title_snapshot, 'cover_url', p.cover_url,
        'file_path', p.file_path, 'personal', c.fields) order by oi.created_at, oi.title_snapshot), '[]'::jsonb)
      from public.order_items oi
      join public.products p on p.id = oi.product_id
      left join public.order_personal_copies c on c.order_id = oi.order_id and c.product_id = oi.product_id
      where oi.order_id = v_gift.order_id)
  );
end;
$$;

revoke all on function public.open_gift(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.open_gift(text, uuid, boolean) to service_role;

-- -----------------------------------------------------------------------------
-- Personal copies
-- -----------------------------------------------------------------------------

-- Saves the words for one product of the caller's own order. Free to change
-- before paying; afterwards five corrections, which is plenty for a typo and
-- too few to run off a copy for everyone in the street.
create or replace function public.set_personal_copy(p_order_id uuid, p_product_id uuid, p_fields jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_status public.order_status;
  v_fields jsonb;
  v_row public.order_personal_copies;
begin
  if v_user is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  perform public.assert_account_active();

  select o.status into v_status from public.orders o where o.id = p_order_id and o.user_id = v_user for update;
  if not found or not exists (select 1 from public.order_items oi where oi.order_id = p_order_id and oi.product_id = p_product_id) then
    raise exception 'That product is not in this order.' using errcode = '22023';
  end if;
  if v_status not in ('pending', 'failed', 'paid') then
    raise exception 'This order is closed.' using errcode = '22023';
  end if;

  if jsonb_typeof(p_fields) is distinct from 'object' then
    raise exception 'Nothing to save.' using errcode = '22023';
  end if;
  select jsonb_object_agg(f.key, public.clean_line(f.value, 40)) into v_fields
  from jsonb_each_text(p_fields) f
  where f.key in ('name', 'line', 'ink') and public.clean_line(f.value, 40) <> '';
  if v_fields ->> 'name' is null then
    raise exception 'Add a name first.' using errcode = '22023';
  end if;

  select * into v_row from public.order_personal_copies c where c.order_id = p_order_id and c.product_id = p_product_id for update;
  if v_row.order_id is null then
    insert into public.order_personal_copies (order_id, product_id, fields)
    values (p_order_id, p_product_id, v_fields) returning * into v_row;
  elsif v_row.fields is distinct from v_fields then
    if v_status = 'paid' and v_row.changes >= 5 then
      raise exception 'This copy has been changed five times, which is the limit. Contact support if something is still wrong.' using errcode = '22023';
    end if;
    update public.order_personal_copies c
    set fields = v_fields, changes = c.changes + case when v_status = 'paid' then 1 else 0 end
    where c.order_id = p_order_id and c.product_id = p_product_id
    returning * into v_row;
  end if;

  return jsonb_build_object('fields', v_row.fields, 'changes_left', greatest(0, 5 - v_row.changes));
end;
$$;

revoke all on function public.set_personal_copy(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_personal_copy(uuid, uuid, jsonb) to authenticated;
