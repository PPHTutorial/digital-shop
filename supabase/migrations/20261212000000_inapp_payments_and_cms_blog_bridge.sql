-- =============================================================================
-- In-app payments (Flutterwave V4 direct charges + NOWPayments direct payments)
-- and the CMS → public blog bridge.
--
-- 1. orders / ad_funding_payments learn what was actually CHARGED (amount +
--    currency can differ from the catalogue price when the buyer pays in a
--    local currency), which method was used, and the gateway's charge id.
--    Fulfilment compares the gateway's verified amount against these, never
--    against anything the browser sent.
--
-- 2. payment_events: an append-only, service-role-only ledger of every
--    webhook we accept. Gives idempotency (provider + event id) and an audit
--    trail for disputes.
--
-- 3. The admin CMS writes blog posts to cms_documents, but the storefront,
--    prerenderer, sitemap and search index all read blog_posts — so posts
--    written in the CMS never went live, and AI drafts written to blog_posts
--    never appeared in the CMS for review. A trigger now mirrors CMS posts into
--    blog_posts, and existing blog_posts are back-filled into the CMS.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Charge details
-- -----------------------------------------------------------------------------
alter table public.orders
  add column if not exists charge_amount numeric(14, 2),
  add column if not exists charge_currency text,
  add column if not exists payment_method text,
  add column if not exists provider_charge_id text,
  add column if not exists payment_attempt_count integer not null default 0,
  add column if not exists payment_details jsonb;

comment on column public.orders.charge_amount is 'Amount actually requested from the gateway, in charge_currency (may differ from amount/currency after FX).';
comment on column public.orders.payment_details is 'Non-sensitive instructions shown to the buyer (bank transfer account, crypto address). Never card data.';

create index if not exists orders_provider_charge_idx
  on public.orders (provider_charge_id) where provider_charge_id is not null;

alter table public.ad_funding_payments
  add column if not exists charge_amount numeric(14, 2),
  add column if not exists charge_currency text,
  add column if not exists payment_method text,
  add column if not exists provider_charge_id text,
  add column if not exists payment_details jsonb;

