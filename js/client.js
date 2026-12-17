import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { CONFIG } from './config.js';

/**
 * Auth-token lock with a ceiling. supabase-js serialises session reads and
 * refreshes through a navigator.locks lock shared by every tab of the site. If
 * one tab ever holds it forever (a frozen tab, or a callback that re-enters the
 * client), every Supabase request in every tab queues behind it and pages hang
 * on their loader.
 *
 * Here a page waits at most LOCK_WAIT_MS for the lock. If that ever times out,
 * the lock is treated as stuck for the rest of this page's life: later calls
 * take the lock only when it is free right now (ifAvailable) and otherwise run
 * immediately, so a stuck tab costs one short delay, not one per request. A
 * rare duplicate token refresh is far better than a dead site.
 */
const LOCK_WAIT_MS = 3000;
let lockLooksStuck = false;

async function lockWithCeiling(name, _acquireTimeout, fn) {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) return fn();

  if (lockLooksStuck) {
    return navigator.locks.request(name, { ifAvailable: true }, async (lock) => fn());
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOCK_WAIT_MS);
  try {
    return await navigator.locks.request(name, { signal: controller.signal }, async () => {
      clearTimeout(timer);
      return fn();
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      lockLooksStuck = true;
      console.warn('[auth] session lock held by another tab; continuing without waiting for it');
      return fn();
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const supabase = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, lock: lockWithCeiling },
});
