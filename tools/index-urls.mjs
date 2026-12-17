#!/usr/bin/env node
/**
 * Search-engine auto-indexer.
 *
 * Reads sitemap.xml, works out which URLs are new or changed since the last
 * submission (by <lastmod>), confirms each one is actually live on the public
 * site, then notifies:
 *
 *   Google   — Indexing API (urlNotifications:publish), signed with the
 *              service account in GOOGLE_INDEXING_CLIENT_EMAIL / _PRIVATE_KEY.
 *              The service account must be an Owner of the property in
 *              Google Search Console, or every call returns 403.
 *   IndexNow — Bing, Yandex, Seznam, Naver, Yep. Key in INDEXNOW_KEY; the key
 *              file is served from the site root (<key>.txt).
 *
 * What has been submitted is recorded in seo/index-state.json, which the
 * refresh workflow commits back, so every URL is sent once per change and a
 * URL that was not live yet (Pages still deploying) is simply retried next run.
 *
 * URLs that drop out of the sitemap AND now return 404 are reported to both
 * engines as deleted.
 *
 * Usage:
 *   node tools/index-urls.mjs              submit what is pending
 *   node tools/index-urls.mjs --dry-run    list what would be submitted
 *   node tools/index-urls.mjs --wait=480   keep re-checking not-yet-live URLs
 *                                          for up to N seconds (used right
 *                                          after a push, while Pages deploys)
 *   node tools/index-urls.mjs --check      verify the Google credentials and
 *                                          Search Console ownership, then exit
 *
 * Reads keys from the environment, falling back to a local .env file.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = path.join(ROOT, 'seo', 'index-state.json');
const SITEMAP_FILE = path.join(ROOT, 'sitemap.xml');

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const CHECK_ONLY = args.includes('--check');
const WAIT_SECONDS = Number(args.find((a) => a.startsWith('--wait='))?.split('=')[1] || 0);

// Google's default Indexing API quota is 200 publish calls per day per project.
// Leave headroom for manual submissions from Search Console tooling.
const GOOGLE_DAILY_LIMIT = Number(process.env.GOOGLE_INDEXING_DAILY_LIMIT || 180);
const MAX_DELETES_PER_RUN = 20;

/* ==========================================================================
   Config
   ========================================================================== */

async function loadDotEnv() {
  let text;
  try {
    text = await readFile(path.join(ROOT, '.env'), 'utf8');
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m || process.env[m[1]]) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[m[1]] = value;
  }
}

await loadDotEnv();

const SITE = (process.env.PUBLIC_SITE_URL || 'https://digistorify.com').replace(/\/$/, '');
const HOST = new URL(SITE).host;
const GOOGLE_EMAIL = process.env.GOOGLE_INDEXING_CLIENT_EMAIL?.trim();
// Accept the key with real newlines (GitHub secret) or "\n" escapes (.env).
const GOOGLE_KEY = process.env.GOOGLE_INDEXING_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
const INDEXNOW_KEY = process.env.INDEXNOW_KEY?.trim();

/* ==========================================================================
   State
   ========================================================================== */

// Each engine keeps its own url -> lastmod record, so a Google permission or
// quota problem never makes IndexNow re-send the same URLs every run.
async function loadState() {
  const empty = { quota: { date: '', used: 0 }, google: {}, indexnow: {} };
  try {
    const state = JSON.parse(await readFile(STATE_FILE, 'utf8'));
    return { ...empty, ...state };
  } catch {
    return empty;
  }
}

async function saveState(state) {
  await mkdir(path.dirname(STATE_FILE), { recursive: true });
  const sort = (map) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
  const out = { quota: state.quota, google: sort(state.google), indexnow: sort(state.indexnow) };
  await writeFile(STATE_FILE, `${JSON.stringify(out, null, 2)}\n`);
}

/* ==========================================================================
   Sitemap
   ========================================================================== */

function decodeXml(value) {
  return value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

async function readSitemap() {
  const xml = await readFile(SITEMAP_FILE, 'utf8');
  const entries = [];
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) || []) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] || 'static';
    entries.push({ url: decodeXml(loc.trim()), lastmod });
  }
  return entries;
}