-- Every gateway attempt gets its own reference. If a buyer abandons a slow
-- mobile-money prompt and retries by card, a late success on the FIRST
-- reference must still find its order — so references live here, not only
-- in orders.provider_reference (which tracks the latest attempt).
create table if not exists public.payment_attempts (
  reference text primary key,
  kind text not null check (kind in ('order', 'funding')),
  target_id uuid not null,
  user_id uuid references auth.users(id) on delete set null,
  provider text not null check (provider in ('flutterwave', 'nowpayments')),
  method text,
  charge_id text,
  amount numeric(14, 2) not null,
  currency text not null,
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payment_attempts_target_idx on public.payment_attempts (kind, target_id, created_at desc);
create index if not exists payment_attempts_charge_idx on public.payment_attempts (charge_id) where charge_id is not null;

alter table public.payment_attempts enable row level security;

drop policy if exists "owners and admins read payment attempts" on public.payment_attempts;
create policy "owners and admins read payment attempts"
on public.payment_attempts for select to authenticated
using (user_id = auth.uid() or public.is_admin());

revoke all on public.payment_attempts from anon;
revoke insert, update, delete on public.payment_attempts from authenticated;

-- -----------------------------------------------------------------------------
-- 2. Webhook ledger
-- -----------------------------------------------------------------------------
create table if not exists public.payment_events (
  id bigserial primary key,
  provider text not null,
  event_id text not null,
  event_type text,
  reference text,
  payload jsonb not null default '{}'::jsonb,
  outcome text,
  received_at timestamptz not null default now(),
  unique (provider, event_id)
);

create index if not exists payment_events_reference_idx on public.payment_events (reference);

alter table public.payment_events enable row level security;

-- Admins may read the ledger; nobody writes it except the service role
-- (which bypasses RLS), so no insert/update/delete policy exists.
drop policy if exists "admins read payment events" on public.payment_events;
create policy "admins read payment events"
on public.payment_events for select to authenticated
using (public.is_admin());

revoke all on public.payment_events from anon;
revoke insert, update, delete on public.payment_events from authenticated;

-- -----------------------------------------------------------------------------
-- 3. CMS → blog_posts bridge
-- -----------------------------------------------------------------------------
alter table public.blog_posts
  add column if not exists cms_document_id uuid unique references public.cms_documents(id) on delete set null,
  add column if not exists tags text[] not null default '{}',
  add column if not exists seo_title text,
  add column if not exists seo_description text,
  add column if not exists ai_generated boolean not null default false;

create or replace function public.cms_mirror_post_to_blog()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc jsonb;
  v_slug text;
  v_tags text[];
begin
  if tg_op = 'DELETE' then
    if old.type = 'post' then
      update public.blog_posts set status = 'draft', cms_document_id = null
      where cms_document_id = old.id;
    end if;
    return old;
  end if;

  if new.type <> 'post' then
    return new;
  end if;

  v_slug := coalesce(nullif(trim(new.slug), ''),
                     trim(both '-' from regexp_replace(lower(new.title), '[^a-z0-9]+', '-', 'g')));

  -- Unpublished (or never published): take the public copy down, keep the row.
  if new.published is null then
    update public.blog_posts set status = 'draft', updated_at = now()
    where cms_document_id = new.id;
    return new;
  end if;

  v_doc := new.published;
  v_tags := coalesce(
    (select array_agg(btrim(t)) from unnest(string_to_array(coalesce(v_doc ->> 'tags', ''), ',')) t where btrim(t) <> ''),
    '{}'
  );

  insert into public.blog_posts as b
    (slug, title, excerpt, content, cover_url, source_url, status, published_at,
     cms_document_id, tags, seo_title, seo_description, ai_generated)
  values
    (v_slug, new.title, v_doc ->> 'excerpt', coalesce(v_doc ->> 'body', ''), nullif(v_doc ->> 'cover_url', ''),
     nullif(v_doc ->> 'source_url', ''), 'published', coalesce(new.published_at, now()),
     new.id, v_tags, nullif(v_doc ->> 'seo_title', ''), nullif(v_doc ->> 'seo_description', ''),
     coalesce((v_doc ->> 'ai_generated')::boolean, false))
  on conflict (slug) do update set
    title = excluded.title,
    excerpt = excluded.excerpt,
    content = excluded.content,
    cover_url = coalesce(excluded.cover_url, b.cover_url),
    source_url = coalesce(excluded.source_url, b.source_url),
    status = 'published',
    published_at = coalesce(b.published_at, excluded.published_at),
    cms_document_id = excluded.cms_document_id,
    tags = excluded.tags,
    seo_title = excluded.seo_title,
    seo_description = excluded.seo_description,
    ai_generated = excluded.ai_generated,
    updated_at = now();

  return new;
end;
$$;

revoke all on function public.cms_mirror_post_to_blog() from public;

drop trigger if exists cms_documents_mirror_blog on public.cms_documents;
create trigger cms_documents_mirror_blog
  after insert or update of published, title, slug or delete on public.cms_documents
  for each row execute function public.cms_mirror_post_to_blog();

-- Back-fill: every existing blog post becomes an editable, published CMS post.
insert into public.cms_documents (type, slug, title, locale, draft, published, published_at)
select 'post', b.slug, b.title, 'en',
       jsonb_build_object('excerpt', coalesce(b.excerpt, ''), 'body', b.content, 'cover_url', coalesce(b.cover_url, ''),
                          'source_url', coalesce(b.source_url, '')),
       case when b.status = 'published'
            then jsonb_build_object('excerpt', coalesce(b.excerpt, ''), 'body', b.content, 'cover_url', coalesce(b.cover_url, ''),
                                    'source_url', coalesce(b.source_url, ''))
       end,
       b.published_at
from public.blog_posts b
where b.cms_document_id is null
on conflict (type, locale, slug) where slug is not null do nothing;

update public.blog_posts b
set cms_document_id = d.id
from public.cms_documents d
where b.cms_document_id is null and d.type = 'post' and d.locale = 'en' and d.slug = b.slug;
