-- =============================================================================
-- 1. Review approval. Buyers' reviews arrive as 'pending' and nothing in the
--    admin could approve them.
-- 2. A notification inbox. notifications could be sent but no page showed them;
--    they also gain an optional link.
-- 3. Product updates: a seller or admin publishes what changed, everyone who
--    bought the product is notified and emailed, and only they can read it.
--
-- Buyers need nothing to receive a new file: download-book always serves the
-- product's current file_path. An update is the announcement that goes with it.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Review approval
-- -----------------------------------------------------------------------------

create or replace function public.review_moderation_queue(
  p_status public.review_status default 'pending',
  p_offset integer default 0,
  p_limit integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(public.admin_has_permission('moderate_content'), false) then
    raise exception 'You do not have permission to moderate reviews.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'pending', (select count(*) from public.reviews where status = 'pending'),
    'total', (select count(*) from public.reviews where status = p_status),
    'reviews', (
      select coalesce(jsonb_agg(to_jsonb(q) order by q.position), '[]'::jsonb) from (
        select r.id, r.rating, r.title, r.body, r.status, r.created_at,
               coalesce(pr.full_name, 'Verified Buyer') as reviewer_name,
               p.title as product_title, p.slug as product_slug,
               -- Oldest first while waiting, newest first once decided.
               row_number() over (order by
                 case when p_status = 'pending' then r.created_at end asc,
                 coalesce(r.moderated_at, r.created_at) desc, r.id) as position
        from public.reviews r
        join public.products p on p.id = r.product_id
        left join public.profiles pr on pr.id = r.user_id
        where r.status = p_status
        order by position
        offset greatest(coalesce(p_offset, 0), 0)
        limit least(greatest(coalesce(p_limit, 20), 1), 100)
      ) q
    )
  );
end;
$$;

revoke all on function public.review_moderation_queue(public.review_status, integer, integer) from public, anon, authenticated;
grant execute on function public.review_moderation_queue(public.review_status, integer, integer) to authenticated;

