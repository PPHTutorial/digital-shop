/**
 * Scheduled vendor payouts (Flutterwave V4).
 *
 * Step 1 (always): run_scheduled_payouts() creates the payout rows whose
 * cadence is due (weekly on Fridays, monthly on the first business day),
 * bundling each vendor's available balance.
 *
 * Step 2 (only when site_settings.payout_auto_dispatch is true): for each
 * `requested` payout whose account has an automatable rail (local bank or
 * mobile money), check the per-run cap and the wallet float, claim it
 * (claim_payout_for_transfer is the idempotency gate — locks the payout,
 * refuses if a transfer already exists), POST /direct-transfers with the
 * payout's idempotency_key as both `reference` and X-Idempotency-Key, and
 * record the result. The payout is NOT marked paid here — that waits for the
 * signature-checked, re-verified transfer webhook.
 *
 * PayPal, crypto and international wires are never claimed: they stay
 * `requested` for an admin to pay by hand.
 *
 * Auth: cron secret in `x-cron-secret`, or a signed-in admin.
 * Schedule: every business day (e.g. 07:00).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json, safeEqual } from '../_shared/cors.ts';
import { flutterwaveConfigured, fwSignIn } from '../_shared/flutterwave.ts';
import { dispatchTransfer, planTransfer, walletBalances, type PayoutAccount } from '../_shared/fw-transfers.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  const cronSecret = Deno.env.get('CRON_SECRET') || '';
  const cronAuthorized = Boolean(cronSecret) && safeEqual(request.headers.get('x-cron-secret') ?? '', cronSecret);

  if (!cronAuthorized) {
    if (!token) return json({ error: 'Unauthorized' }, { status: 401 });
    const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: { user } } = await auth.auth.getUser();
    if (!user) return json({ error: 'Unauthorized' }, { status: 401 });
    const adminDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: profile } = await adminDb.from('profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'admin') return json({ error: 'Forbidden' }, { status: 403 });
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { data: scheduled, error: schedErr } = await db.rpc('run_scheduled_payouts');
  if (schedErr) return json({ error: schedErr.message, stage: 'schedule' }, { status: 500 });

  const { data: settings } = await db.from('site_settings')
    .select('payout_auto_dispatch, payout_run_cap').eq('id', 1).maybeSingle();

  if (!settings?.payout_auto_dispatch) {
    return json({ scheduled, auto_dispatch: false, transfers: [] });
  }

  // Pre-flight: never claim a payout we can't send (a claim moves it to processing).
  if (!flutterwaveConfigured()) {
    return json({ error: 'FLUTTERWAVE_V4_CLIENT_ID / _SECRET are not set.', scheduled }, { status: 500 });
  }
  try { await fwSignIn(); } catch (e) {
    return json({ error: `Flutterwave sign-in failed: ${(e as Error).message}`, scheduled }, { status: 502 });
  }

  const runCap = Number(settings.payout_run_cap ?? 0);
  const balances = await walletBalances();

  const { data: pending } = await db.from('payouts')
    .select('id, amount, currency, payout_account_id').eq('status', 'requested').order('requested_at', { ascending: true });

  const accountIds = [...new Set((pending ?? []).map((p) => p.payout_account_id).filter(Boolean))];
  const { data: accounts } = accountIds.length
    ? await db.from('payout_accounts').select('id, method, country, currency, bank_code, account_number, account_name, branch_code, momo_provider, momo_number').in('id', accountIds)
    : { data: [] };
  const accountById = new Map((accounts ?? []).map((a) => [a.id, a as PayoutAccount]));

  const spent: Record<string, number> = {};
  const results: unknown[] = [];

  for (const p of pending ?? []) {
    const ccy = String(p.currency || 'USD').toUpperCase();
    const amt = Number(p.amount);
    spent[ccy] = spent[ccy] ?? 0;

    // Cheap, side-effect-free checks first.
    const preview = planTransfer(accountById.get(p.payout_account_id) || {}, amt, ccy, 'preview');
    if ('manual' in preview) { results.push({ payout_id: p.id, skipped: `manual: ${preview.manual}` }); continue; }
    if (runCap > 0 && spent[ccy] + amt > runCap) { results.push({ payout_id: p.id, skipped: 'run_cap' }); continue; }
    if (balances && balances[ccy] !== undefined && spent[ccy] + amt > balances[ccy]) {
      results.push({ payout_id: p.id, skipped: 'insufficient_float' });
      continue;
    }

    const { data: claim } = await db.rpc('claim_payout_for_transfer', { p_payout_id: p.id });
    if (!claim?.claimed) { results.push({ payout_id: p.id, skipped: claim?.reason ?? 'not_claimed' }); continue; }

    // Build from the claimed (locked, verified) account — not the preview read.
    const plan = planTransfer(claim.account || {}, Number(claim.amount), claim.currency || ccy, claim.idempotency_key);
    const sent = 'manual' in plan
      ? { id: '', status: 'FAILED', raw: { message: `Payout details need attention: ${plan.manual}` } }
      : await dispatchTransfer(plan.body, claim.idempotency_key);

    await db.rpc('record_transfer_result', {
      p_transfer_id: claim.transfer_id,
      p_flw_transfer_id: sent.id,
      p_flw_status: sent.status,
      p_raw: { ...sent.raw, reference: claim.idempotency_key, api: 'v4' },
    });

    if (sent.status !== 'FAILED') spent[ccy] += amt;
    results.push({ payout_id: p.id, transfer_id: claim.transfer_id, flw_transfer_id: sent.id, flw_status: sent.status });
  }

  await db.rpc('flag_stale_transfers', { p_hours: 12 });

  return json({ scheduled, auto_dispatch: true, float_checked: Boolean(balances), transfers: results });
});
