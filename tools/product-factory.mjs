#!/usr/bin/env node
/**
 * Product factory — turns specs in tools/product-queue.json into finished,
 * published first-party ("Digistorify Official") PDF products.
 *
 *   node tools/product-factory.mjs research [seed …]   demand phrases from Google/YouTube autocomplete
 *   node tools/product-factory.mjs status              where every queued product is in the pipeline
 *   node tools/product-factory.mjs generate [--limit=N] [--slug=x] [--concurrency=N]
 *   node tools/product-factory.mjs render   [--slug=x]
 *   node tools/product-factory.mjs pictures --slug=x           new cover and gallery only, for a live product
 *   node tools/product-factory.mjs publish  [--slug=x] [--draft] [--update] [--vendor=<house-store-slug>]
 *   node tools/product-factory.mjs assign   --vendor=<house-store-slug|first-party> [--slug=x]
 *   node tools/product-factory.mjs blog     [--limit=N]
 *   node tools/product-factory.mjs all      [--limit=N]  generate → render → publish → blog
 *
 * Pipeline, per product (all artefacts in .factory/products/<slug>/, gitignored —
 * this repo is the public website, so paid content must never be committed):
 *   generate  OpenRouter free models write the full product as Markdown. Models
 *             are rotated per product and on any failure; a cut-off answer is
 *             continued, a short one expanded, so no output limit truncates a
 *             product. Stops before the free daily request quota runs out.
 *   render    Markdown → styled A4 HTML → PDF (headless Chrome), plus a cover
 *             PNG and three "inside the product" preview PNGs for the gallery.
 *   publish   Uploads the PDF to the private `books` bucket and images to
 *             `product-images`, then inserts the products row (vendor_id NULL =
 *             first-party). Needs SUPABASE_SERVICE_ROLE_KEY.
 *   blog      Writes one genuinely useful Journal article per category batch
 *             that links the new products, published to blog_posts.
 *
 * After `all`: npm run prerender && npm run sitemap, commit, push, then
 * node tools/index-urls.mjs --wait=480 to notify Google and IndexNow.
 *
 * Env (process env, falling back to .env): OPENROUTER_API_KEY,
 * SUPABASE_SERVICE_ROLE_KEY (publish/blog), optional OPENROUTER_FREE_MODELS
 * (comma list, preferred order), CHROME_PATH.
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat, access, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { landingPages, problems } from './landing-pages.mjs';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUEUE_FILE = path.join(ROOT, 'tools', 'product-queue.json');
const OUT_DIR = path.join(ROOT, '.factory', 'products');
const BLOG_DIR = path.join(ROOT, '.factory', 'blog');
const SITE = 'https://digistorify.com';

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name, def) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return def;
  return hit.includes('=') ? hit.split('=').slice(1).join('=') : true;
};

/* ==========================================================================
   Config
   ========================================================================== */

async function loadEnv() {
  try {
    const text = await readFile(path.join(ROOT, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]]) continue;
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* no .env */ }
}

async function supabaseUrl() {
  if (process.env.SUPABASE_URL) return process.env.SUPABASE_URL.replace(/\/$/, '');
  const config = await readFile(path.join(ROOT, 'js', 'config.js'), 'utf8');
  const url = config.match(/SUPABASE_URL:\s*'([^']+)'/)?.[1];
  if (!url) throw new Error('SUPABASE_URL not found in env or js/config.js');
  return url.replace(/\/$/, '');
}

function serviceKey() {
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set. Add it to .env (Supabase dashboard → Project Settings → API Keys → Secret key, sb_secret_…; or the legacy service_role key). .env is gitignored.');
  }
  return key;
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean);
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error('Chrome not found. Set CHROME_PATH.');
  return hit;
}

async function readQueue() {
  const q = JSON.parse(await readFile(QUEUE_FILE, 'utf8'));
  let items = q.products.map((p, n) => ({ ...p, _n: n }));
  const slug = flag('slug');
  if (slug) items = items.filter((p) => p.slug === slug);
  return items;
}

const dirOf = (slug) => path.join(OUT_DIR, slug);
const fileExists = async (p) => access(p).then(() => true, () => false);
const readJson = async (p, def = null) => readFile(p, 'utf8').then(JSON.parse, () => def);
const writeJson = (p, v) => writeFile(p, JSON.stringify(v, null, 2));
// Strip only real tags: a bare "<" in prose ("< GH₵ 50") must not swallow text.
const words = (s) => String(s || '').replace(/<\/?[a-z][a-z0-9]*(\s[^<>]{0,300})?>/gi, ' ').split(/\s+/).filter(Boolean).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ==========================================================================
   OpenRouter (free models, rotated)
   ========================================================================== */

// Measured on real runs: the Nemotron Ultra/Super models write the longest,
// most structured products; small/fast models (lightning, flint, 26B MoE)
// produce thin ones, so they are never used for products.
const PREFERRED_MODELS = [
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-31b-it:free',
  'z-ai/glm-5.3:free',
];
const WEAK_MODELS = /toolcall|1\.7b|nano|lightning|flint|26b|mini|small/i;
const MIN_WORDS = 5000;

let modelCache = null;
async function freeModels() {
  if (modelCache) return modelCache;
  const fromEnv = (process.env.OPENROUTER_FREE_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean);
  let live = [];
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models');
    const data = (await res.json()).data || [];
    live = data
      .filter((m) => m.id.endsWith(':free') && !m.id.startsWith('~'))
      .filter((m) => (m.top_provider?.max_completion_tokens ?? m.context_length) >= 32000)
      .map((m) => ({ id: m.id, maxOut: m.top_provider?.max_completion_tokens ?? 32000 }));
  } catch { /* offline: fall back to the static list */ }
  const order = fromEnv.length ? fromEnv : PREFERRED_MODELS;
  const byId = new Map(live.map((m) => [m.id, m]));
  const ranked = [
    ...order.filter((id) => !live.length || byId.has(id)).map((id) => byId.get(id) || { id, maxOut: 32000 }),
    ...live.filter((m) => !order.includes(m.id) && !WEAK_MODELS.test(m.id)),
  ].filter((m) => fromEnv.includes(m.id) || !WEAK_MODELS.test(m.id));
  modelCache = ranked;
  return ranked;
}

async function quotaRemaining() {
  const res = await fetch('https://openrouter.ai/api/v1/key', {
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  });
  const data = (await res.json()).data || {};
  const free = data.free_model_daily_requests;
  return free ? free.remaining : Infinity; // paid keys have no free-request cap
}

let requestsUsed = 0;

/** One chat completion, rotating through models from `startAt` on failure. */
async function chat(messages, { startAt = 0, maxTokens = 60000, label = '' } = {}) {
  const models = await freeModels();
  const errors = [];
  for (let i = 0; i < models.length; i += 1) {
    const model = models[(startAt + i) % models.length];
    requestsUsed += 1;
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'content-type': 'application/json',
          'HTTP-Referer': SITE,
          'X-Title': 'Digistorify Product Factory',
        },
        body: JSON.stringify({
          model: model.id,
          messages,
          temperature: 0.7,
          max_tokens: Math.min(maxTokens, model.maxOut || maxTokens),
        }),
        signal: AbortSignal.timeout(20 * 60 * 1000),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.error) {
        const msg = body.error?.message || `HTTP ${res.status}`;
        errors.push(`${model.id}: ${msg}`);
        if (res.status === 429 && /per-day|daily|free-models-per-day/i.test(msg)) {
          throw Object.assign(new Error('OpenRouter free daily quota exhausted'), { quota: true });
        }
        await sleep(3000);
        continue;
      }
      const choice = body.choices?.[0];
      const text = choice?.message?.content || '';
      if (words(text) < 50) { errors.push(`${model.id}: empty answer`); continue; }
      return { text, model: model.id, finish: choice.finish_reason, modelIndex: (startAt + i) % models.length };
    } catch (err) {
      if (err.quota) throw err;
      errors.push(`${model.id}: ${err.message}`);
    }
  }
  throw new Error(`All free models failed${label ? ` for ${label}` : ''}:\n  ${errors.join('\n  ')}`);
}

/**
 * Models like to decorate examples with real banks and made-up rates. Replace
 * named banks/lenders with consistent neutral labels ("Bank A", "Bank B", …)
 * so no product attributes invented terms to a real institution. Telcos and
 * marketplaces are left alone: some products are legitimately about them.
 */
