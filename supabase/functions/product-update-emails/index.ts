/**
 * Emails buyers when a product they own is updated.
 *
 * publish_product_update() queues one row per buyer; this sends the queue in
 * batches of 100. It runs right after publishing (called by the publisher's
 * browser with that update's id) and hourly from cron for anything left over.
 * With no RESEND_API_KEY it does nothing and the queue waits.
 *
 * Auth: cron secret in `x-cron-secret`; or the signed-in person who published
 * `update_id`; or an admin. Callers never choose recipients or content.
 * Deployed --no-verify-jwt.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json, safeEqual } from '../_shared/cors.ts';
import { SITE_URL } from '../_shared/site.ts';
import { emailConfigured, escapeHtml, layout, type OutgoingEmail, sendBatch, sendEmail, unsubscribeUrl } from '../_shared/email.ts';

type Job = {
  update_id: string; user_id: string; email: string; name: string | null;
  product_title: string; product_slug: string; version: string | null; title: string; body: string;
};
type Result = { update_id: string; user_id: string; id?: string; error?: string; busy?: boolean };

const TIME_BUDGET_MS = 50_000;

/** The small markdown subset the Updates tab shows: paragraphs, lists, bold. */
function bodyHtml(source: string): string {
  const inline = (s: string) => escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return source.replace(/\r\n/g, '\n').split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) return '';
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      return `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.55">${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p style="margin:0 0 14px;font-size:15px;line-height:1.55">${lines.map((l) => inline(l.replace(/^#{1,3}\s+/, ''))).join('<br>')}</p>`;
  }).join('');
}

async function render(job: Job): Promise<OutgoingEmail> {
  const first = String(job.name || '').trim().split(/\s+/)[0] || 'there';
  const url = `${SITE_URL}/product/${encodeURIComponent(job.product_slug)}?tab=updates`;
  const unsub = await unsubscribeUrl(job.user_id, 'updates');
  const heading = job.version ? `${job.title} (version ${job.version})` : job.title;
  const html = layout({
    preheader: heading,
    body: `<p style="margin:0 0 12px;font-size:16px">Hi ${escapeHtml(first)},</p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.55"><strong>${escapeHtml(job.product_title)}</strong>, which you bought on Digistorify, has been updated.</p>
      <h2 style="margin:0 0 10px;font-size:17px">${escapeHtml(heading)}</h2>
      ${bodyHtml(job.body)}
      <p style="margin:20px 0 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0f766e;color:#ffffff;font-weight:600;padding:12px 20px;border-radius:6px;text-decoration:none">Get the latest version</a></p>
      <p style="margin:14px 0 0;font-size:13px;color:#738e8a">It costs nothing extra. Sign in with the account you bought it with.</p>`,
    footer: `You’re getting this because you bought this product. <a href="${escapeHtml(unsub)}" style="color:#738e8a">Stop product update emails</a>`,
  });
  const text = [`Hi ${first},`, '', `${job.product_title}, which you bought on Digistorify, has been updated.`, '', heading, '', job.body, '', `Get the latest version: ${url}`, '', `Stop product update emails: ${unsub}`].join('\n');
  return {
    to: job.email, subject: `Updated: ${job.product_title}`, html, text,
    headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    tags: { category: 'product_update' },
  };
}

async function sendJobs(jobs: Job[]): Promise<Result[]> {
  const emails = await Promise.all(jobs.map(render));
  const key = ({ update_id, user_id }: Job) => ({ update_id, user_id });
  // The same people in the same batch within a day get the same key, so a batch
  // that was sent but not recorded is not sent twice.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(jobs.map((j) => `${j.update_id}:${j.user_id}`).join('|')));
  const idempotencyKey = `product-update/${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')}`;

  const batch = await sendBatch(emails, idempotencyKey);
  if (batch.ok) return jobs.map((j, i) => ({ ...key(j), id: batch.ids[i] }));
  if (batch.busy) return jobs.map((j) => ({ ...key(j), error: batch.error, busy: true }));

  // One bad address fails a whole batch, so find it by sending one at a time.
  const results: Result[] = [];
  for (const [i, job] of jobs.entries()) {
    const r = await sendEmail(emails[i]);
    results.push(r.ok ? { ...key(job), id: r.id } : { ...key(job), error: r.error || 'send failed', busy: r.busy });
    await new Promise((resolve) => setTimeout(resolve, 150)); // stay under 10 a second
  }
  return results;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 });

  const { update_id: rawId } = await request.json().catch(() => ({}));
  const updateId = typeof rawId === 'string' && /^[0-9a-f-]{36}$/i.test(rawId) ? rawId : null;
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const cronSecret = Deno.env.get('CRON_SECRET') || '';
  if (!cronSecret || !safeEqual(request.headers.get('x-cron-secret') ?? '', cronSecret)) {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    const { data: { user } } = token ? await db.auth.getUser(token) : { data: { user: null } };
    if (!user) return json({ error: 'Unauthorized' }, { status: 401 });
    const [{ data: update }, { data: profile }] = await Promise.all([
      updateId ? db.from('product_updates').select('created_by').eq('id', updateId).maybeSingle() : Promise.resolve({ data: null }),
      db.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    ]);
    if (update?.created_by !== user.id && profile?.role !== 'admin') return json({ error: 'Forbidden' }, { status: 403 });
  }

  if (!emailConfigured()) return json({ ok: true, skipped: 'RESEND_API_KEY is not set' });

  const started = Date.now();
  let sent = 0;
  let failed = 0;
  while (Date.now() - started < TIME_BUDGET_MS) {
    const { data, error } = await db.rpc('claim_product_update_emails', { p_limit: 100, p_update_id: updateId });
    if (error) return json({ error: error.message, sent, failed }, { status: 500 });
    const jobs = (data || []) as Job[];
    if (!jobs.length) break;

    const results = await sendJobs(jobs);
    const { error: saveError } = await db.rpc('finish_product_update_emails', { p_results: results });
    if (saveError) return json({ error: saveError.message, sent, failed }, { status: 500 });
    sent += results.filter((r) => !r.error).length;
    failed += results.filter((r) => r.error).length;
    if (results.some((r) => r.busy)) break; // over the sending limit: the hourly run carries on
  }
  return json({ ok: failed === 0, sent, failed });
});
