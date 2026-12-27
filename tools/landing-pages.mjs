#!/usr/bin/env node
/**
 * One landing page per product, at an address made from the product's title:
 * digistorify.com/no-1-money-making-magnet. Same idea as /2027.
 *
 *   node tools/landing-pages.mjs                    build every page from live prices, then harden
 *   node tools/landing-pages.mjs --slug=<address>   build one
 *   node tools/landing-pages.mjs check [--slug=x]   quality gate, no network. Exit 1 on failure.
 *   node tools/landing-pages.mjs preview --slug=x   pictures of the page before the product is on sale:
 *                                                   .factory/look/<address>-wide.png and -phone.png. Always look at both.
 *
 * Each page has two source files, written by hand for that product:
 *   tools/landing/<address>.json   what search engines and share cards read, the questions, the product
 *   tools/landing/<address>.tpl    <style> and <body>, designed for this subject. Not a template to refill:
 *                                  a new product gets a new layout, colours and pictures.
 * This tool adds what must be identical everywhere: canonical, Open Graph, Twitter card, structured
 * data, the live price, the buy link, the questions and the links to the other landing pages.
 *
 * Tokens for the .tpl: {{BUY}} {{PRODUCT}} {{PRICE}} {{WAS}} {{TITLE}} {{FAQ}} {{MORE}} {{SITE_LINKS}}
 *
 * tools/generate-sitemap.mjs lists every page whose product is on sale, so tools/index-urls.mjs sends
 * it to Google and IndexNow by itself. tools/product-factory.mjs refuses to put a new product on sale
 * until `check` passes for its page. A page whose product is taken off sale is removed.
 */
import { readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'tools', 'landing');
const SITE = (process.env.PUBLIC_SITE_URL || 'https://digistorify.com').replace(/\/$/, '');
const MARK = '<!-- landing page: tools/landing-pages.mjs -->';
const BLOCK = /[ \t]*<!-- managed:head:start[\s\S]*?managed:head:end -->\r?\n?/g;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
const text = (html) => html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Every landing page there is a source for: [{ address, ...json }]. */
export async function landingPages() {
  const names = (await readdir(SRC).catch(() => [])).filter((f) => f.endsWith('.json')).sort();
  return Promise.all(names.map(async (f) => ({ address: f.slice(0, -5), ...JSON.parse(await readFile(path.join(SRC, f), 'utf8')) })));
}

