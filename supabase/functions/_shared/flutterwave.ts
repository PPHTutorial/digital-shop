/**
 * Flutterwave V4 — in-app direct charges (no hosted checkout, no inline SDK).
 *
 * Mirrors client-portal/lib/gateways.js:
 *   - OAuth client-credentials token from idp.flutterwave.com (≈10 min, cached)
 *   - POST /orchestration/direct-charges with the payment method inline
 *   - card fields encrypted with AES-256-GCM using the account Encryption Key
 *     and a 12-char nonce (same nonce for every field of one charge)
 *   - next_action drives the UI: redirect (3DS), PIN, OTP, bank transfer
 *     account, or a mobile-money approval prompt
 *   - PUT /charges/:id to submit a PIN / OTP
 *   - webhooks signed with base64 HMAC-SHA256 of the raw body (flutterwave-signature)
 *
 * Secrets (Supabase → Edge Functions → Secrets):
 *   FLUTTERWAVE_V4_CLIENT_ID, FLUTTERWAVE_V4_CLIENT_SECRET,
 *   FLUTTERWAVE_V4_ENC_KEY, FLUTTERWAVE_V4_WEBHOOK_HASH,
 *   FLUTTERWAVE_V4_TEST_* (same four, used when sandbox),
 *   FLUTTERWAVE_ENV = live | sandbox   (default live)
 *
 * There is no V3 code path anywhere: charges, saved cards, transfers,
 * settlements and webhooks all use this V4 client.
 *
 * Card data passes through this function in memory only: it is encrypted
 * before leaving and is never logged or written to the database.
 */
import { safeEqual } from './cors.ts';

const HOSTS = { live: 'https://f4bexperience.flutterwave.com', sandbox: 'https://developersandbox-api.flutterwave.com' };
const IDP = 'https://idp.flutterwave.com/realms/flutterwave/protocol/openid-connect/token';

export class PaymentError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const fwEnv = (): 'live' | 'sandbox' => ((Deno.env.get('FLUTTERWAVE_ENV') || 'live').trim().toLowerCase() === 'sandbox' ? 'sandbox' : 'live');

/**
 * Sandbox reads FLUTTERWAVE_V4_TEST_* first, so live and test credentials can
 * both be stored and FLUTTERWAVE_ENV alone switches between them. Live never
 * reads the test values.
 */
const v4 = (name: string) => {
  const live = (Deno.env.get(`FLUTTERWAVE_V4_${name}`) || '').trim();
  return fwEnv() === 'sandbox' ? ((Deno.env.get(`FLUTTERWAVE_V4_TEST_${name}`) || '').trim() || live) : live;
};

function creds() {
  const env = fwEnv();
  return { clientId: v4('CLIENT_ID'), secret: v4('CLIENT_SECRET'), encKey: v4('ENC_KEY'), host: HOSTS[env], env };
}

export const flutterwaveEnv = fwEnv;

export const flutterwaveConfigured = () => { const c = creds(); return Boolean(c.clientId && c.secret); };

let cachedToken: { token: string; exp: number } | null = null;
async function token(fresh = false): Promise<string> {
  const c = creds();
  if (!c.clientId || !c.secret) throw new PaymentError('Card and mobile money payments are not configured yet.', 503);
  if (!fresh && cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.token;
  const r = await fetch(IDP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.secret, grant_type: 'client_credentials' }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new PaymentError(j.error_description || j.error || `Flutterwave sign-in failed (${r.status})`, 502);
  cachedToken = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 600) * 1000 };
  return cachedToken.token;
}

/** Throws a PaymentError unless the V4 credentials can sign in (payout pre-flight). */
export async function fwSignIn(): Promise<void> { await token(); }

type ReqOpts ={ method?: string; body?: unknown; idempotencyKey?: string };

/**
 * Raw V4 call that never throws on a Flutterwave error response. Payouts need
 * this to tell a definite rejection (4xx → safe to roll back) apart from an
 * unknown outcome (network error / 5xx → the transfer may exist; wait).
 * `status` is 0 when the request never got an HTTP response.
 */
