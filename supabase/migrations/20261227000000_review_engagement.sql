-- =============================================================================
-- Product reviews: pagination, likes, saves and threaded comments.
--
-- product_detail() returned every approved review of a product in one payload
-- (328 of them on the busiest listing) and the page rendered them all, with
-- nothing a reader could do beyond reading. This adds:
--
--   * product_reviews()        one page of reviews with their counts
--   * review_comment_threads() comments on a review, with replies to any depth
--   * likes on reviews and on comments, and saved reviews
--
-- Likes and saves are plain owner-only tables the browser writes to directly.
-- Who liked or saved what stays private; only totals are public, through the
-- functions here. Comments are written through functions, because posting has
-- to check the account and deleting must not take other people's replies along.
-- =============================================================================

create table if not exists public.review_likes (
  review_id uuid not null references public.reviews(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (review_id, user_id)
);
create index if not exists review_likes_user_idx on public.review_likes (user_id);

create table if not exists public.review_saves (
  review_id uuid not null references public.reviews(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (review_id, user_id)
);
create index if not exists review_saves_user_idx on public.review_saves (user_id, created_at desc);

create table if not exists public.review_comments (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.reviews(id) on delete cascade,
  parent_id uuid,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  -- Set when a comment that has replies is deleted: the text goes, the replies stay.
  deleted_at timestamptz,
  check (deleted_at is not null or char_length(btrim(body)) between 1 and 2000),
  unique (id, review_id),
  -- The pair guarantees a reply belongs to the same review as its parent.
  foreign key (parent_id, review_id) references public.review_comments (id, review_id) on delete cascade
);
create index if not exists review_comments_review_idx on public.review_comments (review_id, created_at);
create index if not exists review_comments_parent_idx on public.review_comments (parent_id, review_id);
create index if not exists review_comments_user_idx on public.review_comments (user_id, created_at desc);

create table if not exists public.review_comment_likes (
  comment_id uuid not null references public.review_comments(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index if not exists review_comment_likes_user_idx on public.review_comment_likes (user_id);

-- -----------------------------------------------------------------------------
-- Row-level security
-- -----------------------------------------------------------------------------

alter table public.review_likes enable row level security;
alter table public.review_saves enable row level security;
alter table public.review_comments enable row level security;
alter table public.review_comment_likes enable row level security;

-- Supabase's default privileges grant new tables to anon and authenticated.
revoke all on public.review_likes, public.review_saves, public.review_comments, public.review_comment_likes
  from anon, authenticated;
grant select, insert, delete on public.review_likes, public.review_saves, public.review_comment_likes
  to authenticated;

drop policy if exists "users read own review likes" on public.review_likes;
create policy "users read own review likes"
on public.review_likes for select to authenticated
using (user_id = auth.uid());

drop policy if exists "users like approved reviews" on public.review_likes;
create policy "users like approved reviews"
on public.review_likes for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.reviews r
    where r.id = review_id and r.status = 'approved'::public.review_status
  )
);

drop policy if exists "users remove own review likes" on public.review_likes;
create policy "users remove own review likes"
on public.review_likes for delete to authenticated
using (user_id = auth.uid());

drop policy if exists "users read own review saves" on public.review_saves;
create policy "users read own review saves"
on public.review_saves for select to authenticated
using (user_id = auth.uid());

drop policy if exists "users save approved reviews" on public.review_saves;
create policy "users save approved reviews"
on public.review_saves for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.reviews r
    where r.id = review_id and r.status = 'approved'::public.review_status
  )
);

drop policy if exists "users remove own review saves" on public.review_saves;
create policy "users remove own review saves"
on public.review_saves for delete to authenticated
using (user_id = auth.uid());

drop policy if exists "users read own comment likes" on public.review_comment_likes;
create policy "users read own comment likes"
on public.review_comment_likes for select to authenticated
using (user_id = auth.uid());

drop policy if exists "users like comments" on public.review_comment_likes;
create policy "users like comments"
on public.review_comment_likes for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists "users remove own comment likes" on public.review_comment_likes;
create policy "users remove own comment likes"
on public.review_comment_likes for delete to authenticated
using (user_id = auth.uid());

-- review_comments has no policies and no grants on purpose: it is only reached
-- through the functions below.

