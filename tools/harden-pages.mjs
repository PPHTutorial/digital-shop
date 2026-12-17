#!/usr/bin/env node
/**
 * Injects one managed <head> block into every page — security + search
 * visibility — and keeps it in sync. Idempotent; run after editing pages or
 * after `npm run prerender` (it also processes blog/ and product/).
 *
 *   node tools/harden-pages.mjs [--check]
 *
 * GitHub Pages cannot send custom HTTP headers, so the policies that CAN be
 * delivered by <meta> are delivered that way:
 *   - Content-Security-Policy (inline scripts allowed by SHA-256 hash only, computed here)
 *   - Referrer-Policy
 * Headers that cannot be set by <meta> (HSTS, X-Frame-Options/frame-ancestors,
 * Permissions-Policy, X-Content-Type-Options) are documented in docs/SECURITY.md
 * with a ready-made Cloudflare / _headers config for when a proxy is in front.
 *
 * Search visibility in the same block:
 *   - robots directives (index + max-image-preview:large on public pages,
 *     noindex on account/checkout/payment/admin pages)
 *   - preconnect hints for the critical third-party origins (Core Web Vitals)
 *   - Speculation Rules: prerender same-origin public links on hover (instant navigations)
 *   - Organization + WebSite (with SearchAction) structured data on the home page
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const SITE = (process.env.PUBLIC_SITE_URL || 'https://digistorify.com').replace(/\/$/, '');
const SUPABASE = 'https://synnepvvxpluoydkmphb.supabase.co';
// Icons are self-hosted (pinned); any CDN reference is rewritten to this copy.
const LUCIDE_LOCAL = '/js/vendor/lucide-0.468.0.min.js';

const PRIVATE = new Set(['admin.html', 'account.html', 'auth.html', 'cart.html', 'checkout.html', 'pay.html', 'success.html', 'vendor.html', '404.html']);
const START = '<!-- managed:head:start (tools/harden-pages.mjs) -->';
const END = '<!-- managed:head:end -->';

const SPECULATION = {
  prerender: [{
    where: { and: [{ href_matches: '/*' }, { not: { href_matches: ['/admin*', '/account*', '/auth*', '/cart*', '/checkout*', '/pay*', '/success*', '/vendor*', '/*\\?*'] } }] },
    eagerness: 'moderate',
  }],
};

const ORG_GRAPH = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${SITE}/#organization`,
      name: 'Digistorify',
      // The marketplace traded as "DigiStore" before the rename; alternateName
      // ties searches for the old name to this entity (Knowledge Graph, site name).
      alternateName: ['DigiStore', 'Digi Store', 'Digistorify.com'],
      url: `${SITE}/`,
      logo: { '@type': 'ImageObject', url: `${SITE}/img/brand/icon-512.png`, width: 512, height: 512 },
      description: 'Global marketplace for premium digital products — ebooks, templates, courses and software — with instant delivery and buyer protection.',
      parentOrganization: { '@type': 'Organization', name: 'Codeink Technologies' },
      contactPoint: [{ '@type': 'ContactPoint', contactType: 'customer support', url: `${SITE}/support`, availableLanguage: ['en'] }],
    },
    {
      '@type': 'WebSite',
      '@id': `${SITE}/#website`,
      url: `${SITE}/`,
      name: 'Digistorify',
      alternateName: ['DigiStore', 'Digistorify.com'],
      inLanguage: 'en',
      publisher: { '@id': `${SITE}/#organization` },
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: `${SITE}/store?search={search_term_string}` },
        'query-input': 'required name=search_term_string',
      },
    },
  ],
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Global: also cleans up pages that somehow carry more than one block.
const BLOCK_RE = new RegExp(`[ \\t]*${esc(START)}[\\s\\S]*?${esc(END)}\\r?\\n?`, 'g');
const sha = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

function csp(hashes) {
  return [
    "default-src 'self'",
    `script-src 'self' https://esm.sh ${hashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    `connect-src 'self' ${SUPABASE} wss://synnepvvxpluoydkmphb.supabase.co https://synnepvvxpluoydkmphb.functions.supabase.co https://esm.sh https://open.er-api.com`,
    "frame-src 'self' blob: https:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
}

function block(file, html) {
  const isPrivate = PRIVATE.has(path.basename(file)) && !file.includes(`${path.sep}blog${path.sep}`) && !file.includes(`${path.sep}product${path.sep}`);
  const spec = JSON.stringify(SPECULATION);
  const ld = path.basename(file) === 'index.html' && path.dirname(file) === ROOT
    ? JSON.stringify(ORG_GRAPH).replace(/</g, '\\u003c') : null;

  // Hash every executable inline script on the page (outside this block) plus our speculation rules.
  const rest = html.replace(BLOCK_RE, '');
  const inline = [...rest.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/type=["']?(application\/ld\+json|application\/json)/i.test(attrs))
    .map(([, , body]) => body);
  const hashes = [...new Set([...inline, spec].map(sha))].sort();

  const lines = [
    START,
    `  <meta http-equiv="Content-Security-Policy" content="${csp(hashes)}">`,
    '  <meta name="referrer" content="strict-origin-when-cross-origin">',
    `  <meta name="robots" content="${isPrivate ? 'noindex, nofollow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'}">`,
    '  <meta name="format-detection" content="telephone=no">',
    `  <link rel="preconnect" href="${SUPABASE}" crossorigin>`,
    '  <link rel="preconnect" href="https://fonts.googleapis.com">',
    '  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    '  <link rel="dns-prefetch" href="https://esm.sh">',
    ...(isPrivate ? [] : [`  <script type="speculationrules">${spec}</script>`]),
    ...(ld ? [`  <script type="application/ld+json">${ld}</script>`] : []),
    `  ${END}`,
  ];
  // Private pages don't carry the speculation script; drop its hash there.
  if (isPrivate) lines[1] = `  <meta http-equiv="Content-Security-Policy" content="${csp([...new Set(inline.map(sha))].sort())}">`;
  return lines.join('\n');
}

function transform(file, html) {
  let out = html
    .replace(/https:\/\/unpkg\.com\/lucide@[^"']+/g, LUCIDE_LOCAL)
    .replace(/https:\/\/esm\.sh\/@supabase\/supabase-js@2(?=['"])/g, 'https://esm.sh/@supabase/supabase-js@2.45.4');
  // Drop any hand-written robots/referrer meta — the block owns them now.
  out = out.replace(BLOCK_RE, '');
  out = out.replace(/^[ \t]*<meta name="(robots|referrer)"[^>]*>\r?\n/gim, '');
  // After the viewport meta — and after prerender's <base href="/"> when present,
  // so prerendered pages come out byte-identical to what this tool produces.
  const anchor = /(<meta name="viewport"[^>]*>\r?\n(?:[ \t]*<base [^>]*>\r?\n)?)/i;
  if (!anchor.test(out)) return null;
  return out.replace(anchor, `$1${block(file, out)}\n`);
}

async function pages() {
  const list = [];
  for (const dir of ['', 'blog', 'product']) {
    const abs = path.join(ROOT, dir);
    let entries = [];
    try { entries = await readdir(abs, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) if (e.isFile() && e.name.endsWith('.html')) list.push(path.join(abs, e.name));
  }
  return list;
}

const drift = [];
for (const file of await pages()) {
  const html = await readFile(file, 'utf8');
  const next = transform(file, html);
  if (next === null) { console.warn(`skip (no viewport meta): ${path.relative(ROOT, file)}`); continue; }
  if (next !== html) {
    drift.push(path.relative(ROOT, file));
    if (!CHECK) await writeFile(file, next);
  }
}
if (CHECK && drift.length) {
  console.error(`Managed <head> block is out of date in ${drift.length} page(s). Run: node tools/harden-pages.mjs`);
  process.exit(1);
}
console.log(`${CHECK ? 'checked' : 'hardened'} ${drift.length} page(s)`);