export async function fwRequest(path: string, opts: ReqOpts = {}): Promise<{ ok: boolean; status: number; body: Record<string, any> }> {
  try {
    const r = await rawCall(path, opts);
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok && body.status !== 'failed', status: r.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: { status: 'error', message: String((e as Error)?.message || e) } };
  }
}

async function rawCall(path: string, { method = 'GET', body, idempotencyKey }: ReqOpts) {
  const c = creds();
  const call = async (fresh: boolean) => fetch(`${c.host}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await token(fresh)}`,
      'Content-Type': 'application/json',
      'X-Trace-Id': `ds-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`,
      ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const r = await call(false);
  return r.status === 401 ? call(true) : r;
}

export const fwErrorMessage = (j: Record<string, any>) => j.error?.message || j.message ||
  (j.error?.validation_errors || []).map((v: { field_name: string; message: string }) => `${v.field_name}: ${v.message}`).join('; ');

async function api(path: string, opts: ReqOpts = {}) {
  const r = await rawCall(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === 'failed') throw new PaymentError(fwErrorMessage(j) || `Flutterwave error ${r.status}`, r.status >= 500 ? 502 : 400);
  return j;
}

/* --- Encryption ----------------------------------------------------------- */

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

function nonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => chars[b % chars.length]).join('');
}

export async function encryptField(value: string, n: string): Promise<string> {
  const { encKey } = creds();
  let raw: Uint8Array<ArrayBuffer>;
  try { raw = unb64(encKey); } catch { raw = new Uint8Array(); }
  if (raw.length !== 32) throw new PaymentError('Card payments are temporarily unavailable. Please use mobile money or bank transfer.', 503);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  // WebCrypto returns ciphertext || 16-byte tag — identical to Node's update+final+getAuthTag.
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new TextEncoder().encode(n) }, key, new TextEncoder().encode(value));
  return b64(new Uint8Array(out));
}

/* --- Methods -------------------------------------------------------------- */

/**
 * Mobile money is per COUNTRY, not per currency: XOF alone covers Côte
 * d'Ivoire, Senegal and Burkina Faso with different dial codes and networks.
 * Exactly what the V4 API validates (each combination probed against the
 * sandbox, 2026-12-17; the API also rejects a currency that does not match
 * the country). Countries left out answer "Country code not supported for
 * Mobile Money": NG, ML, BJ, TG, NE, GA, CG, TD, ET, ZA, CD, MZ.
 */
export const FW_MOMO_COUNTRIES: Record<string, { currency: string; dial: string; networks: string[]; keepLeadingZero?: boolean }> = {
  GH: { currency: 'GHS', dial: '233', networks: ['MTN', 'VODAFONE', 'AIRTEL'] },
  KE: { currency: 'KES', dial: '254', networks: ['MPESA', 'AIRTEL'] },
  UG: { currency: 'UGX', dial: '256', networks: ['MTN', 'AIRTEL'] },
  RW: { currency: 'RWF', dial: '250', networks: ['MTN', 'AIRTEL'] },
  TZ: { currency: 'TZS', dial: '255', networks: ['AIRTEL', 'VODAFONE', 'TIGO'] },
  ZM: { currency: 'ZMW', dial: '260', networks: ['MTN', 'AIRTEL', 'ZAMTEL'] },
  MW: { currency: 'MWK', dial: '265', networks: ['AIRTEL'] },
  // Ivorian numbers are 10 digits and the leading 0 is part of the number.
  CI: { currency: 'XOF', dial: '225', networks: ['MTN', 'ORANGE', 'MOOV', 'WAVE'], keepLeadingZero: true },
  SN: { currency: 'XOF', dial: '221', networks: ['ORANGE', 'WAVE', 'FREEMONEY', 'EMONEY'] },
  BF: { currency: 'XOF', dial: '226', networks: ['ORANGEMONEY', 'MOBICASH'] },
  CM: { currency: 'XAF', dial: '237', networks: ['MTN', 'ORANGE'] },
};
/** Currencies Flutterwave settles card charges in. */
export const FW_CARD_CURRENCIES = ['USD', 'NGN', 'GHS', 'KES', 'ZAR', 'UGX', 'TZS', 'RWF', 'XOF', 'XAF', 'ZMW', 'EGP', 'GBP', 'EUR', 'CAD'];
/**
 * Currencies with pay-by-bank-transfer (V4 dynamic virtual accounts).
 * KES is excluded: V4 requires the payer's own account number up front.
 */
