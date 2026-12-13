/**
 * Legacy entry point (NOWPayments). Crypto payments are now shown in-app at
 * /pay (address, exact amount, QR and live status) via the `pay` Edge
 * Function, instead of redirecting to a hosted invoice. This shim keeps older
 * cached checkout pages working.
 *
 * It also retires a pricing bug: the old version re-priced the order from the
 * FIRST product's list price, ignoring quantities and every other line item,
 * and overwrote the database-computed total with that figure.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { browserApi, corsHeaders, json } from '../_shared/cors.ts';
import { SITE_URL } from '../_shared/site.ts';

Deno.serve(browserApi(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Authentication required.' }, { status: 401 });
  const url = Deno.env.get('SUPABASE_URL')!;
  const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return json({ error: 'Invalid session.' }, { status: 401 });

  const { order_id } = await request.json().catch(() => ({}));
  const { data: order } = await auth.from('orders').select('id').eq('id', order_id).maybeSingle();
  if (!order) return json({ error: 'Order not found.' }, { status: 404 });
  return json({ payment_url: `${SITE_URL}/pay?order=${order.id}&provider=nowpayments` });
}));
