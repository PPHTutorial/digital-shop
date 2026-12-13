/**
 * Legacy entry point (Flutterwave). Payments are no longer handed to a hosted
 * gateway page: every payment is collected in-app at /pay, backed by the
 * `pay` Edge Function. This shim keeps older cached checkout pages working by
 * returning the in-app payment URL for an order the caller owns.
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
  // RLS: the caller can only see their own orders.
  const { data: order } = await auth.from('orders').select('id').eq('id', order_id).maybeSingle();
  if (!order) return json({ error: 'Order not found.' }, { status: 404 });
  return json({ payment_url: `${SITE_URL}/pay?order=${order.id}&provider=flutterwave` });
}));
