/**
 * In-app payment API — the backend of /pay (pay.html + js/pay.js).
 *
 * Every payment (product orders AND ad-wallet top-ups) is collected inside
 * Digistorify's own page: no hosted checkout redirect, no gateway SDK. The
 * browser only ever names WHAT it is paying for (kind + id) and HOW (method);
 * amounts, currency conversion and verification all happen here.
 *
 *   POST { action: 'summary',   kind, id }
 *   POST { action: 'quote',     kind, id, currency }
 *   POST { action: 'start',     kind, id, provider: 'flutterwave', currency, method: {type, ...}, save_card? }
 *        method.type 'saved_card' + method.savedId charges a card saved earlier
 *        (saved_payment_methods); save_card on a 'card' payment tokenizes it.
 *   POST { action: 'start',     kind, id, provider: 'nowpayments', pay_currency }
 *   POST { action: 'authorize', kind, id, type: 'pin'|'otp', pin?, otp? }
 *   POST { action: 'status',    kind, id }
 *
 * Requires a signed-in user (JWT verified by the gateway AND re-checked here);
 * the target must belong to that user.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { browserApi, corsHeaders, json } from '../_shared/cors.ts';
import { functionsBase } from '../_shared/site.ts';
import {
  authorizeCharge, chargeSavedMethod, createCardMethod, createCustomer, flutterwaveConfigured, methodsFor, PaymentError, startCharge, verifyCharge,
  FW_CARD_CURRENCIES, FW_MOMO_CURRENCIES, FW_BANK_CURRENCIES, type MethodInput, type NextStep,
} from '../_shared/flutterwave.ts';
import { COINS, createCryptoPayment, nowpaymentsConfigured, verifyCryptoPayment } from '../_shared/nowpayments.ts';
import {
  convert, isPayable, loadTarget, newReference, openAttempt, recordProgress, settle,
  type Attempt, type Kind, type SupabaseClient, type Target,
} from '../_shared/payments.ts';

const MAX_ATTEMPTS = 10;
const PAY_CURRENCIES = Array.from(new Set([...FW_CARD_CURRENCIES, ...FW_MOMO_CURRENCIES, ...FW_BANK_CURRENCIES]));

function publicSummary(t: Target) {
  const r = t.row;
  const pending = isPayable(t) && r.payment_details && r.provider_reference
    ? { provider: r.provider, method: r.payment_method, reference: r.provider_reference, amount: Number(r.charge_amount), currency: r.charge_currency, details: r.payment_details }
    : null;
  return {
    kind: t.kind, id: t.id, ref: t.ref, label: t.label, items: t.items,
    amount: t.amount, currency: t.currency, status: t.status, email: t.email, name: t.name,
    payable: isPayable(t),
    providers: { flutterwave: flutterwaveConfigured(), nowpayments: nowpaymentsConfigured() },
    currencies: Array.from(new Set([t.currency, ...PAY_CURRENCIES])),
    coins: COINS,
    pending,
  };
}

async function latestAttempts(db: SupabaseClient, t: Target, limit = 3): Promise<Attempt[]> {
  const { data } = await db.from('payment_attempts').select('*')
    .eq('kind', t.kind).eq('target_id', t.id).eq('status', 'pending')
    .order('created_at', { ascending: false }).limit(limit);
  return (data || []) as Attempt[];
}

/** Verifies the most recent pending attempts with their gateways and settles. */
async function refresh(db: SupabaseClient, t: Target) {
  let state: 'paid' | 'failed' | 'pending' = t.status === 'paid' ? 'paid' : 'pending';
  let reason: string | undefined;
  if (state === 'paid') return { state };
  for (const a of await latestAttempts(db, t)) {
    const v = a.provider === 'nowpayments'
      ? (a.charge_id ? await verifyCryptoPayment(a.charge_id).catch(() => null) : null)
      : await verifyCharge(a.reference, a.charge_id).catch(() => null);
    if (!v) continue;
    const out = await settle(db, a, v);
    if (out.state === 'paid') return out;
    if (a.reference === t.row.provider_reference) { state = out.state; reason = out.reason; }
  }
  return { state, reason };
}