const BANK_NAMES = [
  'Standard Chartered', 'Stanbic IBTC', 'Stanbic', 'GCB Bank', 'GCB', 'Access Bank', 'Zenith Bank', 'Zenith', 'GTBank', 'GTCO',
  'Guaranty Trust Bank', 'UBA', 'Ecobank', 'Fidelity Bank', 'CalBank', 'Absa', 'First Bank', 'FirstBank', 'Kuda', 'Opay', 'OPay',
  'Palmpay', 'PalmPay', 'Moniepoint', 'Republic Bank', 'Prudential Bank', 'Consolidated Bank', 'ADB', 'Equity Bank', 'KCB', 'Barclays',
];
function scrubBanks(text) {
  const labels = new Map();
  let out = text;
  for (const name of BANK_NAMES) {
    const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b(?:\\s+Bank)?`, 'g');
    if (!re.test(out)) continue;
    const root = name.replace(/\s+(Bank|IBTC)$/, '');
    if (!labels.has(root)) labels.set(root, `Bank ${String.fromCharCode(65 + labels.size)}`);
    out = out.replace(re, labels.get(root));
  }
  return out.replace(/\b(Bank [A-Z])(?:\s+Bank)+/g, '$1');
}

/** Strip reasoning blocks, wrapper fences and chatty preambles. */
function cleanMarkdown(text) {
  // Models emit non-breaking hyphens (U+2011) and odd spaces; normalise them so
  // headings like "Quick-reference summary" are matchable and render cleanly.
  let t = String(text).replace(/[‐‑‒]/g, '-').replace(/[  ]/g, ' ')
    .replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  t = t.replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/i, '');
  const firstHeading = t.search(/^#\s+/m);
  if (firstHeading > 0) t = t.slice(firstHeading);
  return t.trim();
}

/* ==========================================================================
   generate
   ========================================================================== */

const FORMAT_RULES = `
FORMAT — use ONLY this Markdown subset (it is rendered to a print PDF):
- "# " once, for the product title. "## " for each chapter/section. "### " and "#### " inside.
- Paragraphs, **bold**, *italic*, bullet lists "- ", numbered lists "1. ".
- Checklists: "- [ ] item".
- Tables: GitHub pipe tables with a header separator row. Use them a lot: example budgets, trackers, comparisons, schedules.
- Fill-in worksheets — a fenced block:
  :::worksheet Worksheet title
  Field label: ________
  Another field: ________
  | Column | Column |
  |---|---|
  |  |  |
  :::
- Worked examples: ":::example Title" … ":::". Tips: ":::tip Title" … ":::". Warnings: ":::warning Title" … ":::".
- Copy-ready templates, scripts, emails or prompts: ":::template Title" … ":::" (one per template/script).
- Never use HTML, images or links to images.`;

function productPrompt(spec) {
  const kind = {
    guide: 'a complete, practical guide',
    workbook: 'a complete workbook: teaching sections followed by printable worksheets',
    templates: 'a complete template pack: every template written out in full and ready to use, with instructions',
    prompts: 'a complete prompt pack: every prompt written out in full, numbered, ready to copy',
  }[spec.format] || 'a complete, practical guide';

  return [
    {
      role: 'system',
      content: `You are a senior non-fiction author and instructional designer writing paid digital products for Digistorify, a digital products marketplace with many buyers in Ghana, Nigeria and across Africa as well as worldwide. You write in clear, warm, plain English. You are concrete: numbers, worked examples, filled-in sample tables, exact steps. You never pad. You never invent statistics, studies, quotes, testimonials, laws, fees or prices presented as current facts; where a figure would be illustrative, label it "example". Never attach rates, fees, prices or policies to a named real company, bank, app or institution — use generic labels ("Bank A", "a mobile money lender") in examples. For legal, tax, visa, health and financial topics you give general education and tell the reader to confirm current rules with the official source. Use local examples (GH₵, ₦, MoMo, local foods, local job titles) where relevant, alongside global ones.`,
    },
    {
      role: 'user',
      content: `Write ${kind}.

TITLE: ${spec.title}
SUBTITLE: ${spec.subtitle}
FOR: ${spec.audience}
BUYERS SEARCHED FOR: ${spec.demand.join('; ')}
MUST INCLUDE: ${spec.must_include}

REQUIREMENTS
- Length: 6,000–9,000 words. This is a paid product; it must feel complete and substantial.
- Structure: start with "# ${spec.title}", then "## How to use this ${spec.format === 'prompts' ? 'prompt pack' : spec.format}", then 8–14 "## " chapters, then "## Quick-reference summary" and "## Next steps".
- Include at least 6 :::worksheet blocks, at least 5 tables with realistic sample rows, at least 3 checklists and at least 3 :::example blocks${spec.format === 'templates' || spec.format === 'prompts' ? ', and every template/prompt inside :::template blocks' : ''}.
- Every chapter must end with a short action step.
- Do not mention that you are an AI and do not address these instructions.
${FORMAT_RULES}

When the whole product is finished, write the line <!-- END --> on its own and nothing after it.`,
    },
  ];
}

async function generateOne(spec, startAt) {
  const dir = dirOf(spec.slug);
  await mkdir(dir, { recursive: true });
  const messages = productPrompt(spec);
  const calls = [];

  let first = await chat(messages, { startAt, label: spec.slug });
  calls.push({ model: first.model, finish: first.finish });
  let text = cleanMarkdown(first.text);

  // Continue a cut-off answer (finish_reason "length" or no END marker).
  for (let i = 0; i < 2 && (first.finish === 'length' || !/<!--\s*END\s*-->/.test(text)) && words(text) < 9000; i += 1) {
    const more = await chat([
      ...messages,
      { role: 'assistant', content: text },
      { role: 'user', content: 'Continue exactly where you stopped, mid-sentence if needed. Do not repeat anything already written and do not restart the title. Keep the same format rules. Finish the remaining chapters, the "Quick-reference summary" and "Next steps", then write <!-- END -->.' },
    ], { startAt: first.modelIndex, label: `${spec.slug} (continue)` });
    calls.push({ model: more.model, finish: more.finish, step: 'continue' });
    text = `${text}\n\n${cleanMarkdown(more.text).replace(/^#\s+.*\n/, '')}`;
    first = more;
  }

  // Expand a complete-but-thin answer (up to twice).
  for (let pass = 0; pass < 2 && words(text) < MIN_WORDS; pass += 1) {
    const more = await chat([
      ...messages,
      { role: 'assistant', content: text },
      { role: 'user', content: pass === 0
        ? `This is too short for a paid product (${words(text)} words). Write 3 additional "## " chapters that go deeper (advanced techniques, common mistakes and fixes, a fully worked case study), plus 3 more :::worksheet blocks and 2 more tables, in the same format. At least 2,000 words. Output only the new chapters, then <!-- END -->.`
        : `Still too short (${words(text)} words). Write 2 more "## " chapters: "Real-life scenarios" (4 detailed scenarios, each with a filled-in table and the reasoning) and "Templates and printables" (at least 4 :::worksheet or :::template blocks the reader can use straight away). At least 1,800 words. Output only the new chapters, then <!-- END -->.` },
    ], { startAt: first.modelIndex + 1 + pass, label: `${spec.slug} (expand)` });
    calls.push({ model: more.model, finish: more.finish, step: 'expand' });
    const extra = cleanMarkdown(more.text).replace(/^#\s+.*\n/, '');
    text = text.replace(/<!--\s*END\s*-->\s*$/, '').replace(/(\n##\s+Quick-reference summary)/i, `\n\n${extra.replace(/<!--\s*END\s*-->/g, '')}\n$1`);
    if (!/Quick-reference summary/i.test(text)) text += `\n\n${extra}`;
  }

  text = normalizeContent(scrubBanks(text.replace(/<!--\s*END\s*-->/g, '').trim()));
  await writeFile(path.join(dir, 'content.md'), `${text}\n`);
  const stats = contentStats(text);
  await writeJson(path.join(dir, 'meta.json'), { slug: spec.slug, generatedAt: new Date().toISOString(), calls, ...stats });
  return stats;
}

/**
 * Final shape of a product: normalised characters, and the closing sections
 * ("Quick-reference summary", "Next steps") always last — expansion passes can
 * otherwise land after them.
 */
function normalizeContent(md) {
  const text = cleanMarkdown(md);
  const [head, ...sections] = text.split(/\n(?=##\s)/);
  const isClosing = (s) => /^##\s+(quick.?reference|next steps)/i.test(s);
  const order = (s) => (/^##\s+quick.?reference/i.test(s) ? 0 : 1);
  const body = sections.filter((s) => !isClosing(s));
  const closing = sections.filter(isClosing).sort((a, b) => order(a) - order(b));
  return [head, ...body, ...closing].map((s) => s.trim()).join('\n\n');
}

function contentStats(md) {
  return {
    words: words(md),
    chapters: (md.match(/^##\s+/gm) || []).length,
    worksheets: (md.match(/^:::worksheet/gm) || []).length,
    tables: (md.match(/^\|[\s:-]+\|[\s|:-]*$/gm) || []).length,
    checklists: (md.match(/^\s*- \[ \]/gm) || []).length,
    templates: (md.match(/^:::template/gm) || []).length,
    examples: (md.match(/^:::example/gm) || []).length,
  };
}

async function cmdGenerate() {
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set.');
  const limit = Number(flag('limit', Infinity));
  const concurrency = Math.max(1, Number(flag('concurrency', 3)));
  const all = await readQueue();
  const todo = [];
  for (const spec of all) {
    if (spec.format === 'pack') continue; // designed packs are built by hand, never by a text model
    if (!(await fileExists(path.join(dirOf(spec.slug), 'content.md')))) todo.push(spec);
  }
  const models = await freeModels();
  let remaining = await quotaRemaining();
  console.log(`generate: ${todo.length} to write · free-model requests left today: ${remaining} · models: ${models.map((m) => m.id).join(', ')}`);

  const batch = todo.slice(0, limit);
  let next = 0;
  let stopped = false;
  const worker = async (w) => {
    while (!stopped && next < batch.length) {
      // Each product needs 1 request, occasionally 2–3. Keep 2 in reserve.
      if (remaining !== Infinity && remaining - requestsUsed < 3) {
        stopped = true;
        console.log('generate: stopping — free daily request quota nearly used. Run again after it resets (00:00 UTC).');
        break;
      }
      const spec = batch[next];
      const index = next;
      next += 1;
      const t0 = Date.now();
      try {
        const s = await generateOne(spec, index);
        console.log(`  ✓ ${spec.slug} — ${s.words} words, ${s.chapters} ch, ${s.worksheets} worksheets, ${s.tables} tables (${Math.round((Date.now() - t0) / 1000)}s)`);
      } catch (err) {
        console.log(`  ✗ ${spec.slug} — ${err.message.split('\n')[0]}`);
        if (err.quota) { stopped = true; break; }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, batch.length) }, (_, w) => worker(w)));
  console.log(`generate: done · requests used this run: ${requestsUsed}`);
}

/* ==========================================================================
   Markdown → HTML (the restricted subset the prompt asks for)
   ========================================================================== */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/_{4,}/g, '<span class="fill"></span>');
}

const slugify = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

function mdToHtml(md, toc = []) {
  const lines = String(md).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const isSep = (l) => /^\s*\|[\s:|-]+\|\s*$/.test(l) && l.includes('-');
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = line.match(/^:::(worksheet|example|tip|warning|template|note)\s*(.*)$/i);
    if (fence) {
      const kind = fence[1].toLowerCase();
      const title = fence[2].trim();
      const body = [];
      i += 1;
      while (i < lines.length && !/^:::\s*$/.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      const label = { worksheet: 'Worksheet', example: 'Worked example', tip: 'Tip', warning: 'Important', template: 'Template', note: 'Note' }[kind];
      out.push(`<section class="box box--${kind}"><div class="box__label">${label}</div>${title ? `<h4 class="box__title">${inline(title)}</h4>` : ''}${mdToHtml(body.join('\n'))}</section>`);
      continue;
    }
    if (/^```/.test(line)) {
      const body = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      out.push(`<pre>${esc(body.join('\n'))}</pre>`);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      const text = h[2].replace(/\s*#+\s*$/, '');
      const id = slugify(text);
      if (level === 2) toc.push({ id, text });
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      i += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr>'); i += 1; continue; }
    if (isTableRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) { rows.push(cells(lines[i])); i += 1; }
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) { body.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
      out.push(`<blockquote>${mdToHtml(body.join('\n'))}</blockquote>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const start = ordered ? Number(line.match(/^\s*(\d+)/)[1]) : 1; // keep numbering across blocks (prompt packs)
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
        i += 1;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) { item += ` ${lines[i].trim()}`; i += 1; }
        items.push(item);
      }
      const task = items.every((t) => /^\[[ xX]\]/.test(t));
      if (task) {
        out.push(`<ul class="checklist">${items.map((t) => `<li><span class="cb"></span>${inline(t.replace(/^\[[ xX]\]\s*/, ''))}</li>`).join('')}</ul>`);
      } else {
        const tag = ordered ? 'ol' : 'ul';
        out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.map((t) => `<li>${inline(t.replace(/^\[[ xX]\]\s*/, '☐ '))}</li>`).join('')}</${tag}>`);
      }
      continue;
    }
    // Worksheet-style "Label: ____" lines stay one per line.
    if (/_{4,}/.test(line)) { out.push(`<p class="fillrow">${inline(line)}</p>`); i += 1; continue; }
    const para = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|:::|```|\s*>|\s*([-*+]|\d+[.)])\s+|\s*\|)/.test(lines[i]) && !/_{4,}/.test(lines[i])) { para.push(lines[i]); i += 1; }
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return out.join('\n');
}

/* ==========================================================================
   render
   ========================================================================== */

const PALETTES = {
  'Spreadsheets & Models': ['#0b3d2e', '#1f8a5b', '#e8f6ef'],
  'Printables & Planners': ['#4a1d3f', '#c0397b', '#fbeaf2'],
  'Ebooks & Guides': ['#0d2a4a', '#2f6fb5', '#e9f1fb'],
  'Business & Legal Documents': ['#2b2118', '#b5651d', '#f8efe6'],
  'Templates & Themes': ['#24163f', '#6a43c9', '#efe9fb'],
  'AI Prompts & Models': ['#071f2b', '#0f9bb3', '#e5f7fa'],
  'Marketing & Ad Creatives': ['#3d0f12', '#d9413b', '#fdeceb'],
};
// One palette per product (not per category), stepped by 5 so neighbours differ.
const PRODUCT_PALETTES = [
  ['#0d2a4a', '#2f6fb5', '#e9f1fb'], ['#0b3d2e', '#1f8a5b', '#e8f6ef'], ['#4a1d3f', '#c0397b', '#fbeaf2'],
  ['#2b2118', '#d98a1d', '#fbf1e3'], ['#24163f', '#6a43c9', '#efe9fb'], ['#071f2b', '#0f9bb3', '#e5f7fa'],
  ['#3d0f12', '#e2553f', '#fdeceb'], ['#2a3311', '#7fa323', '#f2f7e4'], ['#1c1c1e', '#d9a52c', '#faf5e6'],
  ['#08323a', '#14a596', '#e3f7f4'], ['#4a1f12', '#d9692e', '#fcefe6'], ['#26303d', '#e0566f', '#fdecef'],
];
const productPalette = (spec) => (spec._n == null ? PALETTES[spec.category] || PRODUCT_PALETTES[0] : PRODUCT_PALETTES[(spec._n * 5) % PRODUCT_PALETTES.length]);

function baseCss([dark, accent, tint]) {
  return `
  @page { size: A4; margin: 18mm 16mm 20mm; @bottom-center { content: counter(page); font: 9pt Inter, Arial, sans-serif; color: #888; } }
  @page :first { margin: 0; @bottom-center { content: none; } }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Segoe UI', Inter, Arial, sans-serif; color: #1d2433; font-size: 10.6pt; line-height: 1.6; margin: 0; }
  h1, h2, h3, h4 { color: ${dark}; line-height: 1.25; font-family: Georgia, 'Times New Roman', serif; }
  h1 { font-size: 26pt; margin: 0 0 6pt; }
  h2 { font-size: 19pt; margin: 0 0 12pt; padding-bottom: 6pt; border-bottom: 3px solid ${accent}; break-before: page; }
  h3 { font-size: 13.5pt; margin: 18pt 0 6pt; }
  h4 { font-size: 11.5pt; margin: 12pt 0 4pt; }
  p { margin: 0 0 8pt; }
  a { color: ${accent}; }
  code { background: ${tint}; padding: 0 3px; border-radius: 3px; font-size: 9.5pt; }
  pre { background: #0f172a; color: #e2e8f0; padding: 10pt; border-radius: 6px; font-size: 8.8pt; white-space: pre-wrap; break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; margin: 8pt 0 12pt; font-size: 9.4pt; break-inside: auto; }
  th { background: ${dark}; color: #fff; text-align: left; padding: 5pt 6pt; }
  td { border-bottom: 1px solid #dfe3ea; padding: 5pt 6pt; vertical-align: top; }
  tr:nth-child(even) td { background: #f7f8fb; }
  tr { break-inside: avoid; }
  ul, ol { margin: 0 0 9pt 16pt; padding: 0; }
  li { margin-bottom: 3pt; }
  ul.checklist { list-style: none; margin-left: 0; }
  ul.checklist li { display: flex; gap: 8pt; align-items: flex-start; }
  .cb { flex: 0 0 11pt; height: 11pt; border: 1.6px solid ${accent}; border-radius: 2px; margin-top: 3pt; }
  blockquote { margin: 10pt 0; padding: 8pt 12pt; border-left: 4px solid ${accent}; background: ${tint}; }
  .box { border: 1.5px solid ${accent}; border-radius: 8px; padding: 10pt 12pt 6pt; margin: 12pt 0; break-inside: avoid; background: #fff; }
  .box--worksheet { border-style: dashed; background: #fffdf7; border-color: #c9a227; }
  .box--example { background: ${tint}; }
  .box--tip { border-color: #1f8a5b; background: #eefaf3; }
  .box--warning { border-color: #c0392b; background: #fdf0ee; }
  .box--template { border-color: ${dark}; background: #fbfbfd; }
  .box__label { font: 700 7.5pt Inter, Arial, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: ${accent}; }
  .box--worksheet .box__label { color: #9a7b10; }
  .box__title { margin: 2pt 0 6pt; font-family: 'Segoe UI', Arial, sans-serif; }
  .fill { display: inline-block; min-width: 46%; border-bottom: 1px solid #8b93a3; height: 12pt; vertical-align: bottom; }
  .fillrow { margin: 0 0 9pt; }
  .box--worksheet td { height: 20pt; }
  `;
}

/* ==========================================================================
   Stock photography (Unsplash) — topic pools
   --------------------------------------------------------------------------
   Only api.unsplash.com calls count against the 50/hour demo limit; image
   files (images.unsplash.com) are free. So instead of searching per product,
   each topic ("finance", "careers", …) keeps a pool in
   .factory/photo-pools/<topic>.json, filled 30 photos per search request.
   Every product in that topic picks its best-matching unused photos from the
   pool, and the pool only searches again when it runs out of relevant ones.

   The API guidelines require a download ping (also a counted call) for each
   photo actually used. Pings are queued in pending-pings.json and sent within
   whatever quota remains, now or on a later run ("asynchronously", as the
   guidelines recommend), so rendering never waits on the hourly limit.
   Free-licence photos only; photographers are credited in the PDF.
   ========================================================================== */

const POOL_DIR = path.join(ROOT, '.factory', 'photo-pools');
const PINGS_FILE = path.join(POOL_DIR, 'pending-pings.json');

// Seed searches per topic. A product's own image_query is searched first and
// joins its topic pool, so later products in the topic reuse those results.
const PHOTO_POOLS = {
  finance: ['african woman counting money', 'black man budgeting notebook', 'african couple finances', 'black woman savings', 'stock market trading screen'],
  careers: ['african job interview', 'black professional office', 'african woman office laptop', 'black man business suit portrait'],
  business: ['african entrepreneur', 'african small business owner', 'african market trader', 'black business owner shop'],
  freelance: ['black freelancer laptop', 'african woman working from home', 'black woman remote work', 'african man laptop cafe'],
  creative: ['black graphic designer', 'video editing desk', 'african photographer camera', 'creative studio workspace'],
  tech: ['african student laptop', 'black software developer', 'artificial intelligence technology', 'programmer coding screen'],
  marketing: ['african content creator smartphone', 'social media marketing phone', 'black woman filming video', 'digital marketing laptop'],
  education: ['african students classroom', 'black student studying', 'african teacher classroom', 'university library study'],
  planning: ['planner notebook desk', 'black woman journaling', 'calendar planning desk', 'organized desk workspace'],
  lifestyle: ['african wedding', 'passport travel documents', 'healthy african food', 'car mechanic workshop', 'travel suitcase packing'],
};

function poolOf(spec) {
  if (spec.photo_pool && PHOTO_POOLS[spec.photo_pool]) return spec.photo_pool;
  const t = `${spec.slug} ${spec.title} ${(spec.tags || []).join(' ')}`.toLowerCase();
  if (/budget|debt|money|invest|saving|trading|paycheck|finance|income/.test(t)) return 'finance';
  if (/interview|resume|\bcv\b|job|career/.test(t)) return 'careers';
  if (/designer|video|photo|youtube|creative/.test(t)) return 'creative';
  if (/freelanc|virtual assistant|client/.test(t)) return 'freelance';
  if (/chatgpt|\bai\b|prompt|coding|developer/.test(t)) return 'tech';
  if (/marketing|instagram|tiktok|social media|email|content/.test(t)) return 'marketing';
  if (/student|study|teacher|research/.test(t)) return 'education';
  if (/planner|calendar|checklist/.test(t)) return 'planning';
  if (/business|shop|seller|invoice|pricing|inventory/.test(t)) return 'business';
  return 'lifestyle';
}

let unsplashRemaining = Infinity;
async function unsplash(pathAndQuery) {
  if (unsplashRemaining <= 0) throw Object.assign(new Error('Unsplash hourly request limit reached; run again in about an hour'), { imageQuota: true });
  const res = await fetch(`https://api.unsplash.com${pathAndQuery}`, {
    headers: { authorization: `Client-ID ${process.env.UNSPLASH_ACCESS_KEY}`, 'accept-version': 'v1' },
  });
  const left = Number(res.headers.get('x-ratelimit-remaining'));
  if (Number.isFinite(left)) unsplashRemaining = left;
  if (res.status === 403 || res.status === 429) {
    unsplashRemaining = 0;
    throw Object.assign(new Error('Unsplash hourly request limit reached; run again in about an hour'), { imageQuota: true });
  }
  if (!res.ok) throw new Error(`Unsplash ${res.status}: ${(await res.text()).slice(0, 120)}`);
  return res.json();
}

const imageQuery = (spec) => spec.image_query || `${spec.title.split(/[:—–-]/)[0]} ${spec.tags?.[0] || ''}`.trim();

const PHOTO_STOP = new Set(['and', 'the', 'for', 'with', 'of', 'a', 'an', 'to', 'in', 'on', 'your', 'you', 'how', 'kit', 'pack', 'guide', 'workbook', 'template', 'templates', 'planner', 'from', 'questions', 'answers', 'model', 'plus', '2027', '365']);
// Audience words: a bonus, never enough on their own to make a photo relevant.
const AUDIENCE = /\b(african|africa|black|ghana|ghanaian|nigeria|nigerian)\b/;
const GENERIC = new Set(['african', 'africa', 'black', 'ghana', 'ghanaian', 'nigeria', 'nigerian', 'woman', 'man', 'person', 'people', 'young']);
const stemWord = (w) => w.replace(/(ing|ers|er|es|s)$/, '');
const wordsOf = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !PHOTO_STOP.has(w) && !GENERIC.has(w));

/** Keep only what we need from a search hit (no API call needed to use it later). */
function poolEntry(r) {
  return {
    id: r.id, raw: r.urls.raw, likes: r.likes || 0,
    text: `${r.alt_description || ''} ${r.description || ''} ${(r.tags || []).map((t) => t.title).join(' ')}`.toLowerCase(),
    alt: r.alt_description || '', author: r.user.name, authorUrl: r.user.links.html, photoUrl: r.links.html,
    ping: r.links.download_location,
  };
}

async function searchIntoPool(pool, query, page) {
  const data = await unsplash(`/search/photos?${new URLSearchParams({ query, page: String(page), per_page: '30', content_filter: 'high' })}`);
  const have = new Set(pool.photos.map((p) => p.id));
  const fresh = (data.results || [])
    .filter((r) => !r.premium && !r.plus && !/plus\.unsplash\.com/.test(r.urls?.raw || '')
      && r.user?.name && !/unavailable/i.test(r.user.name) && !have.has(r.id))
    .map(poolEntry);
  pool.photos.push(...fresh);
  pool.searched[query] = page;
  return fresh.length;
}

async function usedPhotoIds(exceptDir) {
  const taken = new Set();
  for (const other of await readdir(OUT_DIR)) {
    if (path.join(OUT_DIR, other) === exceptDir) continue;
    for (const im of (await readJson(path.join(OUT_DIR, other, 'images.json'), []))) taken.add(im.id);
  }
  return taken;
}

async function pickPhotos(spec, dir, want = 3) {
  const topic = poolOf(spec);
  const file = path.join(POOL_DIR, `${topic}.json`);
  const pool = await readJson(file, { topic, searched: {}, photos: [] });
  const taken = await usedPhotoIds(dir);

  // Product keywords: its own photo query counts double, title/tags once.
  const primary = new Set(wordsOf(imageQuery(spec)).map(stemWord));
  const secondary = new Set([...wordsOf(spec.title), ...wordsOf((spec.tags || []).join(' '))].map(stemWord));
  const score = (p) => {
    if (/black and white|monochrome|grayscale|greyscale/.test(p.text)) return 0; // clashes with colour covers
    // Whole-word matching on stems: a substring test let "car" match
    // "headscarf" and "card", putting a meal photo on a car manual.
    const words = new Set(p.text.split(/[^a-z0-9]+/).filter(Boolean).map(stemWord));
    let s = 0;
    let prim = 0;
    for (const w of primary) if (words.has(w)) { s += 2; prim += 1; }
    for (const w of secondary) if (!primary.has(w) && words.has(w)) s += 1;
    if (s === 0) return 0;
    // Title/tag-only matches (e.g. an abstract "youtube banner" wallpaper)
    // never count as strong picks: they only fill gaps via ranked(1).
    if (!prim) s = Math.min(s, 1);
    return s + (AUDIENCE.test(p.text) ? 1.5 : 0) + Math.min(p.likes, 500) / 1000;
  };
  const ranked = (min = 2) => pool.photos.filter((p) => !taken.has(p.id)).map((p) => ({ p, s: score(p) }))
    .filter((x) => x.s >= min).sort((a, b) => b.s - a.s).map((x) => x.p);

  // Search only when the pool can't serve this product: its own query first,
  // then the topic seeds, then deeper pages of its own query.
  const queries = [imageQuery(spec), ...PHOTO_POOLS[topic]];
  let searches = 0;
  try {
    while (ranked().length < want && searches < 3) {
      const next = queries.find((q) => !pool.searched[q])
        ?? ((pool.searched[queries[0]] || 0) < 3 ? queries[0] : null);
      if (!next) break;
      await searchIntoPool(pool, next, (pool.searched[next] || 0) + 1);
      searches += 1;
    }
  } catch (err) {
    if (!err.imageQuota || !ranked().length) { await mkdir(POOL_DIR, { recursive: true }); await writeJson(file, pool); throw err; }
  }
  await mkdir(POOL_DIR, { recursive: true });
  await writeJson(file, pool);
  // Fill any shortfall with weaker (title/tag-only) matches rather than ship photo-less.
  const picks = ranked();
  for (const p of ranked(1)) if (picks.length < want && !picks.includes(p)) picks.push(p);
  return { topic, picks: picks.slice(0, want), searches };
}

/** Send queued download pings within the remaining hourly quota. */
async function flushPings() {
  const pending = await readJson(PINGS_FILE, []);
  let sent = 0;
  while (pending.length) {
    try {
      const u = new URL(pending[0].url);
      await unsplash(`${u.pathname}${u.search}`);
    } catch (err) {
      if (err.imageQuota) break;
      console.log(`  · ping for ${pending[0].id} failed: ${err.message}`);
    }
    pending.shift();
    sent += 1;
  }
  await mkdir(POOL_DIR, { recursive: true });
  await writeJson(PINGS_FILE, pending);
  return { sent, left: pending.length };
}

async function productImages(spec, dir) {
  const file = path.join(dir, 'images.json');
  const cached = await readJson(file);
  if (cached) return cached;
  if (!process.env.UNSPLASH_ACCESS_KEY) return [];

  const { topic, picks, searches } = await pickPhotos(spec, dir);
  await mkdir(path.join(dir, 'images'), { recursive: true });
  const images = [];
  for (const [k, p] of picks.entries()) {
    const size = k === 0 ? '&w=1400&h=1750&q=70' : '&w=1400&h=600&q=66';
    const res = await fetch(`${p.raw}&fm=jpg&fit=crop&crop=faces,entropy${size}`); // image files: not rate-limited
    if (!res.ok) continue;
    const rel = `images/photo-${k + 1}.jpg`;
    await writeFile(path.join(dir, rel), Buffer.from(await res.arrayBuffer()));
    images.push({
      id: p.id, file: rel, alt: p.alt, author: p.author,
      authorUrl: `${p.authorUrl}?utm_source=digistorify&utm_medium=referral`,
      photoUrl: `${p.photoUrl}?utm_source=digistorify&utm_medium=referral`,
    });
  }
  await writeJson(file, images);
  const pending = await readJson(PINGS_FILE, []);
  pending.push(...picks.slice(0, images.length).map((p) => ({ id: p.id, url: p.ping, slug: spec.slug })));
  await mkdir(POOL_DIR, { recursive: true });
  await writeJson(PINGS_FILE, pending);
  console.log(`  · ${spec.slug}: ${images.length} photos from the "${topic}" pool (${searches} search${searches === 1 ? '' : 'es'})`);
  return images;
}

/** photos — send queued download pings; report pool sizes. */
async function cmdPhotos() {
  if (!process.env.UNSPLASH_ACCESS_KEY) throw new Error('UNSPLASH_ACCESS_KEY not set');
  const r = await flushPings();
  console.log(`download pings sent: ${r.sent}, still queued: ${r.left}`);
  await mkdir(POOL_DIR, { recursive: true });
  for (const f of (await readdir(POOL_DIR)).filter((n) => n.endsWith('.json') && n !== 'pending-pings.json')) {
    const pool = await readJson(path.join(POOL_DIR, f));
    console.log(`  pool ${pool.topic.padEnd(10)} ${String(pool.photos.length).padStart(4)} photos, ${Object.keys(pool.searched).length} searches`);
  }
}

const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/**
 * Covers rotate through COVER_LAYOUTS and PRODUCT_PALETTES by queue position,
 * so neighbouring products in the catalogue never share a layout or colour
 * (5 layouts × 12 palettes = 60 distinct looks before anything repeats).
 */
const COVER_LAYOUTS = ['band', 'frame', 'overlay', 'split', 'circle'];
const coverLayout = (spec) => COVER_LAYOUTS[(spec._n ?? 0) % COVER_LAYOUTS.length];

function coverHtml(spec, stats, pages, { standalone, photo }) {
  const [dark, accent, tint] = productPalette(spec);
  const layout = coverLayout(spec);
  const px = (n) => `${standalone ? n : +(n * 0.4).toFixed(1)}px`;
  const long = spec.title.length > 48;
  const light = layout === 'frame';
  const ink = light ? dark : '#fff';
  const img = photo
    ? `url('${photo}') center/cover no-repeat`
    : `radial-gradient(circle at 75% 25%, ${rgba(accent, 0.9)} 0 22%, transparent 23%), radial-gradient(circle at 15% 85%, ${rgba('#ffffff', 0.12)} 0 30%, transparent 31%), linear-gradient(140deg, ${accent}, ${dark})`;
  const facts = [`${pages || '–'} pages`, stats.worksheets && `${stats.worksheets} worksheets`, stats.tables && `${stats.tables} tables`,
    spec.format === 'prompts' ? 'copy-ready prompts' : (stats.templates ? `${stats.templates} templates` : stats.checklists && `${stats.checklists} checklist items`)].filter(Boolean);

  const label = (style = '') => `<div style="font-weight:700;letter-spacing:.22em;font-size:${px(24)};text-transform:uppercase;${style}">${esc(spec.category)}</div>`;
  const title = (size = 1) => `<div style="font-family:Georgia,serif;font-weight:700;font-size:${px(Math.round((long ? 84 : 100) * size))};line-height:1.06;text-wrap:balance;color:${ink}">${esc(spec.title)}</div>`;
  const subtitle = (size = 1) => `<div style="margin-top:${px(28)};font-size:${px(Math.round(38 * size))};line-height:1.35;color:${ink};opacity:.9">${esc(spec.subtitle)}</div>`;
  const pills = (style) => `<div style="margin-top:${px(44)};display:flex;gap:${px(14)};flex-wrap:wrap">${facts.map((t) => `<span style="border-radius:999px;padding:${px(9)} ${px(24)};font-size:${px(26)};font-weight:600;${style}">${t}</span>`).join('')}</div>`;
  const footer = (color = ink, edition = true) => `<div style="display:flex;justify-content:space-between;align-items:flex-end;font-size:${px(28)};color:${color}"><div><strong style="font-size:${px(38)}">Digistorify</strong><br><span style="opacity:.75">digistorify.com</span></div>${edition ? '<div style="opacity:.75">2026/27 edition</div>' : ''}</div>`;
  const pad = px(84);
  const outlinePills = 'border:2px solid rgba(255,255,255,.6);color:#fff';

  let inner;
  if (layout === 'band') {
    // Photo across the top 55%, solid panel below with an accent seam.
    inner = `
      <div style="position:absolute;left:0;right:0;top:0;height:55%;background:${img}"></div>
      <div style="position:absolute;left:${pad};top:${px(70)};background:${accent};color:#fff;padding:${px(12)} ${px(26)};border-radius:${px(8)}">${label('letter-spacing:.18em')}</div>
      <div style="position:absolute;left:0;right:0;top:55%;bottom:0;background:${dark};border-top:${px(14)} solid ${accent}"></div>
      <div style="position:absolute;left:${pad};right:${pad};top:calc(55% + ${px(70)});bottom:${px(70)};display:flex;flex-direction:column">
        ${title(0.86)}${subtitle(0.95)}${pills(outlinePills)}<div style="flex:1"></div>${footer()}
      </div>`;
  } else if (layout === 'frame') {
    // Light cover: framed photo on a tinted page, dark type.
    inner = `
      <div style="position:absolute;inset:0;background:${tint}"></div>
      <div style="position:absolute;right:0;top:0;width:38%;height:46%;background:${accent}"></div>
      <div style="position:absolute;left:${pad};right:${pad};top:${px(150)};height:44%;background:${img};border-radius:${px(28)};box-shadow:0 ${px(30)} ${px(70)} ${rgba(dark, 0.28)}"></div>
      <div style="position:absolute;left:${pad};top:${px(66)};color:${dark}">${label()}</div>
      <div style="position:absolute;left:${pad};right:${pad};top:calc(${px(150)} + 44% + ${px(64)});bottom:${px(70)};display:flex;flex-direction:column">
        <div style="width:${px(110)};height:${px(8)};background:${accent};margin-bottom:${px(30)}"></div>
        ${title(0.86)}${subtitle(0.95)}${pills(`border:2px solid ${rgba(dark, 0.35)};color:${dark}`)}<div style="flex:1"></div>${footer(dark)}
      </div>`;
  } else if (layout === 'overlay') {
    // Full-bleed photo kept clear in the top half; type sits on a bottom fade.
    inner = `
      <div style="position:absolute;inset:0;background:${img}"></div>
      <div style="position:absolute;inset:0;background:linear-gradient(180deg, ${rgba(dark, 0.35)} 0%, transparent 16%, transparent 40%, ${rgba(dark, 0.88)} 62%, ${dark} 100%)"></div>
      <div style="position:absolute;inset:${pad};display:flex;flex-direction:column;text-shadow:0 2px 18px rgba(0,0,0,.35)">
        <div style="align-self:flex-start;border-bottom:${px(6)} solid ${accent};padding-bottom:${px(10)};color:#fff">${label()}</div>
        <div style="flex:1"></div>${title()}${subtitle()}${pills(`${outlinePills};background:rgba(0,0,0,.25)`)}<div style="height:${px(70)}"></div>${footer()}
      </div>`;
  } else if (layout === 'split') {
    // Colour column on the left, full-height photo strip on the right.
    inner = `
      <div style="position:absolute;inset:0;background:${dark}"></div>
      <div style="position:absolute;right:0;top:0;bottom:0;width:46%;background:${img}"></div>
      <div style="position:absolute;right:46%;top:0;bottom:0;width:${px(16)};background:${accent}"></div>
      <div style="position:absolute;left:${pad};top:${px(84)};bottom:${px(70)};width:calc(54% - ${px(84)} - ${px(56)});display:flex;flex-direction:column">
        <div style="color:${accent}">${label()}</div><div style="flex:.6"></div>
        ${title(0.78)}${subtitle(0.9)}${pills(`background:${rgba(accent, 0.22)};color:#fff`)}<div style="flex:1"></div>${footer('#fff', false)}
      </div>`;
  } else {
    // Bold accent field, big type up top, photo in a ringed circle below.
    inner = `
      <div style="position:absolute;inset:0;background:linear-gradient(155deg, ${accent} 0%, ${accent} 30%, ${dark} 92%)"></div>
      <div style="position:absolute;inset:0;background:linear-gradient(180deg, ${rgba(dark, 0.28)}, transparent 45%)"></div>
      <div style="position:absolute;right:-8%;bottom:7%;width:62%;aspect-ratio:1;border-radius:50%;background:${img};border:${px(18)} solid #fff;box-shadow:0 ${px(24)} ${px(60)} rgba(0,0,0,.3)"></div>
      <div style="position:absolute;left:${pad};right:${pad};top:${px(84)};display:flex;flex-direction:column">
        <div style="color:#fff;opacity:.9">${label()}</div><div style="height:${px(60)}"></div><div style="text-shadow:0 2px 14px rgba(0,0,0,.3)">${title(0.92)}</div><div style="max-width:78%">${subtitle(0.95)}</div>
      </div>
      <div style="position:absolute;left:${pad};bottom:${px(70)};width:42%;display:flex;flex-direction:column">
        ${pills(`background:${rgba(dark, 0.55)};color:#fff`)}<div style="height:${px(50)}"></div>${footer('#fff', false)}
      </div>`;
  }

  return `
  <div class="cover" style="width:${standalone ? '1200px' : '210mm'};height:${standalone ? '1500px' : '297mm'};background:${dark};color:#fff;position:relative;overflow:hidden;font-family:'Segoe UI',Arial,sans-serif;${standalone ? '' : 'break-after:page;'}">
    ${inner}
  </div>`;
}

/** Put interior photos under the opening heading of chosen chapters. */
function withChapterPhotos(body, photos) {
  if (!photos.length) return body;
  const heads = [...body.matchAll(/<h2 id="[^"]*">[\s\S]*?<\/h2>/g)];
  if (heads.length < 3) return body;
  // Skip "How to use…" (index 0); spread the photos through the book.
  const targets = photos.map((_, k) => Math.max(1, Math.round(((k + 1) * (heads.length - 2)) / (photos.length + 1)))).filter((v, i, a) => a.indexOf(v) === i);
  let out = body;
  for (let k = targets.length - 1; k >= 0; k -= 1) {
    const h = heads[targets[k]];
    if (!h) continue;
    const at = h.index + h[0].length;
    out = `${out.slice(0, at)}<figure class="photo"><img src="${photos[k].file}" alt="${esc(photos[k].alt)}"></figure>${out.slice(at)}`;
  }
  return out;
}

function bookHtml(spec, md, stats, pages, images = []) {
  const toc = [];
  const body = withChapterPhotos(mdToHtml(md.replace(/^#\s+.*\n/, ''), toc), images.slice(1));
  const pal = productPalette(spec);
  const credits = images.length
    ? ` Photography: ${[...new Map(images.map((i) => [i.author, i])).values()].map((i) => `<a href="${esc(i.authorUrl)}" style="color:inherit">${esc(i.author)}</a>`).join(', ')} on <a href="https://unsplash.com/?utm_source=digistorify&utm_medium=referral" style="color:inherit">Unsplash</a>.`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(spec.title)}</title><style>${baseCss(pal)}
  .toc li { display:flex; gap:8pt; border-bottom:1px dotted #c6ccd6; padding:4pt 0; list-style:none; }
  .toc ol { margin:0; padding:0; counter-reset: ch; }
  .toc li::before { counter-increment: ch; content: counter(ch, decimal-leading-zero); color:${pal[1]}; font-weight:700; min-width:22pt; }
  .front h2 { break-before: auto; }
  .photo { margin: 0 0 14pt; break-inside: avoid; }
  .photo img { display:block; width:100%; height:64mm; object-fit:cover; border-radius:6px; }
  </style></head><body>
  ${coverHtml(spec, stats, pages, { standalone: false, photo: images[0]?.file })}
  <div class="front">
    <h1>${esc(spec.title)}</h1>
    <p style="font-size:13pt;color:#4a5568;margin-bottom:16pt">${esc(spec.subtitle)}</p>
    <h2>Contents</h2>
    <nav class="toc"><ol>${toc.map((t) => `<li><a href="#${t.id}" style="color:inherit;text-decoration:none">${inline(t.text)}</a></li>`).join('')}</ol></nav>
    <p style="margin-top:22pt;font-size:8.6pt;color:#6b7280">© ${new Date().getFullYear()} Digistorify (digistorify.com). Single-user licence: for your personal or internal business use; please don't resell or share this file. Created by the Digistorify Studio with AI-assisted drafting. This product is general education, not professional legal, tax, financial, medical or immigration advice — confirm current rules, fees and requirements with the official source before acting.${credits}</p>
  </div>
  ${body}
  </body></html>`;
}

/** Pick sections of the rendered book for the three gallery previews. */
function previewSections(md) {
  const blocks = md.split(/\n(?=##\s)/);
  const pick = (re) => blocks.find((b) => re.test(b) && words(b) > 120);
  const chosen = [
    { label: 'Inside: worksheets you fill in', block: pick(/^:::worksheet/m) },
    { label: 'Inside: worked examples & tables', block: pick(/^\|[\s:-]+\|/m) },
    { label: spec_label_for(md), block: pick(/^:::template|^\s*- \[ \]/m) },
  ].filter((c) => c.block);
  return chosen;
}
function spec_label_for(md) { return /^:::template/m.test(md) ? 'Inside: copy-ready templates' : 'Inside: step-by-step checklists'; }

function previewHtml(spec, block, label) {
  const pal = productPalette(spec);
  // Scroll the page so the first rich element (worksheet/table/template) sits near the top.
  const html = mdToHtml(block);
  return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss(pal)}
  body { width:1200px; height:1500px; background: linear-gradient(160deg, ${pal[2]}, #ffffff); display:flex; flex-direction:column; align-items:center; overflow:hidden; }
  .label { margin:56px 0 30px; font: 700 34px 'Segoe UI', Arial, sans-serif; color:${pal[0]}; }
  .page { width: 860px; height: 1250px; background:#fff; border-radius: 10px; box-shadow: 0 30px 80px rgba(15,23,42,.22); padding: 56px 60px; overflow:hidden; position:relative; zoom: 1.05; }
  .page h2 { break-before: auto; }
  .page::after { content:''; position:absolute; left:0; right:0; bottom:0; height:160px; background:linear-gradient(transparent, #fff); }
  .brand { position:absolute; bottom: 26px; font: 600 24px 'Segoe UI', Arial, sans-serif; color:${pal[0]}; opacity:.7 }
  </style></head><body><div class="label">${esc(label)}</div><div class="page">${html}</div><div class="brand">Digistorify · ${esc(spec.title)}</div></body></html>`;
}

async function chrome(args) {
  await run(chromePath(), ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--allow-file-access-from-files', ...args], { timeout: 180000, windowsHide: true });
}

async function pdfPageCount(file) {
  const buf = await readFile(file, 'latin1');
  return (buf.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

async function renderOne(spec) {
  const dir = dirOf(spec.slug);
  const md = normalizeContent(await readFile(path.join(dir, 'content.md'), 'utf8'));
  await writeFile(path.join(dir, 'content.md'), `${md}\n`);
  const stats = contentStats(md);
  let images = [];
  try {
    images = await productImages(spec, dir);
  } catch (err) {
    // Outside --images mode, ship without photos; a later `render --images`
    // pass (no images.json yet) adds them once the hourly limit resets.
    if (!err.imageQuota || flag('images')) throw err;
    console.log(`  · ${spec.slug}: photos deferred (Unsplash hourly limit)`);
  }

  // Two passes: the first PDF tells us the page count, which the cover shows.
  const htmlFile = path.join(dir, 'book.html');
  const pdfFile = path.join(dir, 'book.pdf');
  let pages = 0;
  for (let pass = 0; pass < 2; pass += 1) {
    await writeFile(htmlFile, bookHtml(spec, md, stats, pages, images));
    await chrome(['--no-pdf-header-footer', `--print-to-pdf=${pdfFile}`, pathToFileURL(htmlFile).href]);
    pages = await pdfPageCount(pdfFile);
  }

  const coverFile = path.join(dir, 'cover.html');
  await writeFile(coverFile, `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>${coverHtml(spec, stats, pages, { standalone: true, photo: images[0]?.file })}</body></html>`);
  await chrome(['--window-size=1200,1500', `--screenshot=${path.join(dir, 'cover.png')}`, pathToFileURL(coverFile).href]);

  const previews = previewSections(md);
  for (let k = 0; k < previews.length; k += 1) {
    const f = path.join(dir, `preview-${k + 1}.html`);
    await writeFile(f, previewHtml(spec, previews[k].block, previews[k].label));
    await chrome(['--window-size=1200,1500', `--screenshot=${path.join(dir, `preview-${k + 1}.png`)}`, pathToFileURL(f).href]);
  }

  const size = (await stat(pdfFile)).size;
  const meta = await readJson(path.join(dir, 'meta.json'), {});
  await writeJson(path.join(dir, 'meta.json'), { ...meta, ...stats, pages, pdfBytes: size, previews: previews.length, photos: images.length, renderedAt: new Date().toISOString() });
  return { pages, size, previews: previews.length, photos: images.length };
}

/**
 * render                 products with content but no PDF yet
 * render --force         re-render everything (cached photos, no API cost)
 * render --images        re-render only products that have no photos yet;
 *                        safe to repeat hourly until all have photos
 */
async function cmdRender() {
  for (const spec of await readQueue()) {
    const dir = dirOf(spec.slug);
    if (!(await fileExists(path.join(dir, 'content.md')))) continue;
    const hasPhotos = await fileExists(path.join(dir, 'images.json'));
    const rendered = (await fileExists(path.join(dir, 'book.pdf'))) && (await fileExists(path.join(dir, 'cover.png')));
    if (flag('images') ? hasPhotos : (!flag('force') && rendered)) continue;
    try {
      const r = await renderOne(spec);
      console.log(`  ✓ ${spec.slug} — ${r.pages} pages, ${(r.size / 1024).toFixed(0)} KB, ${r.photos} photos, ${r.previews} previews`);
    } catch (err) {
      console.log(`  ✗ ${spec.slug} — ${err.message.split('\n')[0]}`);
      if (err.imageQuota) break;
    }
  }
  // Pool searches had first claim on the hourly quota; owed download pings
  // go out with whatever is left (the rest on the next run).
  if (process.env.UNSPLASH_ACCESS_KEY) {
    const r = await flushPings().catch(() => null);
    if (r && (r.sent || r.left)) console.log(`  · Unsplash download pings: ${r.sent} sent, ${r.left} still queued`);
  }
}

/* ==========================================================================
   publish
   ========================================================================== */

async function sb(pathname, { method = 'GET', body, headers = {}, raw } = {}) {
  const url = await supabaseUrl();
  const key = serviceKey();
  const res = await fetch(`${url}${pathname}`, {
    method,
    // New-style secret keys (sb_secret_…) go in `apikey` only; legacy
    // service_role JWTs also go in Authorization.
    headers: { apikey: key, ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}), ...(raw ? {} : { 'content-type': 'application/json' }), ...headers },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${pathname} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function upload(bucket, objectPath, file, contentType) {
  const data = await readFile(file);
  await sb(`/storage/v1/object/${bucket}/${objectPath}`, { method: 'POST', raw: data, headers: { 'content-type': contentType, 'x-upsert': 'true', 'cache-control': '31536000' } });
  return `${await supabaseUrl()}/storage/v1/object/public/${bucket}/${objectPath}`;
}

function listingMarkdown(spec, md, meta) {
  const toc = [];
  mdToHtml(md, toc);
  const chapters = toc
    .map((t) => t.text.replace(/^(chapter\s+)?\d+[.):]?\s*[-–—:]?\s*/i, '').replace(/\*\*/g, ''))
    .filter((t) => !/^how to use|^quick.?reference|^next steps/i.test(t));
  const count = (n, label) => (n ? `**${n} ${label}**` : '');
  const what = {
    guide: 'a practical, step-by-step guide',
    workbook: 'a printable workbook that teaches, then makes you do the work',
    templates: 'a ready-to-use template pack',
    prompts: 'a copy-and-paste prompt pack',
  }[spec.format] || 'a practical guide';
  return `${spec.subtitle}.

**${spec.title}** is ${what} for ${spec.audience}. It answers the questions people actually search for — ${spec.demand.slice(0, 3).map((d) => `“${d}”`).join(', ')} — with concrete steps, filled-in examples and pages you can print and use.

### What's inside

${[
    `- **${meta.pages} pages** (${meta.words.toLocaleString('en-US')} words), A4 PDF — print it or fill it in on your phone, tablet or PC`,
    `- **${chapters.length} chapters** with an action step at the end of each`,
    (meta.worksheets || meta.tables) && `- ${[count(meta.worksheets, 'fill-in worksheets'), count(meta.tables, 'tables')].filter(Boolean).join(' and ')} with realistic sample data`,
    meta.checklists && `- ${count(meta.checklists, 'checklist items')} you can tick off`,
    meta.templates && `- ${count(meta.templates, spec.format === 'prompts' ? 'copy-ready prompt sets' : 'copy-ready templates and scripts')}`,
    meta.examples && `- ${count(meta.examples, 'worked examples')} that show the method in action`,
  ].filter(Boolean).join('\n')}

### Chapters

${chapters.map((c, k) => `${k + 1}. ${c}`).join('\n')}

### Who it's for

${spec.audience.charAt(0).toUpperCase() + spec.audience.slice(1)}.

### Good to know

- Instant download to your Digistorify vault after payment; re-download any time.
- Single-user licence — for your own personal or business use.
- Created by the Digistorify Studio with AI-assisted drafting. General education only, not professional legal, tax, financial, medical or immigration advice.`;
}

/**
 * Resolve a house store by slug. Factory products may only go to first-party
 * (no vendor) or a store an admin has marked as a house store — never into an
 * independent seller's storefront.
 */
const vendorCache = new Map();
let allHouseStores = null;
async function listHouseStores() {
  if (allHouseStores) return allHouseStores;
  const rows = await sb('/rest/v1/house_stores?select=vendor_id,vendors(id,slug,display_name,status)');
  const approved = rows.map((r) => r.vendors).filter((v) => v && v.status === 'approved');
  const named = approved.filter((v) => v.slug !== 'xumwell-mczenith');
  allHouseStores = named.length ? named : approved;
  return allHouseStores;
}
async function pickHouseStore(slugKey) {
  const stores = await listHouseStores();
  if (!stores.length) return null;
  let h = 0;
  for (let i = 0; i < slugKey.length; i++) h = (h * 31 + slugKey.charCodeAt(i)) >>> 0;
  return stores[h % stores.length];
}
async function resolveHouseStore(slug) {
  if (!slug) return null;
  if (vendorCache.has(slug)) return vendorCache.get(slug);
  const [v] = await sb(`/rest/v1/vendors?select=id,display_name,status&slug=eq.${encodeURIComponent(slug)}`);
  if (!v) throw new Error(`no store with slug "${slug}"`);
  if (v.status !== 'approved') throw new Error(`store "${v.display_name}" is not approved`);
  const house = await sb(`/rest/v1/house_stores?select=vendor_id&vendor_id=eq.${v.id}`);
  if (!house.length) throw new Error(`"${v.display_name}" is not marked as a house store (Admin → Stores → Mark as house store)`);
  vendorCache.set(slug, v);
  return v;
}

/** Shop pictures must not give the product away: .factory/studio/leak.py reads them all and signs the ones it checked. */
async function picturesChecked(slug, dir, meta) {
  if (!meta.sample) throw new Error(`the pictures are not checked: python .factory/studio/leak.py ${slug}`);
  for (const name of ['cover.png', ...Array.from({ length: meta.previews || 0 }, (_, k) => `preview-${k + 1}.png`)]) {
    const hash = createHash('sha256').update(await readFile(path.join(dir, name))).digest('hex');
    if (meta.sample.pictures?.[name] !== hash) throw new Error(`${name} changed after the check: run python .factory/studio/leak.py ${slug} again`);
  }
}

/**
 * pictures --slug=x: new cover and gallery for a product that is already live. Nothing else changes: not the
 * file, price, title, text or dates. Articles that show the old cover get the new one. Prints the addresses of the old pictures so that they can be removed.
 */
async function cmdPictures() {
  serviceKey();
  if (typeof flag('slug') !== 'string') throw new Error('pictures needs --slug=x');
  for (const spec of await readQueue()) {
    const dir = dirOf(spec.slug);
    const meta = await readJson(path.join(dir, 'meta.json'), {});
    await picturesChecked(spec.slug, dir, meta);
    const [row] = await sb(`/rest/v1/products?select=id,vendor_id,cover_url,gallery_urls&slug=eq.${encodeURIComponent(spec.slug)}`);
    if (!row) throw new Error(`${spec.slug} is not in the shop`);
    if (row.vendor_id && !(await sb(`/rest/v1/house_stores?select=vendor_id&vendor_id=eq.${row.vendor_id}`)).length) throw new Error('refusing: that product belongs to an independent seller');
    const stamp = Date.now();
    const cover_url = await upload('product-images', `covers/${stamp}-${spec.slug}.png`, path.join(dir, 'cover.png'), 'image/png');
    const gallery_urls = [];
    for (let k = 1; k <= (meta.previews || 0); k += 1) gallery_urls.push(await upload('product-images', `gallery/${stamp}-${spec.slug}-${k}.png`, path.join(dir, `preview-${k}.png`), 'image/png'));
    await sb(`/rest/v1/products?id=eq.${row.id}`, { method: 'PATCH', body: { cover_url, gallery_urls } });
    // An article that shows this cover shows the new one, or it would lose its picture when the old file goes.
    const posts = row.cover_url ? await sb(`/rest/v1/blog_posts?cover_url=eq.${encodeURIComponent(row.cover_url)}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: { cover_url } }) : [];
    const pub = path.join(dir, 'published.json');
    const old = [row.cover_url, ...(row.gallery_urls || [])].filter((u) => u && u !== cover_url);
    await writeJson(pub, { ...(await readJson(pub, {})), coverUrl: cover_url, oldPictures: old });
    console.log(`  ✓ ${spec.slug}: cover and ${gallery_urls.length} pictures replaced, ${old.length} old ones to remove${posts.length ? `; cover updated in ${posts.map((q) => q.slug).join(', ')}` : ''}`);
  }
}

async function publishOne(spec, { draft, update = false }) {
  const dir = dirOf(spec.slug);
  const meta = await readJson(path.join(dir, 'meta.json'), {});
  // format "pack": a designed product (printables, signs, Word kits). It brings its
  // own listing.md and may deliver a file type other than PDF via meta.file/fileType.
  const pack = spec.format === 'pack';
  const md = await readFile(path.join(dir, pack ? 'listing.md' : 'content.md'), 'utf8');
  const ext = (pack && meta.fileType) || 'pdf';
  const pdf = path.join(dir, (pack && meta.file) || 'book.pdf');

  const existing = await sb(`/rest/v1/products?select=id,vendor_id,is_published,published_at&slug=eq.${encodeURIComponent(spec.slug)}`);
  const updating = existing.length > 0;
  if (updating && !update) throw new Error('a product with this slug already exists (use --update to refresh it)');
  if (!updating && !draft) { // since 27 Dec 2026 every new product has its own landing page before it goes on sale
    const page = (await landingPages()).find((p) => p.product === spec.slug);
    if (!page) throw new Error(`no landing page: write tools/landing/<address>.json and .tpl (see tools/landing-pages.mjs)`);
    const bad = await problems(page);
    if (bad.length) throw new Error(`landing page /${page.address} is not ready: ${bad.join('; ')}`);
  }
  if (updating && existing[0].vendor_id) {
    const house = await sb(`/rest/v1/house_stores?select=vendor_id&vendor_id=eq.${existing[0].vendor_id}`).catch((err) => {
      if (/PGRST205/.test(err.message)) throw new Error('product sits in a vendor store and the house_stores migration is not applied, so it cannot be verified as a house store');
      throw err;
    });
    if (!house.length) throw new Error('refusing to update: that slug belongs to an independent seller, not a first-party or house-store product');
  }

  if (pack && (meta.sample || (!updating && !draft))) await picturesChecked(spec.slug, dir, meta);

  const settings = await sb('/rest/v1/site_settings?select=max_product_file_bytes&id=eq.1');
  const cap = Number(settings[0]?.max_product_file_bytes || 5242880);
  if (meta.pdfBytes > cap) throw new Error(`PDF is ${meta.pdfBytes} bytes, over the ${cap}-byte product file cap`);

  const stamp = Date.now();
  const filePath = `files/${stamp}-${spec.slug}.${ext}`;
  await upload('books', filePath, pdf, ext === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf');
  const coverUrl = await upload('product-images', `covers/${stamp}-${spec.slug}.png`, path.join(dir, 'cover.png'), 'image/png');
  const gallery = []; // the product page already leads with cover_url
  for (let k = 1; k <= (meta.previews || 0); k += 1) {
    gallery.push(await upload('product-images', `gallery/${stamp}-${spec.slug}-${k}.png`, path.join(dir, `preview-${k}.png`), 'image/png'));
  }

  const description = pack ? md : listingMarkdown(spec, md, meta);
  const shortDescription = pack ? spec.short : `${spec.subtitle}. ${meta.pages}-page PDF with ${meta.worksheets} worksheets, ${meta.tables} tables and worked examples.`;
  const fields = {
    title: spec.title,
    category: spec.category,
    description,
    short_description: shortDescription.slice(0, 280),
    price: spec.price,
    // The full price a launch offer rises to. Set it only when that rise is real, and say the date in delivery_note.
    ...(spec.original_price ? { original_price: spec.original_price } : {}),
    currency: 'USD',
    cover_url: coverUrl,
    gallery_urls: gallery,
    file_path: filePath,
    file_type: ext,
    file_size_bytes: meta.pdfBytes,
    license_type: 'single-seat',
    delivery_note: spec.delivery_note || `${spec.title} — ${meta.pages}-page ${ext === 'docx' ? 'Word document' : 'PDF'}, delivered instantly to your Digistorify vault.`,
    tags: spec.tags || [],
    seo: { title: (spec.seo_title || `${spec.title} — ${spec.subtitle}`).slice(0, 70), description: (spec.seo_description || shortDescription).slice(0, 160), ...(spec.page_title ? { page_title: spec.page_title } : {}), ...(spec.price_until ? { price_until: spec.price_until } : {}), ...(spec.share_image ? { share_image: spec.share_image } : {}) },
  };
  let row;
  if (updating) {
    // Refresh content/files only; keep its publish state, sales and stats.
    [row] = await sb(`/rest/v1/products?id=eq.${existing[0].id}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: fields });
  } else {
    [row] = await sb('/rest/v1/products', {
      method: 'POST',
      headers: { prefer: 'return=representation' },
      body: { ...fields, slug: spec.slug, is_published: !draft, published_at: draft ? null : new Date().toISOString(), vendor_id: ((flag('vendor') || spec.vendor) ? await resolveHouseStore(flag('vendor') || spec.vendor) : await pickHouseStore(spec.slug))?.id ?? null },
    });
  }
  const prev = await readJson(path.join(dir, 'published.json'), {});
  await writeJson(path.join(dir, 'published.json'), { ...prev, id: row.id, slug: row.slug, url: `${SITE}/product/${row.slug}`, coverUrl, filePath, publishedAt: prev.publishedAt || new Date().toISOString(), updatedAt: updating ? new Date().toISOString() : undefined, draft: !row.is_published });
  return row;
}

async function autoEngageSeed({ slugs = [], postIds = [] } = {}) {
  if (flag('no-engage') || (!slugs.length && !postIds.length)) return;
  const seedUrl = (process.env.SEED_SUPABASE_URL || '').trim();
  const seedKey = (process.env.SEED_SERVICE_KEY || '').trim();
  if (!seedUrl || !seedKey) return;
  try {
    const host = new URL(seedUrl).hostname;
    const ref = host.split('.')[0];
    const extra = ['127.0.0.1', 'localhost', '0.0.0.0'].includes(host) ? [] : [`--allow-remote=${ref}`, '--allow-prod'];
    const args = [path.join(ROOT, 'tools', 'seed-test-data.mjs'), 'engage', ...extra];
    if (slugs.length) args.push(`--slug=${slugs.join(',')}`);
    if (postIds.length) args.push(`--post-ids=${postIds.join(',')}`);
    const { stdout } = await run(process.execPath, args, { cwd: ROOT });
    for (const line of stdout.trim().split(/\r?\n/)) if (line) console.log(`  · seed ${line}`);
  } catch (err) {
    console.log(`  · seed engage skipped: ${err.message.split('\n')[0]}`);
  }
}

async function cmdPublish() {
  serviceKey();
  const draft = !!flag('draft');
  const update = !!flag('update');
  const newlyPublished = [];
  for (const spec of await readQueue()) {
    const dir = dirOf(spec.slug);
    if (!(await fileExists(path.join(dir, 'book.pdf')))) continue;
    const pubInfo = await readJson(path.join(dir, 'published.json'));
    if (!update && pubInfo) continue;
    if (update && pubInfo && !flag('force')) {
      // Only refresh products re-rendered since their last upload.
      const meta = await readJson(path.join(dir, 'meta.json'), {});
      const lastUpload = pubInfo.updatedAt || pubInfo.publishedAt;
      if (!meta.renderedAt || (lastUpload && meta.renderedAt <= lastUpload)) continue;
    }
    try {
      const row = await publishOne(spec, { draft, update });
      if (!update && !draft) newlyPublished.push(row.slug);
      console.log(`  ✓ ${spec.slug} — ${update ? 'updated' : draft ? 'draft' : 'live'} at ${SITE}/product/${row.slug}`);
    } catch (err) {
      console.log(`  ✗ ${spec.slug} — ${err.message.split('\n')[0]}`);
    }
  }
  await autoEngageSeed({ slugs: newlyPublished });
}

/**
 * assign --vendor=<house-store-slug> [--slug=x]   move published factory products to a house store
 * assign --vendor=first-party [--slug=x]          move them back to first-party
 */
async function cmdAssign() {
  serviceKey();
  const target = flag('vendor');
  if (!target || target === true) throw new Error('usage: assign --vendor=<house-store-slug|first-party> [--slug=x]');
  const vendor = target === 'first-party' ? null : await resolveHouseStore(target);
  const houseIds = new Set((await sb('/rest/v1/house_stores?select=vendor_id')).map((h) => h.vendor_id));
  for (const spec of await readQueue()) {
    const pub = await readJson(path.join(dirOf(spec.slug), 'published.json'));
    if (!pub) continue;
    const [row] = await sb(`/rest/v1/products?select=id,vendor_id,is_ad&id=eq.${pub.id}`);
    if (!row) { console.log(`  ✗ ${spec.slug} — no longer exists`); continue; }
    if (row.vendor_id && !houseIds.has(row.vendor_id)) { console.log(`  ✗ ${spec.slug} — belongs to an independent seller; skipped`); continue; }
    await sb(`/rest/v1/products?id=eq.${row.id}`, { method: 'PATCH', body: { vendor_id: vendor?.id ?? null, updated_at: new Date().toISOString() } });
    console.log(`  ✓ ${spec.slug} → ${vendor ? vendor.display_name : 'first-party'}`);
  }
}

/* ==========================================================================
   blog — one useful article per category batch, linking the new products
   ========================================================================== */

async function cmdBlog() {
  serviceKey();
  const limit = Number(flag('limit', 12));
  await mkdir(BLOG_DIR, { recursive: true });
  const groups = new Map();
  for (const spec of await readQueue()) {
    const pub = await readJson(path.join(dirOf(spec.slug), 'published.json'));
    if (!pub || pub.draft || pub.blogged) continue;
    if (!groups.has(spec.category)) groups.set(spec.category, []);
    groups.get(spec.category).push({ spec, pub });
  }
  const batches = [];
  for (const [category, items] of groups) {
    for (let k = 0; k < items.length; k += 4) batches.push({ category, items: items.slice(k, k + 4) });
  }
  let remaining = await quotaRemaining();
  for (const batch of batches.slice(0, limit)) {
    if (remaining !== Infinity && remaining - requestsUsed < 2) { console.log('blog: stopping — free daily quota nearly used.'); break; }
    const list = batch.items.map(({ spec }) => `- "${spec.title}" (${spec.subtitle}) → link: /product/${spec.slug} — readers searched: ${spec.demand.slice(0, 2).join('; ')}`).join('\n');
    try {
      const res = await chat([
        { role: 'system', content: 'You write genuinely useful, practical articles for the Digistorify Journal (digistorify.com), read by people in Ghana, Nigeria and worldwide. Plain, warm English. No invented statistics, quotes or testimonials.' },
        { role: 'user', content: `Write one 1,200–1,600 word article that helps readers with the problems behind these new resources, teaching real, usable advice first. Mention each resource naturally once or twice where it genuinely helps, as an HTML link to its path, e.g. <a href="/product/slug">Title</a>. Do not make it a sales page.

Resources (category: ${batch.category}):
${list}

Output format, exactly:
TITLE: <an SEO title under 65 characters that targets what readers search for>
EXCERPT: <one or two sentences, under 200 characters>
TAGS: <3–5 comma-separated tags>
---
<the article body in clean HTML using only <h2>, <h3>, <p>, <ul>, <ol>, <li>, <strong>, <em>, <a>. No <h1>, no markdown.>` },
      ], { startAt: batches.indexOf(batch), maxTokens: 8000, label: `blog ${batch.category}` });
      const text = res.text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      const title = text.match(/^TITLE:\s*(.+)$/m)?.[1]?.trim();
      const excerpt = text.match(/^EXCERPT:\s*(.+)$/m)?.[1]?.trim();
      const tags = (text.match(/^TAGS:\s*(.+)$/m)?.[1] || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 5);
      const html = text.split(/^---\s*$/m).slice(1).join('---').replace(/^```html?\s*|```\s*$/g, '').trim();
      if (!title || words(html) < 600) throw new Error(`unusable article (${words(html)} words)`);
      const slug = `${slugify(title)}-${Date.now().toString(36).slice(-4)}`;
      const [inserted] = await sb('/rest/v1/blog_posts', {
        method: 'POST',
        headers: { prefer: 'return=representation' },
        body: {
          slug, title, excerpt, content: html, cover_url: batch.items[0].pub.coverUrl,
          status: 'published', published_at: new Date().toISOString(), tags,
          seo_title: title.slice(0, 65), seo_description: (excerpt || '').slice(0, 160),
        },
      });
      await writeFile(path.join(BLOG_DIR, `${slug}.html`), html);
      for (const { spec, pub } of batch.items) {
        await writeJson(path.join(dirOf(spec.slug), 'published.json'), { ...pub, blogged: slug });
      }
      console.log(`  ✓ blog "${title}" → ${SITE}/blog/${slug} (${batch.items.length} products linked)`);
      if (inserted?.id) await autoEngageSeed({ postIds: [inserted.id] });
    } catch (err) {
      console.log(`  ✗ blog ${batch.category} — ${err.message.split('\n')[0]}`);
      if (err.quota) break;
    }
  }
}

/**
 * article --file=<path> --slugs=a,b,c [--post-slug=clean-address] [--cover=url] [--update]
 * Publish a hand-written Journal article (same TITLE/EXCERPT/TAGS/--- format
 * the blog command expects from the model) and mark the linked products as
 * blogged. Used when the free model quota is spent.
 */
async function cmdArticle() {
  serviceKey();
  const file = flag('file');
  const slugs = String(flag('slugs', '')).split(',').map((s) => s.trim()).filter(Boolean);
  if (!file || file === true || !slugs.length) throw new Error('usage: article --file=<path> --slugs=a,b,c');
  const text = await readFile(file, 'utf8');
  const title = text.match(/^TITLE:\s*(.+)$/m)?.[1]?.trim();
  const excerpt = text.match(/^EXCERPT:\s*(.+)$/m)?.[1]?.trim();
  const tags = (text.match(/^TAGS:\s*(.+)$/m)?.[1] || '').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 5);
  const html = text.split(/^---\s*$/m).slice(1).join('---').trim();
  if (!title || !excerpt || words(html) < 900) throw new Error(`article needs TITLE, EXCERPT and 900+ words (has ${words(html)})`);
  const items = [];
  for (const slug of slugs) {
    const pub = await readJson(path.join(dirOf(slug), 'published.json'));
    if (!pub || pub.draft) throw new Error(`${slug} is not published`);
    if (!html.includes(`/product/${slug}`)) throw new Error(`article does not link /product/${slug}`);
    items.push({ slug, pub });
  }
  const fixed = flag('post-slug'); // --post-slug=clean-address when other pages must link to it
  const postSlug = typeof fixed === 'string' ? slugify(fixed) : `${slugify(title)}-${Date.now().toString(36).slice(-4)}`;
  const cover = flag('cover'); // --cover=https://… when the article has a picture of its own
  const body = {
    slug: postSlug, title, excerpt, content: html, tags,
    cover_url: typeof cover === 'string' ? cover : items[0].pub.coverUrl,
    seo_title: title.slice(0, 65), seo_description: excerpt.slice(0, 160),
  };
  if (flag('update')) { // correct an article that is already live, keeping its address and date
    if (typeof fixed !== 'string') throw new Error('--update needs --post-slug');
    const rows = await sb(`/rest/v1/blog_posts?slug=eq.${postSlug}`, { method: 'PATCH', headers: { prefer: 'return=representation' }, body });
    if (rows?.length !== 1) throw new Error(`no article at ${postSlug}`);
  } else {
    await sb('/rest/v1/blog_posts', { method: 'POST', body: { ...body, status: 'published', published_at: new Date().toISOString() } });
  }
  await mkdir(BLOG_DIR, { recursive: true });
  await writeFile(path.join(BLOG_DIR, `${postSlug}.html`), html);
  for (const { slug, pub } of items) await writeJson(path.join(dirOf(slug), 'published.json'), { ...pub, blogged: postSlug });
  console.log(`  ✓ article "${title}" (${words(html)} words) → ${SITE}/blog/${postSlug} (${items.length} products linked)`);
}

/**
 * lint [--slug=x]  quality gate for hand-written or generated content.md —
 * the daily run must not publish anything that fails. Exit code 1 on failure.
 */
async function cmdLint() {
  let failed = 0;
  let checked = 0;
  for (const spec of await readQueue()) {
    const dir = dirOf(spec.slug);
    const file = path.join(dir, 'content.md');
    if (!(await fileExists(file))) continue;
    if (!flag('slug') && (await fileExists(path.join(dir, 'published.json')))) continue; // only unpublished work by default
    checked += 1;
    const md = await readFile(file, 'utf8');
    const st = contentStats(md);
    const problems = [];
    if (!/^#\s+\S/m.test(md)) problems.push('no "# " title');
    if (st.words < 4500) problems.push(`only ${st.words} words (min 4,500)`);
    if (st.chapters < 9) problems.push(`only ${st.chapters} "## " sections (min 9)`);
    const isPrompts = spec.format === 'prompts'; // prompt packs are mostly :::template blocks
    if (st.worksheets < (isPrompts ? 1 : 4)) problems.push(`only ${st.worksheets} worksheets (min ${isPrompts ? 1 : 4})`);
    if (st.tables < (isPrompts ? 2 : 4)) problems.push(`only ${st.tables} tables (min ${isPrompts ? 2 : 4})`);
    if (!/^##\s+How to use/im.test(md)) problems.push('missing "## How to use …"');
    if (!/^##\s+Quick-reference summary/im.test(md)) problems.push('missing "## Quick-reference summary"');
    if (!/^##\s+Next steps/im.test(md)) problems.push('missing "## Next steps"');
    if ((md.match(/\*\*Action step:\*\*/g) || []).length < 5) problems.push('fewer than 5 "**Action step:**" lines');
    if ((md.match(/^:::/gm) || []).length % 2) problems.push('unbalanced ::: blocks');
    if (/\b(TODO|TBD|lorem ipsum|as an ai)\b/i.test(md)) problems.push('placeholder or AI self-reference text');
    if ((md.match(/^#\s/gm) || []).length > 1) problems.push('more than one "# " heading');
    if (spec.format === 'prompts') {
      const nums = [...md.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
      const max = Math.max(0, ...nums);
      const uniq = new Set(nums.filter((n) => n <= max)).size;
      if (max < 100) problems.push(`prompt pack has only ${max} numbered prompts`);
      else if (uniq < max) problems.push(`prompt numbering has gaps (${uniq} unique of ${max})`);
    }
    if (!spec.image_query || !spec.photo_pool) problems.push('spec missing image_query/photo_pool');
    if (!spec.vendor) problems.push('spec missing vendor (house store)');
    if (problems.length) failed += 1;
    console.log(`${problems.length ? '✗' : '✓'} ${spec.slug} — ${st.words}w, ${st.chapters} sections, ${st.worksheets} worksheets, ${st.tables} tables${problems.length ? `\n    ${problems.join('\n    ')}` : ''}`);
  }
  console.log(`${checked} checked, ${failed} failing`);
  if (failed) process.exitCode = 1;
}

/* ==========================================================================
   research / status
   ========================================================================== */

async function cmdResearch() {
  const seeds = argv.slice(1).filter((a) => !a.startsWith('--'));
  const list = seeds.length ? seeds : ['template for', 'checklist for', 'how to make money with', 'chatgpt prompts for', 'planner for', 'how to get clients as a', 'interview questions for', 'excel template for', 'guide to', 'how to start a'];
  for (const seed of list) {
    const lines = [];
    for (const ds of ['', 'yt']) {
      const q = new URLSearchParams({ client: 'firefox', q: seed, ds, hl: 'en' });
      try {
        const res = await fetch(`https://suggestqueries.google.com/complete/search?${q}`, { headers: { 'user-agent': 'Mozilla/5.0' } });
        lines.push(`${ds || 'web'}: ${(JSON.parse(await res.text())[1] || []).slice(0, 10).join(' | ')}`);
      } catch (err) { lines.push(`${ds || 'web'}: ERR ${err.message}`); }
      await sleep(250);
    }
    console.log(`## ${seed}\n  ${lines.join('\n  ')}`);
  }
}

async function cmdStatus() {
  const rows = { queued: 0, written: 0, rendered: 0, live: 0, blogged: 0 };
  for (const spec of await readQueue()) {
    const dir = dirOf(spec.slug);
    const pub = await readJson(path.join(dir, 'published.json'));
    const meta = await readJson(path.join(dir, 'meta.json'), {});
    let stage = 'queued';
    if (await fileExists(path.join(dir, 'content.md'))) stage = 'written';
    if (await fileExists(path.join(dir, 'book.pdf'))) stage = 'rendered';
    if (pub) stage = pub.blogged ? 'blogged' : 'live';
    rows[stage] += 1;
    console.log(`${stage.padEnd(9)} ${spec.slug.padEnd(48)} ${meta.words ? `${meta.words}w` : ''} ${meta.pages ? `${meta.pages}p` : ''}`);
  }
  console.log(rows);
  if (process.env.OPENROUTER_API_KEY) console.log(`free-model requests left today: ${await quotaRemaining()}`);
}

/* ==========================================================================
   main
   ========================================================================== */

await loadEnv();
await mkdir(OUT_DIR, { recursive: true });
const commands = {
  research: cmdResearch,
  pictures: cmdPictures,
  status: cmdStatus,
  generate: cmdGenerate,
  render: cmdRender,
  publish: cmdPublish,
  assign: cmdAssign,
  blog: cmdBlog,
  photos: cmdPhotos,
  article: cmdArticle,
  lint: cmdLint,
  all: async () => { await cmdGenerate(); await cmdRender(); await cmdPublish(); await cmdBlog(); },
};
if (!commands[cmd]) {
  console.log('usage: node tools/product-factory.mjs <research|status|generate|render|publish|assign|blog|all> [--limit=N] [--slug=x] [--draft]');
  process.exit(1);
}
await commands[cmd]();