/** Newest blog posts first, then products, then the static pages. */
function priority(entry) {
  const kind = entry.url.includes('/blog/') ? 0 : entry.url.includes('/product/') ? 1 : 2;
  const time = entry.lastmod === 'static' ? 0 : Date.parse(entry.lastmod) || 0;
  return [kind, -time];
}

/* ==========================================================================
   Liveness — never tell a search engine about a page Pages hasn't served yet
   ========================================================================== */

async function isLive(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Digistorify-Indexer/1.0' } });
    if (res.status !== 200) return false;
    // Post and product pages are prerendered; the SPA fallback lacks this
    // marker, so its presence proves the static page itself has deployed.
    if (url.includes('/blog/') || url.includes('/product/')) {
      const html = await res.text();
      return html.includes('data-prerendered="true"');
    }
    return true;
  } catch {
    return false;
  }
}

async function isGone(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'Digistorify-Indexer/1.0' } });
    return res.status === 404 || res.status === 410;
  } catch {
    return false;
  }
}

/* ==========================================================================
   Google Indexing API
   ========================================================================== */

async function googleAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: GOOGLE_EMAIL,
    scope: 'https://www.googleapis.com/auth/indexing',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), GOOGLE_KEY).toString('base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`Google token exchange failed (${res.status}): ${body.error_description || body.error || 'unknown error'}`);
  }
  return body.access_token;
}

async function googlePublish(token, url, type) {
  const res = await fetch('https://indexing.googleapis.com/v3/urlNotifications:publish', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ url, type }),
  });
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => ({}));
  return { ok: false, status: res.status, message: body.error?.message || res.statusText };
}

/* ==========================================================================
   IndexNow
   ========================================================================== */

async function indexNowSubmit(urls) {
  if (!urls.length) return { ok: true, status: 0 };
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: urls }),
  });
  // 200 = accepted, 202 = accepted and key validation pending.
  return { ok: res.status === 200 || res.status === 202, status: res.status };
}

