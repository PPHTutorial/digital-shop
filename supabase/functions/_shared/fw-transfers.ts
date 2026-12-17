/**
 * Vendor payouts on Flutterwave V4 (replaces the V3 /v3/transfers integration).
 *
 *   POST /direct-transfers     one call, recipient inline ("orchestrator" flow)
 *   GET  /transfers/:id        the only source of truth for a transfer's state
 *   webhook type "transfer.disburse", signed like charge webhooks
 *
 * Uses the same OAuth client credentials as in-app charges
 * (FLUTTERWAVE_V4_CLIENT_ID / _SECRET). There is no V3 fallback.
 *
 * V4 reports data.status = "NEW" on creation; the terminal state arrives by
 * webhook (or the stale-transfer sweep). Status words are normalized here to
 * the vocabulary apply_transfer_webhook() / record_transfer_result() expect.
 */
import { fwErrorMessage, fwRequest } from './flutterwave.ts';

export type PayoutAccount = Record<string, string | null | undefined>;

/** Calling codes for the countries vendors can choose mobile money in. */
const DIAL: Record<string, string> = { GH: '233', NG: '234', KE: '254', UG: '256', TZ: '255', RW: '250', CM: '237', CI: '225', SN: '221' };

/**
 * Vendor-facing provider labels (js/vendor.js MOMO_PROVIDERS) → V4 network
 * codes. A raw code typed by an admin passes through unchanged.
 */
const NETWORKS: Record<string, Record<string, string>> = {
  GH: { 'mtn momo': 'MTN', 'telecel cash': 'VODAFONE', 'airteltigo money': 'AIRTELTIGO' },
  // KE omitted on purpose: V4 /direct-transfers rejected every network code
  // (MPESA, SAFARICOM, MPS, AIRTEL) in sandbox on 2026-12-13, so Kenyan
  // mobile-money payouts stay manual until one is confirmed to work.
  UG: { 'mtn momo': 'MTN', 'airtel money': 'AIRTEL' },
  TZ: { 'm-pesa': 'VODACOM', 'tigo pesa': 'TIGO', 'airtel money': 'AIRTEL' },
  RW: { 'mtn momo': 'MTN', 'airtel money': 'AIRTEL' },
  CM: { 'mtn momo': 'MTN', 'orange money': 'ORANGEMONEY' },
  CI: { 'orange money': 'ORANGEMONEY', 'mtn momo': 'MTN', 'moov money': 'MOOV' },
  SN: { 'orange money': 'ORANGEMONEY', 'free money': 'FREEMONEY', wave: 'WAVE' },
};
/** Francophone wallets where V4 needs the ISO country on the recipient. */
const NEEDS_COUNTRY = new Set(['XAF', 'XOF']);

/** Currencies with a local-bank rail (recipient = account number + bank code). */
const LOCAL_BANK_CURRENCIES = new Set(['NGN', 'GHS', 'KES', 'UGX', 'TZS', 'RWF', 'ZAR', 'XAF', 'XOF', 'ZMW', 'EGP']);

function splitName(full: string | null | undefined) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? { first: parts[0], last: parts.slice(1).join(' ') || parts[0] } : undefined;
}

export type TransferPlan = { body: Record<string, unknown> } | { manual: string };

/**
 * Builds the V4 direct-transfer body, or says why this payout must be paid by
 * hand (PayPal, crypto, international wires, unknown wallet). Manual payouts
 * are never claimed, so they stay `requested` in the admin queue.
 */
export function planTransfer(a: PayoutAccount, amount: number, currency: string, reference: string): TransferPlan {
  const ccy = String(currency || a.currency || 'USD').toUpperCase();
  const country = String(a.country || '').toUpperCase();
  const name = splitName(a.account_name);
  const instruction = (recipient: Record<string, unknown>) => ({
    source_currency: ccy,
    destination_currency: ccy,
    amount: { applies_to: 'destination_currency', value: Math.round(Number(amount) * 100) / 100 },
    recipient,
  });

  if (a.method === 'mobile_money') {
    const dial = DIAL[country];
    if (!dial) return { manual: `mobile money in ${country || 'unknown country'}` };
    const label = String(a.momo_provider || '').trim();
    if (!NETWORKS[country]) return { manual: `mobile money payouts in ${country} are not automated yet` };
    const network = NETWORKS[country][label.toLowerCase()] || (/^[A-Z0-9_]{2,15}$/.test(label) ? label : '');
    if (!network) return { manual: `unsupported wallet "${label}"` };
    const local = String(a.momo_number || '').replace(/\D/g, '').replace(new RegExp(`^${dial}`), '').replace(/^0+/, '');
    if (local.length < 7) return { manual: 'mobile money number missing' };
    return {
      body: {
        action: 'instant', type: 'mobile_money', reference, narration: 'Digistorify vendor payout',
        payment_instruction: instruction({
          ...(name ? { name } : {}),
          mobile_money: { network, msisdn: `${dial}${local}`, ...(NEEDS_COUNTRY.has(ccy) ? { country } : {}) },
        }),
      },
    };
  }

  if (a.method === 'bank_transfer') {
    if (!LOCAL_BANK_CURRENCIES.has(ccy)) return { manual: `international ${ccy} bank transfer` };
    if (!a.account_number || !a.bank_code) return { manual: 'bank account number or bank code missing' };
    return {
      body: {
        action: 'instant', type: 'bank', reference, narration: 'Digistorify vendor payout',
        payment_instruction: instruction({
          ...(name ? { name } : {}),
          bank: { account_number: a.account_number, code: a.bank_code, ...(a.branch_code ? { branch: a.branch_code } : {}) },
        }),
      },
    };
  }

  return { manual: String(a.method || 'unknown method') };
}

