-- =============================================================================
-- Product requests: "ask for it, we'll make it".
--
-- A signed-in visitor asks for a product. An admin approves the request, and
-- then everyone can see it and vote. When the product is live, the admin links
-- it and everyone who voted gets a notification that opens it.
--
--   pending   waiting for an admin; only its author sees it
--   open      public, collecting votes
--   making    public, being made
--   live      made; product_id says which product it became
--   declined  closed; only its author sees it, with the reason
-- =============================================================================

create table if not exists public.product_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  title text not null check (length(title) between 6 and 90),
  details text not null default '' check (length(details) <= 600),
  status text not null default 'pending' check (status in ('pending', 'open', 'making', 'live', 'declined')),
  votes integer not null default 0 check (votes >= 0),
  product_id uuid references public.products(id) on delete set null,
  note text not null default '' check (length(note) <= 300),
  announced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists product_requests_board_idx on public.product_requests (status, votes desc, created_at desc);
create index if not exists product_requests_user_idx on public.product_requests (user_id, created_at desc);
create unique index if not exists product_requests_title_idx on public.product_requests (lower(title)) where status in ('pending', 'open', 'making');
select public.attach_touch_trigger('public.product_requests');

create table if not exists public.product_request_votes (
  request_id uuid not null references public.product_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (request_id, user_id)
);
create index if not exists product_request_votes_user_idx on public.product_request_votes (user_id);

alter table public.product_requests enable row level security;
alter table public.product_request_votes enable row level security;
revoke all on public.product_requests, public.product_request_votes from anon, authenticated;
grant all on public.product_requests, public.product_request_votes to service_role;

-- The count follows the votes, including votes lost when an account is deleted.
create or replace function public.product_request_count_votes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.product_requests set votes = votes + 1 where id = new.request_id;
  else
    update public.product_requests set votes = greatest(0, votes - 1) where id = old.request_id;
  end if;
  return null;
end;
$$;
revoke all on function public.product_request_count_votes() from public, anon, authenticated;

drop trigger if exists product_request_votes_count on public.product_request_votes;
create trigger product_request_votes_count
after insert or delete on public.product_request_votes
for each row execute function public.product_request_count_votes();

-- One request as the page shows it. Never says who asked. Internal.
create or replace function public.product_request_json(r public.product_requests)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id, 'title', r.title, 'details', r.details, 'status', r.status, 'votes', r.votes,
    'note', r.note, 'created_at', r.created_at,
    'mine', auth.uid() is not null and r.user_id = auth.uid(),
    'voted', exists (select 1 from public.product_request_votes v where v.request_id = r.id and v.user_id = auth.uid()),
    'product', (select jsonb_build_object('slug', p.slug, 'title', p.title, 'cover_url', p.cover_url)
      from public.products p where p.id = r.product_id and p.is_published));
$$;
revoke all on function public.product_request_json(public.product_requests) from public, anon, authenticated;

-- p_view: 'vote' (open and being made), 'ready' (made) or 'mine' (everything the caller asked for).
create or replace function public.product_request_board(
  p_view text default 'vote', p_search text default null, p_offset integer default 0, p_limit integer default 20)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with term as (select nullif(trim(left(coalesce(p_search, ''), 80)), '') as q),
  hits as (
    select r.*
    from public.product_requests r, term
    where case p_view
        when 'ready' then r.status = 'live' and exists (select 1 from public.products p where p.id = r.product_id and p.is_published)
        when 'mine' then auth.uid() is not null and r.user_id = auth.uid()
        else r.status in ('open', 'making') end
      and (term.q is null or position(lower(term.q) in lower(r.title || ' ' || r.details)) > 0 or similarity(r.title, term.q) > 0.25)
  ),
  shown as (
    select h.*, row_number() over (order by
      case when p_view in ('ready', 'mine') then extract(epoch from h.updated_at) else h.votes end desc, h.created_at desc, h.id) as place
    from hits h
  )
  select jsonb_build_object(
    'total', (select count(*) from shown),
    'items', (select coalesce(jsonb_agg(public.product_request_json(r) order by s.place), '[]'::jsonb)
      from shown s join public.product_requests r on r.id = s.id
      where s.place > greatest(coalesce(p_offset, 0), 0)
        and s.place <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 20), 1), 50)));
