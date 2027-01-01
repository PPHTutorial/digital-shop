/**
 * Shared payment plumbing: payable targets (orders and ad-wallet top-ups),
 * server-side currency conversion, and idempotent settlement.
 *
 * Settlement rules (the only path that may mark something paid):
 *   1. The gateway itself is asked what happened (never the browser, never the
 *      webhook body).
 *   2. The verified currency must equal the attempt's currency and the verified
 *      amount must cover the attempt's amount.
 *   3. Only a transition out of pending / failed / cancelled counts, so the
 *      redirect, the status poll and the webhook can race safely.
 */
import type { SupabaseClient as SB } from 'https://esm.sh/@supabase/supabase-js@2';
// Untyped schema (no generated types): keeps createClient() results assignable.
// deno-lint-ignore no-explicit-any
export type SupabaseClient = SB<any, any, any, any, any>;
import { PaymentError } from './flutterwave.ts';
import { sendGiftEmail } from './gifts.ts';

export type Kind = 'order' | 'funding';

export type Attempt = {
  reference: string; kind: Kind; target_id: string; user_id: string | null;
  provider: 'flutterwave' | 'nowpayments'; method: string | null; charge_id: string | null;
  amount: number; currency: string; status: 'pending' | 'success' | 'failed';
};

export type Verification = { status: 'success' | 'failed' | 'pending'; amount: number; currency: string; chargeId: string | null; channel?: string | null };

/* --- FX ------------------------------------------------------------------- */

const ZERO_DECIMAL = new Set(['UGX', 'RWF', 'XOF', 'XAF', 'JPY', 'KRW', 'VND', 'CLP', 'IDR', 'TZS', 'BIF', 'GNF']);
const fxCache = new Map<string, { rates: Record<string, number>; at: number }>();

export async function fxRate(from: string, to: string): Promise<number> {
  const f = from.toUpperCase(), t = to.toUpperCase();
  if (f === t) return 1;
  let hit = fxCache.get(f);
  if (!hit || Date.now() - hit.at > 30 * 60_000) {
    const r = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(f)}`).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    if (!j?.rates) throw new PaymentError(`Live exchange rates are unavailable right now. Please pay in ${f}.`, 503);
    hit = { rates: j.rates, at: Date.now() };
    fxCache.set(f, hit);
  }
  const rate = Number(hit.rates[t]);
  if (!rate || !Number.isFinite(rate)) throw new PaymentError(`We can't convert ${f} to ${t}. Choose another currency.`);
  return rate;
}

/** Converts and rounds UP (never under-charge because of rounding). */
export async function convert(amount: number, from: string, to: string) {
  const rate = await fxRate(from, to);
  const raw = amount * rate;
  const value = ZERO_DECIMAL.has(to.toUpperCase()) ? Math.ceil(raw) : Math.ceil(raw * 100 - 1e-6) / 100;
  return { amount: value, rate };
}

/* --- Targets -------------------------------------------------------------- */

export type Target = {
  kind: Kind; id: string; userId: string; email: string; name: string;
  status: string; amount: number; currency: string; label: string; ref: string;
  items: Array<{ title: string; quantity: number; unit_price: number; cover_url?: string | null }>;
  row: Record<string, any>;
};

