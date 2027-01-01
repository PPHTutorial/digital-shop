/**
 * The gift page's backend.
 *
 *   { action: 'open', token }        who it is from, the message, and what it is
 *   { action: 'download', token }    the files, as one-hour links
 *   { action: 'email', order_id }    the buyer sends the gift email (again)
 *
 * `open` and `download` need only the link: the person receiving a gift has no
 * account. What each link may do is decided by open_gift() in the database.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { browserApi, json } from '../_shared/cors.ts';
import { fileUrl } from '../_shared/files.ts';
import { sendGiftEmail } from '../_shared/gifts.ts';

const MESSAGES: Record<string, string> = {
  missing: 'This gift link does not work. Check that the whole link was copied.',
  refunded: 'This gift was refunded, so it can no longer be opened.',
  limit: 'This gift has been downloaded 30 times, which is the limit. Contact support and we will sort it out.',
};
const EMAIL_MESSAGES: Record<string, string> = {
  'no-gift': 'That order is not a gift.',
  'no-address': 'Add an email address first.',
  'free-order': 'Free products are shared by link only.',
  limit: 'The email has been sent three times already. Share the link instead.',
  opened: 'The gift has already been opened.',
  'already-sent': 'The email was just sent.',
  unavailable: 'We could not send the email. Share the link instead.',
};

/** The signed-in visitor, if there is one. Visitors without an account send the public key here, which is not a user. */
async function viewer(request: Request): Promise<string | null> {
  const bearer = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!bearer || bearer.split('.').length !== 3) return null;
  const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!);
  const { data } = await auth.auth.getUser(bearer).catch(() => ({ data: { user: null } }));
  return data.user?.id || null;
}

Deno.serve(browserApi(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 });
  try {
    const { action, token, order_id } = await request.json().catch(() => ({}));
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    if (action === 'email') {
      const user = await viewer(request);
      if (!user) return json({ error: 'Sign in first.' }, { status: 401 });
      if (!/^[0-9a-f-]{36}$/i.test(String(order_id || ''))) return json({ error: 'Order not found.' }, { status: 404 });
      const { data: own } = await db.from('order_gifts').select('id').eq('order_id', order_id).eq('user_id', user).maybeSingle();
      if (!own) return json({ error: 'Order not found.' }, { status: 404 });
      const result = await sendGiftEmail(db, order_id, { again: true });
      return result.sent ? json({ sent: true }) : json({ sent: false, error: EMAIL_MESSAGES[result.reason!] });
    }

    if (action !== 'open' && action !== 'download') return json({ error: 'Unknown action' }, { status: 400 });
    if (!/^[0-9a-f]{64}$/.test(String(token || ''))) return json({ error: MESSAGES.missing }, { status: 404 });

    const { data: gift, error } = await db.rpc('open_gift', { p_token: token, p_viewer: await viewer(request), p_download: action === 'download' });
    if (error) throw error;
    if (gift.state !== 'ready') return json({ error: MESSAGES[gift.state] || MESSAGES.missing, state: gift.state }, { status: gift.state === 'limit' ? 429 : 404 });

    // deno-lint-ignore no-explicit-any
    const items = gift.items as any[];
    if (action === 'download') {
      const files = (await Promise.all(items.map(async (i) => ({ title: i.title, slug: i.slug, product_id: i.product_id, personal: i.personal, url: await fileUrl(db, i.file_path) }))))
        .filter((f) => f.url);
      if (!files.length) return json({ error: 'The files are not ready. Please try again in a few minutes.' }, { status: 409 });
      return json({ files });
    }
    // Never send file paths to the browser.
    return json({ ...gift, items: items.map(({ file_path: _path, ...item }) => item) });
  } catch (error) {
    console.error('gift', error);
    return json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}));