-- -----------------------------------------------------------------------------
-- One page of a product's reviews
-- -----------------------------------------------------------------------------

-- p_focus is a review id from a shared link: when it belongs to this product,
-- the page holding that review is returned instead of p_page.
create or replace function public.product_reviews(
  p_product_id uuid,
  p_page integer default 1,
  p_page_size integer default 10,
  p_sort text default 'newest',
  p_focus uuid default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with ranked as (
    select r.id, r.user_id, r.rating, r.title, r.body, r.created_at, l.like_count,
           row_number() over (order by
             case when p_sort = 'liked' then l.like_count end desc nulls last,
             case when p_sort = 'highest' then r.rating end desc nulls last,
             case when p_sort = 'lowest' then r.rating end asc nulls last,
             r.created_at desc, r.id
           ) as position
    from public.reviews r
    join public.products p on p.id = r.product_id and p.is_published
    cross join lateral (
      select count(*) as like_count from public.review_likes rl where rl.review_id = r.id
    ) l
    where r.product_id = p_product_id and r.status = 'approved'::public.review_status
  ),
  sizes as (
    select count(*) as total,
           least(greatest(coalesce(p_page_size, 10), 1), 50) as page_size
    from ranked
  ),
  paging as (
    select total, page_size,
           greatest(ceil(total::numeric / page_size)::int, 1) as page_count,
           coalesce(
             (select ceil(ranked.position::numeric / page_size)::int from ranked where ranked.id = p_focus),
             greatest(coalesce(p_page, 1), 1)
           ) as wanted
    from sizes
  ),
  current_page as (
    select total, page_size, page_count, least(wanted, page_count) as page from paging
  ),
  page_rows as (
    select ranked.position, ranked.id, ranked.rating, ranked.title, ranked.body, ranked.created_at, ranked.like_count,
           coalesce(pr.full_name, 'Verified Buyer') as reviewer_name,
           (select count(*) from public.review_comments c
             where c.review_id = ranked.id and c.deleted_at is null) as comment_count,
           exists (select 1 from public.review_likes v
             where v.review_id = ranked.id and v.user_id = auth.uid()) as viewer_liked,
           exists (select 1 from public.review_saves v
             where v.review_id = ranked.id and v.user_id = auth.uid()) as viewer_saved
    from ranked
    cross join current_page cp
    left join public.profiles pr on pr.id = ranked.user_id
    where ranked.position > (cp.page - 1) * cp.page_size
      and ranked.position <= cp.page * cp.page_size
  )
  select jsonb_build_object(
    'total', cp.total,
    'page', cp.page,
    'page_size', cp.page_size,
    'page_count', cp.page_count,
    'reviews', (select coalesce(jsonb_agg(to_jsonb(page_rows) - 'position' order by page_rows.position), '[]'::jsonb) from page_rows)
  )
  from current_page cp;
$$;

revoke all on function public.product_reviews(uuid, integer, integer, text, uuid) from public;
grant execute on function public.product_reviews(uuid, integer, integer, text, uuid) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Comments on one review
-- -----------------------------------------------------------------------------

-- The public shape of a comment. Internal: reached only through the functions
-- below, which decide which comments a caller may see.
create or replace function public.review_comment_json(p_comment public.review_comments)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_comment.id,
    'parent_id', p_comment.parent_id,
    'created_at', p_comment.created_at,
    'is_deleted', p_comment.deleted_at is not null,
    'body', case when p_comment.deleted_at is null then p_comment.body end,
    'author_name', case when p_comment.deleted_at is null then
      coalesce((select pr.full_name from public.profiles pr where pr.id = p_comment.user_id), 'Digistorify member') end,
    'is_seller', p_comment.deleted_at is null and exists (
      select 1 from public.reviews r
      join public.products p on p.id = r.product_id
      join public.vendors v on v.id = p.vendor_id
      where r.id = p_comment.review_id and v.user_id = p_comment.user_id),
    'can_delete', p_comment.deleted_at is null and coalesce(
      p_comment.user_id = auth.uid() or public.admin_has_permission('moderate_content'), false),
    'like_count', (select count(*) from public.review_comment_likes l where l.comment_id = p_comment.id),
    'viewer_liked', exists (
      select 1 from public.review_comment_likes l where l.comment_id = p_comment.id and l.user_id = auth.uid())
  );