$$;
revoke all on function public.product_request_board(text, text, integer, integer) from public;
grant execute on function public.product_request_board(text, text, integer, integer) to anon, authenticated;

-- Votes on or takes the vote back. Returns the request as it now stands.
create or replace function public.vote_product_request(p_request_id uuid, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.product_requests;
begin
  if auth.uid() is null then
    raise exception 'Sign in to vote.' using errcode = '42501';
  end if;
  perform public.assert_account_active();
  select * into v_request from public.product_requests where id = p_request_id and status in ('open', 'making');
  if v_request.id is null then
    raise exception 'Voting on this request is closed.' using errcode = '22023';
  end if;
  if p_on then
    insert into public.product_request_votes (request_id, user_id) values (p_request_id, auth.uid()) on conflict do nothing;
  else
    delete from public.product_request_votes where request_id = p_request_id and user_id = auth.uid();
  end if;
  select * into v_request from public.product_requests where id = p_request_id;
  return public.product_request_json(v_request);
end;
$$;
revoke all on function public.vote_product_request(uuid, boolean) from public, anon, authenticated;
grant execute on function public.vote_product_request(uuid, boolean) to authenticated;

-- Asks for a product. The asker's own vote is counted. Asking for something
-- already on the board adds a vote to it instead of a second copy.
create or replace function public.ask_for_product(p_title text, p_details text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_title text := public.clean_line(p_title, 200);
  v_details text := left(trim(regexp_replace(coalesce(p_details, ''), '[\u0001-\u0009\u000b-\u001f\u007f]', '', 'g')), 600);
  v_request public.product_requests;
  v_result text := 'asked';
begin
  if v_user is null then
    raise exception 'Sign in to ask for a product.' using errcode = '42501';
  end if;
  perform public.assert_account_active();
  if length(v_title) < 6 then
    raise exception 'Say a little more about what you need.' using errcode = '22023';
  end if;
  if length(v_title) > 90 then
    raise exception 'Keep the title under 90 characters. The rest can go in the details.' using errcode = '22023';
  end if;

  select * into v_request from public.product_requests
  where lower(title) = lower(v_title) and status in ('pending', 'open', 'making');

  if v_request.id is null then
    perform pg_advisory_xact_lock(hashtext('ask_for_product:' || v_user::text)); -- two quick clicks cannot pass the limit
    if (select count(*) from public.product_requests where user_id = v_user and created_at > now() - interval '1 day') >= 5 then
      raise exception 'You have asked for five products today. Come back tomorrow, or vote for one already on the list.' using errcode = '22023';
    end if;
    begin
      insert into public.product_requests (user_id, title, details) values (v_user, v_title, v_details) returning * into v_request;
    exception when unique_violation then
      select * into v_request from public.product_requests where lower(title) = lower(v_title) and status in ('pending', 'open', 'making');
    end;
  end if;
  if v_request.user_id is distinct from v_user then v_result := 'voted'; end if;
  insert into public.product_request_votes (request_id, user_id) values (v_request.id, v_user) on conflict do nothing;

  select * into v_request from public.product_requests where id = v_request.id;
  -- Someone else's request that is still waiting for approval is not shown to this caller.
  return jsonb_build_object('result', v_result,
    'request', case when v_request.user_id = v_user or v_request.status <> 'pending' then public.product_request_json(v_request) end);
end;
$$;
revoke all on function public.ask_for_product(text, text) from public, anon, authenticated;
grant execute on function public.ask_for_product(text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Admin
-- -----------------------------------------------------------------------------

create or replace function public.admin_product_requests(p_status text default 'pending', p_offset integer default 0, p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(public.admin_has_permission('moderate_content'), false) then
    raise exception 'You do not have permission to manage product requests.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(c.status, c.n), '{}'::jsonb) from (select status, count(*) as n from public.product_requests group by status) c),
    'items', (select coalesce(jsonb_agg(public.product_request_json(r) || jsonb_build_object('asked_by', pr.full_name) order by s.place), '[]'::jsonb)
      from (select id, row_number() over (order by votes desc, created_at desc, id) as place from public.product_requests where status = p_status) s
      join public.product_requests r on r.id = s.id
      left join public.profiles pr on pr.id = r.user_id
      where s.place > greatest(coalesce(p_offset, 0), 0) and s.place <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 30), 1), 100)));
