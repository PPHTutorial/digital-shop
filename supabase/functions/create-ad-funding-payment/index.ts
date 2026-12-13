/**
 * Starts an ad-wallet top-up.
 *
 * Same gateways as the shop, separate pipeline: this never creates an order.
 * The amount is decided by create_ad_funding() in the database (which enforces
 * the minimum and the seller's approval), so a browser cannot dictate what gets
 * charged or credited.
 *
 * Payment itself is collected in-app at /pay?funding=<id> (Flutterwave V4 card /
 * mobile money / bank transfer, or NOWPayments crypto shown inline) — no
 * hosted gateway page.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { browserApi, corsHeaders, json } from '../_shared/cors.ts';
import { safeSite } from '../_shared/site.ts';

const MIN_TOPUP = 25;

Deno.serve(browserApi(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Authentication required.' }, { status: 401 });

    const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: { user }, error: authError } = await auth.auth.getUser();
    if (authError || !user) return json({ error: 'Invalid session.' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
    const amount = Number(body.amount);
    const provider = body.provider === 'nowpayments' ? 'nowpayments' : 'flutterwave';
    if (!Number.isFinite(amount) || amount < MIN_TOPUP) {
      return json({ error: `The minimum top-up is $${MIN_TOPUP}.` }, { status: 400 });
    }

    // Created as the signed-in user so current_vendor_id() and the approval check apply.
    const { data: funding, error } = await auth.rpc('create_ad_funding', { p_amount: amount, p_provider: provider });
    if (error) return json({ error: error.message }, { status: 400 });

    const site = safeSite(body.site_url);
    return json({ payment_url: `${site}/pay?funding=${funding.id}&provider=${provider}`, funding_id: funding.id });
  } catch (error) {
    console.error('create-ad-funding-payment', error);
    return json({ error: 'Could not start the top-up. Please try again.' }, { status: 500 });
  }
}));
