/**
 * AI journal drafts via OpenRouter.
 *
 * Picks a topic (admin-supplied, a fresh niche news story, or a rotating
 * evergreen topic), asks the model for a search-optimised article as strict
 * JSON, sanitises the HTML, and files it as a DRAFT "post" in the CMS — where
 * an editor reviews and publishes it. Publishing mirrors it to blog_posts
 * (trigger cms_documents_mirror_blog), and the hourly prerender + sitemap pick
 * it up from there.
 *
 *   Auth:   x-cron-secret: <CRON_SECRET>   (scheduled run)
 *           or a signed-in admin's JWT     (CMS "Draft with AI" button)
 *   Body:   { topic?: string, keywords?: string }   (optional)
 *
 *   Secrets: OPENROUTER_API_KEY (required), OPENROUTER_MODEL (default
 *            openai/gpt-4o-mini), NEWS_API_KEY (optional), UNSPLASH_ACCESS_KEY
 *            (optional cover image), PUBLIC_SITE_URL.
 *
 * Previously: OpenAI-only, generic top headlines unrelated to the store, and
 * drafts written straight to blog_posts — which the admin UI never showed, so
 * nothing could be reviewed — with unsanitised model HTML.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json, safeEqual } from '../_shared/cors.ts';
import { SITE_URL } from '../_shared/site.ts';
import { sanitizeHtml, stripTags } from '../_shared/sanitize.ts';

const slugify = (v: string) => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 80);

const EVERGREEN = [
  'How to price a digital product so it sells without racing to the bottom',
  'Writing product pages that convert for ebooks and templates',
  'Building an email list before launching your first digital product',
  'Licensing explained: personal vs commercial use for digital assets',
  'Turning expertise into an online course people finish',
  'Bundling digital products to raise average order value',
  'Affiliate marketing for digital creators: commission rates that work',
  'Using customer reviews and testimonials to build trust in a new store',
  'Search engine and AI-answer visibility for small digital product stores',
  'Selling templates (Notion, Canva, spreadsheets) as a side income',
  'Mobile money and local payment methods: selling digital goods in Africa',
  'Refund policies for digital downloads that protect sellers and buyers',
];

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'seo_title', 'seo_description', 'excerpt', 'tags', 'body_html', 'faq'],
  properties: {
    title: { type: 'string', description: 'Compelling H1, max 70 characters' },
    seo_title: { type: 'string', description: 'Search title, max 60 characters, primary keyword first' },
    seo_description: { type: 'string', description: 'Meta description, 140-155 characters, includes a benefit and the keyword' },
    excerpt: { type: 'string', description: '1-2 sentence summary for cards and social sharing' },
    tags: { type: 'array', items: { type: 'string' }, description: '3-6 short topical tags' },
    body_html: { type: 'string', description: 'Article body HTML using only p, h2, h3, ul, ol, li, strong, em, blockquote, a. No h1, no scripts, no inline styles.' },
    faq: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['question', 'answer'], properties: { question: { type: 'string' }, answer: { type: 'string' } } },
      description: '3-4 questions real buyers or sellers ask, with concise answers',
    },
  },
};

async function pickTopic(db: ReturnType<typeof createClient>, requested?: string) {
  if (requested?.trim()) return { topic: requested.trim().slice(0, 200), source: null as string | null, summary: '' };

  const newsKey = Deno.env.get('NEWS_API_KEY');
  if (newsKey) {
    try {
      const q = encodeURIComponent('("creator economy" OR "digital products" OR ecommerce OR "online course" OR "side hustle" OR "small business")');
      const r = await fetch(`https://newsapi.org/v2/everything?q=${q}&language=en&sortBy=publishedAt&pageSize=15`, { headers: { 'X-Api-Key': newsKey } });
      const j = await r.json();
      const { data: used } = await db.from('cms_documents').select('draft').eq('type', 'post').order('created_at', { ascending: false }).limit(100);
      const seen = new Set((used || []).map((d: any) => d.draft?.source_url).filter(Boolean));
      const a = (j.articles || []).find((x: any) => x.title && x.url && !seen.has(x.url) && !/\[removed\]/i.test(x.title));
      if (a) return { topic: stripTags(a.title).slice(0, 200), source: a.url as string, summary: stripTags(a.description || '').slice(0, 400) };
    } catch { /* fall through to evergreen */ }
  }
  const day = Math.floor(Date.now() / 86_400_000);
  return { topic: EVERGREEN[day % EVERGREEN.length], source: null, summary: '' };
}