/** Normalizes Flutterwave transfer states to the words the SQL functions expect. */
export function normalizeStatus(s: unknown): string {
  const v = String(s || '').toUpperCase();
  if (['SUCCESSFUL', 'SUCCEEDED', 'SUCCESS', 'COMPLETED'].includes(v)) return 'SUCCESSFUL';
  if (['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED', 'REVERSED', 'ERROR'].includes(v)) return 'FAILED';
  return v || 'PENDING';
}

export type DispatchResult = { id: string; status: string; raw: Record<string, unknown> };

/**
 * Sends one transfer. Outcome rules — the money-safety core:
 *   2xx                      → recorded as returned (normally NEW)
 *   REFERENCE_ALREADY_EXISTS → a transfer with this idempotency key exists;
 *                              PENDING, the webhook/sweep settles it
 *   other 4xx                → nothing was created → FAILED (earnings released)
 *   5xx / no response        → unknown → PENDING, never rolled back blind
 */
export async function dispatchTransfer(body: Record<string, unknown>, reference: string): Promise<DispatchResult> {
  const r = await fwRequest('/direct-transfers', { method: 'POST', body, idempotencyKey: reference });
  const d = (r.body?.data ?? {}) as Record<string, unknown>;
  if (r.ok) return { id: d.id != null ? String(d.id) : '', status: normalizeStatus(d.status || 'NEW'), raw: r.body };
  const code = String(r.body?.error?.type || '');
  const raw = { ...r.body, message: fwErrorMessage(r.body) || `Flutterwave error ${r.status}` };
  if (code === 'REFERENCE_ALREADY_EXISTS' || r.status === 409) return { id: '', status: 'PENDING', raw };
  if (r.status >= 400 && r.status < 500) return { id: '', status: 'FAILED', raw };
  return { id: '', status: 'PENDING', raw };
}

/** Per-currency available balance, or null when it can't be read (float check skipped). */
export async function walletBalances(): Promise<Record<string, number> | null> {
  const r = await fwRequest('/wallets/balances');
  if (!r.ok) return null;
  const rows = Array.isArray(r.body?.data) ? r.body.data : Array.isArray(r.body?.data?.balances) ? r.body.data.balances : null;
  if (!rows) return null;
  const out: Record<string, number> = {};
  for (const b of rows) {
    const ccy = String(b?.currency || '').toUpperCase();
    const val = Number(b?.available_balance ?? b?.available ?? b?.balance?.available ?? NaN);
    if (ccy && Number.isFinite(val)) out[ccy] = val;
  }
  return Object.keys(out).length ? out : null;
}

/** Re-fetches a transfer from Flutterwave V4 (the only source of truth for its state). */
export async function fetchTransfer(id: string): Promise<Record<string, any> | null> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const r = await fwRequest(`/transfers/${encodeURIComponent(id)}`);
  return r.ok ? (r.body?.data ?? null) : null;
}

/**
 * Applies an (already signature-checked) transfer webhook. The body is only a
 * hint: the transfer is re-fetched and its verified state is what gets applied.
 * Returns an HTTP status + body; 503 makes Flutterwave retry later.
 */
// deno-lint-ignore no-explicit-any
export async function applyTransferEvent(db: any, ev: Record<string, any>): Promise<{ status: number; body: Record<string, unknown> }> {
  const d = (ev?.data ?? ev ?? {}) as Record<string, any>;
  const id = d.id != null ? String(d.id) : '';
  if (!id) return { status: 200, body: { ok: true, note: 'no transfer id in payload' } };

  const v = await fetchTransfer(id);
  if (!v) return { status: 503, body: { ok: false, error: 'Transfer could not be verified with Flutterwave.' } };
  if (String(v.id ?? '') !== id) return { status: 400, body: { ok: false, error: 'Transfer mismatch.' } };

  const { data: applied, error } = await db.rpc('apply_transfer_webhook', {
    p_flw_transfer_id: id,
    p_flw_status: normalizeStatus(v.status),
    p_raw: {
      ...v,
      reference: v.reference ?? d.reference ?? '',
      complete_message: v.complete_message || v.failure_reason || v.status_reason || v.message || null,
    },
  });
  if (error) return { status: 500, body: { ok: false, error: error.message } };
  return { status: 200, body: { ok: true, applied } };
}