export async function loadTarget(db: SupabaseClient, kind: Kind, id: string, userId: string): Promise<Target> {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) throw new PaymentError('Payment not found.', 404);
  if (kind === 'funding') {
    const { data: f } = await db.from('ad_funding_payments').select('*, vendors!inner(user_id, display_name)').eq('id', id).maybeSingle();
    if (!f || f.vendors?.user_id !== userId) throw new PaymentError('Payment not found.', 404);
    const { data: u } = await db.auth.admin.getUserById(userId);
    return {
      kind, id, userId, email: u?.user?.email || '', name: f.vendors?.display_name || u?.user?.user_metadata?.full_name || '',
      status: f.status, amount: Number(f.amount), currency: String(f.currency).toUpperCase(),
      label: 'Advertising wallet top-up', ref: String(f.provider_reference || '').slice(0, 18),
      items: [{ title: 'Advertising wallet top-up', quantity: 1, unit_price: Number(f.amount) }], row: f,
    };
  }
  const { data: o } = await db.from('orders')
    .select('*, order_items(title_snapshot, quantity, unit_price, products(cover_url, slug))')
    .eq('id', id).maybeSingle();
  if (!o || o.user_id !== userId) throw new PaymentError('Order not found.', 404);
  const items = (o.order_items || []).map((it: any) => ({
    title: it.title_snapshot, quantity: it.quantity, unit_price: Number(it.unit_price), cover_url: it.products?.cover_url || null,
  }));
  const label = items.length > 1 ? `${items[0].title} + ${items.length - 1} more` : items[0]?.title || 'Digital order';
  return {
    kind, id, userId, email: o.customer_email, name: o.customer_name || o.billing?.name || '',
    status: o.status, amount: Number(o.amount), currency: String(o.currency).toUpperCase(), label,
    ref: o.order_no || o.id.slice(0, 8), items, row: o,
  };
}

export const isPayable = (t: Target) => t.status === 'pending' || t.status === 'failed';

export function newReference(kind: Kind, id: string) {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return kind === 'funding'
    ? `ADFUND-${id.replace(/-/g, '')}-${Date.now()}${rand}`
    : `DS-${id.slice(0, 8).toUpperCase()}-${Date.now().toString(36).toUpperCase()}${rand}`;
}

/** Records a new attempt and points the target at it. */
export async function openAttempt(db: SupabaseClient, t: Target, a: Omit<Attempt, 'status' | 'charge_id' | 'kind' | 'target_id' | 'user_id'>) {
  const { error } = await db.from('payment_attempts').insert({
    reference: a.reference, kind: t.kind, target_id: t.id, user_id: t.userId, provider: a.provider,
    method: a.method, amount: a.amount, currency: a.currency,
  });
  if (error) throw new PaymentError(`Could not start payment: ${error.message}`, 500);
  // A retry after a decline moves the target back to pending.
  const common = { status: 'pending', provider: a.provider, provider_reference: a.reference, charge_amount: a.amount, charge_currency: a.currency, payment_method: a.method, payment_details: null, provider_charge_id: null };
  if (t.kind === 'order') {
    await db.from('orders').update({ ...common, payment_attempt_count: Number(t.row.payment_attempt_count || 0) + 1 }).eq('id', t.id);
  } else {
    await db.from('ad_funding_payments').update({ ...common, updated_at: new Date().toISOString() }).eq('id', t.id);
  }
}

export async function recordProgress(db: SupabaseClient, t: { kind: Kind; id: string }, reference: string, patch: { charge_id?: string | null; details?: unknown }) {
  if (patch.charge_id) await db.from('payment_attempts').update({ charge_id: patch.charge_id, updated_at: new Date().toISOString() }).eq('reference', reference);
  const update: Record<string, unknown> = {};
  if (patch.charge_id) update.provider_charge_id = patch.charge_id;
  if (patch.details !== undefined) update.payment_details = patch.details;
  if (Object.keys(update).length) {
    await db.from(t.kind === 'order' ? 'orders' : 'ad_funding_payments').update(update).eq('id', t.id).eq('provider_reference', reference);
  }
}

export async function findAttempt(db: SupabaseClient, reference: string): Promise<Attempt | null> {
  if (!reference) return null;
  const { data } = await db.from('payment_attempts').select('*').eq('reference', reference).maybeSingle();
  return (data as Attempt) || null;
}

/* --- Settlement ----------------------------------------------------------- */

async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Applies a gateway verification to an attempt and its target.
 * Returns the resulting state: 'paid' | 'failed' | 'pending'.
 */