create or replace function public.moderate_review(p_review_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status public.review_status := case when p_approve then 'approved' else 'rejected' end;
begin
  if not coalesce(public.admin_has_permission('moderate_content'), false) then
    raise exception 'You do not have permission to moderate reviews.' using errcode = '42501';
  end if;
  perform public.assert_account_active();

  update public.reviews
  set status = v_status, moderated_by = auth.uid(), moderated_at = now()
  where id = p_review_id;
  if not found then
    raise exception 'That review no longer exists.' using errcode = '22023';
  end if;

  perform public.record_audit('review.' || v_status, 'review', p_review_id::text, format('Review %s', v_status));
  return jsonb_build_object('id', p_review_id, 'status', v_status);
end;
$$;

revoke all on function public.moderate_review(uuid, boolean) from public, anon, authenticated;
grant execute on function public.moderate_review(uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Notification inbox
-- -----------------------------------------------------------------------------

-- Same-site paths only, so a notification can never send someone off the site.
alter table public.notifications add column if not exists link text
  check (link is null or link ~ '^/([^/\\]|$)');

-- What the caller should see: messages to them or to a group they belong to,
-- sent since they joined. The table's own policy is not enough here, because it
-- lets admins read every message sent to anyone. Internal.
create or replace function public.notifications_for_me()
returns setof public.notifications
language sql
stable
security definer
set search_path = public
as $$
  select n.*
  from public.notifications n
  join auth.users u on u.id = auth.uid()
  left join public.profiles pr on pr.id = u.id
  where (n.audience = 'specific_user' and n.target_user_id = u.id)
     or (n.created_at >= u.created_at and (
          n.audience = 'all'
          or (n.audience = 'admins' and pr.role = 'admin'::public.app_role)
          or (n.audience = 'customers' and pr.role = 'customer'::public.app_role)
          or (n.audience = 'vendors' and exists (select 1 from public.current_vendor_ids()))
        ));
$$;

revoke all on function public.notifications_for_me() from public, anon, authenticated;

create or replace function public.my_notifications(p_offset integer default 0, p_limit integer default 15)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select n.id, n.title, n.body, n.link, n.created_at,
           exists (select 1 from public.notification_reads r
             where r.notification_id = n.id and r.user_id = auth.uid()) as is_read
    from public.notifications_for_me() n
  ),
  page_rows as (
    select * from mine
    order by created_at desc, id
    offset greatest(coalesce(p_offset, 0), 0)
    limit least(greatest(coalesce(p_limit, 15), 1), 50)
  )
  select jsonb_build_object(
    'total', (select count(*) from mine),
    'unread', (select count(*) from mine where not is_read),
    'items', (select coalesce(
      jsonb_agg(to_jsonb(page_rows) order by page_rows.created_at desc, page_rows.id), '[]'::jsonb) from page_rows)
  );
$$;

revoke all on function public.my_notifications(integer, integer) from public, anon, authenticated;
grant execute on function public.my_notifications(integer, integer) to authenticated;

-- For the header, which asks on every page.
create or replace function public.my_unread_notifications()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.notifications_for_me() n
  where not exists (select 1 from public.notification_reads r
    where r.notification_id = n.id and r.user_id = auth.uid());
$$;

revoke all on function public.my_unread_notifications() from public, anon, authenticated;
grant execute on function public.my_unread_notifications() to authenticated;

create or replace function public.notifications_mark_all_read()
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notification_reads (notification_id, user_id)
  select n.id, auth.uid() from public.notifications_for_me() n
  on conflict (notification_id, user_id) do nothing;
$$;

revoke all on function public.notifications_mark_all_read() from public, anon, authenticated;
grant execute on function public.notifications_mark_all_read() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Product updates
-- -----------------------------------------------------------------------------

create table if not exists public.product_updates (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  version text check (version is null or char_length(version) between 1 and 20),
  title text not null check (char_length(btrim(title)) between 3 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists product_updates_product_idx on public.product_updates (product_id, created_at desc);

-- One row per buyer to email. The product-update-emails function works through
-- it, so a crash, a rate limit or a missing email key loses nothing.
create table if not exists public.product_update_emails (
  update_id uuid not null references public.product_updates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  attempts smallint not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_id text,
  last_error text,
  created_at timestamptz not null default now(),
  primary key (update_id, user_id)
);
create index if not exists product_update_emails_queue_idx on public.product_update_emails (created_at) where status = 'queued';

-- Reached only through the functions below, so no policies and no grants.
alter table public.product_updates enable row level security;
alter table public.product_update_emails enable row level security;
revoke all on public.product_updates, public.product_update_emails from anon, authenticated;

-- Everyone holding a paid order for the product. A refund changes the order's
-- status, which ends access. Internal.
create or replace function public.product_buyer_ids(p_product_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select o.user_id from public.order_items oi
  join public.orders o on o.id = oi.order_id
  where oi.product_id = p_product_id and o.status = 'paid'::public.order_status and o.user_id is not null
  union
  select o.user_id from public.orders o
  where o.product_id = p_product_id and o.status = 'paid'::public.order_status and o.user_id is not null;
$$;

revoke all on function public.product_buyer_ids(uuid) from public, anon, authenticated;

-- The same people who may edit the product: admins, and its approved seller. Internal.
create or replace function public.can_publish_product_update(p_product_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.is_admin(), false) or exists (
    select 1 from public.products p
    where p.id = p_product_id and p.vendor_id = public.current_vendor_id() and public.is_approved_vendor()
  );
$$;

revoke all on function public.can_publish_product_update(uuid) from public, anon, authenticated;

-- How many people an update would reach, shown before it is sent.
create or replace function public.product_update_audience(p_product_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.can_publish_product_update(p_product_id) then
    raise exception 'You can only publish updates for your own products.' using errcode = '42501';
  end if;
  return (select count(*) from public.product_buyer_ids(p_product_id));
end;
$$;

revoke all on function public.product_update_audience(uuid) from public, anon, authenticated;
grant execute on function public.product_update_audience(uuid) to authenticated;

create or replace function public.publish_product_update(
  p_product_id uuid,
  p_title text,
  p_body text,
  p_version text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product public.products;
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_version text := nullif(btrim(coalesce(p_version, '')), '');
  v_id uuid;
  v_buyers integer;
begin
  perform public.assert_account_active();
  if not public.can_publish_product_update(p_product_id) then
    raise exception 'You can only publish updates for your own products.' using errcode = '42501';
  end if;

  -- Locked so two clicks at once cannot both pass the daily limit.
  select * into v_product from public.products where id = p_product_id for update;
  if v_product.id is null or not v_product.is_published or v_product.is_ad then
    raise exception 'Only a published, downloadable product can have updates.' using errcode = '22023';
  end if;
  if char_length(v_title) not between 3 and 120 then
    raise exception 'Give the update a title of 3 to 120 characters.' using errcode = '22023';
  end if;
  if char_length(v_body) not between 1 and 5000 then
    raise exception 'Say what changed, in up to 5000 characters.' using errcode = '22023';
  end if;
  if char_length(v_version) > 20 then
    raise exception 'Keep the version to 20 characters.' using errcode = '22023';
  end if;
  -- Every update reaches every buyer's inbox.
  if (select count(*) from public.product_updates u
      where u.product_id = p_product_id and u.created_at > now() - interval '24 hours') >= 3 then
    raise exception 'This product already had 3 updates in the last 24 hours. Try again tomorrow.' using errcode = '22023';
  end if;

  insert into public.product_updates (product_id, version, title, body, created_by)
  values (p_product_id, v_version, v_title, v_body, auth.uid())
  returning id into v_id;

  insert into public.notifications (title, body, audience, target_user_id, created_by, link)
  select 'Update: ' || v_product.title,
         v_title || case when v_version is null then '' else ' (version ' || v_version || ')' end,
         'specific_user', b, auth.uid(),
         '/product/' || coalesce(v_product.slug, v_product.id::text) || '?tab=updates'
  from public.product_buyer_ids(p_product_id) b;
  get diagnostics v_buyers = row_count;

  -- Reserved domains (RFC 2606) can never receive mail; sending to them only
  -- produces bounces, which hurt delivery to everyone else.
  insert into public.product_update_emails (update_id, user_id)
  select v_id, u.id
  from public.product_buyer_ids(p_product_id) b
  join auth.users u on u.id = b
  left join public.profiles pr on pr.id = u.id
  where coalesce(pr.notify_product_news, true)
    and coalesce(pr.account_status, 'active') = 'active'
    and coalesce(u.email, '') ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    and u.email !~* '[@.](example\.(com|net|org)|test|example|invalid|localhost)$';

  perform public.record_audit('product.update_published', 'product', p_product_id::text,
    format('Published "%s" to %s buyers', v_title, v_buyers));
  return jsonb_build_object('id', v_id, 'buyers', v_buyers);
end;
$$;

revoke all on function public.publish_product_update(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.publish_product_update(uuid, text, text, text) to authenticated;

-- The Updates tab. access is 'buyer', 'manager' (the seller or an admin checking
-- what they published) or null, in which case nothing else is returned.
create or replace function public.my_product_updates(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_order uuid;
  v_access text;
begin
  select o.id into v_order
  from public.orders o
  where o.user_id = auth.uid() and o.status = 'paid'::public.order_status
    and (o.product_id = p_product_id or exists (
      select 1 from public.order_items oi where oi.order_id = o.id and oi.product_id = p_product_id))
  order by o.created_at desc
  limit 1;

  v_access := case when v_order is not null then 'buyer'
                   when public.can_publish_product_update(p_product_id) then 'manager' end;
  if v_access is null then
    return jsonb_build_object('access', null);
  end if;

  return jsonb_build_object(
    'access', v_access,
    'order_id', v_order,
    'updates', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', u.id, 'version', u.version, 'title', u.title, 'body', u.body, 'created_at', u.created_at
      ) order by u.created_at desc), '[]'::jsonb)
      from public.product_updates u where u.product_id = p_product_id
    )
  );
end;
$$;

revoke all on function public.my_product_updates(uuid) from public, anon, authenticated;
grant execute on function public.my_product_updates(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- The email queue (service role only)
-- -----------------------------------------------------------------------------

-- Hands out up to 100 emails and marks them taken for 15 minutes, so two runs
-- never send the same one. Anything older than a week is stale news and skipped.
create or replace function public.claim_product_update_emails(p_limit integer default 100, p_update_id uuid default null)
returns jsonb
language sql
security definer
set search_path = public
as $$
  with due as (
    select e.update_id, e.user_id
    from public.product_update_emails e
    left join public.profiles pr on pr.id = e.user_id
    where e.status = 'queued'
      and (e.claimed_at is null or e.claimed_at < now() - interval '15 minutes')
      and e.created_at > now() - interval '7 days'
      and (p_update_id is null or e.update_id = p_update_id)
      and coalesce(pr.notify_product_news, true)
    order by e.created_at, e.update_id, e.user_id
    limit least(greatest(coalesce(p_limit, 100), 1), 100)
    for update of e skip locked
  ),
  claimed as (
    update public.product_update_emails e
    set claimed_at = now(), attempts = e.attempts + 1
    from due
    where e.update_id = due.update_id and e.user_id = due.user_id
    returning e.update_id, e.user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'update_id', c.update_id, 'user_id', c.user_id, 'email', u.email, 'name', pr.full_name,
    'product_title', p.title, 'product_slug', coalesce(p.slug, p.id::text),
    'version', pu.version, 'title', pu.title, 'body', pu.body
  ) order by c.update_id, c.user_id), '[]'::jsonb)
  from claimed c
  join public.product_updates pu on pu.id = c.update_id
  join public.products p on p.id = pu.product_id
  join auth.users u on u.id = c.user_id
  left join public.profiles pr on pr.id = c.user_id;
$$;

revoke all on function public.claim_product_update_emails(integer, uuid) from public, anon, authenticated;
grant execute on function public.claim_product_update_emails(integer, uuid) to service_role;

-- p_results: [{update_id, user_id, id?, error?, busy?}]. "busy" means the mail
-- service was unavailable or over its limit: it goes back in the queue without
-- using up one of its four attempts.
create or replace function public.finish_product_update_emails(p_results jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  update public.product_update_emails e
  set status = case when r.error is null then 'sent'
                    when not coalesce(r.busy, false) and e.attempts >= 4 then 'failed'
                    else 'queued' end,
      attempts = e.attempts - case when r.error is not null and coalesce(r.busy, false) then 1 else 0 end,
      sent_at = case when r.error is null then now() end,
      provider_id = r.id,
      last_error = left(r.error, 300)
  from jsonb_to_recordset(p_results) as r(update_id uuid, user_id uuid, id text, error text, busy boolean)
  where e.update_id = r.update_id and e.user_id = r.user_id;
$$;

revoke all on function public.finish_product_update_emails(jsonb) from public, anon, authenticated;
grant execute on function public.finish_product_update_emails(jsonb) to service_role;

-- The unsubscribe link in these emails turns off this kind only.
create or replace function public.email_unsubscribe_product_updates(p_user_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles set notify_product_news = false where id = p_user_id;
$$;

revoke all on function public.email_unsubscribe_product_updates(uuid) from public, anon, authenticated;
grant execute on function public.email_unsubscribe_product_updates(uuid) to service_role;
