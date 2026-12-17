/**
 * Abandoned-cart reminder emails (hourly).
 *
 * due_cart_reminders() decides who is due (opted-in accounts, cart idle 3 h →
 * stage 1, 48 h → stage 2, nothing already bought, ≤ 1 email / 20 h); this
 * function renders and sends each email through Resend and logs it with
 * record_cart_reminder(). A failed send is not logged, so it is retried on the
 * next run. Prices shown are the live catalog prices at send time.
 *
 * Auth: cron secret in `x-cron-secret`, or a signed-in admin (`?dry_run=1`
 * returns who would be emailed without sending).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json, safeEqual } from '../_shared/cors.ts';
import { SITE_URL } from '../_shared/site.ts';
import { emailConfigured, escapeHtml, layout, sendEmail, unsubscribeUrl } from '../_shared/email.ts';

type Item = { id: string; title: string; slug: string; price: number; original_price: number | null; currency: string; cover_url: string | null; quantity: number };
type Due = { user_id: string; email: string; name: string | null; stage: 1 | 2; cart_hash: string; product_ids: string[]; items: Item[] };

const money = (v: number, c: string) => {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: c || 'USD' }).format(Number(v)); } catch { return `${c} ${Number(v).toFixed(2)}`; }
};

function render(d: Due, unsub: string) {
  const first = String(d.name || '').trim().split(/\s+/)[0] || 'there';
  const count = d.items.length;
  const lead = d.items[0];
  const subject = d.stage === 1
    ? (count === 1 ? `Still thinking about ${lead.title}?` : `You left ${count} items in your cart`)
    : `Your cart is waiting: ${count === 1 ? lead.title : `${count} items`}`;
  const utm = `utm_source=email&utm_medium=cart_reminder&utm_campaign=stage${d.stage}`;
  const cartUrl = `${SITE_URL}/cart?${utm}`;
  const intro = d.stage === 1
    ? 'You added these to your cart but didn’t check out. They’re still there, and digital products deliver the moment you pay.'
    : 'Just a last nudge: the items below are still in your cart. We won’t email about this cart again.';

  const rows = d.items.slice(0, 6).map((it) => {
    const url = `${SITE_URL}/product/${encodeURIComponent(it.slug)}?${utm}`;
    const was = it.original_price && Number(it.original_price) > Number(it.price)
      ? ` <span style="color:#94a3b8;text-decoration:line-through">${escapeHtml(money(it.original_price, it.currency))}</span>` : '';
    const img = it.cover_url && /^https:\/\//.test(it.cover_url)
      ? `<img src="${escapeHtml(it.cover_url)}" width="64" height="64" alt="" style="display:block;width:64px;height:64px;object-fit:cover;border-radius:4px;border:1px solid #dee5e4">` : '';
    return `<tr><td width="76" style="padding:10px 12px 10px 0;vertical-align:top">${img}</td>
      <td style="padding:10px 0;vertical-align:top"><a href="${escapeHtml(url)}" style="color:#112220;font-weight:600;text-decoration:none">${escapeHtml(it.title)}</a>
      <div style="margin-top:4px;font-size:14px">${escapeHtml(money(it.price, it.currency))}${was}${it.quantity > 1 ? ` × ${it.quantity}` : ''}</div></td></tr>`;
  }).join('');
  const more = count > 6 ? `<p style="font-size:14px;color:#738e8a">…and ${count - 6} more.</p>` : '';

  const html = layout({
    preheader: intro,
    body: `<p style="margin:0 0 12px;font-size:16px">Hi ${escapeHtml(first)},</p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.55">${escapeHtml(intro)}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #dee5e4;border-bottom:1px solid #dee5e4">${rows}</table>${more}
      <p style="margin:20px 0 0"><a href="${escapeHtml(cartUrl)}" style="display:inline-block;background:#0f766e;color:#ffffff;font-weight:600;padding:12px 20px;border-radius:6px;text-decoration:none">Return to your cart</a></p>`,
    footer: `You’re getting this because you opted in to emails from Digistorify. <a href="${escapeHtml(unsub)}" style="color:#738e8a">Unsubscribe</a> · <a href="${SITE_URL}/account" style="color:#738e8a">Email preferences</a>`,
  });
  const text = [
    `Hi ${first},`, '', intro, '',
    ...d.items.slice(0, 6).map((it) => `- ${it.title}: ${money(it.price, it.currency)} (${SITE_URL}/product/${it.slug})`),
    '', `Return to your cart: ${cartUrl}`, '', `Unsubscribe: ${unsub}`,
  ].join('\n');
  return { subject, html, text };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const cronSecret = Deno.env.get('CRON_SECRET') || '';
  const cronAuthorized = Boolean(cronSecret) && safeEqual(request.headers.get('x-cron-secret') ?? '', cronSecret);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  if (!cronAuthorized) {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Unauthorized' }, { status: 401 });
    const { data: { user } } = await db.auth.getUser(token);
    if (!user) return json({ error: 'Unauthorized' }, { status: 401 });
    const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'admin') return json({ error: 'Forbidden' }, { status: 403 });
  }

  const dryRun = new URL(request.url).searchParams.get('dry_run') === '1';
  if (!dryRun && !emailConfigured()) return json({ ok: true, skipped: 'RESEND_API_KEY is not set' });

  const { data, error } = await db.rpc('due_cart_reminders', { p_limit: 200 });
  if (error) return json({ error: error.message }, { status: 500 });
  const due = (data || []) as Due[];
  if (dryRun) return json({ dry_run: true, due: due.map((d) => ({ user_id: d.user_id, stage: d.stage, items: d.items.length })) });

  let sent = 0;
  const failures: { user_id: string; error: string }[] = [];
  for (const d of due) {
    if (!d.items?.length) continue;
    const unsub = await unsubscribeUrl(d.user_id);
    const { subject, html, text } = render(d, unsub);
    const r = await sendEmail({
      to: d.email, subject, html, text,
      headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      tags: { category: 'cart_reminder', stage: String(d.stage) },
    });
    if (!r.ok) { failures.push({ user_id: d.user_id, error: r.error || 'send failed' }); continue; }
    await db.rpc('record_cart_reminder', {
      p_user_id: d.user_id, p_stage: d.stage, p_cart_hash: d.cart_hash, p_product_ids: d.product_ids, p_provider_id: r.id || '',
    });
    sent += 1;
  }

  return json({ ok: failures.length === 0, due: due.length, sent, failures });
});
