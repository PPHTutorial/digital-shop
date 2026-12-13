/**
 * Flutterwave settlement reconciliation.
 *
 * A confirmed charge is not cleared money — Flutterwave releases card payments
 * to us on its own settlement cycle (often up to 5 business days). This job
 * pulls the recent settlement batches, mirrors them into public.flw_settlements
 * for audit, and moves a "settled through" watermark forward. Orders whose
 * `paid_at` predates the watermark are marked settled, and
 * mature_vendor_earnings() then only matures earnings backed by settled funds.
 *
 * API: Flutterwave V4 /settlements with the charge OAuth client (no V3 fallback).
 *
 * Auth: the cron secret in `x-cron-secret`, or a signed-in admin.
 * Schedule (Supabase Dashboard → Integrations → Cron): once or twice daily.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json, safeEqual } from '../_shared/cors.ts';
import { flutterwaveConfigured, fwErrorMessage, fwRequest } from '../_shared/flutterwave.ts';

type Page = { ok: boolean; error?: string; rows: Record<string, unknown>[]; last: boolean };

/** One page of V4 /settlements (same OAuth client as charges). */
async function fetchPage(page: number): Promise<Page> {
  // V4 rejects an unknown `size` parameter with 400; it pages with `page` only.
  const r = await fwRequest(`/settlements?page=${page}`);
  if (!r.ok) return { ok: false, error: `V4 settlements ${r.status}: ${fwErrorMessage(r.body)}`, rows: [], last: true };
  const rows = Array.isArray(r.body?.data) ? r.body.data : [];
  const info = r.body?.meta?.page_info;
  return { ok: true, rows, last: !rows.length || Boolean(info && Number(info.current_page ?? page) >= Number(info.total_pages)) };
}

const COMPLETED = new Set(['completed', 'processed', 'settled', 'success', 'successful']);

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

  if (!flutterwaveConfigured()) {
    return json({ error: 'FLUTTERWAVE_V4_CLIENT_ID / _SECRET are not set.' }, { status: 500 });
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const api = 'v4';
  let seen = 0;
  let latestProcessed = 0;

  for (let page = 1; page <= 5; page += 1) {
    const res = await fetchPage(page);
    if (!res.ok) {
      if (page === 1) return json({ error: `Flutterwave ${res.error}` }, { status: 502 });
      break;
    }

    for (const row of res.rows) {
      seen += 1;
      await db.rpc('record_flw_settlement', { p_settlement: row });
      const status = String(row.status ?? '').toLowerCase();
      const processed = Date.parse(
        String(row.processed_date ?? row.processed_at ?? row.processed_datetime ?? row.settlement_date ?? row.due_date ?? row.date_created ?? row.created_datetime ?? ''),
      );
      if (COMPLETED.has(status) && Number.isFinite(processed)) {
        latestProcessed = Math.max(latestProcessed, processed);
      }
    }
    if (res.last) break;
  }

  let watermark: string | null = null;
  if (latestProcessed > 0) {
    // 1-day safety margin: only settle orders comfortably inside a completed batch.
    watermark = new Date(latestProcessed - 24 * 60 * 60 * 1000).toISOString();
    await db.from('site_settings').update({ payout_settlement_watermark: watermark }).eq('id', 1);
  }

  const { data: settled } = await db.rpc('mark_settled_orders');
  const { data: matured } = await db.rpc('mature_vendor_earnings');
  // Housekeeping: cards saved at checkout whose first charge never succeeded.
  const { data: prunedCards } = await db.rpc('prune_pending_saved_methods');

  return json({
    api,
    settlements_seen: seen,
    watermark,
    orders_settled: settled ?? 0,
    earnings_matured: matured ?? 0,
    pending_cards_pruned: prunedCards ?? 0,
  });
});
