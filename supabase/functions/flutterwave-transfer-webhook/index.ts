/**
 * Flutterwave transfer webhook — the only place a payout is marked paid.
 *
 *   1. Signature: V4 `flutterwave-signature` (base64 HMAC-SHA256 of the raw
 *      body), checked by webhookAuthentic(). No V3 form is accepted.
 *   2. The transfer is re-fetched from Flutterwave (V4 GET /transfers/:id);
 *      the body's status is never trusted.
 *   3. apply_transfer_webhook() applies the terminal state idempotently.
 *
 * Normally Flutterwave's single account webhook points at flutterwave-callback,
 * which applies transfer events itself; this endpoint stays for accounts that
 * still point a separate URL here. Deployed --no-verify-jwt.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';
import { WEBHOOK_MAX_BYTES, webhookAuthentic } from '../_shared/flutterwave.ts';
import { applyTransferEvent } from '../_shared/fw-transfers.ts';

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405, headers: { Allow: 'POST' } });
  if (Number(request.headers.get('content-length') || 0) > WEBHOOK_MAX_BYTES) return json({ error: 'Payload too large' }, { status: 413 });

  const raw = await request.text();
  if (!(await webhookAuthentic(raw, request.headers))) return json({ error: 'Bad signature' }, { status: 401 });

  let ev: Record<string, unknown> = {};
  try { ev = JSON.parse(raw); } catch { return json({ ok: true, note: 'unparseable body' }); }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const out = await applyTransferEvent(db, ev);
  return json(out.body, { status: out.status });
});