$$;

revoke all on function public.review_comment_json(public.review_comments) from public, anon, authenticated;

-- Top-level comments are paged, oldest first; each one arrives with all of its
-- replies so a conversation is never cut in half.
create or replace function public.review_comment_threads(
  p_review_id uuid,
  p_offset integer default 0,
  p_limit integer default 10
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with recursive visible as (
    select r.id from public.reviews r
    join public.products p on p.id = r.product_id and p.is_published
    where r.id = p_review_id and r.status = 'approved'::public.review_status
  ),
  roots as (
    select c.id
    from public.review_comments c
    join visible on visible.id = c.review_id
    where c.parent_id is null
    order by c.created_at, c.id
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
  ),
  tree as (
    select id from roots
    union all
    select c.id from public.review_comments c join tree on tree.id = c.parent_id
  )
  select jsonb_build_object(
    'thread_count', (select count(*) from public.review_comments c
      join visible on visible.id = c.review_id where c.parent_id is null),
    'comments', (select coalesce(
      jsonb_agg(public.review_comment_json(c) order by c.created_at, c.id), '[]'::jsonb)
      from public.review_comments c join tree on tree.id = c.id)
  );
$$;

revoke all on function public.review_comment_threads(uuid, integer, integer) from public;
grant execute on function public.review_comment_threads(uuid, integer, integer) to anon, authenticated;

create or replace function public.add_review_comment(
  p_review_id uuid,
  p_body text,
  p_parent_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_comment public.review_comments;
begin
  if v_user is null then
    raise exception 'Sign in to comment.' using errcode = '42501';
  end if;
  perform public.assert_account_active();

  if char_length(v_body) not between 1 and 2000 then
    raise exception 'Comments must be between 1 and 2000 characters.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.reviews r
    join public.products p on p.id = r.product_id and p.is_published
    where r.id = p_review_id and r.status = 'approved'::public.review_status
  ) then
    raise exception 'That review is no longer available.' using errcode = '22023';
  end if;

  if p_parent_id is not null and not exists (
    select 1 from public.review_comments c
    where c.id = p_parent_id and c.review_id = p_review_id and c.deleted_at is null
  ) then
    raise exception 'That comment is no longer available.' using errcode = '22023';
  end if;

  -- Comments appear without waiting for approval, so slow down a flood.
  if (select count(*) from public.review_comments c
      where c.user_id = v_user and c.created_at > now() - interval '1 minute') >= 5 then
    raise exception 'You are commenting too quickly. Please wait a minute.' using errcode = '22023';
  end if;

  insert into public.review_comments (review_id, parent_id, user_id, body)
  values (p_review_id, p_parent_id, v_user, v_body)
  returning * into v_comment;

  return public.review_comment_json(v_comment);
end;
$$;

revoke all on function public.add_review_comment(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.add_review_comment(uuid, text, uuid) to authenticated;

-- A comment with replies is blanked and kept as a placeholder. One without is
-- removed, along with any placeholder above it that has nothing left to hold.
-- Returns which ids went and which one (if any) became a placeholder.
create or replace function public.delete_review_comment(p_comment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comment public.review_comments;
  v_removed uuid[] := '{}';
begin
  select * into v_comment from public.review_comments where id = p_comment_id for update;

  if v_comment.id is null or v_comment.deleted_at is not null then
    raise exception 'That comment is no longer available.' using errcode = '22023';
  end if;
  if not coalesce(v_comment.user_id = auth.uid() or public.admin_has_permission('moderate_content'), false) then
    raise exception 'You can only delete your own comments.' using errcode = '42501';
  end if;

  if exists (select 1 from public.review_comments c where c.parent_id = p_comment_id) then
    update public.review_comments set body = '', deleted_at = now() where id = p_comment_id;
    delete from public.review_comment_likes where comment_id = p_comment_id;
    return jsonb_build_object('removed', '[]'::jsonb, 'placeholder', p_comment_id);
  end if;

  loop
    delete from public.review_comments where id = v_comment.id;
    v_removed := v_removed || v_comment.id;

    select * into v_comment from public.review_comments c
    where c.id = v_comment.parent_id
      and c.deleted_at is not null
      and not exists (select 1 from public.review_comments k where k.parent_id = c.id)
    for update;
    exit when not found;
  end loop;

  return jsonb_build_object('removed', to_jsonb(v_removed), 'placeholder', null);
end;
$$;

revoke all on function public.delete_review_comment(uuid) from public, anon, authenticated;
grant execute on function public.delete_review_comment(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Saved reviews, for the account page
-- -----------------------------------------------------------------------------

create or replace function public.my_saved_reviews(
  p_offset integer default 0,
  p_limit integer default 10
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select s.created_at as saved_at, r.id, r.rating, r.title, r.body, r.created_at,
           coalesce(pr.full_name, 'Verified Buyer') as reviewer_name,
           p.slug as product_slug, p.title as product_title
    from public.review_saves s
    join public.reviews r on r.id = s.review_id and r.status = 'approved'::public.review_status
    join public.products p on p.id = r.product_id and p.is_published
    left join public.profiles pr on pr.id = r.user_id
    where s.user_id = auth.uid()
  ),
  page_rows as (
    select * from mine
    order by saved_at desc, id
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
  )
  select jsonb_build_object(
    'total', (select count(*) from mine),
    'reviews', (select coalesce(
      jsonb_agg(to_jsonb(page_rows) order by page_rows.saved_at desc, page_rows.id), '[]'::jsonb) from page_rows)
  );
$$;

revoke all on function public.my_saved_reviews(integer, integer) from public, anon, authenticated;
grant execute on function public.my_saved_reviews(integer, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- product_detail(): reviews become optional.
--
-- The page now asks for them separately, a page at a time, so it passes false.
-- The default stays true: scripts already cached in visitors' browsers call
-- this with the slug alone and still expect the full list. The old signature is
-- dropped because two overloads would make that one-argument call ambiguous.
-- Otherwise identical to 20260831120000.
-- -----------------------------------------------------------------------------

drop function if exists public.product_detail(text);

create or replace function public.product_detail(p_slug text, p_with_reviews boolean default true)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with prod as (
    select p.*,
      case when p.rating_count = 0 then null
           else round(p.rating_sum::numeric / p.rating_count, 2) end as rating_average
    from public.products p
    where p.slug = p_slug and p.is_published
    limit 1
  ),
  vend as (
    select v.display_name, v.slug as vendor_slug, v.logo_url
    from public.vendors v
    join prod on prod.vendor_id = v.id
  ),
  reviews_base as (
    select r.id, r.rating, r.title, r.body, r.created_at,
           coalesce(pr.full_name, 'Verified Buyer') as reviewer_name
    from public.reviews r
    join prod on prod.id = r.product_id
    left join public.profiles pr on pr.id = r.user_id
    where p_with_reviews and r.status = 'approved'::public.review_status
  ),
  breakdown as (
    select r.rating, count(*) as n
    from public.reviews r
    join prod on prod.id = r.product_id
    where r.status = 'approved'::public.review_status
    group by r.rating
  ),
  related as (
    select rp.id, rp.slug, rp.title, rp.short_description, rp.price, rp.original_price,
           rp.currency, rp.cover_url, rp.is_featured, rp.purchase_count, rp.rating_count,
           case when rp.rating_count = 0 then null
                else round(rp.rating_sum::numeric / rp.rating_count, 2) end as rating_average
    from public.products rp, prod
    where rp.is_published and rp.category = prod.category and rp.id <> prod.id
      and not rp.is_ad
    order by rp.purchase_count desc, rp.created_at desc
    limit 4
  )
  select jsonb_build_object(
    'product', (select to_jsonb(prod) from prod),
    'vendor', (select to_jsonb(vend) from vend),
    'reviews', (select coalesce(jsonb_agg(to_jsonb(reviews_base) order by reviews_base.created_at desc), '[]'::jsonb) from reviews_base),
    'rating_breakdown', (select coalesce(jsonb_object_agg(breakdown.rating, breakdown.n), '{}'::jsonb) from breakdown),
    'related', (select coalesce(jsonb_agg(to_jsonb(related)), '[]'::jsonb) from related)
  );
$$;

grant execute on function public.product_detail(text, boolean) to anon, authenticated;