export const FW_BANK_CURRENCIES = ['NGN', 'GHS'];
/** Every currency that has mobile money in at least one country. */
export const FW_MOMO_CURRENCIES = Array.from(new Set(Object.values(FW_MOMO_COUNTRIES).map((c) => c.currency)));

/**
 * Methods the live account refuses even though the API lists them, so the
 * pay page never offers them. Secret FLUTTERWAVE_DISABLED_METHODS, comma
 * separated: "BANK_TRANSFER" (everywhere), "GHS:BANK_TRANSFER" (one
 * currency), "CI:MOBILE_MONEY" (one country), "XOF:MOBILE_MONEY", "EUR:CARD".
 */
function disabledMethods(): Set<string> {
  return new Set((Deno.env.get('FLUTTERWAVE_DISABLED_METHODS') || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));
}
const isOff = (off: Set<string>, method: string, ...scopes: string[]) => off.has(method) || scopes.some((s) => off.has(`${s}:${method}`));

export type MomoCountry = { code: string; dial: string; networks: string[] };

/** Countries whose mobile money can be paid in `currency`, minus any switched off. */
export function momoCountriesFor(currency: string): MomoCountry[] {
  const cur = currency.toUpperCase();
  const off = disabledMethods();
  return Object.entries(FW_MOMO_COUNTRIES)
    .filter(([code, c]) => c.currency === cur && !isOff(off, 'MOBILE_MONEY', cur, code))
    .map(([code, c]) => ({ code, dial: c.dial, networks: c.networks }));
}

export function methodsFor(currency: string) {
  const cur = currency.toUpperCase();
  const off = disabledMethods();
  const countries = momoCountriesFor(cur);
  return {
    card: FW_CARD_CURRENCIES.includes(cur) && !isOff(off, 'CARD', cur),
    // `networks` / `country` describe the first country, for pages loaded before `countries` existed.
    mobile_money: countries.length ? { countries, networks: countries[0].networks, country: countries[0].dial } : null,
    bank_transfer: FW_BANK_CURRENCIES.includes(cur) && !isOff(off, 'BANK_TRANSFER', cur),
  };
}

export type MethodInput = {
  type: 'card' | 'mobile_money' | 'bank_transfer' | 'saved_card';
  cardNumber?: string; expiry?: string; cvv?: string;
  savedId?: string;
  phone?: string; network?: string; country?: string;
};

export type NextStep = {
  url?: string;
  nextAction?: { type: 'pin' | 'otp'; note: string };
  bank?: { account: string; bank: string; expires: string | null; note: string; amount?: number; currency?: string };
  instruction?: string;
  succeeded?: boolean;
  chargeId?: string;
  status?: string;
};