/* ==========================================================================
   Main
   ========================================================================== */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function checkGoogle() {
  if (!GOOGLE_EMAIL || !GOOGLE_KEY) throw new Error('GOOGLE_INDEXING_CLIENT_EMAIL / GOOGLE_INDEXING_PRIVATE_KEY are not set.');
  const token = await googleAccessToken();
  console.log('Google: service-account token OK.');
  const probe = `${SITE}/`;
  const res = await fetch(`https://indexing.googleapis.com/v3/urlNotifications/metadata?url=${encodeURIComponent(probe)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  // 404 = no notification sent for this URL yet, which still proves access.
  if (res.ok || res.status === 404) {
    console.log(`Google: Search Console ownership of ${HOST} confirmed.`);
    return true;
  }
  const body = await res.json().catch(() => ({}));
  console.log(`Google: ${res.status} ${body.error?.message || res.statusText}`);
  if (res.status === 403) {
    console.log(`  -> In Search Console (${HOST} property) open Settings > Users and permissions and add\n     ${GOOGLE_EMAIL}\n     as an Owner. Also make sure the Web Search Indexing API is enabled for its Cloud project.`);
  }
  return false;
}

async function main() {
  if (CHECK_ONLY) {
    process.exit((await checkGoogle()) ? 0 : 1);
  }

  const useGoogle = Boolean(GOOGLE_EMAIL && GOOGLE_KEY);
  const useIndexNow = Boolean(INDEXNOW_KEY);
  if (!useGoogle && !useIndexNow) {
    console.log('No indexing keys configured (GOOGLE_INDEXING_* / INDEXNOW_KEY) — nothing to do.');
    return;
  }

  const state = await loadState();
  const today = new Date().toISOString().slice(0, 10);
  if (state.quota.date !== today) state.quota = { date: today, used: 0 };

  const entries = await readSitemap();
  if (entries.length < 5) throw new Error(`sitemap.xml has only ${entries.length} URLs — refusing to run against a broken sitemap.`);

  const needsGoogle = (e) => useGoogle && state.google[e.url] !== e.lastmod;
  const needsIndexNow = (e) => useIndexNow && state.indexnow[e.url] !== e.lastmod;

  const inSitemap = new Set(entries.map((e) => e.url));
  const pending = entries
    .filter((e) => needsGoogle(e) || needsIndexNow(e))
    .sort((a, b) => {
      const [ka, ta] = priority(a);
      const [kb, tb] = priority(b);
      return ka - kb || ta - tb;
    });
  const known = new Set([...Object.keys(state.google), ...Object.keys(state.indexnow)]);
  const removed = [...known].filter((url) => !inSitemap.has(url)).slice(0, MAX_DELETES_PER_RUN);

  console.log(`Sitemap: ${entries.length} URLs, ${pending.length} new/changed, ${removed.length} removed.`);
  if (DRY_RUN) {
    for (const e of pending) console.log(`  update  ${e.url}  (${e.lastmod})`);
    for (const url of removed) console.log(`  delete  ${url}`);
    return;
  }
  if (!pending.length && !removed.length) return;

  // --- Liveness, with optional waiting while a deploy finishes ---------------
  const deadline = Date.now() + WAIT_SECONDS * 1000;
  let live = [];
  let notLive = pending;
  for (;;) {
    const checks = await Promise.all(notLive.map(async (e) => [e, await isLive(e.url)]));
    live = live.concat(checks.filter(([, ok]) => ok).map(([e]) => e));
    notLive = checks.filter(([, ok]) => !ok).map(([e]) => e);
    if (!notLive.length || Date.now() >= deadline) break;
    console.log(`Waiting for ${notLive.length} URL(s) to go live…`);
    await sleep(30_000);
  }
  for (const e of notLive) console.log(`  not live yet, will retry: ${e.url}`);

  const gone = [];
  for (const url of removed) if (await isGone(url)) gone.push(url);

  if (!live.length && !gone.length) {
    console.log('Nothing live to submit.');
    return;
  }

  // --- Google ----------------------------------------------------------------
  if (useGoogle) {
    const jobs = [
      ...gone.filter((url) => url in state.google).map((url) => [url, 'URL_DELETED', null]),
      ...live.filter(needsGoogle).map((e) => [e.url, 'URL_UPDATED', e.lastmod]),
    ];
    let token = null;
    if (jobs.length) {
      try {
        token = await googleAccessToken();
      } catch (e) {
        console.log(`Google: ${e.message}`);
      }
    }
    if (token) {
      let ok = 0;
      let failures = 0;
      for (const [url, type, lastmod] of jobs) {
        if (state.quota.used >= GOOGLE_DAILY_LIMIT) {
          console.log(`Google: daily limit of ${GOOGLE_DAILY_LIMIT} reached — the rest go tomorrow.`);
          break;
        }
        const result = await googlePublish(token, url, type);
        state.quota.used += 1;
        if (result.ok) {
          ok += 1;
          if (type === 'URL_DELETED') delete state.google[url];
          else state.google[url] = lastmod;
        } else {
          failures += 1;
          console.log(`Google: ${result.status} ${result.message} — ${url}`);
          // Ownership or quota problems fail every call the same way; stop early.
          if (result.status === 403 || result.status === 429) {
            if (result.status === 403) console.log(`  -> Add ${GOOGLE_EMAIL} as an Owner of ${HOST} in Search Console.`);
            break;
          }
        }
      }
      console.log(`Google: ${ok} accepted, ${failures} failed (${state.quota.used}/${GOOGLE_DAILY_LIMIT} used today).`);
    }
  }

  // --- IndexNow --------------------------------------------------------------
  if (useIndexNow) {
    const goneHere = gone.filter((url) => url in state.indexnow);
    const liveHere = live.filter(needsIndexNow);
    if (goneHere.length || liveHere.length) {
      try {
        const result = await indexNowSubmit([...goneHere, ...liveHere.map((e) => e.url)]);
        console.log(`IndexNow: HTTP ${result.status}${result.ok ? ' accepted' : ' rejected'} (${goneHere.length + liveHere.length} URLs).`);
        if (result.ok) {
          for (const url of goneHere) delete state.indexnow[url];
          for (const e of liveHere) state.indexnow[e.url] = e.lastmod;
        }
      } catch (e) {
        console.log(`IndexNow: ${e.message}`);
      }
    }
  }

  await saveState(state);
  console.log(`State saved: Google ${Object.keys(state.google).length}, IndexNow ${Object.keys(state.indexnow).length} URLs recorded.`);
}

main().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