async function cover(query: string): Promise<string> {
  const key = Deno.env.get('UNSPLASH_ACCESS_KEY');
  if (!key) return '';
  try {
    const r = await fetch(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&orientation=landscape&per_page=1&content_filter=high`, { headers: { Authorization: `Client-ID ${key}` } });
    const j = await r.json();
    const raw = j.results?.[0]?.urls?.raw;
    return raw ? `${raw}&w=1200&h=675&fit=crop&q=80` : '';
  } catch { return ''; }
}

async function openrouter(messages: unknown[], strict: boolean) {
  const model = Deno.env.get('OPENROUTER_MODEL') || 'openai/gpt-4o-mini';
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${Deno.env.get('OPENROUTER_API_KEY')}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': SITE_URL,
      'X-Title': 'Digistorify Journal',
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.7,
      max_tokens: 4000,
      response_format: strict
        ? { type: 'json_schema', json_schema: { name: 'journal_post', strict: true, schema: SCHEMA } }
        : { type: 'json_object' },
    }),
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && !j.error, status: r.status, j, model: j.model || model };
}

function parseLoose(text: string): Record<string, any> | null {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(t); } catch { /* try the outer braces */ }
  const s = t.indexOf('{'), e = t.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try { return JSON.parse(t.slice(s, e + 1)); } catch { return null; }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  // --- Auth: cron secret (x-cron-secret, not Authorization — the gateway parses that as a JWT) or an admin.
  const cronSecret = Deno.env.get('CRON_SECRET') || '';
  const cronOk = Boolean(cronSecret) && safeEqual(request.headers.get('x-cron-secret') ?? '', cronSecret);
  let actor: string | null = null;
  if (!cronOk) {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Unauthorized' }, { status: 401 });
    const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: { user } } = await auth.auth.getUser();
    if (!user) return json({ error: 'Unauthorized' }, { status: 401 });
    const { data: isAdmin } = await auth.rpc('is_admin');
    if (!isAdmin) return json({ error: 'Forbidden' }, { status: 403 });
    actor = user.id;
  }

  if (!Deno.env.get('OPENROUTER_API_KEY')) return json({ error: 'Missing function secret: OPENROUTER_API_KEY.' }, { status: 400 });

  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
  const { topic, source, summary } = await pickTopic(db, body.topic);
  const keywords = String(body.keywords || '').slice(0, 200);

  const system =
    'You are the senior editor of the Digistorify Journal (digistorify.com), a marketplace for ebooks, templates, courses and software. ' +
    'Write genuinely useful, original, people-first articles for creators and buyers of digital products. ' +
    'Follow E-E-A-T: practical steps, concrete numbers only when well-known or clearly framed as examples, no fabricated statistics, quotes, studies or names. ' +
    'Optimise for both classic search and AI answer engines: answer the core question in the first paragraph, use descriptive H2/H3 headings phrased the way people search, ' +
    'short paragraphs, at least one list, and a "Key takeaways" list near the end. Aim for 900-1300 words. Write in clear US English. ' +
    'Where natural, suggest readers browse relevant products using relative links like <a href="/store">the Digistorify catalog</a> or <a href="/categories">categories</a>. ' +
    'Never include scripts, iframes, inline styles, images or an H1. Return only JSON matching the schema.';
  const user =
    `Topic: ${topic}` +
    (summary ? `\nContext (from a recent news story — do not assert facts beyond it): ${summary}` : '') +
    (keywords ? `\nTarget keywords: ${keywords}` : '') +
    '\nWrite the article now.';
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];

  let res = await openrouter(messages, true);
  // Some models reject json_schema; fall back to plain JSON mode once.
  if (!res.ok && res.status === 400) res = await openrouter(messages, false);
  if (!res.ok) {
    const err = res.j?.error || {};
    return json({ error: `OpenRouter: ${err.message || `HTTP ${res.status}`}`, code: err.code ?? null, stage: 'ai' }, { status: 502 });
  }

  const choice = res.j.choices?.[0];
  if (choice?.finish_reason === 'length') return json({ error: 'The model ran out of tokens mid-article. Try again or choose a larger model.', stage: 'ai' }, { status: 502 });
  const content = choice?.message?.content;
  const post = parseLoose(Array.isArray(content) ? content.map((p: any) => p.text || '').join('') : String(content || ''));
  if (!post?.title || !post?.body_html) return json({ error: 'The model did not return a usable article.', stage: 'parse' }, { status: 502 });

  const faq: Array<{ question: string; answer: string }> = Array.isArray(post.faq) ? post.faq.slice(0, 5) : [];
  const faqHtml = faq.length
    ? `<h2>Frequently asked questions</h2>${faq.map((f) => `<h3>${stripTags(f.question)}</h3><p>${stripTags(f.answer)}</p>`).join('')}`
    : '';
  const bodyHtml = sanitizeHtml(String(post.body_html).replace(/<h1[^>]*>[\s\S]*?<\/h1>/gi, '') + faqHtml);
  const title = stripTags(post.title).slice(0, 110);
  const tags = (Array.isArray(post.tags) ? post.tags : []).map((t: unknown) => stripTags(String(t)).toLowerCase()).filter(Boolean).slice(0, 6);
  const coverUrl = await cover(tags[0] || title);

  const draft = {
    excerpt: stripTags(post.excerpt || post.seo_description || '').slice(0, 300),
    body: bodyHtml,
    cover_url: coverUrl,
    tags: tags.join(', '),
    seo_title: stripTags(post.seo_title || title).slice(0, 70),
    seo_description: stripTags(post.seo_description || post.excerpt || '').slice(0, 160),
    source_url: source || '',
    ai_generated: true,
    ai_model: res.model,
    faq,
  };

  const { data, error } = await db.from('cms_documents').insert({
    type: 'post',
    slug: `${slugify(title)}-${Date.now().toString(36)}`,
    title,
    locale: 'en',
    draft,
    created_by: actor,
    updated_by: actor,
  }).select('id,slug,title,status').single();
  if (error) return json({ error: `Could not save the draft: ${error.message}`, stage: 'save' }, { status: 500 });

  await db.from('cms_revisions').insert({ document_id: data.id, version: 1, action: 'create', snapshot: draft, title, actor_id: actor }).then(() => {}, () => {});
  return json({ created: true, post: data, model: res.model, topic });
});
