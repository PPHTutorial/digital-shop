-- =============================================================================
-- Blog autopilot: auto-publish AI journal posts.
--
-- daily-content files each AI article as a DRAFT cms_documents row
-- (draft.ai_generated = true). With site_settings.blog_autopublish on (the
-- default), this BEFORE INSERT trigger publishes it on the spot: it copies the
-- draft into `published` and stamps published_at. The AFTER trigger
-- cms_documents_mirror_blog (20261212000000) then mirrors it into blog_posts,
-- and the hourly refresh workflow prerenders it, adds it to sitemap.xml and
-- submits it to Google + IndexNow (tools/index-urls.mjs).
--
-- Pacing (8 posts a day) lives in tools/blog-autopilot.mjs, which decides
-- when to call daily-content. Turn auto-publishing off to go back to manual
-- review:  update public.site_settings set blog_autopublish = false;
--
-- Trigger name starts with "aa_" so it runs before cms_documents_derive
-- (BEFORE triggers fire in name order), which derives `status` from
-- draft/published.
-- =============================================================================

alter table public.site_settings
  add column if not exists blog_autopublish boolean not null default true;

create or replace function public.cms_autopublish_ai_post()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_on boolean;
  v_clean text;
begin
  if new.type <> 'post'
     or new.published is not null
     or coalesce((new.draft ->> 'ai_generated')::boolean, false) is not true then
    return new;
  end if;

  select coalesce(blog_autopublish, true) into v_on from public.site_settings where id = 1;
  if v_on is false then
    return new;
  end if;

  -- daily-content appends a base36 timestamp (e.g. "-mj3k2x1a") to keep slugs
  -- unique. Drop it for a cleaner URL when the plain slug is still free.
  if new.slug ~ '-[a-z0-9]{7,9}$' and substring(new.slug from '-([a-z0-9]{7,9})$') ~ '[0-9]' then
    v_clean := regexp_replace(new.slug, '-[a-z0-9]{7,9}$', '');
    if v_clean <> ''
       and not exists (select 1 from public.blog_posts where slug = v_clean)
       and not exists (select 1 from public.cms_documents
                       where type = new.type and locale = new.locale and slug = v_clean) then
      new.slug := v_clean;
    end if;
  end if;

  new.published := new.draft;
  new.published_at := coalesce(new.published_at, now());
  return new;
end;
$$;

revoke all on function public.cms_autopublish_ai_post() from public;

drop trigger if exists cms_documents_aa_autopublish on public.cms_documents;
create trigger cms_documents_aa_autopublish
  before insert on public.cms_documents
  for each row execute function public.cms_autopublish_ai_post();