/** Width and height of a JPEG, PNG or WebP, read from the file itself. */
function imageSize(file) {
  const b = readFileSync(file);
  if (b.subarray(1, 4).toString() === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.subarray(8, 12).toString() === 'WEBP') {
    const k = b.subarray(12, 16).toString();
    if (k === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (k === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
    return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  }
  for (let i = 2; i < b.length - 9;) {
    if (b[i] !== 0xff) { i += 1; continue; }
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return [0, 0];
}

/* ==========================================================================
   check: what a page must have before its product may go on sale
   ========================================================================== */

export async function problems(page) {
  const bad = [];
  const say = (ok, msg) => { if (!ok) bad.push(msg); };
  const tplFile = path.join(SRC, `${page.address}.tpl`);
  if (!existsSync(tplFile)) return ['no .tpl file'];
  const tpl = await readFile(tplFile, 'utf8');
  const queue = JSON.parse(await readFile(path.join(ROOT, 'tools', 'product-queue.json'), 'utf8')).products;
  const spec = queue.find((p) => p.slug === page.product);
  say(spec, `product "${page.product}" is not in tools/product-queue.json`);
  const taken = ['store', 'blog', 'product', 'cart', 'checkout', 'pay', 'account', 'admin', 'auth', 'about', 'contact', 'support', 'legal', 'vendor', 'success', 'affiliate', 'categories', 'leaderboard', 'index', '404'];
  say(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(page.address) && !taken.includes(page.address), 'address is not usable');
  if (spec) {
    // The address is the title, or the title with words left out. Never other words.
    const words = slugify(spec.title).split('-'); let at = 0;
    for (const w of page.address.split('-')) { at = words.indexOf(w, at) + 1; if (!at) break; }
    say(at, `address does not match the title "${spec.title}"`);
  }

  // What Google and share cards show
  say(page.title?.length >= 30 && page.title.length <= 65, `title is ${page.title?.length} characters, wants 30 to 65`);
  say(page.description?.length >= 110 && page.description.length <= 155, `description is ${page.description?.length} characters, wants 110 to 155`);
  const main = page.search?.main?.toLowerCase();
  const body = text(`${tpl} ${(page.faq || []).flat().join(' ')}`).toLowerCase();
  const count = body.split(' ').length;
  say(main && page.search.also?.length >= 5, 'search: needs "main" and at least 5 real searches in "also" (from `product-factory.mjs research`)');
  if (main) {
    const loose = (s) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ');
    const hits = loose(body).split(loose(main)).length - 1;
    say(loose(page.title).includes(loose(main)), `the main search "${main}" is not in the title`);
    say(hits >= 3, `the main search "${main}" is on the page ${hits} times, wants 3 or more`);
    say((hits * main.split(' ').length) / count < 0.03, `"${main}" is repeated too often: Google treats that as spam`);
  }
  say(count >= 600, `only ${count} words, wants 600 or more`);
  say(page.faq?.length >= 5 && page.faq.every((x) => x.length === 2 && x[0].endsWith('?')), 'needs 5 or more questions with answers');
  say((tpl.match(/<h1[\s>]/g) || []).length === 1, 'needs exactly one h1');
  for (const t of ['BUY', 'PRODUCT', 'PRICE', 'FAQ', 'MORE', 'SITE_LINKS']) say(tpl.includes(`{{${t}}}`), `{{${t}}} is missing`);
  say(!/\$\s?\d/.test(text(tpl)), 'a price is typed by hand: use {{PRICE}}, so that it follows the shop');

  // Pictures: real files, described, light, and never a stand-in
  say(!/placeholder|goes here|lorem ipsum|coming soon|\bTODO\b|image here|dummyimage|placehold\.co/i.test(`${tpl} ${JSON.stringify(page)}`), 'placeholder text or picture');
  const imgs = [...tpl.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  say(imgs.length >= 4, `${imgs.length} pictures, wants 4 or more`);
  for (const tag of imgs) {
    const src = tag.match(/\ssrc="([^"]*)"/)?.[1] || '';
    const file = path.join(ROOT, src);
    if (!src.startsWith('/img/') || !existsSync(file)) { bad.push(`picture not found: ${src || tag}`); continue; }
    say(/\salt="[^"]{8,}"/.test(tag), `${src}: say in alt what the picture shows`);
    const [w, h] = imageSize(file); const W = Number(tag.match(/\swidth="(\d+)"/)?.[1]); const H = Number(tag.match(/\sheight="(\d+)"/)?.[1]);
    say(W && H && Math.abs(W / H - w / h) < 0.02, `${src}: width and height should be ${w} by ${h}`);
    say(statSync(file).size <= 350 * 1024, `${src} is ${Math.round(statSync(file).size / 1024)} KB, wants 350 or less`);
  }
  const share = path.join(ROOT, page.share_image || 'none');
  if (!page.share_image || !existsSync(share)) bad.push('no share_image');
  else {
    const [w, h] = imageSize(share);
    say(w === 1200 && h === 630 && /\.jpg$/.test(share), `share_image is ${w} by ${h}, wants a 1200 by 630 .jpg`);
    say(statSync(share).size < 600 * 1024, 'share_image is over 600 KB: WhatsApp would not show it');
  }
  const sources = path.join(ROOT, '.factory', 'studio', 'assets', 'SOURCES.md'); // only on the PC that makes the products
  if (existsSync(sources) && page.pictures !== 'pages of the product only') say(readFileSync(sources, 'utf8').includes(`\`${page.product}/`), 'no source and licence for the pictures in assets/SOURCES.md');

  // Words
  say(!/[—–]/.test(`${tpl}${JSON.stringify(page)}`), 'long dash in the wording');
  say(!/\bguarantee[ds]? (you|income|sales|money|results?)|get rich quick|100% (sure|proven)|will make you rich/i.test(body), 'promises a result');
  for (const src of [...tpl.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/gi)].map((m) => m[1])) say(src.startsWith('/js/') && existsSync(path.join(ROOT, src)), `script not found: ${src}`);
  say(!/<script\b(?![^>]*\ssrc=)/i.test(tpl), 'inline script: put it in /js');
  const listing = path.join(ROOT, '.factory', 'products', page.product || 'x', 'listing.md');
  if (existsSync(listing)) say(readFileSync(listing, 'utf8').includes(`${SITE}/${page.address}`), `listing.md does not link to ${SITE}/${page.address}`);
  return bad;
}

/* ==========================================================================
   build
   ========================================================================== */

async function liveProducts(slugs) {
  const config = await readFile(path.join(ROOT, 'js', 'config.js'), 'utf8');
  const url = (process.env.SUPABASE_URL || config.match(/SUPABASE_URL:\s*'([^']+)'/)[1]).replace(/\/$/, '');
  const key = process.env.SUPABASE_ANON_KEY || config.match(/SUPABASE_ANON_KEY:\s*\n?\s*'([^']+)'/)[1];
  const res = await fetch(`${url}/rest/v1/products?select=slug,title,price,original_price,currency,cover_url,seo,rating_sum,rating_count&is_published=eq.true&slug=in.(${slugs.map(encodeURIComponent).join(',')})`, { headers: { apikey: key, authorization: `Bearer ${key}` } });
  if (!res.ok) throw new Error(`Supabase REST ${res.status}: ${await res.text()}`);
  return new Map((await res.json()).map((p) => [p.slug, p]));
}

const money = (n, cur) => (cur === 'USD' ? `$${Number.isInteger(Number(n)) ? Number(n) : Number(n).toFixed(2)}` : `${cur} ${Number(n).toFixed(2)}`);

function render(page, tpl, p, others) {
  const url = `${SITE}/${page.address}`; const shop = `${SITE}/product/${encodeURIComponent(p.slug)}`; const share = `${SITE}${page.share_image}`;
  const graph = [
    { '@type': 'WebPage', '@id': `${url}#page`, url, name: page.title, description: page.description, inLanguage: 'en', datePublished: page.published, isPartOf: { '@id': `${SITE}/#website` }, primaryImageOfPage: share, mainEntity: { '@id': `${shop}#product` } },
    { '@type': 'Product', '@id': `${shop}#product`, name: p.title, description: page.description, image: [share, p.cover_url].filter(Boolean), brand: { '@type': 'Brand', name: 'Digistorify' },
      ...(page.author ? { author: { '@type': 'Person', name: page.author } } : {}),
      offers: { '@type': 'Offer', url: shop, price: Number(p.price).toFixed(2), priceCurrency: p.currency, availability: 'https://schema.org/InStock', priceValidUntil: p.seo?.price_until || `${new Date().getUTCFullYear() + 1}-12-31`, seller: { '@id': `${SITE}/#organization` } },
      ...(Number(p.rating_count) > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: (Number(p.rating_sum) / Number(p.rating_count)).toFixed(1), reviewCount: p.rating_count } } : {}) },
    ...(page.tool ? [{ '@type': 'WebApplication', '@id': `${url}#tool`, name: page.tool, url, applicationCategory: 'LifestyleApplication', operatingSystem: 'Any', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, publisher: { '@id': `${SITE}/#organization` } }] : []),
    { '@type': 'FAQPage', '@id': `${url}#questions`, mainEntity: page.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: p.title, item: url }] },
  ];
  const og = page.og_title || page.title; const ogd = page.og_description || page.description;
  const fill = {
    BUY: `/checkout?product=${encodeURIComponent(p.slug)}`, PRODUCT: `/product/${encodeURIComponent(p.slug)}`, TITLE: esc(p.title), PRICE: money(p.price, p.currency),
    WAS: Number(p.original_price) > Number(p.price) ? money(p.original_price, p.currency) : '',
    FAQ: page.faq.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('\n'),
    MORE: others.map((o) => `<a href="/${o.address}">${esc(o.link)}</a>`).join('\n'),
    SITE_LINKS: '<a href="/store">Shop</a> <a href="/blog">Journal</a> <a href="/support">Support</a> <a href="/legal?doc=refunds">Refunds</a> <a href="/legal?doc=privacy">Privacy</a> <a href="/legal?doc=terms">Terms</a>',
  };
  const [style, rest] = [tpl.match(/<style>[\s\S]*?<\/style>/)[0], tpl.slice(tpl.indexOf('<body'))];
  const html = `<!doctype html>
<html lang="en">

<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  ${MARK}
  <title>${esc(page.title)}</title>
  <meta name="description" content="${esc(page.description)}">
  <link rel="canonical" href="${url}">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" type="image/png" sizes="32x32" href="/img/brand/favicon-32.png">
  <link rel="icon" type="image/png" sizes="192x192" href="/img/brand/icon-192.png">
  <link rel="apple-touch-icon" href="/img/brand/apple-touch-icon.png">
  <meta name="theme-color" content="${esc(page.theme_color || '#ffffff')}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Digistorify">
  <meta property="og:title" content="${esc(og)}">
  <meta property="og:description" content="${esc(ogd)}">
  <meta property="og:image" content="${share}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(page.share_alt || p.title)}">
  <meta property="og:url" content="${url}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(og)}">
  <meta name="twitter:description" content="${esc(ogd)}">
  <meta name="twitter:image" content="${share}">
${(page.preload || []).map((f) => `  <link rel="preload" href="${f}" as="font" type="font/woff2" crossorigin>\n`).join('')}  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')}</script>
  ${style}
</head>

${rest.trim()}
</html>
`;
  const out = html.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => { if (!(k in fill)) throw new Error(`${page.address}: unknown token ${m}`); return fill[k]; });
  return out.replace(/\r\n/g, '\n');
}