function nextStep(d: Record<string, any> | undefined): NextStep {
  const n = d?.next_action || {};
  const base = { chargeId: d?.id, status: d?.status };
  if (n.type === 'redirect_url' && n.redirect_url?.url) return { ...base, url: n.redirect_url.url };
  if (n.type === 'requires_pin') return { ...base, nextAction: { type: 'pin', note: n.requires_pin?.note || 'Enter your card PIN to authorize this payment.' } };
  if (n.type === 'requires_otp') return { ...base, nextAction: { type: 'otp', note: n.requires_otp?.note || 'Enter the one-time code your bank sent you.' } };
  // POST /charges (saved payment method) phrases the same steps as "authorize".
  if (n.type === 'authorize') {
    const kind = String(n.authorization?.type || '').toLowerCase();
    if (kind === 'pin') return { ...base, nextAction: { type: 'pin', note: n.authorization?.note || 'Enter your card PIN to authorize this payment.' } };
    if (kind === 'otp') return { ...base, nextAction: { type: 'otp', note: n.authorization?.note || 'Enter the one-time code your bank sent you.' } };
  }
  if (n.type === 'requires_bank_transfer') {
    const b = n.requires_bank_transfer || n;
    return { ...base, bank: { account: b.account_number, bank: b.account_bank_name, expires: b.account_expiration_datetime || null, note: b.note || '' } };
  }
  if (n.type === 'payment_instruction') return { ...base, instruction: n.payment_instruction?.note || 'Approve the payment prompt on your phone.' };
  if (d?.status === 'succeeded' || d?.status === 'successful') return { ...base, succeeded: true, instruction: 'Payment received.' };
  return { ...base, instruction: 'Approve the payment prompt on your phone. This page updates as soon as it clears.' };
}

/** Builds the V4 payment_method object; card fields are encrypted here. */
async function paymentMethod(m: MethodInput, currency: string) {
  if (m.type === 'card') {
    const num = String(m.cardNumber || '').replace(/\D/g, '');
    const [mm = '', yy = ''] = String(m.expiry || '').split('/').map((s) => s.trim());
    const cvv = String(m.cvv || '').replace(/\D/g, '');
    if (num.length < 12 || num.length > 19 || !/^\d{1,2}$/.test(mm) || !/^\d{2,4}$/.test(yy) || cvv.length < 3) {
      throw new PaymentError('Enter your card number, expiry (MM/YY) and security code.');
    }
    const month = mm.padStart(2, '0');
    if (Number(month) < 1 || Number(month) > 12) throw new PaymentError('That expiry month is not valid.');
    const year = yy.length === 4 ? yy.slice(-2) : yy;
    const n = nonce();
    return {
      type: 'card',
      card: {
        encrypted_card_number: await encryptField(num, n),
        encrypted_expiry_month: await encryptField(month, n),
        encrypted_expiry_year: await encryptField(year, n),
        encrypted_cvv: await encryptField(cvv, n),
        nonce: n,
      },
    };
  }
  const countries = momoCountriesFor(currency);
  if (!countries.length) throw new PaymentError(`Mobile money is not available in ${currency}. Choose card or another currency.`);
  // Older pages send no country; that is only unambiguous when the currency has one.
  const code = String(m.country || (countries.length === 1 ? countries[0].code : '')).toUpperCase();
  const country = countries.find((c) => c.code === code);
  if (!country) throw new PaymentError('Choose the country of your mobile money account.');
  const network = String(m.network || '').toUpperCase();
  if (!country.networks.includes(network)) throw new PaymentError('Choose your mobile money network.');
  let phone = String(m.phone || '').replace(/\D/g, '').replace(new RegExp(`^(00)?${country.dial}`), '');
  phone = FW_MOMO_COUNTRIES[code].keepLeadingZero
    ? (phone.length === 9 ? `0${phone}` : phone) // 07 12 34 56 78, written with or without the 0
    : phone.replace(/^0+/, '');
  if (phone.length < 7 || phone.length > 10) throw new PaymentError('Enter your mobile money number.');
  return { type: 'mobile_money', mobile_money: { country_code: country.dial, network, phone_number: phone } };
}

