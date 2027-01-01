/**
 * The gift email. A gift is a private link (/gift?g=…); this sends that link to
 * the person it is for, when the buyer gave an email address.
 *
 * Sent automatically once, when the order is paid (settle() in payments.ts), and
 * again only if the buyer asks: three emails per gift at most. Orders that cost
 * nothing never send one, so the shop cannot be used to mail strangers for free.
 */
import type { SupabaseClient } from './payments.ts';
import { emailConfigured, escapeHtml, layout, sendEmail } from './email.ts';
import { SITE_URL } from './site.ts';

export const MAX_GIFT_EMAILS = 3;
export type GiftEmailResult = { sent: boolean; reason?: 'no-gift' | 'no-address' | 'free-order' | 'limit' | 'already-sent' | 'opened' | 'unavailable' };

export const giftUrl = (token: string) => `${SITE_URL}/gift?g=${encodeURIComponent(token)}`;

export function giftEmail(g: { to_name: string; from_name: string; message: string; token: string }, titles: string[]) {
  const url = giftUrl(g.token);
  const what = titles.length > 1 ? `${titles.length} things` : titles[0] || 'something';
  const list = titles.map((t) => `<li style="margin:0 0 6px">${escapeHtml(t)}</li>`).join('');
  return {
    subject: `${g.from_name} sent you a gift`,
    html: layout({
      preheader: `${g.from_name} chose ${what} for you.`,
      body: `
        <p style="margin:0 0 16px;font-size:20px;font-weight:700;color:#072220">${escapeHtml(g.to_name)}, ${escapeHtml(g.from_name)} sent you a gift.</p>
        ${g.message ? `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;white-space:pre-line">${escapeHtml(g.message)}</p>` : ''}
        <ul style="margin:0 0 20px;padding-left:20px;font-size:15px;line-height:1.5">${list}</ul>
        <p style="margin:0 0 20px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#ffc619;color:#072220;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:6px">Open your gift</a></p>
        <p style="margin:0;font-size:13px;line-height:1.5;color:#55706c">You do not need an account and there is nothing to pay. The link is private, so keep it to yourself.</p>`,
      footer: `You got this email because ${escapeHtml(g.from_name)} bought you a gift on Digistorify. We have not added you to any list.`,
    }),
    text: [`${g.to_name}, ${g.from_name} sent you a gift.`, g.message, titles.map((t) => `- ${t}`).join('\n'), `Open it here: ${url}`,
      'You do not need an account and there is nothing to pay.'].filter(Boolean).join('\n\n'),
  };
}

export async function sendGiftEmail(db: SupabaseClient, orderId: string, o: { again?: boolean } = {}): Promise<GiftEmailResult> {
  const { data: gift } = await db.from('order_gifts')
    .select('id,token,to_name,from_name,message,recipient_email,email_count,first_opened_at,orders!inner(status,amount,order_items(title_snapshot))')
    .eq('order_id', orderId).eq('orders.status', 'paid').maybeSingle();
  if (!gift) return { sent: false, reason: 'no-gift' };
  if (!gift.recipient_email) return { sent: false, reason: 'no-address' };
  // deno-lint-ignore no-explicit-any
  const order = gift.orders as any;
  if (!(Number(order.amount) > 0)) return { sent: false, reason: 'free-order' };
  if (!o.again && gift.email_count > 0) return { sent: false, reason: 'already-sent' };
  if (gift.first_opened_at) return { sent: false, reason: 'opened' };
  if (gift.email_count >= MAX_GIFT_EMAILS) return { sent: false, reason: 'limit' };
  if (!emailConfigured()) return { sent: false, reason: 'unavailable' };

  // Take the turn first, so two callers racing (webhook and status poll) send one email.
  const { data: turn } = await db.from('order_gifts').update({ email_count: gift.email_count + 1 })
    .eq('id', gift.id).eq('email_count', gift.email_count).select('id');
  if (!turn?.length) return { sent: false, reason: 'already-sent' };

  const titles = (order.order_items || []).map((i: { title_snapshot: string }) => i.title_snapshot);
  const result = await sendEmail({ to: gift.recipient_email, ...giftEmail(gift, titles), tags: { kind: 'gift' } });
  if (!result.ok) {
    console.error('gift email', gift.id, result.error);
    await db.from('order_gifts').update({ email_count: gift.email_count }).eq('id', gift.id);
    return { sent: false, reason: 'unavailable' };
  }
  await db.from('order_gifts').update({ emailed_at: new Date().toISOString() }).eq('id', gift.id);
  return { sent: true };
}
