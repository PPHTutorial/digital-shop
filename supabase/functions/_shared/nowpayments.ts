/**
 * NOWPayments — direct crypto payments shown in-app (address + amount + QR),
 * instead of redirecting to the NOWPayments hosted invoice.
 */
import { PaymentError } from './flutterwave.ts';
import { safeEqual } from './cors.ts';
import type { Verification } from './payments.ts';

const API = 'https://api.nowpayments.io/v1';
const key = () => (Deno.env.get('NOWPAYMENTS_API_KEY') || '').trim();
export const nowpaymentsConfigured = () => Boolean(key());

async function np(path: string, init: RequestInit = {}) {
  if (!key()) throw new PaymentError('Crypto payments are not configured yet.', 503);
  const r = await fetch(`${API}${path}`, { ...init, headers: { 'x-api-key': key(), 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new PaymentError(j.message || `Crypto gateway error ${r.status}`, r.status >= 500 ? 502 : 400);
  return j;
}

export const COINS = ['usdttrc20', 'usdtbsc', 'usdterc20', 'usdc', 'btc', 'eth', 'sol', 'ltc', 'trx', 'bnbbsc', 'doge', 'ton', 'xrp'];

export async function createCryptoPayment(o: { amount: number; currency: string; payCurrency: string; reference: string; description: string; ipnUrl: string }) {
  const pay = String(o.payCurrency || '').toLowerCase();
  if (!COINS.includes(pay)) throw new PaymentError('Choose a supported cryptocurrency.');
  const p = await np('/payment', {
    method: 'POST',
    body: JSON.stringify({
      price_amount: o.amount,
      price_currency: o.currency.toLowerCase(),
      pay_currency: pay,
      ipn_callback_url: o.ipnUrl,
      order_id: o.reference,
      order_description: o.description.slice(0, 120),
    }),
  });
  return {
    chargeId: String(p.payment_id),
    details: {
      type: 'crypto',
      payment_id: String(p.payment_id),
      address: p.pay_address,
      extra_id: p.payin_extra_id || null,
      amount: Number(p.pay_amount),
      currency: String(p.pay_currency || pay).toUpperCase(),
      network: p.network || null,
      expires: p.expiration_estimate_date || null,
    },
  };
}

export function mapStatus(s: string): Verification['status'] {
  const st = String(s || '').toLowerCase();
  if (st === 'finished' || st === 'confirmed') return 'success';
  if (st === 'failed' || st === 'expired' || st === 'refunded') return 'failed';
  return 'pending'; // waiting, confirming, sending, partially_paid
}

export async function verifyCryptoPayment(paymentId: string): Promise<Verification & { raw: string }> {
  const p = await np(`/payment/${encodeURIComponent(paymentId)}`);
  return {
    status: mapStatus(p.payment_status),
    amount: Number(p.price_amount) || 0,
    currency: String(p.price_currency || '').toUpperCase(),
    chargeId: String(p.payment_id),
    channel: 'crypto',
    raw: String(p.payment_status || ''),
  };
}

function sortKeys(v: unknown): unknown {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
  return Object.keys(v as Record<string, unknown>).sort().reduce((acc, k) => {
    (acc as Record<string, unknown>)[k] = sortKeys((v as Record<string, unknown>)[k]);
    return acc;
  }, {} as Record<string, unknown>);
}

/** x-nowpayments-sig = hex HMAC-SHA512 of the JSON body with keys sorted recursively. */
export async function ipnAuthentic(raw: string, signature: string): Promise<boolean> {
  const secret = (Deno.env.get('NOWPAYMENTS_IPN_SECRET') || '').trim();
  if (!secret || !signature) return false;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return false; }
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(JSON.stringify(sortKeys(parsed))));
  const hex = Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('');
  return safeEqual(signature.toLowerCase(), hex);
}
