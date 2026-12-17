# Blog autopilot and search indexing

Digistorify publishes AI-written journal posts on a schedule and tells search engines about every new or changed page automatically.

## How it fits together

Every hour, `.github/workflows/refresh-content.yml` runs these steps:

1. **Autopilot** (`tools/blog-autopilot.mjs`). Counts today's published posts and works out how many should exist by now. The 8 daily posts are spread evenly across the UTC day: 00:00, 03:00, 06:00 and so on. If the blog is behind, it calls the `daily-content` Edge Function once. A missed run is caught up on the next hourly run.
2. **Generate.** `daily-content` writes the article through OpenRouter, with an Unsplash cover, and inserts it into `cms_documents` as an AI draft.
3. **Publish.** Trigger `cms_documents_aa_autopublish` (migration `20261212100000_blog_autopublish.sql`) publishes the draft on insert. Trigger `cms_documents_mirror_blog` then copies it into `blog_posts`.
4. **Prerender and sitemap.** `tools/prerender.mjs` writes `blog/<slug>.html`, `tools/generate-sitemap.mjs` updates `sitemap.xml`, and the workflow commits and pushes. GitHub Pages then redeploys.
5. **Index** (`tools/index-urls.mjs`). Waits up to 10 minutes for the new pages to go live, confirming each prerendered page is actually served, not the SPA fallback. It then submits every new or changed sitemap URL to:
   - the **Google Indexing API**, using the service account. The default quota is 200 a day, and the script caps itself at 180.
   - **IndexNow**, which covers Bing, Yandex, Seznam, Naver and Yep. The key file is `/<INDEXNOW_KEY>.txt` at the site root.

   What has been sent is recorded per engine in `seo/index-state.json`, which the workflow commits. Each URL is sent once per change, and a URL that wasn't live yet is retried on the next run. A URL that leaves the sitemap and then returns 404 is reported as deleted.

## Keys

| Where | Key | Used by |
|---|---|---|
| GitHub Actions secret | `GOOGLE_INDEXING_CLIENT_EMAIL`, `GOOGLE_INDEXING_PRIVATE_KEY` | indexer → Google |
| GitHub Actions secret | `INDEXNOW_KEY` | indexer → IndexNow |
| GitHub Actions secret | `CRON_SECRET` | autopilot → daily-content |
| GitHub Actions variable | `BLOG_AUTOPILOT` = `on` / `off` | turns the autopilot step on or off |
| GitHub Actions variable | `BLOG_POSTS_PER_DAY` (default 8) | pacing |
| Supabase function secret | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `UNSPLASH_ACCESS_KEY`, `NEWS_API_KEY`, `CRON_SECRET` | daily-content |

The values live in the local `.env`, which is never committed.

**Google prerequisite.** The service account must be an **Owner** of the `digistorify.com` property in Search Console, and the "Web Search Indexing API" must be enabled in its Cloud project. Check with:

```
node tools/index-urls.mjs --check
```

## Turning it on

```powershell
# 1. GitHub secrets for indexing + cron (values copied from .env)
#    (or run step 3 with -SyncGitHubSecrets)
# 2. Apply migrations (CMS→blog bridge + autopublish)
supabase db push
# 3. Supabase secrets, deploy daily-content, BLOG_AUTOPILOT=on
.\scripts\enable-blog-autopilot.ps1 -SyncGitHubSecrets
# 4. Run the pipeline now instead of waiting for :17
gh workflow run refresh-content.yml --repo PPHTutorial/digital-shop
```

Indexing works without the autopilot. Once the GitHub secrets are set, every hourly run submits whatever changed in the sitemap.

## Controls

- Pause publishing: `gh variable set BLOG_AUTOPILOT --body off`
- Change the daily volume: `gh variable set BLOG_POSTS_PER_DAY --body 4`
- Go back to manual review, so AI posts stay as drafts in the CMS: `update public.site_settings set blog_autopublish = false;`
- See what would be submitted: `node tools/index-urls.mjs --dry-run`
- Pacing decision without generating: `node tools/blog-autopilot.mjs --dry-run`

## Quality note

Google's spam policies target "scaled content abuse": many pages produced mainly to rank rather than to help readers. Volume alone isn't penalised, but low-value repetition is. Read a sample of autopilot posts regularly. If quality slips, lower `BLOG_POSTS_PER_DAY` or turn `blog_autopublish` off so posts go through review.