export async function settle(db: SupabaseClient, a: Attempt, v: Verification): Promise<{ state: 'paid' | 'failed' | 'pending'; reason?: string }> {
  const now = new Date().toISOString();
  if (v.status === 'pending') return { state: 'pending' };

  const table = a.kind === 'order' ? 'orders' : 'ad_funding_payments';

  if (v.status === 'failed') {
    await db.from('payment_attempts').update({ status: 'failed', updated_at: now }).eq('reference', a.reference).eq('status', 'pending');
    // Only the latest attempt may fail its target; an older abandoned attempt must not.
    if (a.kind === 'order') {
      await db.from('orders').update({ status: 'failed' }).eq('id', a.target_id).eq('provider_reference', a.reference).eq('status', 'pending');
    } else {
      await db.rpc('credit_ad_funding', { p_reference: a.reference, p_succeeded: false, p_failure_reason: 'Declined or not completed at the gateway.' });
    }
    return { state: 'failed' };
  }

  const tolerance = 0.01;
  if (v.currency.toUpperCase() !== a.currency.toUpperCase() || v.amount + tolerance < Number(a.amount)) {
    await db.from('payment_attempts').update({ status: 'failed', updated_at: now }).eq('reference', a.reference);
    await db.from(table).update({
      payment_details: { type: 'review', reason: 'amount_mismatch', expected: { amount: a.amount, currency: a.currency }, received: { amount: v.amount, currency: v.currency }, reference: a.reference },
    }).eq('id', a.target_id);
    console.error('payment amount mismatch', a.reference, a.amount, a.currency, v.amount, v.currency);
    return { state: 'failed', reason: 'amount_mismatch' };
  }

  await db.from('payment_attempts').update({ status: 'success', charge_id: v.chargeId || a.charge_id, updated_at: now }).eq('reference', a.reference);

  if (a.kind === 'order') {
    const token = crypto.randomUUID() + crypto.randomUUID();
    const { data: updated } = await db.from('orders').update({
      status: 'paid',
      provider: a.provider,
      provider_reference: a.reference,
      provider_transaction_id: String(v.chargeId || a.charge_id || a.reference),
      provider_charge_id: v.chargeId || a.charge_id,
      charge_amount: a.amount,
      charge_currency: a.currency,
      payment_method: v.channel || a.method,
      payment_details: null,
      paid_at: now,
      download_token_hash: await sha256Hex(token),
      download_expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    }).eq('id', a.target_id).in('status', ['pending', 'failed', 'cancelled']).select('id');
    if (!updated?.length) {
      const { data: cur } = await db.from('orders').select('status').eq('id', a.target_id).maybeSingle();
      return { state: cur?.status === 'paid' ? 'paid' : 'pending' };
    }
    // The order is paid whatever happens here: a gift email must never undo or delay that.
    try {
      await Promise.race([sendGiftEmail(db, a.target_id), new Promise((done) => setTimeout(done, 6000))]);
    } catch (e) {
      console.error('gift email after payment', a.target_id, e);
    }
    return { state: 'paid' };
  }

  // Funding: make sure the row points at the attempt that actually paid, then credit (idempotent).
  await db.from('ad_funding_payments').update({ provider_reference: a.reference, provider: a.provider, payment_details: null })
    .eq('id', a.target_id).neq('status', 'paid');
  await db.rpc('credit_ad_funding', { p_reference: a.reference, p_provider_transaction_id: String(v.chargeId || a.charge_id || a.reference) });
  return { state: 'paid' };
}

/** Logs a webhook once; returns false if this exact event was already processed. */
export async function logEvent(db: SupabaseClient, provider: string, eventId: string, eventType: string, reference: string | null, payload: unknown) {
  const { error } = await db.from('payment_events').insert({ provider, event_id: eventId, event_type: eventType, reference, payload });
  return !error; // unique violation ⇒ duplicate delivery
}
