/**
 * Cookie consent — granular, site-wide.
 *
 * Imported once from js/ui.js (same channel as affiliate-track.js), so the
 * banner appears on every page. Three categories:
 *
 *   necessary  — always on, cannot be declined (session, auth, cart, theme).
 *   analytics  — reserved. No analytics scripts ship today; anything added
 *                later must check hasConsent('analytics') before loading.
 *   marketing  — the affiliate attribution cookie (js/affiliate-track.js).
 *                It only runs once hasConsent('marketing') is true.
 *
 * The choice is stored in localStorage (primary) and mirrored to a first-party
 * cookie so a prerender / server could read it too. Until the visitor chooses,
 * every non-essential category is treated as OFF.
 *
 * Public API (also on window.digistoreConsent):
 *   getConsent()            -> { necessary, analytics, marketing, set }
 *   hasConsent(category)     -> boolean
 *   onConsentChange(fn)      -> unsubscribe fn
 *   openCookiePreferences()  -> opens the preferences dialog
 *   mountCookieConsent()     -> renders the banner if no choice is stored
 */

const STORAGE_KEY = 'digistore_cookie_consent';
const COOKIE_KEY = 'digistore_cookie_consent';
const VERSION = 1;
const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
const CATEGORIES = ['analytics', 'marketing'];

const listeners = new Set();
let mounted = false;

/* --- storage ------------------------------------------------------------- */

function readCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1') + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}