end;
$$;
revoke all on function public.admin_product_requests(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_product_requests(text, integer, integer) to authenticated;

-- Moves a request along and tells the people concerned: its author when it is
-- approved or declined, and everyone who voted, once, when the product is live.
create or replace function public.admin_set_product_request(
  p_request_id uuid, p_status text, p_product_slug text default null, p_note text default '', p_title text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.product_requests;
  v_new public.product_requests;
  v_product public.products;
  v_note text := public.clean_line(p_note, 300);
  v_told integer := 0;
begin
  if not coalesce(public.admin_has_permission('moderate_content'), false) then
    raise exception 'You do not have permission to manage product requests.' using errcode = '42501';
  end if;
  perform public.assert_account_active();
  if p_status is null or p_status not in ('pending', 'open', 'making', 'live', 'declined') then
    raise exception 'Unknown status.' using errcode = '22023';
  end if;

  select * into v_old from public.product_requests where id = p_request_id for update;
  if v_old.id is null then
    raise exception 'That request no longer exists.' using errcode = '22023';
  end if;

  if p_status = 'live' then
    select * into v_product from public.products where slug = lower(trim(coalesce(p_product_slug, ''))) and is_published and not is_ad;
    if v_product.id is null then
      raise exception 'Choose the published product this request became.' using errcode = '22023';
    end if;
  end if;

  update public.product_requests r
  set status = p_status, note = v_note,
      title = coalesce(nullif(public.clean_line(p_title, 90), ''), r.title),
      product_id = case when p_status = 'live' then v_product.id else null end,
      announced_at = case when p_status = 'live' then coalesce(r.announced_at, now()) else r.announced_at end
  where r.id = p_request_id
  returning * into v_new;

  if p_status = 'live' and v_old.announced_at is null then
    insert into public.notifications (title, body, audience, target_user_id, created_by, link)
    select 'It''s ready: ' || v_product.title,
           format('You voted for "%s". It is in the shop now.', v_new.title),
           'specific_user', v.user_id, auth.uid(), '/product/' || v_product.slug
    from public.product_request_votes v where v.request_id = v_new.id;
    get diagnostics v_told = row_count;
  elsif v_old.status = 'pending' and p_status in ('open', 'making', 'declined') and v_old.user_id is not null then
    insert into public.notifications (title, body, audience, target_user_id, created_by, link)
    values (
      case when p_status = 'declined' then 'About the product you asked for' else 'Your request is on the board' end,
      case when p_status = 'declined'
        then format('We will not be making "%s".%s', v_new.title, case when v_note <> '' then ' ' || v_note else '' end)
        else format('"%s" is open for votes. Share the page with people who want it too.', v_new.title) end,
      'specific_user', v_old.user_id, auth.uid(), '/requests');
    v_told := 1;
  end if;

  perform public.record_audit('product_request.' || p_status, 'product_request', p_request_id::text,
    format('Request "%s" set to %s', v_new.title, p_status));
  return public.product_request_json(v_new) || jsonb_build_object('told', v_told);
end;
$$;
revoke all on function public.admin_set_product_request(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_set_product_request(uuid, text, text, text, text) to authenticated;
