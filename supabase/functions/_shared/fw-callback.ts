/**
 * Flutterwave V4 callback — handles both:
 *
 *   POST  webhook   Rejected unless `flutterwave-signature` (V4 base64
 *                   HMAC-SHA256 of the raw body) checks out against
 *                   FLUTTERWAVE_V4_WEBHOOK_HASH. Events may arrive directly
 *                   or relayed unchanged by the fwwebhook Cloudflare Worker,
 *                   which keeps the original body and signature header so
 *                   this check still applies. The body is then treated only
 *                   as a hint: the charge is re-fetched from Flutterwave and
 *                   settled through the shared, amount-checked settle().
 *                   (Previously any unauthenticated POST could mark orders
 *                   failed or cancelled.)
 *
 *   GET   return    Where 3-D Secure / bank redirects land
 *                   (?ref=<our reference>). Verifies, settles, then sends the
 *                   buyer back to the canonical site only — the old `site_url`
 *                   parameter made this an open redirect.
 *
 * Orders and ad-wallet top-ups share this endpoint; the payment_attempts
 * ledger says which is which, so one Flutterwave webhook URL serves both.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { json, redirect } from './cors.ts';
import { SITE_URL } from './site.ts';
import { verifyCharge, WEBHOOK_MAX_BYTES, webhookAuthentic } from './flutterwave.ts';
import { applyTransferEvent } from './fw-transfers.ts';
import { findAttempt, logEvent, settle } from './payments.ts';

const db = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

export async function handleFlutterwaveCallback(request: Request): Promise<Response> {
  /* ---- Webhook -------------------------------------------------------- */
  if (request.method !== 'POST' && request.method !== 'GET') return json({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'GET, POST' } });
  if (request.method === 'POST') {
    if (Number(request.headers.get('content-length') || 0) > WEBHOOK_MAX_BYTES) return json({ error: 'Payload too large' }, { status: 413 });
    const raw = await request.text();
    if (!(await webhookAuthentic(raw, request.headers))) return json({ error: 'Bad signature' }, { status: 401 });

    try {
      const ev = JSON.parse(raw);
      const d = ev.data || {};

      // Flutterwave allows ONE webhook URL per account, so payout events
      // ("transfer.disburse" on V4) arrive here too. Authenticated above;
      // applyTransferEvent re-verifies the transfer before applying it.
      const type = String(ev.type || ev.event || ev['event.type'] || '').toLowerCase();
      if (type.includes('transfer')) {
        const out = await applyTransferEvent(db(), ev);
        return json(out.body, { status: out.status });
      }

      const reference: string = d.reference || d.tx_ref || ev.reference || '';
      const eventId = String(ev.id || `${reference}:${ev.type || ev.event || ''}:${d.status || ''}`);
      const client = db();
      const fresh = await logEvent(client, 'flutterwave', eventId, String(ev.type || ev.event || ''), reference || null, ev);
      if (!fresh) return json({ ok: true, duplicate: true });

      const attempt = await findAttempt(client, reference);
      if (!attempt) return json({ ok: true, ignored: 'unknown reference' });

      const v = await verifyCharge(attempt.reference, d.id || attempt.charge_id);
      const out = await settle(client, attempt, v);
      await client.from('payment_events').update({ outcome: out.state }).eq('provider', 'flutterwave').eq('event_id', eventId);
      return json({ ok: true, state: out.state });
    } catch (e) {
      console.error('flutterwave webhook', e);
      // 500 so Flutterwave retries a transient failure.
      return json({ ok: false }, { status: 500 });
    }
  }

  /* ---- Browser return -------------------------------------------------- */
  const u = new URL(request.url);
  const reference = u.searchParams.get('ref') || u.searchParams.get('reference') || u.searchParams.get('tx_ref') || '';
  try {
    const client = db();
    const attempt = await findAttempt(client, reference);
    if (!attempt) return redirect(`${SITE_URL}/success?status=failed`);

    const back = attempt.kind === 'order'
      ? (state: string) => `${SITE_URL}/${state === 'paid' ? `success?order_id=${attempt.target_id}` : `pay?order=${attempt.target_id}&state=${state}`}`
      : (state: string) => `${SITE_URL}/${state === 'paid' ? 'vendor?funding=success#boost' : `pay?funding=${attempt.target_id}&state=${state}`}`;

    const v = await verifyCharge(attempt.reference, attempt.charge_id);
    const out = await settle(client, attempt, v);
    return redirect(back(out.state));
  } catch (e) {
    console.error('flutterwave return', e);
    return redirect(`${SITE_URL}/success?status=error`);
  }
}
