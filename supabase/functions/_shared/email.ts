/**
 * Outbound email (Resend) and signed one-click unsubscribe links.
 *
 * Secrets:
 *   RESEND_API_KEY      required to send; without it sendEmail() reports
 *                       { skipped: true } and nothing is sent
 *   EMAIL_FROM          e.g. "Digistorify <no-reply@digistorify.com>" (the domain
 *                       must be verified in Resend)
 *   EMAIL_REPLY_TO      optional, defaults to support@digistorify.com
 *   EMAIL_LINK_SECRET   HMAC key for unsubscribe links (falls back to CRON_SECRET)
 */
import { safeEqual } from './cors.ts';
import { functionsBase } from './site.ts';

/** busy: the mail service is down or over its limit, so the same email can be tried again later. */
export type SendResult = { ok: boolean; id?: string; error?: string; skipped?: boolean; busy?: boolean };
export type OutgoingEmail = {
  to: string; subject: string; html: string; text: string; headers?: Record<string, string>; tags?: Record<string, string>;
};

export function emailConfigured(): boolean {
  return Boolean((Deno.env.get('RESEND_API_KEY') || '').trim());
}

const payload = (o: OutgoingEmail) => ({
  from: (Deno.env.get('EMAIL_FROM') || 'Digistorify <no-reply@digistorify.com>').trim(),
  to: [o.to],
  reply_to: (Deno.env.get('EMAIL_REPLY_TO') || 'support@digistorify.com').trim(),
  subject: o.subject,
  html: o.html,
  text: o.text,
  headers: o.headers,
  tags: o.tags ? Object.entries(o.tags).map(([name, value]) => ({ name, value })) : undefined,
});

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const key = (Deno.env.get('RESEND_API_KEY') || '').trim();
  if (!key) return { ok: false, skipped: true, error: 'RESEND_API_KEY is not set', data: null };
  try {
    const res = await fetch(`https://api.resend.com${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, data: j };
    // 401/403: a bad key or an unverified domain. Not the email's fault either.
    const busy = [401, 403, 409, 429].includes(res.status) || res.status >= 500;
    return { ok: false, busy, error: j.message || j.error || `Resend ${res.status}`, data: null };
  } catch (e) {
    return { ok: false, busy: true, error: String((e as Error)?.message || e), data: null };
  }
}

export async function sendEmail(o: OutgoingEmail): Promise<SendResult> {
  const { data, ...result } = await post('/emails', payload(o));
  return { ...result, id: data?.id };
}

/** Up to 100 emails in one request. All are accepted or none are; ids follow the order given. */
export async function sendBatch(emails: OutgoingEmail[], idempotencyKey: string) {
  const { data, ...result } = await post('/emails/batch', emails.map(payload), { 'Idempotency-Key': idempotencyKey });
  return { ...result, ids: ((data?.data || []) as { id: string }[]).map((d) => d.id) };
}

/* --- Unsubscribe links ---------------------------------------------------- */

function linkSecret(): string {
  return (Deno.env.get('EMAIL_LINK_SECRET') || Deno.env.get('CRON_SECRET') || '').trim();
}

/** Which emails a link turns off. Signed separately, so one link cannot be edited into the other. */
export type UnsubscribeKind = 'marketing' | 'updates';
const SIGNED_PREFIX = { marketing: 'unsub', updates: 'unsub-updates' };

async function sign(userId: string, kind: UnsubscribeKind): Promise<string> {
  const secret = linkSecret();
  if (!secret) throw new Error('EMAIL_LINK_SECRET (or CRON_SECRET) is required for unsubscribe links');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${SIGNED_PREFIX[kind]}:${userId}`)));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function unsubscribeUrl(userId: string, kind: UnsubscribeKind = 'marketing'): Promise<string> {
  return `${functionsBase()}/email-unsubscribe?u=${encodeURIComponent(userId)}&t=${await sign(userId, kind)}${kind === 'updates' ? '&k=updates' : ''}`;
}

export async function verifyUnsubscribe(userId: string, token: string, kind: UnsubscribeKind = 'marketing'): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !token) return false;
  try { return safeEqual(await sign(userId, kind), token); } catch { return false; }
}

/* --- Layout --------------------------------------------------------------- */

export const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Minimal, table-based layout that renders in every mail client. */
export function layout(o: { preheader: string; body: string; footer: string }): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Digistorify</title></head>
<body style="margin:0;padding:0;background:#f3f6f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#112220">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(o.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dee5e4;border-radius:6px">
<tr><td style="padding:20px 24px;border-bottom:1px solid #dee5e4;font-weight:700;font-size:18px;color:#072220">Digistorify</td></tr>
<tr><td style="padding:24px">${o.body}</td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#738e8a">${o.footer}</p>
</td></tr></table></body></html>`;
}