function writeCookie(name, value) {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${Math.round(MAX_AGE_MS / 1000)}; SameSite=Lax${secure}`;
}

/** The stored record, or null if the visitor has not chosen yet. */
function readConsent() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch { /* private mode */ }
  if (!raw) raw = readCookie(COOKIE_KEY) || null;
  if (!raw) return null;
  let record;
  try { record = JSON.parse(raw); } catch { return null; }
  if (!record || record.v !== VERSION) return null;
  return record;
}

function persist(record) {
  const raw = JSON.stringify(record);
  try { localStorage.setItem(STORAGE_KEY, raw); } catch { /* private mode */ }
  writeCookie(COOKIE_KEY, raw);
}

/* --- public API -------------------------------------------------------- */

export function getConsent() {
  const r = readConsent();
  return {
    necessary: true,
    analytics: r?.analytics === true,
    marketing: r?.marketing === true,
    set: Boolean(r),
  };
}

export function hasConsent(category) {
  if (category === 'necessary') return true;
  return readConsent()?.[category] === true;
}

export function onConsentChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function apply(choice) {
  const record = { v: VERSION, ts: Date.now() };
  CATEGORIES.forEach((c) => { record[c] = choice[c] === true; });
  persist(record);
  const state = getConsent();
  window.__digistoreConsent = state;
  listeners.forEach((fn) => { try { fn(state); } catch { /* listener owns its errors */ } });
  try {
    window.dispatchEvent(new CustomEvent('digistore:consent', { detail: state }));
  } catch { /* very old engines */ }
}

/* --- styles ---------------------------------------------------------------- */

function ensureStyles() {
  if (document.querySelector('#dcc-styles')) return;
  const style = document.createElement('style');
  style.id = 'dcc-styles';
  style.textContent = `
    .dcc-bar{position:fixed;inset-inline:0;bottom:0;z-index:9999;display:flex;gap:1rem;
      flex-wrap:wrap;align-items:center;justify-content:space-between;
      padding:1rem clamp(1rem,4vw,2.5rem);
      background:var(--surface,#fff);color:var(--text,#0f172a);
      border-top:1px solid var(--border,#e2e8f0);
      box-shadow:0 -8px 30px rgba(0,0,0,.12);font-size:.85rem;line-height:1.5}
    .dcc-bar__text{flex:1 1 22rem;margin:0;color:var(--text-muted,#475569)}
    .dcc-bar__text a{color:var(--accent,#2563eb);text-decoration:underline}
    .dcc-bar__actions{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center}
    .dcc-btn{appearance:none;cursor:pointer;border-radius:.55rem;padding:.5rem .95rem;
      font:inherit;font-weight:700;border:1px solid var(--border,#cbd5e1);
      background:var(--surface-sunken,#f1f5f9);color:var(--text,#0f172a);white-space:nowrap}
    .dcc-btn--primary{background:var(--accent,#2563eb);border-color:var(--accent,#2563eb);
      color:var(--accent-ink,#fff)}
    .dcc-btn--link{background:none;border-color:transparent;text-decoration:underline;
      color:var(--text-muted,#475569);padding-inline:.4rem}
    .dcc-overlay{position:fixed;inset:0;z-index:10000;display:grid;place-items:center;
      padding:1rem;background:rgba(2,6,23,.55)}
    .dcc-modal{width:min(30rem,100%);max-height:90vh;overflow:auto;border-radius:1rem;
      background:var(--surface,#fff);color:var(--text,#0f172a);
      border:1px solid var(--border,#e2e8f0);box-shadow:0 24px 60px rgba(0,0,0,.35);
      padding:clamp(1.25rem,4vw,1.75rem)}
    .dcc-modal h2{margin:0 0 .35rem;font-size:1.1rem;font-weight:700}
    .dcc-modal p.dcc-lede{margin:0 0 1rem;font-size:.85rem;color:var(--text-muted,#475569)}
    .dcc-opt{display:flex;gap:.75rem;align-items:flex-start;padding:.8rem 0;
      border-top:1px solid var(--border,#e2e8f0)}
    .dcc-opt__body{flex:1 1 auto}
    .dcc-opt__body strong{display:block;font-size:.9rem}
    .dcc-opt__body span{display:block;font-size:.78rem;color:var(--text-muted,#475569);margin-top:.15rem}
    .dcc-opt input{margin-top:.2rem;width:1.1rem;height:1.1rem;flex:0 0 auto}
    .dcc-modal__actions{display:flex;gap:.5rem;flex-wrap:wrap;justify-content:flex-end;margin-top:1.25rem}
    @media (max-width:560px){.dcc-bar__actions{width:100%}.dcc-btn{flex:1 1 auto;text-align:center}}
    @media (prefers-reduced-motion:no-preference){
      .dcc-bar{animation:dcc-rise .25s ease-out}
      @keyframes dcc-rise{from{transform:translateY(100%)}to{transform:translateY(0)}}}
  `;
  document.head.append(style);
}

/* --- banner -------------------------------------------------------------- */

function removeBanner() {
  document.querySelector('#dcc-bar')?.remove();
}

function renderBanner() {
  if (document.querySelector('#dcc-bar')) return;
  ensureStyles();
  const bar = document.createElement('div');
  bar.className = 'dcc-bar';
  bar.id = 'dcc-bar';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Cookie consent');
  bar.innerHTML = `
    <p class="dcc-bar__text">
      We use necessary cookies to run Digistorify, and optional analytics and
      marketing cookies to improve it. See our
      <a href="/legal?doc=cookies">Cookie Policy</a>.
    </p>
    <div class="dcc-bar__actions">
      <button type="button" class="dcc-btn--link dcc-btn" data-dcc="prefs">Preferences</button>
      <button type="button" class="dcc-btn" data-dcc="reject">Reject non-essential</button>
      <button type="button" class="dcc-btn dcc-btn--primary" data-dcc="accept">Accept all</button>
    </div>`;
  bar.addEventListener('click', (e) => {
    const action = e.target.closest('[data-dcc]')?.dataset.dcc;
    if (action === 'accept') { apply({ analytics: true, marketing: true }); removeBanner(); }
    else if (action === 'reject') { apply({ analytics: false, marketing: false }); removeBanner(); }
    else if (action === 'prefs') { openCookiePreferences(); }
  });
  document.body.append(bar);
}

/* --- preferences dialog ------------------------------------------------- */

export function openCookiePreferences() {
  ensureStyles();
  document.querySelector('#dcc-overlay')?.remove();
  const current = getConsent();
  const prevOverflow = document.body.style.overflow;

  const overlay = document.createElement('div');
  overlay.className = 'dcc-overlay';
  overlay.id = 'dcc-overlay';
  overlay.innerHTML = `
    <div class="dcc-modal" role="dialog" aria-modal="true" aria-labelledby="dcc-modal-title">
      <h2 id="dcc-modal-title">Cookie preferences</h2>
      <p class="dcc-lede">Necessary cookies are always on. Turn the rest on or off, then save.</p>
      <div class="dcc-opt">
        <input type="checkbox" checked disabled aria-label="Necessary cookies (always on)">
        <span class="dcc-opt__body">
          <strong>Necessary</strong>
          <span>Sign-in, cart, checkout and appearance. The site cannot run without these.</span>
        </span>
      </div>
      <label class="dcc-opt">
        <input type="checkbox" data-dcc-cat="analytics" ${current.analytics ? 'checked' : ''}>
        <span class="dcc-opt__body">
          <strong>Analytics</strong>
          <span>Aggregate, non-identifying usage stats so we can see what to improve.</span>
        </span>
      </label>
      <label class="dcc-opt">
        <input type="checkbox" data-dcc-cat="marketing" ${current.marketing ? 'checked' : ''}>
        <span class="dcc-opt__body">
          <strong>Marketing</strong>
          <span>Affiliate attribution — credits the creator or partner who referred you.</span>
        </span>
      </label>
      <div class="dcc-modal__actions">
        <button type="button" class="dcc-btn" data-dcc="cancel">Cancel</button>
        <button type="button" class="dcc-btn dcc-btn--primary" data-dcc="save">Save choices</button>
      </div>
    </div>`;

  const close = () => {
    overlay.remove();
    document.body.style.overflow = prevOverflow;
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-dcc]')?.dataset.dcc === 'cancel') { close(); return; }
    if (e.target.closest('[data-dcc]')?.dataset.dcc === 'save') {
      const choice = {};
      overlay.querySelectorAll('[data-dcc-cat]').forEach((el) => { choice[el.dataset.dccCat] = el.checked; });
      apply(choice);
      removeBanner();
      close();
    }
  });
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
  document.body.append(overlay);
  overlay.querySelector('[data-dcc-cat]')?.focus();
}

/* --- mount ------------------------------------------------------------------ */

export function mountCookieConsent() {
  if (mounted) return;
  if (typeof document === 'undefined') return;
  mounted = true;

  window.__digistoreConsent = getConsent();
  window.digistoreConsent = {
    get: getConsent,
    has: hasConsent,
    onChange: onConsentChange,
    open: openCookiePreferences,
  };

  const start = () => { if (!readConsent()) renderBanner(); };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
}
