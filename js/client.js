import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { CONFIG } from './config.js';

/**
 * Auth-token lock with a ceiling. supabase-js serialises session reads and
 * refreshes through a navigator.locks lock shared by every tab of the site. If
 * one tab ever holds it forever (a frozen tab, or a callback that re-enters the
 * client), every Supabase request in every tab queues behind it and pages hang
 * on their loader. After LOCK_WAIT_MS we proceed without the lock instead: a
 * rare duplicate refresh is far better than a dead site.
 */
const LOCK_WAIT_MS = 10000;
async function lockWithCeiling(name, _acquireTimeout, fn) {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) return fn();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOCK_WAIT_MS);
  try {
    return await navigator.locks.request(name, { signal: controller.signal }, async () => {
      clearTimeout(timer);
      return fn();
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      console.warn('[auth] session lock busy for 10s; continuing without it');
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