Deno.serve(browserApi(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 });

  try {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Please sign in to pay.' }, { status: 401 });
    const url = Deno.env.get('SUPABASE_URL')!;
    const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: { user } } = await auth.auth.getUser();
    if (!user) return json({ error: 'Your session expired. Please sign in again.' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const kind: Kind = body.kind === 'funding' ? 'funding' : 'order';
    const action = String(body.action || 'summary');
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    let t = await loadTarget(db, kind, body.id, user.id);

    /* ---- summary -------------------------------------------------------- */
    if (action === 'summary') return json({ ...publicSummary(t), saved_cards: await savedCards(db, user.id) });

    /* ---- status --------------------------------------------------------- */
    if (action === 'status') {
      const out = await refresh(db, t);
      t = await loadTarget(db, kind, t.id, user.id);
      return json({ state: out.state, reason: out.reason || null, status: t.status });
    }

    /* ---- quote ---------------------------------------------------------- */
    if (action === 'quote') {
      const currency = String(body.currency || t.currency).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new PaymentError('Choose a currency.');
      const c = await convert(t.amount, t.currency, currency);
      return json({ amount: c.amount, currency, rate: c.rate, base: { amount: t.amount, currency: t.currency }, methods: methodsFor(currency) });
    }

    if (t.status === 'paid') return json({ next: { succeeded: true }, state: 'paid' });
    if (!isPayable(t)) throw new PaymentError(kind === 'order' ? 'This order can no longer be paid. Please check out again.' : 'This top-up can no longer be paid. Start a new one.', 409);

    /* ---- authorize (PIN / OTP) ------------------------------------------ */
    if (action === 'authorize') {
      const chargeId = t.row.provider_charge_id;
      const reference = t.row.provider_reference;
      if (!chargeId || !reference) throw new PaymentError('Start the payment again.');
      const next = await authorizeCharge(chargeId, { type: String(body.type), pin: body.pin, otp: body.otp });
      if (next.chargeId && next.chargeId !== chargeId) await recordProgress(db, t, reference, { charge_id: next.chargeId });
      return json({ reference, next: await afterNext(db, t, reference, next) });
    }

    /* ---- start ---------------------------------------------------------- */
    if (action === 'start') {
      if (kind === 'order' && Number(t.row.payment_attempt_count || 0) >= MAX_ATTEMPTS) {
        throw new PaymentError('Too many payment attempts on this order. Please contact support.', 429);
      }
      const reference = newReference(kind, t.id);

      if (body.provider === 'nowpayments') {
        await openAttempt(db, t, { reference, provider: 'nowpayments', method: 'crypto', amount: t.amount, currency: t.currency });
        try {
          const p = await createCryptoPayment({
            amount: t.amount, currency: t.currency, payCurrency: body.pay_currency, reference,
            description: `Digistorify ${t.label}`,
            ipnUrl: `${functionsBase()}/${kind === 'order' ? 'nowpayments-ipn' : 'ad-funding-ipn'}`,
          });
          await recordProgress(db, t, reference, { charge_id: p.chargeId, details: { ...p.details, reference } });
          return json({ reference, next: { crypto: p.details } });
        } catch (e) {
          await db.from('payment_attempts').update({ status: 'failed' }).eq('reference', reference);
          throw e;
        }
      }

      // Flutterwave V4
      const currency = String(body.currency || t.currency).toUpperCase();
      const method = (body.method || {}) as MethodInput;
      if (!['card', 'mobile_money', 'bank_transfer', 'saved_card'].includes(method.type)) throw new PaymentError('Choose how you want to pay.');
      if ((method.type === 'saved_card' || method.type === 'card') && !methodsFor(currency).card) throw new PaymentError(`Cards can't be charged in ${currency}. Choose another currency.`);
      const { amount } = await convert(t.amount, t.currency, currency);
      const redirectUrl = `${functionsBase()}/flutterwave-callback?ref=${encodeURIComponent(reference)}`;
      const meta = { kind, target: t.id };

      // Resolve (or create) the saved card BEFORE opening the attempt, so a
      // failure here never leaves a half-open attempt behind.
      let saved: { id: string; customer_ref: string; method_ref: string } | null = null;
      if (method.type === 'saved_card') {
        saved = await ownSavedCard(db, user.id, String(method.savedId || ''));
      } else if (method.type === 'card' && body.save_card === true) {
        // Best effort: if tokenizing fails, the buyer still pays, just unsaved.
        saved = await saveCard(db, user.id, t, method, currency, body.name).catch((e) => {
          console.warn('save card skipped:', (e as Error)?.message);
          return null;
        });
      }

      await openAttempt(db, t, { reference, provider: 'flutterwave', method: 'card' === method.type || saved ? 'card' : method.type, amount, currency });
      if (saved) await db.from('payment_attempts').update({ saved_method_id: saved.id }).eq('reference', reference);
      try {
        const next = saved
          ? await chargeSavedMethod({ amount, currency, reference, customerId: saved.customer_ref, methodId: saved.method_ref, redirectUrl, meta })
          : await startCharge({ amount, currency, reference, email: t.email, name: body.name || t.name, method, redirectUrl, meta });
        await recordProgress(db, t, reference, { charge_id: next.chargeId || null });
        return json({ reference, amount, currency, next: await afterNext(db, t, reference, next, { amount, currency }) });
      } catch (e) {
        await db.from('payment_attempts').update({ status: 'failed' }).eq('reference', reference);
        throw e;
      }
    }

    return json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) {
    const status = e instanceof PaymentError ? e.status : 500;
    if (status >= 500) console.error('pay', e);
    const message = e instanceof PaymentError ? e.message : 'Payment service error. Please try again.';
    return json({ error: message }, { status });
  }
}));