/** The list AI answer engines read. Only the part between the marks is ours. */
async function writeLlms(list) {
  const file = path.join(ROOT, 'llms.txt'); const now = await readFile(file, 'utf8'); const nl = now.includes('\r\n') ? '\r\n' : '\n';
  const block = ['## Product pages', ...list.map(({ page, p }) => `- [${p.title}](${SITE}/${page.address}): ${page.description} ${money(p.price, p.currency)}`), ''].join(nl);
  const old = /## Product pages\r?\n(?:- .*\r?\n)*\r?\n?/;
  const next = old.test(now) ? now.replace(old, () => `${block}${nl}`) : now.replace(/## Learn/, () => `${block}${nl}## Learn`);
  if (next !== now) await writeFile(file, next);
}

/** Pictures of a page at computer and phone width, with the price from the queue. Nothing is published. */
async function preview(page) {
  const spec = JSON.parse(await readFile(path.join(ROOT, 'tools', 'product-queue.json'), 'utf8')).products.find((p) => p.slug === page.product);
  const html = render(page, await readFile(path.join(SRC, `${page.address}.tpl`), 'utf8'), { slug: spec.slug, title: spec.title, price: spec.price, original_price: spec.original_price, currency: 'USD' }, [{ address: '2027', link: 'Your 2027 by birthday, free' }]);
  const types = { '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.js': 'text/javascript', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
  const server = createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/page') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
    if (url === '/phone') return res.writeHead(200, { 'content-type': 'text/html' }).end('<body style="margin:0;display:flex"><iframe src="/page" style="border:0;width:390px;height:14000px"></iframe>');
    const file = path.join(ROOT, path.normalize(url)); const type = types[path.extname(file)];
    if (!type || !/^\/(img|js|fonts)\//.test(url) || !existsSync(file)) return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': type }).end(readFileSync(file));
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const out = path.join(ROOT, '.factory', 'look'); await mkdir(out, { recursive: true });
  const shoot = (name, size) => new Promise((ok, no) => { const dir = path.join(out, `.chrome-${name}`); execFile(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${dir}`, `--window-size=${size}`, '--timeout=12000', `--screenshot=${path.join(out, `${page.address}-${name}.png`)}`, `http://127.0.0.1:${server.address().port}/${name === 'phone' ? 'phone' : 'page'}`], { timeout: 40000 }, async (err) => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); if (err) no(err); else ok(); }); });
  try { await Promise.all([shoot('wide', '1440,8600'), shoot('phone', '500,14000')]); } finally { server.close(); server.closeAllConnections(); }
  console.log(`look at .factory/look/${page.address}-wide.png and .factory/look/${page.address}-phone.png`);
}

async function main() {
  const args = process.argv.slice(2); const only = args.find((a) => a.startsWith('--slug='))?.slice(7);
  const all = await landingPages(); const pages = all.filter((p) => !only || p.address === only || p.product === only);
  if (only && !pages.length) { console.error(`no landing page for "${only}": write tools/landing/<address>.json and .tpl`); process.exit(1); }
  let failed = 0;
  for (const page of pages) {
    const bad = await problems(page); page.bad = bad;
    if (bad.length) { failed += 1; console.error(`✗ /${page.address}\n${bad.map((b) => `    ${b}`).join('\n')}`); } else if (args[0] === 'check') console.log(`✓ /${page.address}`);
  }
  if (args[0] === 'check') { console.log(`${pages.length} landing page(s), ${failed} failing`); process.exitCode = failed ? 1 : 0; return; }
  if (args[0] === 'preview') { for (const page of pages) await preview(page); return; }
  if (!pages.length) { console.log('no landing pages'); return; }

  const live = await liveProducts(all.map((p) => p.product)); let wrote = 0;
  const onSale = all.filter((p) => live.has(p.product));
  for (const page of pages) {
    const file = path.join(ROOT, `${page.address}.html`); const now = existsSync(file) ? await readFile(file, 'utf8') : null;
    if (now !== null && !now.includes(MARK)) { failed += 1; console.error(`✗ /${page.address}: that address is already another page`); continue; }
    if (!live.has(page.product)) {
      if (now !== null) { await rm(file); console.log(`  removed /${page.address}: its product is not on sale`); } else console.log(`  waiting /${page.address}: publish the product first`);
      continue;
    }
    if (page.bad.length) continue; // keep the last good version
    const others = [{ address: '2027', link: 'Your 2027 by birthday, free' }, ...onSale.filter((o) => o !== page).slice(-6).map((o) => ({ address: o.address, link: o.link || live.get(o.product).title }))];
    const html = render(page, await readFile(path.join(SRC, `${page.address}.tpl`), 'utf8'), live.get(page.product), others);
    if (now?.replace(/\r\n/g, '\n').replace(BLOCK, '') !== html) { await writeFile(file, html); wrote += 1; console.log(`  ✓ ${SITE}/${page.address}`); }
  }
  await writeLlms(onSale.map((page) => ({ page, p: live.get(page.product) })));
  if (wrote) execFileSync(process.execPath, [path.join(ROOT, 'tools', 'harden-pages.mjs')], { stdio: 'ignore' });
  console.log(`landing pages: ${onSale.length} on sale, ${wrote} written, ${failed} failing`);
  process.exitCode = failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
