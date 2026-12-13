/**
 * Releases the files of a PAID order as short-lived signed URLs.
 *
 * Access: either the one-time download token (hash stored on the order, 7-day
 * expiry) or a signed-in buyer who owns the order.
 *
 * Returns { url, files: [{ title, url }] } — every line item of the order, not
 * just the primary product (multi-item carts previously only delivered the
 * first file). `url` is kept for older clients.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, json } from '../_shared/cors.ts';

const SELECT = 'id,status,download_expires_at,products(title,file_path),order_items(title_snapshot,products(title,file_path))';

async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const { token, order_id } = await request.json().catch(() => ({}));
    if (!token && !order_id) return json({ error: 'Missing download reference' }, { status: 400 });
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    let order: any = null;
    if (token) {
      if (typeof token !== 'string' || token.length < 32 || token.length > 200) return json({ error: 'Download unavailable' }, { status: 403 });
      ({ data: order } = await db.from('orders').select(SELECT).eq('download_token_hash', await sha256Hex(token)).maybeSingle());
      if (!order?.download_expires_at || new Date(order.download_expires_at) < new Date()) {
        return json({ error: 'Download link expired. Sign in to download from your account.' }, { status: 403 });
      }
    } else {
      const bearer = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
      const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${bearer}` } } });
      const { data: { user } } = await auth.auth.getUser();
      if (!user) return json({ error: 'Authentication required' }, { status: 401 });
      ({ data: order } = await db.from('orders').select(SELECT).eq('id', order_id).eq('user_id', user.id).maybeSingle());
    }
    if (!order || order.status !== 'paid') return json({ error: 'Download unavailable' }, { status: 403 });

    const lines: Array<{ title: string; file_path: string | null }> = (order.order_items || [])
      .map((it: any) => ({ title: it.products?.title || it.title_snapshot, file_path: it.products?.file_path || null }));
    if (!lines.length && order.products) lines.push({ title: order.products.title, file_path: order.products.file_path });

    const files: Array<{ title: string; url: string }> = [];
    for (const line of lines) {
      const path = line.file_path;
      if (!path) continue;
      if (/^https?:\/\//i.test(path)) {
        files.push({ title: line.title, url: path.includes('download=') ? path : `${path}${path.includes('?') ? '&' : '?'}download=` });
        continue;
      }
      const { data, error } = await db.storage.from('books').createSignedUrl(path.replace(/^books\//, ''), 3600, { download: true });
      if (!error && data?.signedUrl) files.push({ title: line.title, url: data.signedUrl });
    }
    if (!files.length) return json({ error: 'Your files are being prepared. Please contact support if this persists.' }, { status: 409 });

    return json({ url: files[0].url, files });
  } catch (error) {
    console.error('download-book', error);
    return json({ error: 'Unable to generate download right now.' }, { status: 500 });
  }
});
