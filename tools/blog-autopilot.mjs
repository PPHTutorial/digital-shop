#!/usr/bin/env node
/**
 * Blog autopilot pacer — publishes BLOG_POSTS_PER_DAY posts a day (default 8).
 *
 * Run hourly by .github/workflows/refresh-content.yml. Counts the posts
 * published so far today (UTC) through the public REST API, works out how many
 * should exist by now (slots evenly spaced across the day: 00:00, 03:00, …
 * for 8/day), and if the blog is behind, calls the `daily-content` Edge
 * Function once. That function writes the article; the blog_autopublish
 * trigger publishes it; the rest of the workflow prerenders it, adds it to
 * sitemap.xml and submits it for indexing.
 *
 * One post per run keeps each call well inside the Edge Function time limit;
 * missed hourly runs are caught up one per hour.
 *
 * Env: CRON_SECRET (required), SUPABASE_URL / SUPABASE_ANON_KEY (fall back to
 *      js/config.js), BLOG_POSTS_PER_DAY (default 8).
 * Flags: --dry-run   report the pacing decision without generating.
 *
 * Never fails the workflow: problems are printed as GitHub warnings so the
 * prerender/sitemap/indexing steps still run.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY_RUN = process.argv.includes('--dry-run');
const TARGET = Math.max(1, Math.min(24, Number(process.env.BLOG_POSTS_PER_DAY) || 8));

const warn = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `WARNING: ${msg}`);

async function credentials() {
  let url = process.env.SUPABASE_URL?.trim();
  let key = (process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) {
    const config = await readFile(path.join(ROOT, 'js', 'config.js'), 'utf8');
    url ||= config.match(/SUPABASE_URL:\s*'([^']+)'/)?.[1];
    key ||= config.match(/SUPABASE_ANON_KEY:\s*\n?\s*'([^']+)'/)?.[1];
  }
  if (!url || !key) throw new Error('Could not resolve the Supabase URL / anon key.');
  return { url: url.replace(/\/$/, ''), key };
}

async function publishedSince({ url, key }, since) {
  const res = await fetch(
    `${url}/rest/v1/blog_posts?select=id&status=eq.published&published_at=gte.${encodeURIComponent(since)}`,
    { method: 'HEAD', headers: { apikey: key, authorization: `Bearer ${key}`, prefer: 'count=exact' } },
  );
  if (!res.ok) throw new Error(`Supabase REST ${res.status} while counting today's posts.`);
  const total = res.headers.get('content-range')?.split('/')[1];
  return Number(total) || 0;
}

async function main() {
  const creds = await credentials();
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const hour = now.getUTCHours() + now.getUTCMinutes() / 60;
  const due = Math.min(TARGET, Math.floor((hour * TARGET) / 24) + 1);
  const published = await publishedSince(creds, dayStart.toISOString());

  console.log(`Blog autopilot: ${published}/${TARGET} published today, ${due} due by ${now.toISOString().slice(11, 16)} UTC.`);
  if (published >= due) {
    console.log('On schedule — nothing to publish this run.');
    return;
  }
  if (DRY_RUN) {
    console.log('Dry run — would generate one post now.');
    return;
  }

  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    warn('CRON_SECRET is not set — cannot call daily-content.');
    return;
  }

  const started = Date.now();
  const res = await fetch(`${creds.url}/functions/v1/daily-content`, {
    method: 'POST',
    headers: {
      apikey: creds.key,
      authorization: `Bearer ${creds.key}`,
      'x-cron-secret': secret,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ source: 'autopilot' }),
  });
  const body = await res.json().catch(() => ({}));
  const secs = Math.round((Date.now() - started) / 1000);

  if (!res.ok || !body.created) {
    warn(`daily-content failed (HTTP ${res.status}, ${secs}s): ${body.error || body.message || 'no details'}${body.stage ? ` [stage: ${body.stage}]` : ''}`);
    return;
  }

  const post = body.post || {};
  console.log(`Generated "${post.title}" (${post.slug}) in ${secs}s${body.model ? ` with ${body.model}` : ''}.`);

  // Confirm the autopublish trigger turned the draft into a public post.
  const after = await publishedSince(creds, dayStart.toISOString());
  if (after <= published) {
    warn('The post was saved but is not published — check that migration 20261212100000_blog_autopublish.sql is applied and site_settings.blog_autopublish is true.');
  } else {
    console.log(`Published: ${after}/${TARGET} today.`);
  }
}

main().catch((e) => warn(`Blog autopilot: ${e.message || e}`));
