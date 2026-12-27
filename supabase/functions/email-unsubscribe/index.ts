/**
 * One-click unsubscribe for marketing email (cart reminders and future sends),
 * or with &k=updates for emails about updates to products someone bought.
 *
 *   GET  ?u=<user id>&t=<hmac>   from the email footer → turns them off,
 *                                then redirects to the account page
 *   POST same query              RFC 8058 List-Unsubscribe-Post from the mail
 *                                client → 200, no redirect
 *
 * The link is an HMAC of the user id (see _shared/email.ts), so it can't be
 * forged for someone else. Deployed --no-verify-jwt.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { json, redirect } from '../_shared/cors.ts';
import { SITE_URL } from '../_shared/site.ts';
import { verifyUnsubscribe } from '../_shared/email.ts';

Deno.serve(async (request) => {
  if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'Method not allowed' }, { status: 405 });
  const u = new URL(request.url);
  const userId = u.searchParams.get('u') || '';
  const token = u.searchParams.get('t') || '';

  const kind = u.searchParams.get('k') === 'updates' ? 'updates' : 'marketing';

  if (!(await verifyUnsubscribe(userId, token, kind))) {
    return request.method === 'POST'
      ? json({ error: 'Invalid link' }, { status: 400 })
      : redirect(`${SITE_URL}/account?unsubscribed=invalid`);
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { error } = await db.rpc(kind === 'updates' ? 'email_unsubscribe_product_updates' : 'email_unsubscribe', { p_user_id: userId });
  if (error) {
    console.error('email-unsubscribe', error.message);
    return request.method === 'POST' ? json({ error: 'Try again later' }, { status: 500 }) : redirect(`${SITE_URL}/account?unsubscribed=error`);
  }
  return request.method === 'POST' ? json({ ok: true }) : redirect(`${SITE_URL}/account?unsubscribed=${kind === 'updates' ? 'updates' : '1'}`);
});