export async function startCharge(o: {
  amount: number; currency: string; reference: string; email: string; name?: string;
  method: MethodInput; redirectUrl: string; meta?: Record<string, string>;
}): Promise<NextStep> {
  const currency = o.currency.toUpperCase();
  const parts = String(o.name || '').trim().split(/\s+/).filter(Boolean);

  // V4 has no "bank_transfer" direct-charge method: bank transfers are paid
  // into a single-use dynamic virtual account carrying our reference.
  if (o.method.type === 'bank_transfer') {
    if (!methodsFor(currency).bank_transfer) throw new PaymentError(`Bank transfer is not available in ${currency}. Choose card or mobile money.`);
    const customerId = await createCustomer(o.email, o.name);
    const j = await api('/virtual-accounts', {
      method: 'POST',
      idempotencyKey: `va-${o.reference}`,
      body: {
        reference: o.reference,
        customer_id: customerId,
        amount: Math.round(o.amount * 100) / 100,
        currency,
        account_type: 'dynamic',
        expiry: 3600,
        narration: 'Digistorify payment',
      },
    });
    const d = j.data || {};
    if (!d.account_number) throw new PaymentError('We could not open a bank transfer account. Please try card or mobile money.', 502);
    return {
      chargeId: d.id, status: 'pending',
      bank: { account: d.account_number, bank: d.account_bank_name, expires: d.account_expiration_datetime || null, note: d.note || '' },
    };
  }

  const j = await api('/orchestration/direct-charges', {
    method: 'POST',
    idempotencyKey: `idem-${o.reference}`,
    body: {
      amount: Math.round(o.amount * 100) / 100,
      currency,
      reference: o.reference,
      customer: { email: o.email, ...(parts.length ? { name: { first: parts[0], last: parts.slice(1).join(' ') || parts[0] } } : {}) },
      payment_method: await paymentMethod(o.method, currency),
      redirect_url: o.redirectUrl,
      meta: o.meta || {},
    },
  });
  return nextStep(j.data);
}

/* --- Saved cards (V4 customers + payment methods) ------------------------- */

export type SavedCard = { id: string; network: string | null; last4: string | null; expMonth: number | null; expYear: number | null };

/**
 * Returns the Flutterwave customer (cus_…) for this email, creating it only
 * when none exists. V4 rejects a second POST /customers for the same email
 * ("Customer already exists"), so the lookup comes first.
 */
export async function createCustomer(email: string, name?: string): Promise<string> {
  const addr = String(email || '').trim().toLowerCase();
  const found = await api('/customers/search', { method: 'POST', body: { email: addr } }).catch(() => null);
  const hit = (Array.isArray(found?.data) ? found.data : []).find((c: Record<string, any>) => String(c?.email || '').toLowerCase() === addr);
  if (hit?.id) return String(hit.id);
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  const j = await api('/customers', {
    method: 'POST',
    body: { email: addr, ...(parts.length ? { name: { first: parts[0], last: parts.slice(1).join(' ') || parts[0] } } : {}) },
  });
  if (!j.data?.id) throw new PaymentError('We could not set up your payment profile right now.', 502);
  return String(j.data.id);
}

/** Tokenizes a card as a reusable payment method (pmd_…). Card fields are encrypted first. */
export async function createCardMethod(m: MethodInput, currency: string): Promise<SavedCard> {
  const body = await paymentMethod({ ...m, type: 'card' }, currency.toUpperCase());
  const j = await api('/payment-methods', { method: 'POST', body, idempotencyKey: `pm-${crypto.randomUUID()}` });
  const d = j.data || {};
  const c = d.card || {};
  if (!d.id) throw new PaymentError('We could not save your card right now.', 502);
  const last4 = /^\d{4}$/.test(String(c.last4 ?? '')) ? String(c.last4) : null;
  const month = Number(c.expiry_month);
  const year = Number(c.expiry_year);
  return {
    id: String(d.id),
    network: c.network ? String(c.network).toLowerCase() : null,
    last4,
    expMonth: month >= 1 && month <= 12 ? month : null,
    expYear: Number.isFinite(year) && year > 0 ? (year < 100 ? 2000 + year : year) : null,
  };
}

