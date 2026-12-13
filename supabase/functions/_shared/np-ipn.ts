/**
 * NOWPayments IPN handler shared by nowpayments-ipn (orders) and
 * ad-funding-ipn (wallet top-ups).
 *
 * Hardening over the previous handlers:
 *   - constant-time signature comparison
 *   - the payment is re-fetched from NOWPayments; the IPN body is only a hint
 *   - amount + currency are checked against what we asked for
 *   - a late "expired"/"failed" can no longer flip an already-PAID order
 *     (only pending targets, and only the latest attempt, may be failed)
 *   - duplicate deliveries are ignored via payment_events
 *
 * Payments created before in-app checkout used order_id = <order uuid> (orders)
 * or the funding's ADFUND- reference; those are adopted into the attempts
 * ledger on first sight so they settle through the same path.
 */
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { ipnAuthentic, verifyCryptoPayment } from './nowpayments.ts';
import { findAttempt, logEvent, settle, type Attempt } from './payments.ts';

async function adoptLegacy(db: SupabaseClient, orderId: string, paymentId: string): Promise<Attempt | null> {
  const reference = `NP-LEGACY-${paymentId}`;
  const existing = await findAttempt(db, reference);
  if (existing) return existing;

  let row: Partial<Attempt> | null = null;
  if (/^[0-9a-f-]{36}$/i.test(orderId)) {
    const { data: o } = await db.from('orders').select('id,user_id,amount,currency').eq('id', orderId).maybeSingle();
    if (o) row = { kind: 'order', target_id: o.id, user_id: o.user_id, amount: Number(o.amount), currency: o.currency };
  } else if (orderId.startsWith('ADFUND-')) {
    const { data: f } = await db.from('ad_funding_payments').select('id,amount,currency,vendors(user_id)').eq('provider_reference', orderId).maybeSingle();
    if (f) row = { kind: 'funding', target_id: f.id, user_id: (f as any).vendors?.user_id ?? null, amount: Number(f.amount), currency: f.currency };
  }
  if (!row) return null;
  const attempt = { reference, provider: 'nowpayments', method: 'crypto', charge_id: paymentId, status: 'pending', ...row } as Attempt;
  await db.from('payment_attempts').insert(attempt);
  if (row.kind === 'funding') {
    // credit_ad_funding() looks the row up by reference.
    await db.from('ad_funding_payments').update({ provider_reference: reference }).eq('id', row.target_id).neq('status', 'paid');
  }
  return attempt;
}

export async function handleNowpaymentsIpn(request: Request): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const raw = await request.text();
  if (!(await ipnAuthentic(raw, request.headers.get('x-nowpayments-sig') || ''))) {
    return new Response('Invalid signature', { status: 401 });
  }

  try {
    const ipn = JSON.parse(raw);
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const paymentId = String(ipn.payment_id || '');
    const orderId = String(ipn.order_id || '');
    const eventId = `${paymentId}:${ipn.payment_status}:${ipn.updated_at || ''}`;
    if (!(await logEvent(db, 'nowpayments', eventId, String(ipn.payment_status || ''), orderId || null, ipn))) {
      return Response.json({ ok: true, duplicate: true });
    }

    const attempt = (await findAttempt(db, orderId)) || (paymentId ? await adoptLegacy(db, orderId, paymentId) : null);
    if (!attempt) return Response.json({ ok: true, ignored: 'unknown order' });

    const v = await verifyCryptoPayment(paymentId || attempt.charge_id || '');
    const out = await settle(db, attempt, v);
    await db.from('payment_events').update({ outcome: out.state }).eq('provider', 'nowpayments').eq('event_id', eventId);
    return Response.json({ ok: true, state: out.state });
  } catch (e) {
    console.error('nowpayments ipn', e);
    return new Response('Temporary error', { status: 500 });
  }
}