/** Persists what the buyer must do next, and settles immediately when the charge already cleared. */
async function afterNext(db: SupabaseClient, t: Target, reference: string, next: NextStep, charge?: { amount: number; currency: string }) {
  if (next.succeeded) {
    const { data: a } = await db.from('payment_attempts').select('*').eq('reference', reference).maybeSingle();
    if (a) {
      const v = await verifyCharge(reference, next.chargeId || a.charge_id);
      const out = await settle(db, a as Attempt, v);
      return { ...next, succeeded: out.state === 'paid', state: out.state };
    }
  }
  if (next.bank) {
    const bank = { ...next.bank, amount: charge?.amount ?? Number(t.row.charge_amount), currency: charge?.currency ?? t.row.charge_currency };
    await recordProgress(db, t, reference, { details: { type: 'bank_transfer', reference, ...bank } });
    return { ...next, bank };
  }
  if (next.instruction) await recordProgress(db, t, reference, { details: { type: 'mobile_money', reference, instruction: next.instruction } });
  return next;
}

/* ---- Saved cards ---------------------------------------------------------- */

type Db = SupabaseClient;

function notExpired(m: { exp_month: number | null; exp_year: number | null }) {
  if (!m.exp_month || !m.exp_year) return true;
  const now = new Date();
  return m.exp_year > now.getUTCFullYear() || (m.exp_year === now.getUTCFullYear() && m.exp_month >= now.getUTCMonth() + 1);
}

/** Active, unexpired cards for the pay page (display fields only). */
async function savedCards(db: Db, userId: string) {
  if (!flutterwaveConfigured()) return [];
  const { data } = await db.from('saved_payment_methods')
    .select('id, network, last4, exp_month, exp_year, last_used_at')
    .eq('user_id', userId).eq('status', 'active')
    .order('last_used_at', { ascending: false, nullsFirst: false }).limit(5);
  return (data || []).filter(notExpired);
}

async function ownSavedCard(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new PaymentError('Choose a saved card.');
  const { data } = await db.from('saved_payment_methods')
    .select('id, customer_ref, method_ref, exp_month, exp_year')
    .eq('id', id).eq('user_id', userId).eq('status', 'active').maybeSingle();
  if (!data) throw new PaymentError('That saved card is no longer available. Enter your card details.');
  if (!notExpired(data)) throw new PaymentError('That saved card has expired. Enter a new card.');
  return data as { id: string; customer_ref: string; method_ref: string };
}

/** Ensures a Flutterwave customer, tokenizes the card, stores it as `pending`. */
async function saveCard(db: Db, userId: string, t: Target, method: MethodInput, currency: string, name?: string) {
  const { data: existing } = await db.from('payment_customers')
    .select('customer_ref').eq('user_id', userId).eq('provider', 'flutterwave').maybeSingle();
  let customerRef = existing?.customer_ref as string | undefined;
  if (!customerRef) {
    customerRef = await createCustomer(t.email, name || t.name);
    await db.from('payment_customers').upsert({ user_id: userId, provider: 'flutterwave', customer_ref: customerRef }, { onConflict: 'user_id,provider' });
  }
  const card = await createCardMethod(method, currency);
  const { data, error } = await db.from('saved_payment_methods').insert({
    user_id: userId, provider: 'flutterwave', customer_ref: customerRef, method_ref: card.id,
    network: card.network, last4: card.last4, exp_month: card.expMonth, exp_year: card.expYear, status: 'pending',
  }).select('id, customer_ref, method_ref').single();
  if (error || !data) throw new Error(error?.message || 'could not store saved card');
  return data as { id: string; customer_ref: string; method_ref: string };
}