/** Charges a saved payment method. PIN / OTP / 3DS may still be requested (next_action). */
export async function chargeSavedMethod(o: {
  amount: number; currency: string; reference: string; customerId: string; methodId: string; redirectUrl: string; meta?: Record<string, string>;
}): Promise<NextStep> {
  const j = await api('/charges', {
    method: 'POST',
    idempotencyKey: `idem-${o.reference}`,
    body: {
      reference: o.reference,
      currency: o.currency.toUpperCase(),
      customer_id: o.customerId,
      payment_method_id: o.methodId,
      redirect_url: o.redirectUrl,
      amount: Math.round(o.amount * 100) / 100,
      meta: o.meta || {},
    },
  });
  return nextStep(j.data);
}

export async function authorizeCharge(chargeId: string, auth: { type: string; pin?: string; otp?: string }): Promise<NextStep> {
  let authorization;
  if (auth.type === 'pin') {
    const pin = String(auth.pin || '').trim();
    if (!/^\d{4,6}$/.test(pin)) throw new PaymentError('Enter your 4-digit card PIN.');
    const n = nonce();
    authorization = { type: 'pin', pin: { nonce: n, encrypted_pin: await encryptField(pin, n) } };
  } else if (auth.type === 'otp') {
    const otp = String(auth.otp || '').trim();
    if (!/^[A-Za-z0-9]{4,10}$/.test(otp)) throw new PaymentError('Enter the code your bank sent you.');
    authorization = { type: 'otp', otp };
  } else {
    throw new PaymentError('Unsupported authorization step.');
  }
  const j = await api(`/charges/${encodeURIComponent(chargeId)}`, { method: 'PUT', body: { authorization } });
  return nextStep(j.data);
}

export type Verified = { status: 'success' | 'failed' | 'pending'; amount: number; currency: string; chargeId: string | null; channel: string | null };

/** Asks Flutterwave (never the browser or webhook body) what happened to a charge. */
export async function verifyCharge(reference: string, chargeId?: string | null): Promise<Verified> {
  let d: Record<string, any> | undefined;
  // A van_… id is the bank-transfer virtual account, not a charge: the
  // payment into it is found by our reference below.
  if (chargeId && !chargeId.startsWith('van_')) d = (await api(`/charges/${encodeURIComponent(chargeId)}`).catch(() => null))?.data;
  if (!d || d.reference !== reference) {
    const list = await api(`/charges?reference=${encodeURIComponent(reference)}`).catch(() => ({ data: [] }));
    d = (Array.isArray(list.data) ? list.data : [list.data]).find((x: Record<string, any>) => x?.reference === reference);
  }
  if (!d) return { status: 'pending', amount: 0, currency: '', chargeId: chargeId || null, channel: null };
  const st = String(d.status || '').toLowerCase();
  return {
    status: st === 'succeeded' || st === 'successful' ? 'success' : ['failed', 'voided', 'cancelled', 'canceled'].includes(st) ? 'failed' : 'pending',
    amount: Number(d.amount) || 0,
    currency: String(d.currency || '').toUpperCase(),
    chargeId: d.id || chargeId || null,
    channel: d.payment_method_details?.type || null,
  };
}

/* --- Webhooks ------------------------------------------------------------- */

/** Largest webhook body accepted; real V4 events are a few KB. */
export const WEBHOOK_MAX_BYTES = 64 * 1024;

/** base64 HMAC-SHA256 of `raw` keyed with `secret` (the V4 `flutterwave-signature`). */
export async function v4Signature(raw: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw))));
}

/**
 * V4 only: `flutterwave-signature` must equal base64 HMAC-SHA256(raw body,
 * FLUTTERWAVE_V4_WEBHOOK_HASH). The bare-hash and V3 `verif-hash` forms are
 * rejected, because they don't bind the signature to the body and anyone who
 * once saw the hash could replay it.
 */
export async function webhookAuthentic(raw: string, headers: Headers): Promise<boolean> {
  const hash = v4('WEBHOOK_HASH');
  const sig = (headers.get('flutterwave-signature') || '').trim();
  if (!hash || !sig || raw.length > WEBHOOK_MAX_BYTES) return false;
  return safeEqual(sig, await v4Signature(raw, hash));
}
