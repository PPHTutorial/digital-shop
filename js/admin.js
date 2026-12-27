/**
 * Admin back-office.
 *
 * Sidebar-nav + content panels, each with its own address (/admin?tab=…). Every screen reads/writes the real Supabase
 * schema — no placeholder data. The CMS panel (A07) is the deepest: it
 * drives `cms_documents` through the `cms_*` RPC surface (save / publish /
 * unpublish / restore / duplicate / delete / claim-lock), renders
 * `cms_revisions` as a version-history panel, and `cms_assets` as a media
 * library.
 */
import { supabase } from './client.js';
import { compactMoney, compactNumber, escapeHtml, finishPageLoader, getAccount, icon, mountFooter, mountHeader, renderIcons, renderMarkdown, SOCIAL_LINKS, toast, redirectToAuth } from './ui.js';
import {
  attachPopover, confirmDialog, emptyState, initTabs, openModal, renderDataTable,
  rowMenu, setButtonBusy, statusBadge, tabInQuery, viewInQuery, wireRowMenus,
} from './uikit.js';
import { enhanceSelects, refreshSelect } from './select.js';
import { periodRange, inPeriod, renderPeriodFilter } from './filters.js';
import { EXTERNAL_LISTINGS_OPEN } from './ad-listing.js';
import { enhanceDateTimeInput } from './form-controls.js';
import { buildRte, formatForType, getRteValue, valueToHtml, wireRte } from './rte.js';
import { buildDropzone, extOf, wireDropzone } from './filedrop.js';
import { fileGlyph, openFileViewer } from './preview.js';
import { openImageEditor } from './imgedit.js';
import { openAdTopupModal } from './ad-wallet.js';
import { canHaveUpdates, confirmUpdate, publishUpdate, readUpdate, updateFieldsHtml } from './product-updates.js';

/** Run a picked image through the crop/compress editor; resolves to a File. */
const editImage = (file, maxBytes = 5 * 1024 * 1024) => new Promise((resolve) => openImageEditor(file, { maxBytes, onApply: resolve }));

let account = null;

/* ==========================================================================
   Admin tier / permission matrix — mirrors admin_has_permission() in the
   20260826130000 migration. This is UX only (hide/disable what a viewer's
   own tier cannot do); the RPCs enforce the real boundary server-side.
   ========================================================================== */

const TIER_PERMS = {
  super_admin: ['manage_admins', 'manage_users', 'moderate_content', 'send_notifications', 'manage_settings'],
  admin: ['manage_users', 'moderate_content', 'send_notifications', 'manage_settings'],
  moderator: ['moderate_content', 'send_notifications'],
  support: ['send_notifications'],
};

function myTier() {
  if (account?.profile?.role !== 'admin') return null;
  return account.profile.admin_tier || 'super_admin'; // pre-migration admins backfilled to super_admin server-side
}

function hasPerm(permission) {
  const tier = myTier();
  return tier ? (TIER_PERMS[tier] || []).includes(permission) : false;
}

/* ==========================================================================
   Formatting helpers
   ========================================================================== */

const money = (value, currency = 'USD') =>
  `${currency} ${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const shortDate = (value) => value
  ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  : '—';

const dateTime = (value) => value
  ? new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—';

// ISO/UTC timestamp -> local wall-clock "YYYY-MM-DDTHH:mm" for a datetime input.
function toLocalDateTimeValue(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function slugify(text) {
  return (text || '').toLowerCase().trim()
    .replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-').replace(/^-|-$/g, '');
}

async function uploadTo(bucket, kind, file, statusEl) {
  if (statusEl) { statusEl.textContent = 'Uploading…'; statusEl.className = 'help'; }
  const path = `${kind}/${Date.now()}-${file.name.replace(/[^a-z0-9._-]/gi, '_')}`;
  const { data, error } = await supabase.storage.from(bucket).upload(path, file, { upsert: true, contentType: file.type || undefined });
  if (error) {
    if (statusEl) { statusEl.textContent = error.message; statusEl.className = 'help'; statusEl.style.color = 'var(--danger)'; }
    return null;
  }
  if (statusEl) { statusEl.textContent = `Attached: ${file.name}`; statusEl.className = 'help'; statusEl.style.color = '#2dab66'; }
  return data.path;
}

/* ==========================================================================
   Screen routing
   ========================================================================== */

const SCREEN_TITLES = {
  overview: 'Overview', customers: 'Customers', transactions: 'Transactions', products: 'Products',
  categories: 'Categories', promotions: 'Promotions', content: 'CMS & Journal', stores: 'Stores',
  moderation: 'Moderation', tickets: 'Tickets', notifications: 'Notifications', admins: 'Admins',
  affiliates: 'Affiliates', recognition: 'Recognition', settings: 'Site settings', audit: 'Audit log',
};

const SCREEN_LOADERS = {};
const PAGE_TITLE = document.title;

// Every screen is a page of its own: /admin?tab=products. Moving between them
// goes through the browser history, so Back and Forward work.
const screenUrl = tabInQuery({ drop: ['view'] });
let currentScreen = null;

// Older links and bookmarks: /admin#moderation/payouts → /admin?tab=moderation&view=payouts
function adoptOldHash() {
  const [screen, view] = window.location.hash.slice(1).split('/');
  if (!SCREEN_TITLES[screen]) return false;
  const address = new URL(window.location.pathname, window.location.origin);
  if (screen !== 'overview') address.searchParams.set('tab', screen);
  if (view) address.searchParams.set('view', view);
  history.replaceState(null, '', address);
  return true;
}
adoptOldHash();

function activateScreen() {
  const key = screenUrl.read();
  const valid = Object.hasOwn(SCREEN_TITLES, key || '') ? key : 'overview';
  if (valid === currentScreen) return; // only the view inside the screen changed
  currentScreen = valid;
  document.title = valid === 'overview' ? PAGE_TITLE : `${SCREEN_TITLES[valid]} | ${PAGE_TITLE}`;
  document.querySelectorAll('.adm-tab-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.dataset.admPanel === valid);
  });
  document.querySelectorAll('[data-adm-link]').forEach((link) => {
    const open = link.dataset.admLink === valid;
    link.classList.toggle('is-active', open);
    if (open) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  SCREEN_LOADERS[valid]?.();
}

/** Go to another address on this page; everything that reads the address then follows it. */
function goTo(href) {
  if (href === window.location.href) return;
  history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

window.addEventListener('popstate', activateScreen);
window.addEventListener('hashchange', () => { if (adoptOldHash()) window.dispatchEvent(new PopStateEvent('popstate')); });
document.querySelector('#adm-nav').addEventListener('click', (event) => {
  const link = event.target.closest('[data-adm-link]');
  // Leave "open in a new tab" clicks to the browser.
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const key = link.dataset.admLink;
  goTo(screenUrl.href(key === 'overview' ? '' : key));
});

/* ==========================================================================
   Overview (A01)
   ========================================================================== */

let dashboardData = null;
let overviewLoaded = false;
let overviewRange = periodRange('all');
let overviewVendorId = '';
let overviewCategory = '';
let overviewIncludeSeed = localStorage.getItem('adm_include_seed') !== '0';

function chart(points) {
  const max = Math.max(1, ...points.map((p) => p.revenue));
  const stride = points.length > 12 ? 5 : 1;
  return `<div style="display:flex;height:100%;align-items:flex-end;gap:6px">${points.map((p, index) => `
    <div style="display:flex;flex:1;flex-direction:column;align-items:center;justify-content:flex-end;gap:8px;min-width:0" title="${p.date}: $${p.revenue.toFixed(2)}">
      <div style="width:100%;min-width:4px;border-radius:3px 3px 0 0;background:var(--accent);height:${Math.max(5, (p.revenue / max) * 150)}px"></div>
      <small style="font-size:9px;color:var(--text-soft)">${index % stride === 0 ? p.date.slice(5) : ''}</small>
    </div>`).join('')}</div>`;
}

/* --- Dashboard period widgets ------------------------------------------------
   Painted from a `periodMetrics`-shaped object: either the edge function's
   window-scoped aggregation, or clientPeriodMetrics() as a network fallback. */
function paintOverview(pm) {
  const d = dashboardData || {};
  const m = d.metrics || {};
  const unbounded = !pm.bounded;
  const customers = unbounded ? Number(m.customers || 0) : Number(pm.newCustomers || 0);

  document.querySelector('#m-revenue').textContent = compactMoney(pm.revenue || 0);
  document.querySelector('#m-orders').textContent = compactNumber(pm.paidOrders || 0);
  document.querySelector('#m-customers').textContent = compactNumber(customers);
  document.querySelector('#m-tickets').textContent = compactNumber(m.openTickets || 0);
  const aov = pm.paidOrders ? pm.revenue / pm.paidOrders : 0;
  document.querySelector('#m-aov').textContent = `Average order $${aov.toFixed(2)}`;
  document.querySelector('#m-conversion').textContent = unbounded
    ? `${(d.users || []).filter((u) => u.last_sign_in_at).length} signed in before`
    : `${pm.newCustomers || 0} new in this period`;
  document.querySelector('#m-catalog').textContent = `${m.activeProducts || 0} of ${(d.products || []).length} products live`;

  const total = (pm.revenueByDay || []).reduce((sum, it) => sum + Number(it.revenue), 0);
  document.querySelector('#m-revenue-change').textContent = unbounded
    ? `${compactMoney(pm.revenue || 0)} across paid orders`
    : `${compactMoney(total)} in the selected period`;
  document.querySelector('#revenue-chart').innerHTML = chart(pm.revenueByDay || []);
  document.querySelector('#top-products').innerHTML = renderRankList(pm.topProducts || [], 'revenue', (item) => `${item.orders} paid order${item.orders === 1 ? '' : 's'}`);
  document.querySelector('#category-performance').innerHTML = renderRankList(pm.categoryStats || [], 'revenue', (item) => `${item.products} product${item.products === 1 ? '' : 's'}`);
  renderIcons();
}

function clientPeriodMetrics(range) {
  const d = dashboardData || {};
  const productById = new Map((d.products || []).map((p) => [p.id, p]));
  const matchesFilters = (productId) => {
    if (!overviewVendorId && !overviewCategory) return true;
    const p = productById.get(productId);
    if (!p) return false;
    if (overviewVendorId && p.vendor_id !== overviewVendorId) return false;
    if (overviewCategory && (p.category || 'General') !== overviewCategory) return false;
    return true;
  };
  const products = (d.products || []).filter((p) => {
    if (overviewVendorId && p.vendor_id !== overviewVendorId) return false;
    if (overviewCategory && (p.category || 'General') !== overviewCategory) return false;
    return true;
  });
  const paid = (d.orders || []).filter((o) => o.status === 'paid' && (overviewIncludeSeed || o.provider !== 'seed') && inPeriod(o.created_at, range) && matchesFilters(o.product_id));
  const byProduct = new Map();
  paid.forEach((o) => {
    const cur = byProduct.get(o.product_id) || { orders: 0, revenue: 0 };
    cur.orders += 1;
    cur.revenue += Number(o.amount || 0);
    byProduct.set(o.product_id, cur);
  });
  const topProducts = [...byProduct.entries()]
    .map(([id, v]) => ({ id, title: products.find((p) => p.id === id)?.title || 'Unlisted product', orders: v.orders, revenue: v.revenue }))
    .sort((a, b) => b.revenue - a.revenue).slice(0, 5);
  const categoryStats = [...new Set(products.map((p) => p.category || 'General'))]
    .map((category) => {
      const ids = new Set(products.filter((p) => (p.category || 'General') === category).map((p) => p.id));
      const matching = paid.filter((o) => ids.has(o.product_id));
      return { category, products: ids.size, revenue: matching.reduce((sum, o) => sum + Number(o.amount || 0), 0) };
    })
    .sort((a, b) => b.revenue - a.revenue);
  return {
    bounded: true,
    revenue: paid.reduce((sum, o) => sum + Number(o.amount || 0), 0),
    paidOrders: paid.length,
    newCustomers: (d.users || []).filter((u) => inPeriod(u.created_at, range)).length,
    revenueByDay: (d.revenueByDay || []).filter((it) => inPeriod(it.date, range)),
    topProducts,
    categoryStats,
  };
}

async function wireOverviewScopeFilters(categories) {
  const vendorSel = document.querySelector('#overview-vendor');
  const catSel = document.querySelector('#overview-category');
  const seedSel = document.querySelector('#overview-seed-mode');

  if (seedSel) {
    seedSel.value = overviewIncludeSeed ? 'include' : 'real';
    refreshSelect(seedSel);
  }

  if (catSel) {
    const names = [...new Set([
      ...(categories || []).map((c) => c.name),
      ...(dashboardData?.products || []).map((p) => p.category || 'General'),
    ].filter(Boolean))].sort();
    catSel.innerHTML = `<option value="">All categories</option>${names
      .map((n) => `<option value="${escapeHtml(n)}"${n === overviewCategory ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}`;
    refreshSelect(catSel);
  }

  if (vendorSel && !vendorSel.dataset.loaded) {
    vendorSel.dataset.loaded = '1';
    const { data: vendorRows } = await supabase.from('vendors').select('id,display_name').order('display_name');
    vendorSel.innerHTML = `<option value="">All stores</option>${(vendorRows || [])
      .map((v) => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.display_name)}</option>`).join('')}`;
    refreshSelect(vendorSel);
  }

  if (!document.querySelector('#overview-vendor')?.dataset.wired) {
    if (vendorSel) {
      vendorSel.dataset.wired = '1';
      vendorSel.addEventListener('change', () => { overviewVendorId = vendorSel.value; refreshOverviewPeriod(overviewRange); });
    }
    if (catSel) {
      catSel.addEventListener('change', () => { overviewCategory = catSel.value; refreshOverviewPeriod(overviewRange); });
    }
    if (seedSel) {
      seedSel.addEventListener('change', () => {
        overviewIncludeSeed = seedSel.value !== 'real';
        localStorage.setItem('adm_include_seed', overviewIncludeSeed ? '1' : '0');
        loadOverview(true);
      });
    }
  }
}

let overviewPeriodReq = 0;
async function refreshOverviewPeriod(range) {
  overviewRange = range;
  const unbounded = !range || (!range.from && !range.to);
  // The cached all-time periodMetrics is only valid when nothing narrows it.
  if (unbounded && !overviewVendorId && !overviewCategory && overviewIncludeSeed === (dashboardData?.includeSeed !== false)) {
    paintOverview({ ...(dashboardData?.periodMetrics || {}), bounded: false });
    return;
  }
  const reqId = ++overviewPeriodReq;
  try {
    const { data, error } = await supabase.functions.invoke('admin-dashboard', {
      body: {
        from: unbounded ? null : range.from.toISOString(),
        to: unbounded ? null : range.to.toISOString(),
        vendorId: overviewVendorId || null,
        category: overviewCategory || null,
        includeSeed: overviewIncludeSeed,
        overviewOnly: true,
      },
    });
    if (reqId !== overviewPeriodReq) return; // a newer selection is already in flight
    if (error || data?.error || !data?.periodMetrics) throw new Error(data?.error || error?.message || 'periodMetrics missing');
    paintOverview({ ...data.periodMetrics, bounded: !unbounded });
  } catch {
    if (reqId !== overviewPeriodReq) return;
    paintOverview({ ...clientPeriodMetrics(range), bounded: !unbounded });
  }
}

function renderRankList(items, valueKey, meta) {
  if (!items?.length) return emptyState({ icon: 'bar-chart-3', title: 'No data yet', body: 'Figures appear once paid orders are recorded.' });
  const max = Math.max(...items.map((item) => Number(item[valueKey]) || 0), 1);
  return `<div class="adm-rank-list">${items.map((item) => `
    <div class="adm-rank-row">
      <div><strong>${escapeHtml(item.title || item.category)}</strong><small>${escapeHtml(meta(item))}</small></div>
      <span class="adm-rank-value">${compactMoney(item[valueKey])}</span>
      <div class="adm-rank-track"><span style="width:${Math.max(4, Number(item[valueKey]) / max * 100)}%"></span></div>
    </div>`).join('')}</div>`;
}

/** Small conic-gradient donut + legend — no dependency, matches the project's
 *  lightweight-charts convention (see .vnd-chart-bars in js/vendor.js). */
function donutChart(segments, { size = 132 } = {}) {
  const total = segments.reduce((sum, s) => sum + Number(s.value || 0), 0);
  if (!total) return emptyState({ icon: 'pie-chart', title: 'No data yet' });
  let acc = 0;
  const stops = segments.filter((s) => s.value > 0).map((s) => {
    const start = (acc / total) * 360; acc += Number(s.value);
    const end = (acc / total) * 360;
    return `${s.color} ${start}deg ${end}deg`;
  }).join(', ');
  return `
    <div style="display:flex;align-items:center;gap:22px;flex-wrap:wrap">
      <div style="width:${size}px;height:${size}px;border-radius:50%;background:conic-gradient(${stops});flex-shrink:0" role="img" aria-label="Breakdown chart"></div>
      <div class="adm-legend">
        ${segments.map((s) => `
          <div class="adm-legend-row"><span class="adm-legend-dot" style="background:${s.color}"></span><span>${escapeHtml(s.label)}</span><strong>${s.value}</strong></div>`).join('')}
      </div>
    </div>`;
}

/** Horizontal stacked bar + legend, for a two/three-way status split. */
function stackedBar(segments) {
  const total = segments.reduce((sum, s) => sum + Number(s.value || 0), 0) || 1;
  return `
    <div style="display:flex;height:22px;border-radius:var(--radius-4);overflow:hidden;border:1px solid var(--border)">
      ${segments.map((s) => `<span style="display:block;width:${(s.value / total) * 100}%;background:${s.color}" title="${escapeHtml(s.label)}: ${s.value}"></span>`).join('')}
    </div>
    <div class="adm-legend mt-3">
      ${segments.map((s) => `<div class="adm-legend-row"><span class="adm-legend-dot" style="background:${s.color}"></span><span>${escapeHtml(s.label)}</span><strong>${s.value}</strong></div>`).join('')}
    </div>`;
}

/** Generic bar-chart-over-time, parametrized version of chart() above. */
function sparkBars(points, valueKey, labelFn) {
  if (!points.length) return `<div class="vnd-chart-empty">Not enough data yet.</div>`;
  const max = Math.max(1, ...points.map((p) => Number(p[valueKey]) || 0));
  const stride = points.length > 12 ? Math.ceil(points.length / 12) : 1;
  return `<div style="display:flex;height:100%;align-items:flex-end;gap:6px">${points.map((p, index) => `
    <div style="display:flex;flex:1;flex-direction:column;align-items:center;justify-content:flex-end;gap:8px;min-width:0" title="${escapeHtml(labelFn(p))}">
      <div style="width:100%;min-width:4px;border-radius:3px 3px 0 0;background:var(--accent);height:${Math.max(5, (Number(p[valueKey]) || 0) / max * 150)}px"></div>
      <small style="font-size:9px;color:var(--text-soft)">${index % stride === 0 ? p.label : ''}</small>
    </div>`).join('')}</div>`;
}

/** Buckets an array of ISO timestamps into the last `weeks` weekly counts. */
function weeklyBuckets(dates, weeks = 12) {
  const now = new Date();
  const buckets = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const end = new Date(now); end.setDate(end.getDate() - i * 7);
    const start = new Date(end); start.setDate(start.getDate() - 7);
    buckets.push({ start, end, label: `${start.getMonth() + 1}/${start.getDate()}`, count: 0 });
  }
  dates.forEach((iso) => {
    if (!iso) return;
    const d = new Date(iso);
    const bucket = buckets.find((b) => d >= b.start && d < b.end);
    if (bucket) bucket.count += 1;
  });
  return buckets;
}

/* ==========================================================================
   Platform analytics (stores / admins / customers / ads) — E
   Client-side aggregation over broad admin read access (RLS: is_admin()).
   No new RPC needed; these are simple GROUP BY-shaped selects.
   ========================================================================== */

let governanceProfiles = [];

async function loadGovernance() {
  const { data, error } = await supabase.from('profiles')
    .select('id,full_name,role,admin_tier,account_status,account_status_reason,account_status_at,created_at');
  if (error) { governanceProfiles = []; return; }
  governanceProfiles = data || [];
  const map = new Map(governanceProfiles.map((p) => [p.id, p]));
  customersState.users.forEach((u) => {
    const p = map.get(u.id);
    if (p) { u.account_status = p.account_status; u.account_status_reason = p.account_status_reason; u.admin_tier = p.admin_tier; }
  });
}

async function loadPlatformAnalytics() {
  const [{ data: vendorsAll }, { data: campaigns }, { data: walletTx }, { data: houseRows }] = await Promise.all([
    supabase.from('vendors').select('id,user_id,slug,display_name,status,applied_at,approved_at,commission_rate,payout_currency,country,total_sales_count,bio'),
    supabase.from('ad_campaigns').select('id,name,status,spend,budget,currency,created_at').order('spend', { ascending: false }),
    supabase.from('ad_wallet_transactions').select('amount,type,created_at').eq('type', 'spend').order('created_at', { ascending: false }).limit(2000),
    // Admin-only (RLS); an older database without the table just yields no rows.
    supabase.from('house_stores').select('vendor_id,note'),
  ]);
  storesState.vendors = vendorsAll || [];
  storesState.house = new Map((houseRows || []).map((h) => [h.vendor_id, h.note || '']));
  paintStores();
  paintProducts(); // the Store column and "Assign to store" depend on house stores

  const vendors = vendorsAll || [];
  const admins = governanceProfiles.filter((p) => p.role === 'admin');
  const customers = governanceProfiles.filter((p) => p.role === 'customer');

  const statRow = document.querySelector('#entity-stat-row');
  if (statRow) {
    statRow.innerHTML = `
      <div class="adm-stat-card"><span>Stores</span><strong>${compactNumber(vendors.length)}</strong><small>${compactNumber(vendors.filter((v) => v.status === 'approved').length)} approved</small></div>
      <div class="adm-stat-card"><span>Admins</span><strong>${compactNumber(admins.length)}</strong><small>${compactNumber(admins.filter((a) => a.admin_tier === 'super_admin').length)} super_admin</small></div>
      <div class="adm-stat-card"><span>Customers</span><strong>${compactNumber(customers.length)}</strong><small>${compactNumber(customers.filter((c) => c.account_status && c.account_status !== 'active').length)} restricted</small></div>`;
  }

  const vendorStatusColors = { pending: 'var(--warning)', approved: 'var(--success)', suspended: 'var(--danger)', rejected: 'var(--text-soft)' };
  const donut = document.querySelector('#stores-donut');
  if (donut) {
    donut.innerHTML = donutChart(['pending', 'approved', 'suspended', 'rejected'].map((status) => ({
      label: status[0].toUpperCase() + status.slice(1), value: vendors.filter((v) => v.status === status).length, color: vendorStatusColors[status],
    })));
  }

  const growthChart = document.querySelector('#stores-growth-chart');
  if (growthChart) {
    const buckets = weeklyBuckets(vendors.filter((v) => v.status === 'approved').map((v) => v.approved_at));
    growthChart.innerHTML = sparkBars(buckets, 'count', (b) => `${b.label}: ${b.count} approved`);
  }

  const signupsChart = document.querySelector('#signups-chart');
  if (signupsChart) {
    const buckets = weeklyBuckets(customers.map((c) => c.created_at));
    signupsChart.innerHTML = sparkBars(buckets, 'count', (b) => `${b.label}: ${b.count} signups`);
  }

  const statusBar = document.querySelector('#account-status-bar');
  if (statusBar) {
    const statusColors = { active: 'var(--success)', blocked: 'var(--danger)', suspended: 'var(--warning)', terminated: 'var(--text-soft)' };
    statusBar.innerHTML = stackedBar(['active', 'suspended', 'blocked', 'terminated'].map((s) => ({
      label: s[0].toUpperCase() + s.slice(1), value: customers.filter((c) => (c.account_status || 'active') === s).length, color: statusColors[s],
    })));
  }

  const adSpendChart = document.querySelector('#ad-spend-chart');
  if (adSpendChart) {
    const buckets = weeklyBuckets((walletTx || []).map((t) => t.created_at));
    (walletTx || []).forEach((t) => {
      const d = new Date(t.created_at);
      const bucket = buckets.find((b) => d >= b.start && d < b.end);
      if (bucket) bucket.spend = (bucket.spend || 0) + Number(t.amount || 0);
    });
    buckets.forEach((b) => { b.spendAbs = Math.abs(b.spend || 0); });
    adSpendChart.innerHTML = (walletTx || []).length
      ? sparkBars(buckets, 'spendAbs', (b) => `${b.label}: $${(b.spendAbs || 0).toFixed(2)}`)
      : `<div class="vnd-chart-empty">No ad spend recorded yet.</div>`;
  }

  const campaignDonut = document.querySelector('#campaign-donut');
  if (campaignDonut) {
    const campaignColors = { draft: 'var(--text-soft)', active: 'var(--success)', paused: 'var(--warning)', completed: 'var(--info)', rejected: 'var(--danger)' };
    campaignDonut.innerHTML = donutChart(['draft', 'active', 'paused', 'completed', 'rejected'].map((status) => ({
      label: status[0].toUpperCase() + status.slice(1), value: (campaigns || []).filter((c) => c.status === status).length, color: campaignColors[status],
    })));
  }

  const topCampaigns = document.querySelector('#top-campaigns');
  if (topCampaigns) {
    const top = (campaigns || []).filter((c) => Number(c.spend) > 0).slice(0, 6)
      .map((c) => ({ title: c.name, revenue: Number(c.spend), status: c.status }));
    topCampaigns.innerHTML = renderRankList(top, 'revenue', (item) => `Status: ${item.status}`);
  }

  renderIcons();
}

async function loadOverview(force = false) {
  if (overviewLoaded && !force) return;
  const { data, error } = await supabase.functions.invoke('admin-dashboard', {
    body: { includeSeed: overviewIncludeSeed },
  });
  if (error || data?.error) {
    toast(data?.error || error?.message || 'Could not load the dashboard.', 'error');
    return;
  }
  overviewLoaded = true;
  dashboardData = data;
  const { metrics, orders, users, tickets, products, promos, categories = [] } = data;

  // The dashboard period filter is served by the edge function: it returns
  // `periodMetrics` (revenue / paid orders / new customers / revenue-by-day /
  // top products / category performance) computed over an uncapped,
  // window-scoped aggregation. Changing the period re-invokes in `overviewOnly`
  // mode so only these widgets repaint — the data tables keep their state.
  const periodHost = document.querySelector('#overview-period');
  if (periodHost && !periodHost.dataset.wired) {
    periodHost.dataset.wired = '1';
    renderPeriodFilter(periodHost, {
      value: 'all',
      onChange: ({ range }) => refreshOverviewPeriod(range),
    });
  }
  wireOverviewScopeFilters(categories);
  refreshOverviewPeriod(overviewRange);

  document.querySelector('#operations-list').innerHTML = `
    <div class="adm-stat-card !p-4"><span>Published products</span><strong>${compactNumber(metrics.activeProducts)}</strong><small>${compactNumber(products.length - metrics.activeProducts)} drafts remaining</small></div>
    <div class="adm-stat-card !p-4"><span>Support queue</span><strong>${compactNumber(metrics.openTickets)}</strong><small>${compactNumber(tickets.filter((t) => t.status === 'pending').length)} awaiting follow-up</small></div>`;

  document.querySelector('#customers-insight').textContent = `${users.length} customer profile${users.length === 1 ? '' : 's'} on record`;
  document.querySelector('#orders-insight').textContent = `${orders.filter((o) => o.status === 'paid').length} paid · ${orders.filter((o) => o.status === 'pending').length} pending`;
  document.querySelector('#support-insight').textContent = `${tickets.filter((t) => t.status !== 'closed').length} conversation${tickets.filter((t) => t.status !== 'closed').length === 1 ? '' : 's'} to resolve`;

  renderCustomers(users, orders);
  renderTransactions(orders);
  renderProducts(products, categories);
  renderCategories(categories, products);
  renderPromos(promos);
  loadOffers();
  renderTickets(tickets);

  await loadGovernance();
  paintCustomers();
  paintAdmins();
  loadPlatformAnalytics().catch((err) => console.error('Platform analytics failed:', err));
}

/* ==========================================================================
   Customers (A02)
   ========================================================================== */

let customersState = { page: 1, pageSize: 10, users: [], orders: [], range: periodRange('all') };

function renderCustomers(users, orders) {
  customersState.users = users;
  customersState.orders = orders;
  const periodHost = document.querySelector('#customers-period');
  if (periodHost && !periodHost.dataset.wired) {
    periodHost.dataset.wired = '1';
    renderPeriodFilter(periodHost, {
      onChange: ({ range }) => { customersState.range = range; customersState.page = 1; paintCustomers(); },
    });
  }
  paintCustomers();
}

// "Customers" excludes admins / system owners by default. The filter can widen
// to "admin" or "all", but a bare Customers view never shows an admin row.
function filteredCustomers() {
  const search = (document.querySelector('#customer-search')?.value || '').trim().toLowerCase();
  const scope = document.querySelector('#customer-role-filter')?.value || 'customer';
  return customersState.users.filter((u) => {
    const isAdmin = u.role === 'admin';
    if (scope === 'customer' && isAdmin) return false;
    if (scope === 'admin' && !isAdmin) return false;
    if (!inPeriod(u.created_at, customersState.range)) return false;
    if (!search) return true;
    return (u.full_name || '').toLowerCase().includes(search) || (u.email || '').toLowerCase().includes(search);
  });
}

function paintCustomers() {
  const host = document.querySelector('#users-table');
  if (!host) return;
  const rows = filteredCustomers();
  const start = (customersState.page - 1) * customersState.pageSize;
  const pageRows = rows.slice(start, start + customersState.pageSize);

  renderDataTable(host, {
    columns: [
      {
        key: 'full_name', label: 'Customer', render: (u) => `
          <strong style="display:block;color:var(--text)">${escapeHtml(u.full_name || 'Anonymous user')}</strong>
          <span style="font-size:.74rem;color:var(--text-muted)">${escapeHtml(u.email || '')}</span>`,
      },
      { key: 'role', label: 'Role', render: (u) => statusBadge(u.role === 'admin' ? 'active' : 'neutral', u.role === 'admin' ? 'Admin' : 'Customer') },
      { key: 'account_status', label: 'Account', render: (u) => statusBadge(u.account_status || 'active') },
      {
        key: 'phone', label: 'Phone / country', render: (u) => `
          <div style="font-size:.78rem">${escapeHtml(u.phone || '—')}</div>
          <div style="font-size:.72rem;color:var(--text-soft)">${escapeHtml(u.country || '—')}</div>`,
      },
      { key: 'created_at', label: 'Joined', render: (u) => shortDate(u.created_at) },
    ],
    rows: pageRows,
    page: customersState.page,
    pageSize: customersState.pageSize,
    total: rows.length,
    onPage: (p) => { customersState.page = p; paintCustomers(); },
    rowActions: (u) => rowMenu([
      { label: 'Manage profile', icon: 'pencil', act: 'manage', id: u.id },
      { label: 'View orders', icon: 'package', act: 'orders', id: u.id },
      ...accountStatusMenuItems(u),
      ...(u.role !== 'admin' && hasPerm('manage_admins')
        ? [{ sep: true }, { label: 'Promote to admin', icon: 'shield', act: 'promote', id: u.id }]
        : []),
    ]),
    emptyMessage: 'No users match this filter.',
  });

  wireRowMenus(host, {
    manage: (id) => { const u = customersState.users.find((x) => x.id === id); if (u) openCustomerModal(u); },
    orders: (id) => { const u = customersState.users.find((x) => x.id === id); if (u) openCustomerOrdersModal(u); },
    status: (id, btn) => { const u = customersState.users.find((x) => x.id === id); if (u) openAccountStatusModal(u, btn.dataset.target); },
    promote: (id) => { const u = customersState.users.find((x) => x.id === id); if (u) openTierModal(u, { promote: true }); },
  });
}

/**
 * account_status transitions as rowMenu items. A viewer who lacks manage_users
 * sees nothing; one who has it but the target is itself an admin (and the
 * viewer isn't super_admin) also sees nothing — mirrors the RPC's own guard.
 */
function accountStatusMenuItems(u) {
  if (!hasPerm('manage_users')) return [];
  if (u.role === 'admin' && !hasPerm('manage_admins')) return [];
  const current = u.account_status || 'active';
  const opts = [
    current !== 'blocked' && { label: 'Block', icon: 'ban', target: 'blocked', danger: true },
    current !== 'suspended' && { label: 'Suspend', icon: 'pause', target: 'suspended', danger: true },
    current !== 'terminated' && { label: 'Terminate', icon: 'octagon-alert', target: 'terminated', danger: true },
    current !== 'active' && { label: 'Reactivate', icon: 'check', target: 'active' },
  ].filter(Boolean);
  if (!opts.length) return [];
  return [{ sep: true }, ...opts.map((o) => ({ label: o.label, icon: o.icon, act: 'status', id: u.id, data: { target: o.target }, danger: o.danger }))];
}

function openAccountStatusModal(user, targetStatus) {
  const label = { active: 'Reactivate', blocked: 'Block', suspended: 'Suspend', terminated: 'Terminate' }[targetStatus] || targetStatus;
  const { dialog } = openModal({
    id: 'account-status-modal',
    title: `${label} ${user.full_name || user.email}?`,
    danger: targetStatus !== 'active',
    body: `
      <form id="account-status-form">
        <p style="font-size:.84rem;color:var(--text-muted)">${targetStatus === 'active'
        ? 'This restores full account access immediately.'
        : `This immediately blocks the account from signing purchases, payouts, or store actions. It does not delete any data.`}</p>
        <label class="adm-field" style="margin-top:14px"><span class="label">Reason ${targetStatus === 'active' ? '(optional)' : '(recorded, shown to the user)'}</span><textarea class="field" name="reason" rows="3" placeholder="Why is this account being ${label.toLowerCase()}d?"></textarea></label>
        <p id="account-status-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="account-status-form" class="button ${targetStatus === 'active' ? 'button-primary' : 'button-danger'}">${label}</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#account-status-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = dialog.querySelector('button[form="account-status-form"]');
    const feedback = dialog.querySelector('#account-status-feedback');
    const reason = event.currentTarget.elements.reason.value.trim() || null;
    setBusy(button, true, 'Saving…');
    const { error } = await supabase.rpc('admin_set_account_status', { p_user_id: user.id, p_status: targetStatus, p_reason: reason });
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast(`Account ${targetStatus === 'active' ? 'reactivated' : label.toLowerCase() + 'd'}.`);
    await loadOverview(true);
  });
}

document.querySelector('#customer-search')?.addEventListener('input', () => { customersState.page = 1; paintCustomers(); });
document.querySelector('#customer-role-filter')?.addEventListener('change', () => { customersState.page = 1; paintCustomers(); });

function openCustomerModal(user) {
  const { dialog } = openModal({
    id: 'customer-modal',
    title: `Manage ${user.email}`,
    body: `
      <form id="customer-form">
        <label class="adm-field"><span class="label">Full name</span><input class="field" name="full_name" value="${escapeHtml(user.full_name || '')}"></label>
        <div class="adm-modal-grid" style="margin-top:14px">
          <label class="adm-field">
            <span class="label">System role</span>
            <select class="field" name="role">
              <option value="customer" ${user.role === 'customer' ? 'selected' : ''}>Customer</option>
              <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>Administrator</option>
            </select>
          </label>
          <label class="adm-field"><span class="label">Phone</span><input class="field" name="phone" value="${escapeHtml(user.phone || '')}"></label>
          <label class="adm-field"><span class="label">Country</span><input class="field" name="country" value="${escapeHtml(user.country || '')}"></label>
          <label class="adm-field"><span class="label">Occupation</span><input class="field" name="occupation" value="${escapeHtml(user.occupation || '')}"></label>
        </div>
        <label class="adm-field" style="margin-top:14px"><span class="label">Address</span><textarea class="field" name="address" rows="2">${escapeHtml(user.address || '')}</textarea></label>
        <p id="customer-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="customer-form" class="button button-primary">Save changes</button>`,
  });
  dialog.classList.add('uk-modal--wide');
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#customer-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = dialog.querySelector('button[form="customer-form"]');
    const feedback = dialog.querySelector('#customer-feedback');
    setBusy(button, true, 'Saving…');
    const { data: res, error } = await supabase.functions.invoke('admin-dashboard', {
      body: {
        action: 'update_user_role', target_user_id: user.id,
        role: form.elements.role.value, full_name: form.elements.full_name.value,
        phone: form.elements.phone.value, country: form.elements.country.value,
        address: form.elements.address.value, occupation: form.elements.occupation.value,
      },
    });
    setBusy(button, false);
    if (error || res?.error) { feedback.textContent = res?.error || error?.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast('Customer updated.');
    await loadOverview(true);
  });
}

function openCustomerOrdersModal(user) {
  const userOrders = customersState.orders.filter((o) => o.user_id === user.id || o.customer_email?.toLowerCase() === user.email?.toLowerCase());
  const { dialog } = openModal({
    id: 'customer-orders-modal',
    title: user.full_name || user.email,
    body: `
      <div style="padding:14px;border-radius:var(--radius-md);background:var(--surface-sunken);border:1px solid var(--border);font-size:.78rem;display:flex;flex-direction:column;gap:4px">
        <div style="display:flex;justify-content:space-between"><strong>Email</strong><span>${escapeHtml(user.email)}</span></div>
        <div style="display:flex;justify-content:space-between"><strong>Role</strong><span>${escapeHtml(user.role)}</span></div>
        <div style="display:flex;justify-content:space-between"><strong>Joined</strong><span>${shortDate(user.created_at)}</span></div>
      </div>
      <h3 style="margin-top:16px;font-family:var(--font-display);font-weight:700;font-size:.92rem">Order history (${userOrders.length})</h3>
      <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto">
        ${userOrders.length ? userOrders.map((o) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:var(--radius-md);background:var(--surface-sunken);border:1px solid var(--border)">
            <div><strong style="display:block;font-size:.82rem;color:var(--text)">${escapeHtml(o.products?.title || 'Digital product')}</strong><span style="font-size:.7rem;color:var(--text-muted)">${dateTime(o.created_at)} · ${escapeHtml(o.provider_reference || o.id.slice(0, 8))}</span></div>
            <div style="text-align:right"><strong style="display:block;font-size:.82rem">${money(o.amount, o.currency)}</strong>${statusBadge(o.status)}</div>
          </div>`).join('') : emptyState({ icon: 'receipt', title: 'No orders yet' })}
      </div>`,
    footer: `<button type="button" class="button" data-uk-cancel>Close</button>`,
  });
  dialog.classList.add('uk-modal--wide');
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
}

/* ==========================================================================
   Transactions (A03)
   ========================================================================== */

let ordersState = { page: 1, pageSize: 10, filter: 'all', orders: [], range: periodRange('all'), provider: '' };

function renderTransactions(orders) {
  ordersState.orders = orders;
  ordersState.page = 1;
  wireTransactionFilters();
  paintOrdersSummary();
  paintOrdersTable();
}

// Period + payment-provider scope applied before the status tabs / summary.
function scopedOrders() {
  return ordersState.orders.filter((o) =>
    inPeriod(o.created_at, ordersState.range)
    && (!ordersState.provider || (o.provider || '') === ordersState.provider));
}

function wireTransactionFilters() {
  const providerSel = document.querySelector('#txn-provider');
  if (providerSel) {
    const providers = [...new Set(ordersState.orders.map((o) => o.provider).filter(Boolean))].sort();
    providerSel.innerHTML = `<option value="">All providers</option>${providers
      .map((p) => `<option value="${escapeHtml(p)}"${p === ordersState.provider ? ' selected' : ''}>${escapeHtml(p)}</option>`).join('')}`;
    refreshSelect(providerSel);
  }
  const periodHost = document.querySelector('#txn-period');
  if (periodHost && !periodHost.dataset.wired) {
    periodHost.dataset.wired = '1';
    renderPeriodFilter(periodHost, {
      onChange: ({ range }) => { ordersState.range = range; ordersState.page = 1; paintOrdersSummary(); paintOrdersTable(); },
    });
    providerSel?.addEventListener('change', () => {
      ordersState.provider = providerSel.value;
      ordersState.page = 1;
      paintOrdersSummary();
      paintOrdersTable();
    });
  }
}

function paintOrdersSummary() {
  const orders = scopedOrders();
  const counts = { paid: 0, pending: 0, cancelled: 0, failed: 0, refunded: 0 };
  orders.forEach((o) => { if (counts[o.status] !== undefined) counts[o.status]++; });
  /* const summaryEl = document.querySelector('#orders-status-summary');
  if (summaryEl) {
    summaryEl.innerHTML = `
      ${statusBadge('paid', `${counts.paid} paid`)} ${statusBadge('pending', `${counts.pending} pending`)}
      ${statusBadge('cancelled', `${counts.cancelled} cancelled`)} ${statusBadge('failed', `${counts.failed} failed`)}
      ${statusBadge('refunded', `${counts.refunded} refunded`)}
      <span style="color:var(--text-soft);font-size:.72rem;margin-left:4px">(Only paid orders count towards revenue)</span>`;
  } */
  const filterEl = document.querySelector('#orders-filter-tabs');
  if (filterEl) {
    const tabs = [
      { key: 'all', label: `All (${orders.length})` }, { key: 'paid', label: `Paid (${counts.paid})` },
      { key: 'pending', label: `Pending (${counts.pending})` }, { key: 'cancelled', label: `Cancelled (${counts.cancelled})` },
      { key: 'failed', label: `Failed (${counts.failed})` }, { key: 'refunded', label: `Refunded (${counts.refunded})` },
    ];
    filterEl.innerHTML = tabs.map((t) => `
      <button type="button" class="button !min-h-8 !px-3 text-xs" data-filter="${t.key}" style="${ordersState.filter === t.key ? 'background:var(--ink-950);color:#fff;border-color:var(--ink-950)' : ''}">${t.label}</button>`).join('');
    filterEl.querySelectorAll('[data-filter]').forEach((btn) => btn.addEventListener('click', () => {
      ordersState.filter = btn.dataset.filter; ordersState.page = 1; paintOrdersSummary(); paintOrdersTable();
    }));
  }
}

function paintOrdersTable() {
  const host = document.querySelector('#orders-table');
  if (!host) return;
  const scoped = scopedOrders();
  const filtered = ordersState.filter === 'all' ? scoped : scoped.filter((o) => o.status === ordersState.filter);
  const start = (ordersState.page - 1) * ordersState.pageSize;
  const pageRows = filtered.slice(start, start + ordersState.pageSize);

  renderDataTable(host, {
    columns: [
      {
        key: 'customer_email', label: 'Customer', render: (o) => `
          <div style="font-weight:600">${escapeHtml(o.customer_email)}</div>
          <div style="font-size:.7rem;color:var(--text-soft)">${escapeHtml(o.provider || 'gateway')} · ${escapeHtml(o.provider_reference || o.id.slice(0, 8))}</div>`,
      },
      { key: 'product', label: 'Product', render: (o) => escapeHtml(o.products?.title || 'Digital product') },
      { key: 'amount', label: 'Amount', render: (o) => `<strong>${money(o.amount, o.currency)}</strong>` },
      { key: 'status', label: 'Status', render: (o) => statusBadge(o.status) },
      { key: 'created_at', label: 'Date', render: (o) => shortDate(o.created_at) },
    ],
    rows: pageRows,
    page: ordersState.page,
    pageSize: ordersState.pageSize,
    total: filtered.length,
    onPage: (p) => { ordersState.page = p; paintOrdersTable(); },
    rowActions: (o) => `<button class="button !min-h-8 !px-3 text-xs" type="button" data-order-detail="${o.id}">Detail</button>`,
    emptyMessage: 'No orders in this filter.',
  });
  host.querySelectorAll('[data-order-detail]').forEach((btn) => btn.addEventListener('click', () => {
    const order = ordersState.orders.find((o) => o.id === btn.dataset.orderDetail);
    if (order) openOrderDetailModal(order);
  }));
}

async function openOrderDetailModal(order) {
  const { dialog } = openModal({
    id: 'order-detail-modal',
    title: `Order ${order.id.slice(0, 8)}`,
    body: `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:.8rem">
        <div><strong>Customer</strong><div style="color:var(--text-muted)">${escapeHtml(order.customer_email)}</div></div>
        <div><strong>Status</strong><div>${statusBadge(order.status)}</div></div>
        <div><strong>Amount</strong><div>${money(order.amount, order.currency)}</div></div>
        <div><strong>Provider</strong><div style="color:var(--text-muted)">${escapeHtml(order.provider || '—')} · ${escapeHtml(order.provider_reference || '—')}</div></div>
        <div><strong>Placed</strong><div style="color:var(--text-muted)">${dateTime(order.created_at)}</div></div>
      </div>
      <h3 style="margin-top:16px;font-family:var(--font-display);font-weight:700;font-size:.88rem">Line items</h3>
      <div id="order-items-list" style="margin-top:8px;font-size:.8rem;color:var(--text-muted)">Loading…</div>`,
    footer: `
      ${order.status === 'paid' ? `<button type="button" class="button button-danger" data-refund>Mark refunded</button>` : ''}
      <button type="button" class="button" data-uk-cancel>Close</button>`,
  });
  dialog.classList.add('uk-modal--wide');
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-refund]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Mark this order refunded?', body: 'This only updates the record — process the actual refund with your payment provider separately.', confirmLabel: 'Mark refunded', danger: true });
    if (!ok) return;
    const { error } = await supabase.from('orders').update({ status: 'refunded' }).eq('id', order.id);
    if (error) { toast(error.message, 'error'); return; }
    toast('Order marked refunded.');
    dialog.close();
    await loadOverview(true);
  });

  const { data: items, error } = await supabase.from('order_items').select('title_snapshot,unit_price,quantity,currency').eq('order_id', order.id);
  const host = dialog.querySelector('#order-items-list');
  if (error || !items?.length) {
    host.innerHTML = `<div>${escapeHtml(order.products?.title || 'Digital product')} — ${money(order.amount, order.currency)}</div>`;
  } else {
    host.innerHTML = items.map((it) => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--border)">
        <span>${escapeHtml(it.title_snapshot)} × ${it.quantity}</span><strong>${money(it.unit_price * it.quantity, it.currency)}</strong>
      </div>`).join('');
  }
}

/* ==========================================================================
   Products (A04)
   ========================================================================== */

let productsState = { page: 1, pageSize: 10, products: [], categories: [], range: periodRange('all'), category: '' };

function categoryOptions(selected = 'General') {
  const managed = productsState.categories.map((c) => c.name);
  const defaults = ['Ebooks & Guides', 'Software & Tools', 'Templates & Themes', 'Online Courses', 'Audio & Media', 'Design & Graphics', 'General'];
  return [...new Set([...managed, ...defaults, selected])].filter(Boolean)
    .map((name) => `<option value="${escapeHtml(name)}" ${name === selected ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('');
}

function renderProducts(products, categories) {
  productsState.products = products;
  productsState.categories = categories;
  wireProductFilters();
  paintProducts();
}

function scopedProducts() {
  return productsState.products.filter((p) =>
    inPeriod(p.created_at, productsState.range)
    && (!productsState.category || (p.category || 'General') === productsState.category));
}

function wireProductFilters() {
  const catSel = document.querySelector('#products-category-filter');
  if (catSel) {
    const names = [...new Set([
      ...productsState.categories.map((c) => c.name),
      ...productsState.products.map((p) => p.category || 'General'),
    ].filter(Boolean))].sort();
    catSel.innerHTML = `<option value="">All categories</option>${names
      .map((n) => `<option value="${escapeHtml(n)}"${n === productsState.category ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}`;
    refreshSelect(catSel);
  }
  const periodHost = document.querySelector('#products-period');
  if (periodHost && !periodHost.dataset.wired) {
    periodHost.dataset.wired = '1';
    renderPeriodFilter(periodHost, {
      onChange: ({ range }) => { productsState.range = range; productsState.page = 1; paintProducts(); },
    });
    catSel?.addEventListener('change', () => {
      productsState.category = catSel.value;
      productsState.page = 1;
      paintProducts();
    });
  }
}

function paintProducts() {
  const host = document.querySelector('#products-table');
  if (!host) return;
  const list = scopedProducts();
  const start = (productsState.page - 1) * productsState.pageSize;
  const pageRows = list.slice(start, start + productsState.pageSize);

  renderDataTable(host, {
    columns: [
      {
        key: 'title', label: 'Product', render: (p) => `
          <button type="button" class="adm-product-cell" data-view-product="${escapeHtml(p.id)}" title="View product">
            ${p.cover_url ? `<img src="${escapeHtml(p.cover_url)}" alt="" style="width:44px;height:34px;border-radius:6px;object-fit:cover">` : `<span style="display:grid;place-items:center;width:44px;height:34px;border-radius:6px;background:var(--surface-sunken);font-size:8px;color:var(--text-soft)">No image</span>`}
            <span style="min-width:0"><strong style="display:block;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px">${escapeHtml(p.title)}</strong><span style="font-size:.7rem;color:var(--text-muted)">${escapeHtml(p.category || 'General')}</span></span>
          </button>`,
      },
      { key: 'price', label: 'Price', render: (p) => p.original_price ? `<span style="text-decoration:line-through;color:var(--text-soft);font-size:.72rem">${money(p.original_price, p.currency)}</span> <strong>${money(p.price, p.currency)}</strong>` : `<strong>${money(p.price, p.currency)}</strong>` },
      { key: 'slug', label: 'Slug', render: (p) => `<span style="font-family:var(--font-mono);font-size:.72rem;color:var(--text-muted)">${escapeHtml(p.slug || '—')}</span>` },
      {
        key: 'vendor_id', label: 'Store', render: (p) => {
          if (!p.vendor_id) return '<span style="font-size:.75rem;color:var(--text-muted)">First-party</span>';
          const v = storesState.vendors.find((s) => s.id === p.vendor_id);
          return `<span style="font-size:.75rem">${escapeHtml(v?.display_name || 'Seller')}${storesState.house.has(p.vendor_id) ? ' <span style="color:var(--text-soft)">(house)</span>' : ''}</span>`;
        },
      },
      { key: 'is_published', label: 'Status', render: (p) => statusBadge(p.is_published ? 'published' : 'draft') },
      { key: 'is_featured', label: 'Featured', render: (p) => p.is_featured ? '<span class="catalog-card__badge catalog-card__badge--featured">Featured</span>' : '<span style="color:var(--text-soft);font-size:.75rem">—</span>' },
    ],
    rows: pageRows,
    page: productsState.page,
    pageSize: productsState.pageSize,
    total: list.length,
    onPage: (p) => { productsState.page = p; paintProducts(); },
    rowActions: (p) => rowMenu([
      { label: 'View product', icon: 'eye', act: 'view', id: p.id },
      { label: 'Edit product', icon: 'pencil', act: 'edit', id: p.id },
      ...(p.is_published ? [{ label: 'Open in shop', icon: 'external-link', act: 'open', id: p.slug || p.id }] : []),
      ...(canHaveUpdates(p) ? [{ label: 'Publish an update…', icon: 'megaphone', act: 'release', id: p.id }] : []),
      { label: 'Copy checkout link', icon: 'link', act: 'copy', id: p.slug || p.id },
      ...(!p.is_ad && hasPerm('manage_admins') && (!p.vendor_id || storesState.house.has(p.vendor_id))
        ? [{ label: 'Assign to store…', icon: 'store', act: 'assign', id: p.id }]
        : []),
      ...(p.is_ad && p.ad_status === 'active'
        ? [{ label: 'Remove ad listing', icon: 'shield-x', act: 'removead', id: p.id }]
        : []),
      { sep: true },
      { label: 'Delete product', icon: 'trash-2', act: 'del', id: p.id, danger: true },
    ]),
    emptyMessage: 'No products in the catalog yet.',
  });

  const findProduct = (id) => productsState.products.find((p) => p.id === id);
  host.querySelectorAll('[data-view-product]').forEach((cell) => cell.addEventListener('click', () => openProductView(findProduct(cell.dataset.viewProduct))));
  wireRowMenus(host, {
    view: (id) => openProductView(findProduct(id)),
    open: (id) => window.open(`${window.location.origin}/product?product=${encodeURIComponent(id)}`, '_blank', 'noopener'),
    copy: (id) => {
      navigator.clipboard.writeText(`${window.location.origin}/checkout?product=${encodeURIComponent(id)}`);
      toast('Checkout link copied.');
    },
    edit: (id) => openProductModal(findProduct(id)),
    release: (id) => { openProductModal(findProduct(id)); document.querySelector('[name="update_title"]')?.focus(); },
    assign: (id) => openAssignStoreModal(findProduct(id)),
    removead: (id) => openAdTakedownModal(findProduct(id)),
    del: async (id) => {
      const ok = await confirmDialog({ title: 'Delete this product?', body: 'This removes it from the catalog permanently. Past orders are unaffected.', confirmLabel: 'Delete product' });
      if (!ok) return;
      const { error } = await supabase.from('products').delete().eq('id', id);
      if (error) { toast(error.message, 'error'); return; }
      toast('Product deleted.');
      supabase.functions.invoke('sitemap').catch(() => { });
      await loadOverview(true);
    },
  });
}

/** Everything about one product in a window, with the way on to editing it. */
function openProductView(p) {
  if (!p) return;
  const pictures = [...new Set([p.cover_url, ...(Array.isArray(p.gallery_urls) ? p.gallery_urls : [])].filter(Boolean))];
  const store = p.vendor_id ? storesState.vendors.find((s) => s.id === p.vendor_id)?.display_name || 'Seller' : 'First-party';
  const size = Number(p.file_size_bytes || 0);
  const licences = { 'single-seat': 'Single seat', personal: 'Personal use', commercial: 'Commercial use', extended: 'Extended licence' };
  const facts = [
    ['Category', p.category || 'General'],
    ['Store', store],
    ['Licence', licences[p.license_type] || p.license_type],
    ['File', p.is_ad ? 'External link' : [(p.file_type || extOf(p.file_path || '')).toUpperCase(), size ? (size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`) : ''].filter(Boolean).join(', ') || 'No file yet'],
    ['Views', p.view_count == null ? null : Number(p.view_count).toLocaleString()],
    ['Address', p.slug ? `/product/${p.slug}` : null],
    ['Added', shortDate(p.created_at)],
    ['Last changed', p.updated_at ? shortDate(p.updated_at) : null],
  ].filter(([, value]) => value);

  const { dialog, close } = openModal({
    id: 'product-view',
    title: 'Product details',
    body: `
      <div class="adm-pv">
        <div class="adm-pv__pictures">
          ${pictures.length ? `
            <button type="button" class="adm-pv__main" data-pv-zoom aria-label="See the picture full size"><img src="${escapeHtml(pictures[0])}" alt="${escapeHtml(p.title)}"></button>
            ${pictures.length > 1 ? `<div class="adm-pv__thumbs">${pictures.map((url, i) => `
              <button type="button" class="adm-gallery-thumb" data-pv-picture="${i}" aria-label="Picture ${i + 1} of ${pictures.length}" aria-pressed="${i === 0}"><img src="${escapeHtml(url)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}`
    : '<div class="adm-pv__main adm-pv__main--none">No picture yet</div>'}
        </div>
        <div class="adm-pv__about">
          <h4>${escapeHtml(p.title)}</h4>
          <p class="adm-pv__price"><strong>${money(p.price, p.currency)}</strong>${p.original_price ? ` <s>${money(p.original_price, p.currency)}</s>` : ''}</p>
          <p class="adm-pv__badges">${statusBadge(p.is_published ? 'published' : 'draft')}${p.is_featured ? '<span class="uk-badge uk-badge--neutral">Featured</span>' : ''}</p>
          ${p.short_description ? `<p class="adm-pv__short">${escapeHtml(p.short_description)}</p>` : ''}
          <dl class="adm-pv__facts">${facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
        </div>
      </div>
      <h4 class="adm-pv__heading">Description</h4>
      <div class="pd-markdown adm-pv__description">${renderMarkdown(p.description) || '<p>No description yet.</p>'}</div>`,
    footer: `
      ${p.is_published ? `<a class="button" href="./product?product=${encodeURIComponent(p.slug || p.id)}" target="_blank" rel="noopener">${icon('external-link', 14)} Open in shop</a>` : ''}
      <button type="button" class="button button-primary" data-pv-edit>${icon('pencil', 14)} Edit product</button>`,
  });
  dialog.classList.add('uk-modal--product');
  renderIcons();

  let shown = 0;
  dialog.querySelectorAll('[data-pv-picture]').forEach((thumb) => thumb.addEventListener('click', () => {
    shown = Number(thumb.dataset.pvPicture);
    dialog.querySelector('.adm-pv__main img').src = pictures[shown];
    dialog.querySelectorAll('[data-pv-picture]').forEach((t) => t.setAttribute('aria-pressed', String(t === thumb)));
  }));
  dialog.querySelector('[data-pv-zoom]')?.addEventListener('click', () => openFileViewer({ src: pictures[shown], name: p.title, category: 'image' }));
  dialog.querySelector('[data-pv-edit]').addEventListener('click', () => { close(); openProductModal(p); });
}

/**
 * Pull a live external-link listing off the storefront. Clean removals return
 * the refundable deposit to the seller's ad wallet; ticking "withhold" keeps it
 * as the penalty for a misleading / scam / policy-violating listing.
 */
function openAdTakedownModal(p) {
  if (!p) return;
  const held = Number(p.ad_deposit_held || 0);
  const { dialog, close } = openModal({
    id: 'ad-takedown-modal',
    title: 'Remove external-link listing',
    danger: true,
    body: `
      <p>“${escapeHtml(p.title)}” will be unpublished and set back to <strong>rejected</strong>. Its product page and every catalog placement disappear immediately.</p>
      <label class="adm-field" style="margin-top:14px">
        <span class="label">Reason <span class="help" style="font-weight:400">(kept on the wallet ledger)</span></span>
        <textarea id="ad-td-reason" class="field" rows="2" placeholder="e.g. the destination is a phishing page"></textarea>
      </label>
      <label class="adm-check-line" style="margin-top:12px">
        <input type="checkbox" id="ad-td-forfeit">
        Withhold the ${held ? money(held) : 'refundable'} deposit — misleading, scam, or policy-violating. Leave unticked to refund the seller.
      </label>`,
    footer: `
      <button type="button" class="button" data-uk-cancel>Cancel</button>
      <button type="button" class="button button-danger" data-uk-remove>Remove listing</button>`,
  });

  dialog.querySelector('[data-uk-cancel]').addEventListener('click', close);
  dialog.querySelector('[data-uk-remove]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true, 'Removing…');
    const { data, error } = await supabase.rpc('remove_ad_listing', {
      p_product_id: p.id,
      p_forfeit: dialog.querySelector('#ad-td-forfeit').checked,
      p_note: dialog.querySelector('#ad-td-reason').value.trim() || null,
    });
    setBusy(button, false);
    if (error) { toast(error.message, 'error'); return; }
    const back = Number(data?.deposit_returned || 0);
    const kept = Number(data?.deposit_forfeited || 0);
    toast(`Listing removed.${back ? ` ${money(back)} refunded to the seller.` : ''}${kept ? ` ${money(kept)} withheld.` : ''}`);
    close();
    await loadOverview(true);
  });
}

document.querySelector('#new-product')?.addEventListener('click', () => openProductModal(null));

async function loadOwnAdWallet() {
  const [walletRes, settingsRes] = await Promise.all([
    supabase.from('ad_wallets').select('balance,currency').maybeSingle().then((r) => r, () => ({ data: null })),
    supabase.from('site_settings').select('ad_min_wallet_balance').eq('id', 1).maybeSingle().then((r) => r, () => ({ data: null })),
  ]);
  return {
    wallet: walletRes?.data || null,
    minBalance: Number(settingsRes?.data?.ad_min_wallet_balance ?? 100),
  };
}

/**
 * Best-effort peek inside a .zip: pull it apart in the browser and scan the
 * text entries for external URLs plus a "how to access / redeem / visit"
 * instruction. If it looks like the archive is really just a wrapper around an
 * external link, we warn the admin to declare it as an External link instead
 * (which routes it through the ad pipeline). The authoritative check is
 * server-side — this is only a fast hint.
 */
async function inspectArchiveForExternalLinks(file) {
  try {
    const { unzipSync, strFromU8 } = await import('https://esm.sh/fflate@0.8.2');
    const buf = new Uint8Array(await file.arrayBuffer());
    const entries = unzipSync(buf);
    let urlHits = 0;
    let instructionHit = false;
    for (const [name, bytes] of Object.entries(entries)) {
      if (!/\.(txt|md|rtf|html?|nfo|url|webloc|pdf)$/i.test(name)) continue;
      const text = strFromU8(bytes, true).slice(0, 20000).toLowerCase();
      const urls = text.match(/https?:\/\/[^\s"'<>)]+/g) || [];
      urlHits += urls.length;
      if (/\b(visit|go to|open|click|redeem|access|download from|continue at|proceed to)\b/.test(text) && urls.length) instructionHit = true;
    }
    return { suspicious: instructionHit || urlHits >= 3, urlHits };
  } catch {
    return { suspicious: false, urlHits: 0, unavailable: true };
  }
}

function openProductModal(product = null) {
  const gallery = Array.isArray(product?.gallery_urls) ? [...product.gallery_urls] : [];
  // External-link listings are paused for launch (see js/config.js); the editor
  // only offers file delivery and the server rejects is_ad writes.
  const startAsLink = EXTERNAL_LISTINGS_OPEN && !!product?.external_url;

  const { dialog } = openModal({
    id: 'product-modal',
    title: product ? 'Edit product' : 'New product',
    body: `
      <form id="product-form" class="adm-form">
        <input type="hidden" name="id" value="${product?.id || ''}">
        <input type="hidden" name="cover_url" id="p-cover-url" value="${escapeHtml(product?.cover_url || '')}">
        <input type="hidden" name="file_path" id="p-file-path" value="${escapeHtml(product?.file_path || '')}">
        <input type="hidden" name="file_size_bytes" id="p-file-size" value="${product?.file_size_bytes ?? ''}">
        <input type="hidden" name="file_type" id="p-file-type" value="${escapeHtml(product?.file_type || '')}">
        <input type="hidden" name="gallery_urls" id="p-gallery-urls" value='${escapeHtml(JSON.stringify(gallery))}'>
        <input type="hidden" name="delivery_mode" id="p-delivery-mode" value="${startAsLink ? 'link' : 'file'}">

        <label class="adm-field"><span class="label">Title</span>
          <span class="adm-title-wrap">
            <input class="field" name="title" id="p-title" required value="${escapeHtml(product?.title || '')}">
            <span class="adm-title-badge" id="p-format-badge" hidden></span>
          </span>
        </label>

        <div class="adm-modal-grid">
          <label class="adm-field"><span class="label">Category</span>
            <select class="field" name="category" id="p-category">${categoryOptions(product?.category || 'General')}</select></label>
          <label class="adm-field"><span class="label">Licence</span>
            <select class="field" name="license_type">
              <option value="single-seat" ${(!product || product.license_type === 'single-seat') ? 'selected' : ''}>Single seat</option>
              <option value="personal" ${product?.license_type === 'personal' ? 'selected' : ''}>Personal use</option>
              <option value="commercial" ${product?.license_type === 'commercial' ? 'selected' : ''}>Commercial use</option>
              <option value="extended" ${product?.license_type === 'extended' ? 'selected' : ''}>Extended licence</option>
            </select></label>
          <label class="adm-field"><span class="label">Sale price (USD)</span>
            <input class="field font-bold" name="price" type="number" step=".01" min="0" required value="${product?.price ?? ''}"></label>
          <label class="adm-field"><span class="label label--nowrap">Compare-at price <!--<span class="vnd-optional">(optional)</span>--></span>
            <input class="field" name="original_price" type="number" step=".01" min="0" value="${product?.original_price ?? ''}"></label>
        </div>

        <label class="adm-field"><span class="label">Short description <span class="help" style="font-weight:400">(one line on the product card)</span></span>
          <input class="field" name="short_description" maxlength="160" value="${escapeHtml(product?.short_description || '')}"></label>

        <details class="adm-collapse">
          <summary>Full description${product?.description ? ' <span class="adm-collapse__dot" title="has content"></span>' : ''}</summary>
          <div id="p-desc-rte">${buildRte({ id: 'p-description', minHeight: 150 })}</div>
        </details>

        <div class="adm-field">
          <span class="label">Cover image</span>
          ${buildDropzone({ id: 'p-cover-file', accept: 'image/png,image/jpeg,image/webp', label: 'Drop cover image or click', hint: 'PNG, JPG or WebP' })}
        </div>

         <div class="adm-field">
          <span class="label">Additional images <span class="help" style="font-weight:400">(gallery thumbnails)</span></span>
          ${buildDropzone({ id: 'p-gallery-file', accept: 'image/png,image/jpeg,image/webp', label: 'Drop images or click', multiple: true, compact: true })}
          <div id="p-gallery-preview" class="adm-gallery-preview mt-2"></div>
        </div>

        <div class="adm-field">
          <span class="label">What buyers get</span>
          ${EXTERNAL_LISTINGS_OPEN ? `
          <div class="seg" role="tablist">
            <button type="button" class="seg__btn ${startAsLink ? '' : 'is-active'}" data-delivery="file">Uploaded file</button>
            <button type="button" class="seg__btn ${startAsLink ? 'is-active' : ''}" data-delivery="link">External link</button>
          </div>` : ''}
          <div id="p-file-pane" class="${startAsLink ? 'hidden' : ''}" style="margin-top:10px">
            ${buildDropzone({ id: 'p-file', label: 'Drop the product file or click', hint: 'Images, audio, video, PDF, docs, fonts, 3D, ZIP/APK — no executables. Images are auto-compressed to the size limit; ZIP/APK are scanned.' })}
          </div>
          ${EXTERNAL_LISTINGS_OPEN ? `
          <div id="p-link-pane" class="${startAsLink ? '' : 'hidden'}" style="margin-top:10px">
            <input class="field" type="url" id="p-external-url" placeholder="https://…" value="${escapeHtml(product?.external_url || '')}">
            <div class="adm-ad-notice">
              ${icon('megaphone', 15)}
              <div>
                <strong>External-link listings are ad placements.</strong>
                <p>The destination is reviewed. Buyers are shown a "leaving Digistorify" warning before they continue. Sellers fund these from their ad wallet; platform listings are published directly.</p>
              </div>
            </div>
            <div class="adm-wallet-line" id="p-wallet-line" hidden>
              <span>Ad wallet balance: <strong id="p-wallet-balance">—</strong></span>
              <button type="button" class="button !min-h-8 !px-3 text-xs" id="p-wallet-topup">Top up</button>
            </div>
            <label class="adm-check-line" style="margin-top:10px"><input type="checkbox" id="p-ext-consent"> I take responsibility for this destination — no phishing, scams, malware, or misleading content, and it complies with the Acceptable Use Policy.</label>
            <p class="adm-panel-note" style="margin-top:6px">Identity / biometric verification for ad publishers is coming — for now this consent is on record.</p>
          </div>` : ''}
        </div>

       

        <label class="adm-check-line"><input type="checkbox" name="is_published" ${!product || product.is_published ? 'checked' : ''}> Publish to catalog</label>
        <label class="adm-check-line"><input type="checkbox" name="is_featured" ${product?.is_featured ? 'checked' : ''}> Mark as featured</label>
        ${updateFieldsHtml(product)}
        <p id="product-feedback" class="status-line text-xs my-0"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="product-form" class="button button-primary">Save product</button>`,
  });
  dialog.classList.add('uk-modal--form');
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());

  // Rich-text description — same editor as the CMS, stored as markdown.
  wireRte(dialog.querySelector('#p-desc-rte .cms-rte'), valueToHtml(product?.description || ''), {});

  // Format badge pinned to the end of the title input.
  const badge = dialog.querySelector('#p-format-badge');
  const setFormatBadge = (text) => {
    badge.textContent = (text || '').toUpperCase();
    badge.hidden = !text;
    dialog.querySelector('#p-title').classList.toggle('has-badge', !!text);
  };
  setFormatBadge(startAsLink ? 'LINK' : (product?.file_type || extOf(product?.file_path || '')));

  // (Slug is derived from the title at save time — no field in the form.)

  // Cover image — routed through the crop/compress editor first.
  const coverDz = wireDropzone(dialog.querySelector('#p-cover-file').closest('.filedrop'), {
    onFiles: async ([picked]) => {
      const file = await editImage(picked);
      coverDz.setStatus('Uploading…');
      const path = await uploadTo('product-images', 'covers', file, null);
      if (!path) { coverDz.setStatus('Upload failed.', 'error'); return; }
      const { data } = supabase.storage.from('product-images').getPublicUrl(path);
      dialog.querySelector('#p-cover-url').value = data.publicUrl;
      coverDz.setPreview(data.publicUrl);
      coverDz.setStatus(`Uploaded · ${(file.size / 1024).toFixed(0)} KB`, 'ok');
    },
  });
  if (product?.cover_url) coverDz.setPreview(product.cover_url);
  dialog.querySelector('#p-cover-file').closest('.filedrop').querySelector('.filedrop__preview')
    .addEventListener('click', (e) => {
      const url = dialog.querySelector('#p-cover-url').value;
      if (url && e.target.tagName === 'IMG') { e.stopPropagation(); openFileViewer({ src: url, name: 'Cover image' }); }
    });

  // Delivery mode: uploaded file vs external link (= ad placement)
  const modeInput = dialog.querySelector('#p-delivery-mode');
  const adGate = { minBalance: 100, balance: null, hasWallet: false, currency: 'USD' };

  if (EXTERNAL_LISTINGS_OPEN) {
    const filePane = dialog.querySelector('#p-file-pane');
    const linkPane = dialog.querySelector('#p-link-pane');
    const walletLine = dialog.querySelector('#p-wallet-line');
    const renderWalletLine = () => {
      const short = adGate.hasWallet ? `${adGate.currency} ${adGate.balance.toFixed(2)}` : 'no seller wallet';
      const low = adGate.hasWallet && adGate.balance < adGate.minBalance;
      dialog.querySelector('#p-wallet-balance').innerHTML =
        `${short} <span class="help">· min ${adGate.currency} ${adGate.minBalance.toFixed(2)} to publish${low ? ' — <strong style="color:var(--danger)">top up first</strong>' : ''}</span>`;
      dialog.querySelector('#p-wallet-topup').textContent = adGate.hasWallet ? 'Top up' : 'About wallets';
    };
    const refreshWallet = async () => {
      const { wallet, minBalance } = await loadOwnAdWallet();
      adGate.minBalance = minBalance;
      adGate.hasWallet = !!wallet;
      adGate.balance = wallet ? Number(wallet.balance) : null;
      adGate.currency = wallet?.currency || 'USD';
      renderWalletLine();
    };
    const setDeliveryMode = async (mode) => {
      modeInput.value = mode;
      dialog.querySelectorAll('[data-delivery]').forEach((b) => b.classList.toggle('is-active', b.dataset.delivery === mode));
      filePane.classList.toggle('hidden', mode !== 'file');
      linkPane.classList.toggle('hidden', mode !== 'link');
      if (mode === 'link') {
        setFormatBadge('LINK');
        if (walletLine.hidden) { walletLine.hidden = false; await refreshWallet(); }
      } else {
        setFormatBadge(dialog.querySelector('#p-file-type').value || '');
      }
    };
    dialog.querySelectorAll('[data-delivery]').forEach((b) => b.addEventListener('click', () => setDeliveryMode(b.dataset.delivery)));
    dialog.querySelector('#p-wallet-topup').addEventListener('click', () => {
      if (!adGate.hasWallet) {
        toast('You have no seller ad wallet — platform listings publish directly, no funding needed.', 'info');
        return;
      }
      openAdTopupModal({ onClose: refreshWallet });
    });
    if (startAsLink) setDeliveryMode('link');
  }

  // Downloadable file
  let maxFileBytes = 5 * 1024 * 1024;
  supabase.from('site_settings').select('max_product_file_bytes').eq('id', 1).maybeSingle()
    .then(({ data }) => { if (data?.max_product_file_bytes) maxFileBytes = Number(data.max_product_file_bytes); }, () => {});
  const fileDz = wireDropzone(dialog.querySelector('#p-file').closest('.filedrop'), {
    onFiles: async ([picked]) => {
      let file = picked;
      if (file.size > maxFileBytes) {
        const capMb = (maxFileBytes / 1048576).toFixed(0);
        const isImage = /^image\//.test(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
        if (!isImage) {
          fileDz.setStatus(`That file is ${(file.size / 1048576).toFixed(1)} MB — the limit is ${capMb} MB. Compress it or host large media as an external link.`, 'error');
          return;
        }
        fileDz.setStatus(`Compressing image to fit ${capMb} MB…`);
        file = await editImage(picked, maxFileBytes);
        if (!file || file.size > maxFileBytes) {
          fileDz.setStatus(`Could not get this image under ${capMb} MB — start from a smaller source.`, 'error');
          return;
        }
      }
      if (/\.(zip|rar|7z|tar|gz)$/i.test(file.name)) {
        fileDz.setStatus('Inspecting archive…');
        const scan = await inspectArchiveForExternalLinks(file);
        if (scan.suspicious) {
          fileDz.setStatus('This archive looks like it mainly points to an external site. Declare it as an External link instead so it goes through ad review.', 'error');
          return;
        }
      }
      fileDz.setStatus('Uploading…');
      const path = await uploadTo('books', 'files', file, null);
      if (!path) { fileDz.setStatus('Upload failed.', 'error'); return; }
      dialog.querySelector('#p-file-path').value = path;
      dialog.querySelector('#p-file-size').value = file.size || '';
      dialog.querySelector('#p-file-type').value = extOf(file.name) || dialog.querySelector('#p-file-type').value;
      setFormatBadge(dialog.querySelector('#p-file-type').value);
      fileDz.setPreview(`${file.name} · ${(file.size / 1024).toFixed(0)} KB`);

      // Authoritative server-side archive scan — a published zip/apk cannot
      // clear the products trigger without an 'ok' verdict on record.
      if (/^(zip|apk)$/i.test(extOf(file.name) || '')) {
        fileDz.setStatus('Scanning archive…');
        const { data: srv, error: srvErr } = await supabase.functions.invoke('inspect-product-archive', { body: { file_path: path } });
        if (srvErr || srv?.verdict === 'error') {
          dialog.querySelector('#p-file-path').value = '';
          fileDz.setStatus('The archive could not be inspected — try again, or declare it as an external link.', 'error');
          return;
        }
        if (srv?.verdict === 'external_wrapper') {
          dialog.querySelector('#p-file-path').value = '';
          fileDz.setStatus('This archive looks like a wrapper around an external link. Declare it as an External link instead so it goes through ad review.', 'error');
          return;
        }
      }
      fileDz.setStatus('Uploaded.', 'ok');
    },
  });
  if (product?.file_path) fileDz.setPreview(`${extOf(product.file_path) || 'file'} · uploaded`);

  // Gallery
  function renderGalleryPreview() {
    const urls = JSON.parse(dialog.querySelector('#p-gallery-urls').value || '[]');
    const host = dialog.querySelector('#p-gallery-preview');
    host.innerHTML = urls.map((url, i) => `
      <span class="adm-gallery-thumb"><img src="${escapeHtml(url)}" alt="" data-view-gallery="${escapeHtml(url)}" style="cursor:zoom-in"><button type="button" data-remove-gallery="${i}" aria-label="Remove image">${icon('x', 12)}</button></span>`).join('');
    host.querySelectorAll('[data-view-gallery]').forEach((im) => im.addEventListener('click', () => openFileViewer({ src: im.dataset.viewGallery, name: 'Gallery image' })));
    host.querySelectorAll('[data-remove-gallery]').forEach((btn) => btn.addEventListener('click', () => {
      const next = urls.filter((_, i) => String(i) !== btn.dataset.removeGallery);
      dialog.querySelector('#p-gallery-urls').value = JSON.stringify(next);
      renderGalleryPreview();
    }));
    renderIcons();
  }
  renderGalleryPreview();

  const galleryDz = wireDropzone(dialog.querySelector('#p-gallery-file').closest('.filedrop'), {
    onFiles: async (files) => {
      const urls = JSON.parse(dialog.querySelector('#p-gallery-urls').value || '[]');
      let n = 0;
      for (const picked of files) {
        n += 1;
        galleryDz.setStatus(`Editing image ${n} of ${files.length}…`);
        const file = await editImage(picked); // crop/compress each, one at a time
        galleryDz.setStatus(`Uploading ${n} of ${files.length}…`);
        const path = await uploadTo('product-images', 'covers', file, null);
        if (!path) continue;
        const { data } = supabase.storage.from('product-images').getPublicUrl(path);
        urls.push(data.publicUrl);
      }
      dialog.querySelector('#p-gallery-urls').value = JSON.stringify(urls);
      renderGalleryPreview();
      galleryDz.setStatus(`${urls.length} image${urls.length === 1 ? '' : 's'} in gallery.`, 'ok');
    },
  });

  dialog.querySelector('#product-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = dialog.querySelector('button[form="product-form"]');
    const feedback = dialog.querySelector('#product-feedback');
    const fail = (msg) => { feedback.textContent = msg; feedback.className = 'status-line error text-xs my-0'; };
    const id = form.elements.id.value;
    const mode = dialog.querySelector('#p-delivery-mode').value;
    const filePath = dialog.querySelector('#p-file-path').value;
    const externalUrl = dialog.querySelector('#p-external-url')?.value.trim() || '';
    const isAd = mode === 'link';

    if (isAd) {
      if (!/^https?:\/\/.+/i.test(externalUrl)) { fail('Enter the full external URL (https://…).'); return; }
      if (!dialog.querySelector('#p-ext-consent').checked) { fail('Tick the responsibility checkbox to publish an external-link listing.'); return; }
      // Seller wallet gate — the threshold is admin-controlled
      // (site_settings.ad_min_wallet_balance). A pure platform admin has no
      // ad wallet and is not gated.
      if (adGate.hasWallet && adGate.balance < adGate.minBalance) {
        fail(`Ad wallet balance (${adGate.balance.toFixed(2)}) is below the ${adGate.minBalance.toFixed(2)} minimum to publish an external-link listing. Top up first.`);
        return;
      }
    } else if (!filePath) {
      fail('Upload the file buyers will download, or switch to External link.'); return;
    }

    const fileSize = dialog.querySelector('#p-file-size').value;
    const payload = {
      title: form.elements.title.value.trim(),
      // Auto-derived; an existing listing keeps its slug so live URLs don't break.
      slug: product?.slug || slugify(form.elements.title.value),
      category: dialog.querySelector('#p-category').value,
      license_type: form.elements.license_type.value,
      price: Number(form.elements.price.value),
      original_price: form.elements.original_price.value ? Number(form.elements.original_price.value) : null,
      short_description: form.elements.short_description.value.trim() || null,
      description: getRteValue(dialog.querySelector('#p-desc-rte .cms-rte'), 'markdown') || null,
      cover_url: dialog.querySelector('#p-cover-url').value || null,
      gallery_urls: JSON.parse(dialog.querySelector('#p-gallery-urls').value || '[]'),
      file_path: isAd ? null : filePath,
      external_url: isAd ? externalUrl : null,
      is_ad: isAd,
      ad_status: isAd ? 'active' : 'none',
      file_type: isAd ? 'LINK' : (dialog.querySelector('#p-file-type').value.trim() || extOf(filePath) || null),
      file_size_bytes: (!isAd && fileSize) ? Number(fileSize) : null,
      is_published: form.elements.is_published.checked,
      is_featured: form.elements.is_featured.checked,
      currency: 'USD',
    };
    const update = readUpdate(form);
    if (update?.problem) { fail(update.problem); return; }
    if (update && !(await confirmUpdate(id))) return;

    setBusy(button, true, 'Saving…');
    const { error } = id ? await supabase.from('products').update(payload).eq('id', id) : await supabase.from('products').insert(payload);
    const published = !error && update ? await publishUpdate(id, update) : null;
    setBusy(button, false);
    if (error) { fail(error.message); return; }
    if (published?.error) { fail(`The product is saved, but buyers were not told: ${published.error}`); return; }
    dialog.close();
    toast(published ? `Update published. ${published.buyers} ${published.buyers === 1 ? 'buyer' : 'buyers'} notified.` : id ? 'Product updated.' : 'Product created.');
    supabase.functions.invoke('sitemap').catch(() => { });
    await loadOverview(true);
  });
}

/* ==========================================================================
   Categories (A05)
   ========================================================================== */

let categoriesState = { categories: [], products: [] };

function renderCategories(categories, products) {
  categoriesState = { categories, products };
  const host = document.querySelector('#categories-table');
  if (!host) return;
  renderDataTable(host, {
    columns: [
      { key: 'name', label: 'Category', render: (c) => `<strong style="display:block;color:var(--text)">${escapeHtml(c.name)}</strong><span style="font-size:.72rem;color:var(--text-muted)">${escapeHtml(c.description || 'No description')}</span>` },
      { key: 'slug', label: 'Storefront URL', render: (c) => `<span style="font-family:var(--font-mono);font-size:.72rem;color:var(--text-muted)">/${escapeHtml(c.slug)}</span>` },
      { key: 'products', label: 'Products', render: (c) => products.filter((p) => (p.category || 'General').toLowerCase() === c.name.toLowerCase()).length },
      { key: 'is_active', label: 'Visibility', render: (c) => statusBadge(c.is_active ? 'published' : 'unpublished', c.is_active ? 'Visible' : 'Hidden') },
    ],
    rows: categories, page: 1, pageSize: categories.length || 1, total: categories.length,
    rowActions: (c) => rowMenu([
      { label: 'Edit category', icon: 'pencil', act: 'edit', id: c.id },
      { label: c.is_active ? 'Hide from storefront' : 'Show in storefront', icon: c.is_active ? 'eye-off' : 'eye', act: 'toggle', id: c.id, data: { active: c.is_active } },
    ]),
    emptyMessage: 'No categories yet.',
  });
  wireRowMenus(host, {
    edit: (id) => openCategoryModal(categories.find((c) => c.id === id)),
    toggle: async (id, btn) => {
      const { error } = await supabase.from('categories').update({ is_active: btn.dataset.active !== 'true' }).eq('id', id);
      if (error) toast(error.message, 'error'); else { toast('Category visibility updated.'); await loadOverview(true); }
    },
  });
}

document.querySelector('#new-category')?.addEventListener('click', () => openCategoryModal(null));

function openCategoryModal(category = null) {
  const { dialog } = openModal({
    id: 'category-modal',
    title: category ? 'Edit category' : 'New category',
    body: `
      <form id="category-form">
        <label class="adm-field"><span class="label">Name</span><input class="field" id="c-name" name="name" required value="${escapeHtml(category?.name || '')}"></label>
        <label class="adm-field" style="margin-top:14px"><span class="label">Storefront slug</span><input class="field font-mono text-xs" id="c-slug" name="slug" required value="${escapeHtml(category?.slug || '')}"></label>
        <label class="adm-field" style="margin-top:14px"><span class="label">Description</span><textarea class="field" name="description" rows="3">${escapeHtml(category?.description || '')}</textarea></label>
        <div class="adm-modal-grid" style="margin-top:14px">
          <label class="adm-field"><span class="label">Display order</span><input class="field" name="sort_order" type="number" min="0" value="${category?.sort_order ?? 0}"></label>
          <label class="adm-check-line" style="align-items:center"><input type="checkbox" name="is_active" ${category?.is_active !== false ? 'checked' : ''}> Show in storefront</label>
        </div>
        <p id="category-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="category-form" class="button button-primary">Save category</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#c-name').addEventListener('input', (e) => { if (!dialog.querySelector('#category-form').dataset.slugEdited) dialog.querySelector('#c-slug').value = slugify(e.target.value); });
  dialog.querySelector('#c-slug').addEventListener('input', () => { dialog.querySelector('#category-form').dataset.slugEdited = 'true'; });
  dialog.querySelector('#category-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = dialog.querySelector('button[form="category-form"]');
    const feedback = dialog.querySelector('#category-feedback');
    const payload = {
      name: form.elements.name.value.trim(),
      slug: slugify(form.elements.slug.value) || slugify(form.elements.name.value),
      description: form.elements.description.value.trim() || null,
      sort_order: Number(form.elements.sort_order.value || 0),
      is_active: form.elements.is_active.checked,
    };
    if (!payload.slug) { feedback.textContent = 'Enter a category name or slug.'; feedback.className = 'status-line error text-xs my-0'; return; }
    setBusy(button, true, 'Saving…');
    const { error } = category ? await supabase.from('categories').update(payload).eq('id', category.id) : await supabase.from('categories').insert(payload);
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast(category ? 'Category updated.' : 'Category created.');
    await loadOverview(true);
  });
}

/* ==========================================================================
   Promotions (A06)
   ========================================================================== */

function renderPromos(promos) {
  const host = document.querySelector('#promos-table');
  if (!host) return;
  renderDataTable(host, {
    columns: [
      { key: 'code', label: 'Promo code', render: (p) => `<strong style="font-family:var(--font-mono)">${escapeHtml(p.code)}</strong>` },
      { key: 'discount_value', label: 'Discount', render: (p) => p.discount_type === 'percent' ? `${p.discount_value}%` : money(p.discount_value) },
      { key: 'redemption_count', label: 'Redemptions', render: (p) => `${p.redemption_count}${p.max_redemptions ? ` / ${p.max_redemptions}` : ''}` },
      { key: 'is_active', label: 'Status', render: (p) => statusBadge(p.is_active ? 'active' : 'paused', p.is_active ? 'Active' : 'Paused') },
    ],
    rows: promos, page: 1, pageSize: promos.length || 1, total: promos.length,
    rowActions: (p) => rowMenu([
      { label: 'Edit code', icon: 'pencil', act: 'edit', id: p.id },
      { label: p.is_active ? 'Pause code' : 'Activate code', icon: p.is_active ? 'pause' : 'play', act: 'toggle', id: p.id, data: { active: p.is_active } },
      { sep: true },
      { label: 'Delete code', icon: 'trash-2', act: 'del', id: p.id, danger: true },
    ]),
    emptyMessage: 'No promotion codes yet.',
  });
  wireRowMenus(host, {
    edit: (id) => openPromoModal(promos.find((p) => p.id === id)),
    toggle: async (id, btn) => {
      const current = btn.dataset.active === 'true';
      const { error } = await supabase.from('promo_codes').update({ is_active: !current }).eq('id', id);
      if (error) toast(error.message, 'error'); else { toast(`Promo ${current ? 'paused' : 'activated'}.`); await loadOverview(true); }
    },
    del: async (id) => {
      const ok = await confirmDialog({ title: 'Delete this promo code?', body: 'Customers will no longer be able to redeem it.', confirmLabel: 'Delete code' });
      if (!ok) return;
      const { error } = await supabase.from('promo_codes').delete().eq('id', id);
      if (error) toast(error.message, 'error'); else { toast('Promo code deleted.'); await loadOverview(true); }
    },
  });
}

function openPromoModal(promo = null) {
  const editing = !!promo;
  const { dialog } = openModal({
    id: 'promo-modal', title: editing ? `Edit ${promo.code}` : 'New promotion code',
    body: `
      <form id="promo-form">
        <label class="adm-field"><span class="label">Code</span><input class="field font-mono uppercase font-bold" name="code" required placeholder="e.g. SAVE20" value="${escapeHtml(promo?.code || '')}"></label>
        <div class="adm-modal-grid" style="margin-top:14px">
          <label class="adm-field"><span class="label">Discount type</span><select class="field" name="discount_type">
            <option value="percent"${promo?.discount_type === 'percent' ? ' selected' : ''}>Percentage (%)</option>
            <option value="fixed"${promo?.discount_type === 'fixed' ? ' selected' : ''}>Fixed amount ($)</option>
          </select></label>
          <label class="adm-field"><span class="label">Value</span><input class="field" name="discount_value" type="number" step=".01" min="0.01" required value="${promo?.discount_value ?? ''}"></label>
        </div>
        <div class="adm-modal-grid" style="margin-top:14px">
          <label class="adm-field"><span class="label">Max redemptions (optional)</span><input class="field" name="max_redemptions" type="number" min="1" placeholder="Unlimited if empty" value="${promo?.max_redemptions ?? ''}"></label>
          <label class="adm-field"><span class="label">Expires (optional)</span><input class="field" name="ends_at" type="datetime-local" value="${promo?.ends_at ? toLocalDateTimeValue(promo.ends_at) : ''}"></label>
        </div>
        ${editing ? `<label class="adm-check-line" style="margin-top:12px"><input type="checkbox" name="is_active" ${promo.is_active ? 'checked' : ''}> Active</label>` : ''}
        <p id="promo-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="promo-form" class="button button-primary">${editing ? 'Save changes' : 'Create code'}</button>`,
  });
  const endsInput = dialog.querySelector('[name="ends_at"]');
  if (endsInput) enhanceDateTimeInput(endsInput);
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#promo-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = dialog.querySelector('button[form="promo-form"]');
    const feedback = dialog.querySelector('#promo-feedback');
    const payload = {
      code: form.elements.code.value.toUpperCase().trim(),
      discount_type: form.elements.discount_type.value,
      discount_value: Number(form.elements.discount_value.value),
      max_redemptions: form.elements.max_redemptions.value ? parseInt(form.elements.max_redemptions.value, 10) : null,
      ends_at: form.elements.ends_at.value ? new Date(form.elements.ends_at.value).toISOString() : null,
    };
    if (editing) payload.is_active = form.elements.is_active.checked;
    setBusy(button, true, 'Saving…');
    const { error } = editing
      ? await supabase.from('promo_codes').update(payload).eq('id', promo.id)
      : await supabase.from('promo_codes').insert(payload);
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast(editing ? 'Promotion code updated.' : 'Promotion code created.');
    await loadOverview(true);
  });
}

document.querySelector('#new-promo')?.addEventListener('click', () => openPromoModal());

/* --- Pack offers: automatic multi-product discounts (store_offers) --- */

async function loadOffers() {
  const host = document.querySelector('#offers-table');
  if (!host) return;
  const { data, error } = await supabase.from('store_offers').select('*').order('min_items', { ascending: false });
  if (error) {
    host.innerHTML = `<p class="text-sm" style="color:var(--danger);padding:16px">Offers could not be loaded: ${escapeHtml(error.message)}</p>`;
    return;
  }
  const offers = data || [];
  const window_ = (o) => {
    if (new Date(o.starts_at) > new Date()) return `From ${new Date(o.starts_at).toLocaleString()}`;
    if (!o.ends_at) return 'Until turned off';
    return `${new Date(o.ends_at) <= new Date() ? 'Ended' : 'Until'} ${new Date(o.ends_at).toLocaleString()}`;
  };
  renderDataTable(host, {
    columns: [
      { key: 'name', label: 'Offer', render: (o) => `<strong>${escapeHtml(o.name)}</strong>` },
      { key: 'min_items', label: 'Buy at least', render: (o) => `${o.min_items} products` },
      { key: 'percent_off', label: 'Discount', render: (o) => `${Number(o.percent_off)}%` },
      { key: 'include_marketplace', label: 'Applies to', render: (o) => o.include_marketplace ? 'All products' : 'Your own stores' },
      { key: 'ends_at', label: 'Runs', render: (o) => escapeHtml(window_(o)) },
      { key: 'is_active', label: 'On / off', render: (o) => `<button type="button" class="button !min-h-8 !px-3 text-xs" role="switch" aria-checked="${o.is_active}" aria-label="${escapeHtml(o.name)}" data-offer-toggle="${o.id}">${o.is_active ? 'On' : 'Off'}</button>` },
    ],
    rows: offers, page: 1, pageSize: offers.length || 1, total: offers.length,
    rowActions: (o) => rowMenu([
      { label: 'Edit offer', icon: 'pencil', act: 'edit', id: o.id },
      { sep: true },
      { label: 'Delete offer', icon: 'trash-2', act: 'del', id: o.id, danger: true },
    ]),
    emptyMessage: 'No pack offers yet.',
  });
  host.querySelectorAll('[data-offer-toggle]').forEach((btn) => btn.addEventListener('click', async () => {
    const offer = offers.find((o) => o.id === btn.dataset.offerToggle);
    btn.disabled = true;
    const { error: saveError } = await supabase.from('store_offers').update({ is_active: !offer.is_active }).eq('id', offer.id);
    toast(saveError ? saveError.message : `${offer.name} is now ${offer.is_active ? 'off' : 'on'}.`, saveError ? 'error' : undefined);
    await loadOffers();
  }));
  wireRowMenus(host, {
    edit: (id) => openOfferModal(offers.find((o) => o.id === id)),
    del: async (id) => {
      const ok = await confirmDialog({ title: 'Delete this offer?', body: 'Past orders keep their discount. To pause it instead, turn it off.', confirmLabel: 'Delete offer' });
      if (!ok) return;
      const { error: delError } = await supabase.from('store_offers').delete().eq('id', id);
      if (delError) toast(delError.message, 'error'); else { toast('Offer deleted.'); await loadOffers(); }
    },
  });
  renderIcons();
}

function openOfferModal(offer = null) {
  const { dialog } = openModal({
    id: 'offer-modal', title: offer ? `Edit ${offer.name}` : 'New pack offer',
    body: `
      <form id="offer-form">
        <label class="adm-field"><span class="label">Name shoppers see</span><input class="field" name="name" required minlength="2" maxlength="60" placeholder="e.g. Festive Pack" value="${escapeHtml(offer?.name || '')}"></label>
        <div class="adm-modal-grid" style="margin-top:14px">
          <label class="adm-field"><span class="label">Different products needed</span><input class="field" name="min_items" type="number" min="2" max="20" step="1" required value="${offer?.min_items ?? 10}"></label>
          <label class="adm-field"><span class="label">Discount (%)</span><input class="field" name="percent_off" type="number" min="1" max="90" step="0.01" required value="${offer ? Number(offer.percent_off) : 25}"></label>
        </div>
        <label class="adm-field" style="margin-top:14px"><span class="label">Ends (optional)</span><input class="field" name="ends_at" type="datetime-local" value="${offer?.ends_at ? toLocalDateTimeValue(offer.ends_at) : ''}"></label>
        <label class="adm-check-line" style="margin-top:12px"><input type="checkbox" name="include_marketplace" ${offer?.include_marketplace ? 'checked' : ''}> Include other sellers' products (they are still paid on the full price, so you cover the discount)</label>
        <label class="adm-check-line" style="margin-top:12px"><input type="checkbox" name="is_active" ${offer?.is_active ? 'checked' : ''}> Turned on</label>
        <p id="offer-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="offer-form" class="button button-primary">${offer ? 'Save changes' : 'Create offer'}</button>`,
  });
  enhanceDateTimeInput(dialog.querySelector('[name="ends_at"]'));
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#offer-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const { elements } = event.currentTarget;
    const button = dialog.querySelector('button[form="offer-form"]');
    const payload = {
      name: elements.name.value.trim(),
      min_items: parseInt(elements.min_items.value, 10),
      percent_off: Number(elements.percent_off.value),
      ends_at: elements.ends_at.value ? new Date(elements.ends_at.value).toISOString() : null,
      include_marketplace: elements.include_marketplace.checked,
      is_active: elements.is_active.checked,
    };
    setBusy(button, true, 'Saving…');
    const { error } = offer
      ? await supabase.from('store_offers').update(payload).eq('id', offer.id)
      : await supabase.from('store_offers').insert(payload);
    setBusy(button, false);
    if (error) {
      const feedback = dialog.querySelector('#offer-feedback');
      feedback.textContent = error.message;
      feedback.className = 'status-line error text-xs my-0';
      return;
    }
    dialog.close();
    toast(offer ? 'Offer updated.' : 'Offer created.');
    await loadOffers();
  });
}

document.querySelector('#new-offer')?.addEventListener('click', () => openOfferModal());

/* ==========================================================================
   Stores — approved/suspended vendor management (separate from the pending-
   application Moderation Queue, which keeps owning pending/rejected).
   ========================================================================== */

let storesState = { page: 1, pageSize: 10, vendors: [], house: new Map() };

function paintStores() {
  const host = document.querySelector('#stores-table');
  if (!host) return;
  const start = (storesState.page - 1) * storesState.pageSize;
  const rows = storesState.vendors;
  const pageRows = rows.slice(start, start + storesState.pageSize);
  const ownerAdminMap = new Map(governanceProfiles.map((p) => [p.id, p.role]));

  renderDataTable(host, {
    columns: [
      { key: 'display_name', label: 'Store', render: (v) => `<strong style="display:block;color:var(--text)">${escapeHtml(v.display_name)}</strong>${storesState.house.has(v.id) ? '<span style="font-size:.68rem;color:var(--text-muted)">House store · only admins see this</span>' : ''}` },
      { key: 'status', label: 'Status', render: (v) => statusBadge(v.status) },
      { key: 'applied_at', label: 'Applied', render: (v) => shortDate(v.applied_at) },
      { key: 'approved_at', label: 'Approved', render: (v) => shortDate(v.approved_at) },
    ],
    rows: pageRows, page: storesState.page, pageSize: storesState.pageSize, total: rows.length,
    onPage: (p) => { storesState.page = p; paintStores(); },
    rowActions: (v) => {
      if (v.status === 'pending' || v.status === 'rejected') return `<span style="font-size:.72rem;color:var(--text-soft)">See Moderation queue</span>`;
      const ownerIsAdmin = ownerAdminMap.get(v.user_id) === 'admin';
      const canManage = hasPerm('manage_users') && !(ownerIsAdmin && !hasPerm('manage_admins'));
      const items = [];
      if (v.slug) items.push({ label: 'View storefront', icon: 'external-link', act: 'view', id: v.id });
      items.push({ label: 'Store details', icon: 'info', act: 'details', id: v.id });
      if (canManage) {
        items.push({ label: 'Adjust commission', icon: 'percent', act: 'commission', id: v.id });
        items.push({ label: 'Message seller', icon: 'mail', act: 'message', id: v.id });
        if (hasPerm('manage_admins') && v.status === 'approved') {
          items.push(storesState.house.has(v.id)
            ? { label: 'Unmark house store', icon: 'home', act: 'unhouse', id: v.id }
            : { label: 'Mark as house store', icon: 'home', act: 'house', id: v.id });
        }
        items.push({ sep: true });
        items.push(v.status === 'approved'
          ? { label: 'Suspend store', icon: 'ban', act: 'suspend', id: v.id, danger: true }
          : { label: 'Reinstate store', icon: 'check', act: 'reinstate', id: v.id });
      }
      return items.length ? rowMenu(items) : '';
    },
    emptyMessage: 'No stores yet.',
  });

  const findStore = (id) => storesState.vendors.find((v) => v.id === id);
  wireRowMenus(host, {
    view: (id) => { const v = findStore(id); if (v?.slug) window.open(`./store?vendor=${encodeURIComponent(v.slug)}`, '_blank', 'noopener'); },
    details: (id) => openStoreDetailsModal(findStore(id)),
    commission: (id) => openStoreCommissionModal(findStore(id)),
    message: (id) => openStoreMessageModal(findStore(id)),
    suspend: (id) => openStoreStatusModal(findStore(id), 'suspended'),
    reinstate: (id) => openStoreStatusModal(findStore(id), 'approved'),
    house: (id) => setHouseStore(findStore(id), true),
    unhouse: (id) => setHouseStore(findStore(id), false),
  });
}

/**
 * House stores are vendor accounts the operator owns; only they can receive
 * studio-made products via "Assign to store". The flag lives in the admin-only
 * house_stores table, so it never shows on the public storefront.
 */
async function setHouseStore(vendor, isHouse) {
  if (!vendor) return;
  const ok = await confirmDialog({
    title: isHouse ? `Mark “${vendor.display_name}” as a house store?` : `Unmark “${vendor.display_name}”?`,
    body: isHouse
      ? 'Use this only for storefronts you own. Admins can then assign first-party products to it. Buyers never see this flag; sales are booked to the store like any other seller.'
      : 'It becomes an ordinary seller store again. Move its products back to first-party or another house store first.',
    confirmLabel: isHouse ? 'Mark as house store' : 'Unmark',
  });
  if (!ok) return;
  const { error } = await supabase.rpc('admin_set_house_store', { p_vendor_id: vendor.id, p_is_house: isHouse });
  if (error) { toast(error.message, 'error'); return; }
  toast(isHouse ? 'Marked as a house store.' : 'House store flag removed.');
  await loadPlatformAnalytics();
}

/** Move a product between first-party and the operator's house stores. */
function openAssignStoreModal(p) {
  if (!p) return;
  const houses = storesState.vendors.filter((v) => storesState.house.has(v.id) && v.status === 'approved');
  const options = [
    `<option value=""${p.vendor_id ? '' : ' selected'}>Digistorify Official (first-party)</option>`,
    ...houses.map((v) => `<option value="${escapeHtml(v.id)}"${v.id === p.vendor_id ? ' selected' : ''}>${escapeHtml(v.display_name)}</option>`),
  ].join('');
  const { dialog } = openModal({
    id: 'assign-store-modal',
    title: `Assign “${p.title}”`,
    body: `
      <form id="assign-store-form">
        <p style="font-size:.84rem;color:var(--text-muted)">Choose which storefront sells this product. Sales from the next paid order on are credited to that store; past orders are unaffected.</p>
        ${houses.length ? '' : '<p style="font-size:.84rem;color:var(--text-muted);margin-top:10px">No house stores yet. Create a seller account you own, approve its store, then use <strong>Stores → Mark as house store</strong>.</p>'}
        <label class="adm-field" style="margin-top:14px"><span class="label">Storefront</span><select class="field" name="vendor">${options}</select></label>
        <p id="assign-store-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="assign-store-form" class="button button-primary">Assign</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#assign-store-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = dialog.querySelector('button[form="assign-store-form"]');
    const feedback = dialog.querySelector('#assign-store-feedback');
    const vendorId = event.currentTarget.elements.vendor.value || null;
    setBusy(button, true, 'Assigning…');
    const { error } = await supabase.rpc('admin_assign_product', { p_product_id: p.id, p_vendor_id: vendorId });
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast('Product assigned.');
    await loadOverview(true);
  });
}

function openStoreDetailsModal(vendor) {
  if (!vendor) return;
  const rows = [
    ['Status', vendor.status],
    ['Slug', vendor.slug || '—'],
    ['Country', vendor.country || '—'],
    ['Payout currency', vendor.payout_currency || 'USD'],
    ['Commission', vendor.commission_rate != null ? `${vendor.commission_rate}%` : '—'],
    ['Lifetime sales', vendor.total_sales_count ?? 0],
    ['Applied', shortDate(vendor.applied_at)],
    ['Approved', shortDate(vendor.approved_at)],
  ];
  const { dialog } = openModal({
    id: 'store-details-modal',
    title: vendor.display_name,
    body: `
      <dl class="adm-def-list" style="display:grid;grid-template-columns:auto 1fr;gap:6px 16px;font-size:.84rem">
        ${rows.map(([k, v]) => `<dt style="color:var(--text-muted)">${escapeHtml(k)}</dt><dd style="margin:0">${escapeHtml(String(v))}</dd>`).join('')}
      </dl>
      ${vendor.bio ? `<p style="margin-top:14px;padding:12px 14px;border-radius:var(--radius-md);background:var(--surface-sunken);border:1px solid var(--border);font-size:.82rem;line-height:1.6">${escapeHtml(vendor.bio)}</p>` : ''}`,
    footer: `${vendor.slug ? `<a class="button" href="./store?vendor=${encodeURIComponent(vendor.slug)}" target="_blank" rel="noopener">Open storefront</a>` : ''}<button type="button" class="button button-primary" data-uk-cancel>Close</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
}

function openStoreCommissionModal(vendor) {
  if (!vendor) return;
  const { dialog } = openModal({
    id: 'store-commission-modal',
    title: `Commission — ${vendor.display_name}`,
    body: `
      <form id="store-commission-form">
        <p style="font-size:.84rem;color:var(--text-muted)">The platform keeps this percentage of every sale. It applies to new orders from now on; settled earnings are unaffected.</p>
        <label class="adm-field" style="margin-top:14px"><span class="label">Commission rate (%)</span><input class="field" name="rate" type="number" step=".01" min="0" max="100" required value="${vendor.commission_rate ?? ''}"></label>
        <p id="store-commission-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="store-commission-form" class="button button-primary">Save rate</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#store-commission-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = dialog.querySelector('button[form="store-commission-form"]');
    const feedback = dialog.querySelector('#store-commission-feedback');
    const rate = Number(event.currentTarget.elements.rate.value);
    if (!(rate >= 0 && rate <= 100)) { feedback.textContent = 'Enter a rate between 0 and 100.'; feedback.className = 'status-line error text-xs my-0'; return; }
    setBusy(button, true, 'Saving…');
    const { error } = await supabase.from('vendors').update({ commission_rate: rate }).eq('id', vendor.id);
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast('Commission rate updated.');
    await loadOverview(true);
  });
}

function openStoreMessageModal(vendor) {
  if (!vendor) return;
  const { dialog } = openModal({
    id: 'store-message-modal',
    title: `Message ${vendor.display_name}`,
    body: `
      <form id="store-message-form">
        <p style="font-size:.84rem;color:var(--text-muted)">Sends an in-app notification to the store owner.</p>
        <label class="adm-field" style="margin-top:14px"><span class="label">Subject</span><input class="field" name="title" required maxlength="120"></label>
        <label class="adm-field" style="margin-top:14px"><span class="label">Message</span><textarea class="field" name="body" rows="4" required maxlength="2000"></textarea></label>
        <p id="store-message-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="store-message-form" class="button button-primary">Send</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#store-message-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = dialog.querySelector('button[form="store-message-form"]');
    const feedback = dialog.querySelector('#store-message-feedback');
    setBusy(button, true, 'Sending…');
    const { error } = await supabase.rpc('admin_send_notification', {
      p_title: form.elements.title.value.trim(),
      p_body: form.elements.body.value.trim(),
      p_audience: 'specific_user',
      p_target_user_id: vendor.user_id,
    });
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast('Message sent to the seller.');
  });
}

function openStoreStatusModal(vendor, targetStatus) {
  const suspending = targetStatus === 'suspended';
  const { dialog } = openModal({
    id: 'store-status-modal',
    title: `${suspending ? 'Suspend' : 'Reinstate'} ${vendor.display_name}?`,
    danger: suspending,
    body: `
      <form id="store-status-form">
        <p style="font-size:.84rem;color:var(--text-muted)">${suspending
        ? 'Their products are unpublished and active ad campaigns are paused immediately. The owner keeps their personal account.'
        : 'The store becomes visible and sellable again immediately.'}</p>
        <label class="adm-field" style="margin-top:14px"><span class="label">Reason ${suspending ? '(recorded, shown to the seller)' : '(optional)'}</span><textarea class="field" name="reason" rows="3"></textarea></label>
        <p id="store-status-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="store-status-form" class="button ${suspending ? 'button-danger' : 'button-primary'}">${suspending ? 'Suspend store' : 'Reinstate store'}</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#store-status-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = dialog.querySelector('button[form="store-status-form"]');
    const feedback = dialog.querySelector('#store-status-feedback');
    const reason = event.currentTarget.elements.reason.value.trim() || null;
    setBusy(button, true, 'Saving…');
    const { error } = await supabase.rpc('admin_set_vendor_status', { p_vendor_id: vendor.id, p_status: targetStatus, p_reason: reason });
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast(`Store ${suspending ? 'suspended' : 'reinstated'}.`);
    await loadOverview(true);
  });
}

/* ==========================================================================
   Admins & tiers — super_admin-gated management screen.
   ========================================================================== */

function paintAdmins() {
  const gate = document.querySelector('#admins-gate');
  const content = document.querySelector('#admins-content');
  if (!gate || !content) return;

  if (!hasPerm('manage_admins')) {
    gate.innerHTML = emptyState({
      icon: 'lock', title: 'Super_admin access required',
      body: `Your tier (${myTier() || 'none'}) can view admin screens but cannot manage other admins. Ask a super_admin to change tiers or revoke access.`,
    });
    gate.classList.remove('hidden');
    content.classList.add('hidden');
    renderIcons();
    return;
  }
  gate.innerHTML = '';
  gate.classList.add('hidden');
  content.classList.remove('hidden');

  const admins = governanceProfiles.filter((p) => p.role === 'admin');
  const host = document.querySelector('#admins-table');
  renderDataTable(host, {
    columns: [
      { key: 'full_name', label: 'Admin', render: (a) => `<strong style="display:block;color:var(--text)">${escapeHtml(a.full_name || 'Unnamed')}</strong>` },
      { key: 'admin_tier', label: 'Tier', render: (a) => statusBadge(a.admin_tier || 'admin') },
      { key: 'account_status', label: 'Account', render: (a) => statusBadge(a.account_status || 'active') },
      { key: 'created_at', label: 'Joined', render: (a) => shortDate(a.created_at) },
    ],
    rows: admins, page: 1, pageSize: admins.length || 1, total: admins.length,
    rowActions: (a) => rowMenu([
      { label: 'Change tier', icon: 'sliders-horizontal', act: 'tier', id: a.id },
      { sep: true },
      { label: 'Revoke admin access', icon: 'shield-off', act: 'revoke', id: a.id, danger: true },
    ]),
    emptyMessage: 'No admins on record.',
  });

  wireRowMenus(host, {
    tier: (id) => { const admin = admins.find((a) => a.id === id); if (admin) openTierModal(admin, { promote: false }); },
    revoke: async (id) => {
      const admin = admins.find((a) => a.id === id);
      const ok = await confirmDialog({
        title: `Revoke admin access for ${admin?.full_name || 'this user'}?`,
        body: 'They immediately drop to a regular customer account. This is refused if they are the last remaining super_admin.',
        confirmLabel: 'Revoke admin access',
      });
      if (!ok) return;
      const { error } = await supabase.rpc('admin_revoke_admin', { p_user_id: id });
      if (error) { toast(error.message, 'error'); return; }
      toast('Admin access revoked.');
      governanceProfiles = [];
      await loadOverview(true);
      paintAdmins();
    },
  });
}

function openTierModal(user, { promote = false } = {}) {
  const { dialog } = openModal({
    id: 'tier-modal',
    title: promote ? `Promote ${user.full_name || user.email} to admin` : `Change tier for ${user.full_name || ''}`,
    body: `
      <form id="tier-form">
        <label class="adm-field"><span class="label">Admin tier</span>
          <select class="field" name="tier">
            <option value="support">Support — notifications only</option>
            <option value="moderator">Moderator — moderation + notifications</option>
            <option value="admin">Admin — users, moderation, notifications, settings</option>
            <option value="super_admin" ${user.admin_tier === 'super_admin' ? 'selected' : ''}>Super admin — everything, incl. managing other admins</option>
          </select>
        </label>
        <p id="tier-feedback" class="status-line text-xs my-0" style="margin-top:10px"></p>
      </form>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="submit" form="tier-form" class="button button-primary">${promote ? 'Promote' : 'Save tier'}</button>`,
  });
  if (user.admin_tier) dialog.querySelector('select[name="tier"]').value = user.admin_tier;
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('#tier-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = dialog.querySelector('button[form="tier-form"]');
    const feedback = dialog.querySelector('#tier-feedback');
    const tier = event.currentTarget.elements.tier.value;
    setBusy(button, true, 'Saving…');
    const { error } = await supabase.rpc('admin_update_admin_tier', { p_user_id: user.id, p_tier: tier });
    setBusy(button, false);
    if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
    dialog.close();
    toast(promote ? 'User promoted to admin.' : 'Admin tier updated.');
    governanceProfiles = [];
    await loadOverview(true);
    paintAdmins();
  });
}

/* ==========================================================================
   Notifications — compose + send, history below.
   ========================================================================== */

let notifHistory = [];
let notifLoaded = false;

async function loadNotifications(force = false) {
  const gate = document.querySelector('#notif-permission-gate');
  const compose = document.querySelector('#notif-compose-panel');
  const history = document.querySelector('#notif-history-panel');
  if (!gate) return;

  if (!hasPerm('send_notifications')) {
    gate.innerHTML = emptyState({ icon: 'lock', title: 'Permission required', body: 'Your admin tier cannot send notifications.' });
    gate.classList.remove('hidden');
    compose.classList.add('hidden');
    history.classList.add('hidden');
    renderIcons();
    return;
  }
  gate.innerHTML = '';
  gate.classList.add('hidden');
  compose.classList.remove('hidden');
  history.classList.remove('hidden');

  if (notifLoaded && !force) { paintNotifHistory(); return; }
  const { data, error } = await supabase.from('notifications')
    .select('id,title,body,audience,target_user_id,created_by,created_at')
    .order('created_at', { ascending: false }).limit(200);
  if (error) {
    document.querySelector('#notif-history-table').innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load history', body: error.message });
    return;
  }
  notifLoaded = true;
  notifHistory = data || [];
  paintNotifHistory();
}

function paintNotifHistory() {
  const host = document.querySelector('#notif-history-table');
  if (!host) return;
  const nameFor = (id) => governanceProfiles.find((p) => p.id === id)?.full_name || (id ? id.slice(0, 8) : 'system');
  renderDataTable(host, {
    columns: [
      { key: 'title', label: 'Title', render: (n) => `<strong style="display:block;color:var(--text)">${escapeHtml(n.title)}</strong><span style="font-size:.7rem;color:var(--text-soft)">${escapeHtml((n.body || '').slice(0, 80))}${(n.body || '').length > 80 ? '…' : ''}</span>` },
      { key: 'audience', label: 'Audience', render: (n) => statusBadge('neutral', n.audience === 'specific_user' ? 'Specific user' : n.audience[0].toUpperCase() + n.audience.slice(1)) },
      { key: 'created_by', label: 'Sent by', render: (n) => escapeHtml(nameFor(n.created_by)) },
      { key: 'created_at', label: 'Sent', render: (n) => dateTime(n.created_at) },
    ],
    rows: notifHistory, page: 1, pageSize: notifHistory.length || 1, total: notifHistory.length,
    emptyMessage: 'No notifications sent yet.',
  });
}

document.querySelector('#notif-audience')?.addEventListener('change', (event) => {
  document.querySelector('#notif-target-wrap').style.display = event.target.value === 'specific_user' ? '' : 'none';
});

document.querySelector('#notif-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const feedback = document.querySelector('#notif-feedback');
  const audience = form.elements.audience.value;
  let targetUserId = null;
  if (audience === 'specific_user') {
    const email = form.elements.target_email.value.trim().toLowerCase();
    const match = customersState.users.find((u) => (u.email || '').toLowerCase() === email);
    if (!match) { feedback.textContent = 'No user found with that email among loaded customers.'; feedback.className = 'status-line error text-xs my-0'; return; }
    targetUserId = match.id;
  }
  setBusy(button, true, 'Sending…');
  const { error } = await supabase.rpc('admin_send_notification', {
    p_title: form.elements.title.value.trim(), p_body: form.elements.body.value.trim(),
    p_audience: audience, p_target_user_id: targetUserId,
  });
  setBusy(button, false);
  if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
  feedback.textContent = '';
  form.reset();
  document.querySelector('#notif-target-wrap').style.display = 'none';
  toast('Notification sent.');
  await loadNotifications(true);
});

/* ==========================================================================
   Tickets (A09)
   ========================================================================== */

let ticketsState = { tickets: [] };

function renderTickets(tickets) {
  ticketsState.tickets = tickets;
  paintTickets();
}

function paintTickets() {
  const host = document.querySelector('#tickets-table');
  if (!host) return;
  const filterVal = document.querySelector('#ticket-status-filter')?.value || '';
  const rows = filterVal ? ticketsState.tickets.filter((t) => t.status === filterVal) : ticketsState.tickets;
  renderDataTable(host, {
    columns: [
      { key: 'name', label: 'Sender', render: (t) => `<strong style="display:block">${escapeHtml(t.name || 'User')}</strong><span style="font-size:.7rem;color:var(--text-soft)">${escapeHtml(t.email)}</span>` },
      { key: 'subject', label: 'Subject', render: (t) => `<span style="display:block;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(t.subject)}</span>` },
      { key: 'status', label: 'Status', render: (t) => statusBadge(t.status) },
      { key: 'created_at', label: 'Date', render: (t) => shortDate(t.created_at) },
    ],
    rows, page: 1, pageSize: rows.length || 1, total: rows.length,
    rowActions: (t) => `<button class="button !min-h-8 !px-3 text-xs" type="button" data-open-ticket="${t.id}">Open</button>`,
    emptyMessage: 'No tickets in this filter.',
  });
  host.querySelectorAll('[data-open-ticket]').forEach((btn) => btn.addEventListener('click', () => {
    const ticket = ticketsState.tickets.find((t) => t.id === btn.dataset.openTicket);
    if (ticket) openTicketModal(ticket);
  }));
}

document.querySelector('#ticket-status-filter')?.addEventListener('change', paintTickets);

function openTicketModal(ticket) {
  const { dialog } = openModal({
    id: 'ticket-modal',
    title: ticket.subject,
    body: `
      <div style="font-size:.78rem;color:var(--text-muted);display:flex;flex-direction:column;gap:2px">
        <span>${escapeHtml(ticket.name || 'User')} &lt;${escapeHtml(ticket.email)}&gt;</span>
        <span>${escapeHtml(ticket.category || 'Other')} · ${dateTime(ticket.created_at)} ${ticket.order_ref ? `· Order ${escapeHtml(ticket.order_ref)}` : ''}</span>
      </div>
      <p style="margin-top:12px;padding:12px 14px;border-radius:var(--radius-md);background:var(--surface-sunken);border:1px solid var(--border);font-size:.84rem;line-height:1.6;white-space:pre-wrap">${escapeHtml(ticket.message || '')}</p>`,
    footer: `
      <button type="button" class="button" data-uk-cancel>Close</button>
      ${ticket.status !== 'pending' ? `<button type="button" class="button" data-status="pending">Mark pending</button>` : ''}
      ${ticket.status !== 'closed' ? `<button type="button" class="button button-primary" data-status="closed">Resolve</button>` : `<button type="button" class="button button-primary" data-status="open">Reopen</button>`}`,
  });
  dialog.classList.add('uk-modal--wide');
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelectorAll('[data-status]').forEach((btn) => btn.addEventListener('click', async () => {
    setBusy(btn, true, 'Updating…');
    const { error } = await supabase.from('tickets').update({ status: btn.dataset.status }).eq('id', ticket.id);
    setBusy(btn, false);
    if (error) { toast(error.message, 'error'); return; }
    toast('Ticket updated.');
    dialog.close();
    await loadOverview(true);
  }));
}

/* ==========================================================================
   Moderation queue (A08) — vendors / campaigns / topups / payouts tabs
   ========================================================================== */

const modEmpty = (message) => emptyState({ icon: 'inbox', title: 'Nothing to review', body: message });

/** The queue the badge counts, from its two sources: everything but reviews, and reviews. */
const modPending = { queue: 0, reviews: 0 };
function paintModBadge() {
  const total = modPending.queue + modPending.reviews;
  const badge = document.querySelector('#mod-badge');
  if (badge) { badge.textContent = total; badge.classList.toggle('hidden', total === 0); }
  document.querySelector('#mod-count-reviews').textContent = modPending.reviews || '';
}

const REVIEW_LIST_EMPTY = {
  pending: 'No reviews waiting. New ones from buyers appear here before anyone else sees them.',
  approved: 'No approved reviews yet.',
  rejected: 'No rejected reviews.',
};

async function loadReviewQueue({ more = false } = {}) {
  const host = document.querySelector('#mod-reviews');
  const status = document.querySelector('#mod-review-status').value;
  const shown = more ? host.querySelectorAll('[data-review-row]').length : 0;
  const { data, error } = await supabase.rpc('review_moderation_queue', { p_status: status, p_offset: shown, p_limit: 20 });
  if (error) {
    host.innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load reviews', body: error.message });
    return;
  }
  modPending.reviews = data.pending;
  paintModBadge();

  const rows = data.reviews.map((r) => `
    <div class="adm-mod-row" data-review-row>
      <div class="adm-mod-row__meta">
        <strong>${escapeHtml(r.title || `${r.rating}-star review`)}</strong>
        <span>${r.rating} of 5 stars · ${escapeHtml(r.reviewer_name)} · ${shortDate(r.created_at)} · <a href="./product/${encodeURIComponent(r.product_slug)}" target="_blank" rel="noopener">${escapeHtml(r.product_title)}</a></span>
        ${r.body ? `<p class="adm-mod-row__note adm-review-body">${escapeHtml(r.body)}</p>` : ''}
      </div>
      <div class="adm-mod-row__actions">
        ${r.status !== 'approved' ? `<button class="button button-primary !min-h-8 !px-3 text-xs" data-approve-review="${r.id}">Approve</button>` : ''}
        ${r.status !== 'rejected' ? `<button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-review="${r.id}">${r.status === 'approved' ? 'Take down' : 'Reject'}</button>` : ''}
      </div>
    </div>`).join('');

  if (more) {
    host.querySelector('[data-more-reviews]')?.remove();
    host.insertAdjacentHTML('beforeend', rows);
  } else {
    host.innerHTML = rows || modEmpty(REVIEW_LIST_EMPTY[status]);
  }
  const left = data.total - shown - data.reviews.length;
  if (left > 0) host.insertAdjacentHTML('beforeend', `<button type="button" class="button mt-4" data-more-reviews>Show more (${left})</button>`);
  renderIcons();
}

document.querySelector('#mod-review-status').addEventListener('change', () => loadReviewQueue());
document.querySelector('#mod-reviews').addEventListener('click', async (event) => {
  if (event.target.closest('[data-more-reviews]')) { event.target.disabled = true; loadReviewQueue({ more: true }); return; }
  const button = event.target.closest('[data-approve-review],[data-reject-review]');
  if (!button) return;
  const approve = Boolean(button.dataset.approveReview);
  button.disabled = true;
  const { error } = await supabase.rpc('moderate_review', {
    p_review_id: button.dataset.approveReview || button.dataset.rejectReview, p_approve: approve,
  });
  if (error) { toast(error.message, 'error'); button.disabled = false; return; }
  toast(approve ? 'Review approved. It is live on the product page.' : 'Review rejected. It is not shown to anyone.');
  await loadReviewQueue();
});

async function loadModeration() {
  loadReviewQueue();
  const { data, error } = await supabase.rpc('moderation_queue');
  if (error) {
    ['mod-vendors', 'mod-affiliates', 'mod-campaigns', 'mod-ad-listings', 'mod-payout-accounts', 'mod-topups', 'mod-payouts'].forEach((id) => {
      document.querySelector(`#${id}`).innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load queue', body: error.message });
    });
    return;
  }

  const counts = {
    vendors: data.vendors?.length || 0, affiliates: data.affiliates?.length || 0,
    campaigns: data.campaigns?.length || 0,
    ad_listings: data.ad_listings?.length || 0,
    payout_accounts: data.payout_accounts?.length || 0,
    topups: data.topups?.length || 0, payouts: data.payouts?.length || 0,
  };
  const pendingTotal = counts.vendors + counts.affiliates + counts.campaigns + counts.ad_listings
    + counts.payout_accounts + counts.topups + counts.payouts;
  modPending.queue = pendingTotal;
  paintModBadge();
  Object.entries(counts).forEach(([key, n]) => {
    const el = document.querySelector(`#mod-count-${key}`);
    if (el) el.textContent = n || '';
  });

  document.querySelector('#mod-vendors').innerHTML = data.vendors?.length
    ? data.vendors.map((v) => `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta">
            <strong>${escapeHtml(v.display_name)}</strong>
            <span>${escapeHtml(v.country)} · ${escapeHtml(v.payout_currency)} · applied ${shortDate(v.applied_at)} · ${v.commission_rate}% commission</span>
            ${v.bio ? `<p class="adm-mod-row__note">${escapeHtml(v.bio)}</p>` : ''}
          </div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-approve-vendor="${v.id}">Approve</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-vendor="${v.id}">Reject</button>
          </div>
        </div>`).join('')
    : modEmpty('No seller applications waiting.');

  document.querySelector('#mod-affiliates').innerHTML = data.affiliates?.length
    ? data.affiliates.map((a) => `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta">
            <strong>${escapeHtml(a.applicant_name || a.code)}</strong>
            <span>${escapeHtml(a.applicant_email || '')} · code ${escapeHtml(a.code)} · ${escapeHtml(a.payout_method)} / ${escapeHtml(a.payout_currency)} · applied ${shortDate(a.created_at)}</span>
            ${a.website ? `<p class="adm-mod-row__note">→ <a href="${escapeHtml(a.website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.website)}</a></p>` : ''}
            ${a.promo_methods ? `<p class="adm-mod-row__note">${escapeHtml(a.promo_methods)}</p>` : ''}
          </div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-approve-affiliate="${a.id}">Approve</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-affiliate="${a.id}">Reject</button>
          </div>
        </div>`).join('')
    : modEmpty('No affiliate applications waiting.');

  document.querySelector('#mod-campaigns').innerHTML = data.campaigns?.length
    ? data.campaigns.map((c) => `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta">
            <strong>${escapeHtml(c.name)}</strong>
            <span>${escapeHtml(c.vendor_name)} · ${escapeHtml(c.product_title || 'product removed')} · ${escapeHtml(c.placement)} · budget ${money(c.budget, c.currency)}</span>
            <p class="adm-mod-row__note">${money(c.cpm_rate, c.currency)}/1k views · ${money(c.cpc_rate, c.currency)}/click · ${c.cpa_percent}%/sale · wallet ${money(c.wallet_balance || 0, c.currency)}
            ${Number(c.wallet_balance || 0) <= 0 ? ' — ' + statusBadge('pending', 'Wallet empty') : ''}</p>
          </div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-approve-campaign="${c.id}">Approve</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-campaign="${c.id}">Reject</button>
          </div>
        </div>`).join('')
    : modEmpty('No campaigns waiting for review.');

  document.querySelector('#mod-ad-listings').innerHTML = data.ad_listings?.length
    ? data.ad_listings.map((a) => `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta">
            <strong>${escapeHtml(a.title)}</strong>
            <span>${escapeHtml(a.vendor_name)} · ${money(a.price, a.currency)} · submitted ${shortDate(a.created_at)}</span>
            <p class="adm-mod-row__note">→ <a href="${escapeHtml(a.external_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.external_url)}</a></p>
            <p class="adm-mod-row__note">Deposit on approval ${money(a.deposit || 0, a.currency)} · wallet ${money(a.wallet_balance || 0, a.currency)}${Number(a.wallet_balance || 0) < Number(a.deposit || 0) ? ' — ' + statusBadge('pending', 'Wallet short') : ''}</p>
            ${a.short_description ? `<p class="adm-mod-row__note">${escapeHtml(a.short_description)}</p>` : ''}
          </div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-approve-ad="${a.id}">Approve</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-ad="${a.id}">Reject</button>
          </div>
        </div>`).join('')
    : modEmpty('No external-link listings waiting.');

  document.querySelector('#mod-payout-accounts').innerHTML = data.payout_accounts?.length
    ? data.payout_accounts.map((a) => {
      const dest = a.method === 'mobile_money'
        ? `${a.momo_provider || 'Mobile money'} ····${a.account_last4 || ''}`
        : a.method === 'bank_transfer'
          ? `${a.bank_name || 'Bank'} ····${a.account_last4 || ''}`
          : a.method === 'paypal'
            ? `PayPal ${a.paypal_email || ''}`
            : a.method === 'crypto'
              ? `${a.crypto_asset || 'Crypto'} ····${a.account_last4 || ''}`
              : (a.method || 'account');
      return `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta">
            <strong>${escapeHtml(a.vendor_name)}</strong>
            <span>${escapeHtml(String(a.method || '').replace(/_/g, ' '))} · ${escapeHtml(a.country || '')} · ${escapeHtml(a.currency || 'USD')} · added ${shortDate(a.created_at)}</span>
            <p class="adm-mod-row__note">${escapeHtml(a.account_name || '')} — ${escapeHtml(dest)}</p>
          </div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-verify-account="${a.id}">Verify</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-account="${a.id}">Reject</button>
          </div>
        </div>`;
    }).join('')
    : modEmpty('No payout accounts waiting for verification.');

  document.querySelector('#mod-topups').innerHTML = data.topups?.length
    ? data.topups.map((t) => `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta"><strong>${money(t.amount, t.currency)}</strong><span>${escapeHtml(t.vendor_name)} · ${shortDate(t.created_at)}${t.note ? ` · Ref: ${escapeHtml(t.note)}` : ''}</span></div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-approve-topup="${t.id}">Credit</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-reject-topup="${t.id}">Reject</button>
          </div>
        </div>`).join('')
    : modEmpty('No top-ups waiting.');

  document.querySelector('#mod-payouts').innerHTML = data.payouts?.length
    ? data.payouts.map((p) => {
      const dest = p.method === 'mobile_money' ? `${p.momo_provider || 'MoMo'} ····${p.account_last4 || ''}` : p.method === 'bank_transfer' ? `${p.bank_name || 'Bank'} ····${p.account_last4 || ''}` : (p.method || 'account');
      return `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta"><strong>${money(p.amount, p.currency)}</strong><span>${escapeHtml(p.vendor_name)} → ${escapeHtml(dest)} · ${escapeHtml(p.account_name || '')} · requested ${shortDate(p.requested_at)}</span></div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-pay-payout="${p.id}">Mark paid</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-fail-payout="${p.id}">Fail</button>
          </div>
        </div>`;
    }).join('')
    : modEmpty('No payout requests waiting.');

  renderIcons();
}

document.addEventListener('click', async (event) => {
  const el = event.target.closest(
    '[data-approve-vendor],[data-reject-vendor],[data-approve-affiliate],[data-reject-affiliate],' +
    '[data-approve-campaign],[data-reject-campaign],' +
    '[data-approve-ad],[data-reject-ad],[data-verify-account],[data-reject-account],' +
    '[data-approve-topup],[data-reject-topup],[data-pay-payout],[data-fail-payout]'
  );
  if (!el) return;
  const d = el.dataset;
  let result;

  if (d.approveVendor) {
    result = await supabase.rpc('moderate_vendor', { p_vendor_id: d.approveVendor, p_status: 'approved' });
  } else if (d.rejectVendor) {
    const reason = window.prompt('Why is this application being rejected? (shown to the applicant)');
    if (reason === null) return;
    result = await supabase.rpc('moderate_vendor', { p_vendor_id: d.rejectVendor, p_status: 'rejected', p_reason: reason });
  } else if (d.approveAffiliate) {
    result = await supabase.from('affiliates').update({ status: 'approved', approved_at: new Date().toISOString() }).eq('id', d.approveAffiliate);
  } else if (d.rejectAffiliate) {
    if (window.prompt('Type "reject" to confirm rejecting this affiliate application.') !== 'reject') return;
    result = await supabase.from('affiliates').update({ status: 'rejected' }).eq('id', d.rejectAffiliate);
  } else if (d.approveCampaign) {
    result = await supabase.rpc('moderate_campaign', { p_campaign_id: d.approveCampaign, p_approve: true });
  } else if (d.rejectCampaign) {
    const note = window.prompt('Why is this campaign being rejected? (shown to the seller)');
    if (note === null) return;
    result = await supabase.rpc('moderate_campaign', { p_campaign_id: d.rejectCampaign, p_approve: false, p_note: note });
  } else if (d.approveAd) {
    result = await supabase.rpc('moderate_ad_listing', { p_product_id: d.approveAd, p_approve: true });
  } else if (d.rejectAd) {
    const note = window.prompt('Why is this listing being rejected? (shown to the seller)');
    if (note === null) return;
    result = await supabase.rpc('moderate_ad_listing', { p_product_id: d.rejectAd, p_approve: false, p_note: note });
  } else if (d.verifyAccount) {
    result = await supabase.rpc('review_payout_account', { p_account_id: d.verifyAccount, p_approve: true });
  } else if (d.rejectAccount) {
    const note = window.prompt('Why is this payout account being rejected? (shown to the seller)');
    if (note === null) return;
    result = await supabase.rpc('review_payout_account', { p_account_id: d.rejectAccount, p_approve: false, p_note: note });
  } else if (d.approveTopup) {
    const reference = window.prompt('Payment reference for this top-up (optional):') ?? null;
    result = await supabase.rpc('settle_ad_topup', { p_request_id: d.approveTopup, p_approve: true, p_reference: reference });
  } else if (d.rejectTopup) {
    result = await supabase.rpc('settle_ad_topup', { p_request_id: d.rejectTopup, p_approve: false });
  } else if (d.payPayout) {
    const reference = window.prompt('Transfer reference (optional):') ?? null;
    result = await supabase.rpc('admin_settle_payout', {
      p_payout_id: d.payPayout, p_reference: reference, p_succeeded: true,
    });
  } else if (d.failPayout) {
    const reason = window.prompt('Why did this payout fail?');
    if (reason === null) return;
    result = await supabase.rpc('admin_settle_payout', {
      p_payout_id: d.failPayout, p_reference: null, p_succeeded: false, p_failure_reason: reason,
    });
  }

  if (result?.error) { toast(result.error.message, 'error'); return; }
  toast('Done.');
  await loadModeration();
});

document.querySelector('#refresh-moderation')?.addEventListener('click', loadModeration);
initTabs(document.querySelector('#mod-tabs-root'), { url: viewInQuery('moderation') });

/* ==========================================================================
   Affiliates
   ========================================================================== */

const affEmpty = (msg) => emptyState({ icon: 'link', title: 'Nothing here', body: msg });

async function loadAffiliates() {
  const [affRes, earnRes, payRes] = await Promise.all([
    supabase.from('affiliates')
      .select('id, code, status, commission_rate, website, promo_methods, payout_method, payout_currency, total_clicks, total_signups, total_conversions, total_earned, created_at, user_id')
      .order('created_at', { ascending: false }),
    supabase.from('affiliate_earnings')
      .select('id, created_at, commission_amount, commission_rate, currency, status, gross_amount, affiliate_id')
      .order('created_at', { ascending: false }).limit(200),
    supabase.from('affiliate_payouts')
      .select('id, requested_at, amount, currency, status, reference, affiliate_id')
      .order('requested_at', { ascending: false }).limit(100),
  ]);

  const affiliates = affRes.data || [];
  const earnings = earnRes.data || [];
  const payouts = payRes.data || [];

  // affiliates.user_id -> auth.users; profiles share that id but there is no
  // PostgREST FK to embed on, so fetch the names in a second pass.
  const userIds = [...new Set(affiliates.map((a) => a.user_id))];
  const nameByUser = {};
  if (userIds.length) {
    const { data: profs } = await supabase.from('profiles').select('id, full_name').in('id', userIds);
    (profs || []).forEach((p) => { nameByUser[p.id] = p.full_name; });
  }
  affiliates.forEach((a) => { a.profiles = { full_name: nameByUser[a.user_id] || '' }; });
  const nameOf = (id) => affiliates.find((a) => a.id === id)?.code || '—';

  const pending = affiliates.filter((a) => a.status === 'pending');
  const active = affiliates.filter((a) => a.status !== 'pending');
  const openPayouts = payouts.filter((p) => p.status === 'requested');

  const setCount = (id, n) => { const el = document.querySelector(`#${id}`); if (el) el.textContent = n || ''; };
  setCount('aff-count-applications', pending.length);
  setCount('aff-count-affiliates', active.length);
  setCount('aff-count-payouts', openPayouts.length);
  const badge = document.querySelector('#aff-badge');
  if (badge) { const n = pending.length + openPayouts.length; badge.textContent = n; badge.classList.toggle('hidden', n === 0); }

  const totalPaid = earnings.filter((e) => e.status === 'paid').reduce((s, e) => s + Number(e.commission_amount || 0), 0);
  const totalPendingComm = earnings.filter((e) => e.status === 'pending' || e.status === 'available').reduce((s, e) => s + Number(e.commission_amount || 0), 0);
  document.querySelector('#aff-admin-stats').innerHTML = `
    <div class="adm-stat-card"><span>Affiliates</span><strong>${compactNumber(affiliates.length)}</strong><small>${pending.length} pending</small></div>
    <div class="adm-stat-card"><span>Unpaid commission</span><strong>${money(totalPendingComm)}</strong><small>pending + available</small></div>
    <div class="adm-stat-card"><span>Paid out</span><strong>${money(totalPaid)}</strong><small>${openPayouts.length} requests open</small></div>`;

  // Applications
  document.querySelector('#aff-adm-applications').innerHTML = pending.length
    ? pending.map((a) => `
        <div class="adm-mod-row">
          <div class="adm-mod-row__meta">
            <strong>${escapeHtml(a.profiles?.full_name || a.code)}</strong>
            <span>code ${escapeHtml(a.code)} · ${escapeHtml(a.payout_method)} / ${escapeHtml(a.payout_currency)} · applied ${shortDate(a.created_at)}</span>
            ${a.website ? `<p class="adm-mod-row__note">→ <a href="${escapeHtml(a.website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.website)}</a></p>` : ''}
            ${a.promo_methods ? `<p class="adm-mod-row__note">${escapeHtml(a.promo_methods)}</p>` : ''}
          </div>
          <div class="adm-mod-row__actions">
            <button class="button button-primary !min-h-8 !px-3 text-xs" data-aff-approve="${a.id}">Approve</button>
            <button class="button button-danger !min-h-8 !px-3 text-xs" data-aff-reject="${a.id}">Reject</button>
          </div>
        </div>`).join('')
    : affEmpty('No affiliate applications waiting.');

  // Affiliates table
  renderDataTable(document.querySelector('#aff-adm-affiliates'), {
    columns: [
      { key: 'code', label: 'Code', render: (r) => `<strong>${escapeHtml(r.code)}</strong><br><span class="text-xs" style="color:var(--text-muted)">${escapeHtml(r.profiles?.full_name || '')}</span>` },
      { key: 'status', label: 'Status', render: (r) => statusBadge(r.status, r.status) },
      { key: 'commission_rate', label: 'Rate', render: (r) => r.commission_rate == null ? '<span style="color:var(--text-soft)">default</span>' : `${r.commission_rate}%` },
      { key: 'total_clicks', label: 'Clicks', render: (r) => compactNumber(r.total_clicks) },
      { key: 'total_conversions', label: 'Conv.', render: (r) => compactNumber(r.total_conversions) },
      { key: 'total_earned', label: 'Earned', render: (r) => money(r.total_earned, r.payout_currency) },
    ],
    rows: active,
    page: 1, pageSize: 100, total: active.length,
    rowActions: (r) => `
      <button class="button !min-h-7 !px-2 text-xs" data-aff-rate="${r.id}" data-code="${escapeHtml(r.code)}">Rate</button>
      ${r.status === 'approved'
        ? `<button class="button button-danger !min-h-7 !px-2 text-xs" data-aff-suspend="${r.id}">Suspend</button>`
        : `<button class="button button-primary !min-h-7 !px-2 text-xs" data-aff-approve="${r.id}">Reinstate</button>`}`,
    emptyMessage: 'No affiliates yet.',
  });

  // Commissions
  renderDataTable(document.querySelector('#aff-adm-commissions'), {
    columns: [
      { key: 'created_at', label: 'Date', render: (r) => shortDate(r.created_at) },
      { key: 'affiliate_id', label: 'Affiliate', render: (r) => escapeHtml(nameOf(r.affiliate_id)) },
      { key: 'gross_amount', label: 'Order', render: (r) => money(r.gross_amount, r.currency) },
      { key: 'commission_amount', label: 'Commission', render: (r) => `${money(r.commission_amount, r.currency)} (${r.commission_rate}%)` },
      { key: 'status', label: 'Status', render: (r) => statusBadge(r.status, r.status) },
    ],
    rows: earnings.slice(0, 100),
    page: 1, pageSize: 100, total: earnings.length,
    rowActions: (r) => r.status === 'reversed' ? '' :
      `<button class="button button-danger !min-h-7 !px-2 text-xs" data-aff-reverse="${r.id}">Reverse</button>`,
    emptyMessage: 'No commissions recorded yet.',
  });

  // Payout requests
  renderDataTable(document.querySelector('#aff-adm-payouts'), {
    columns: [
      { key: 'requested_at', label: 'Requested', render: (r) => shortDate(r.requested_at) },
      { key: 'affiliate_id', label: 'Affiliate', render: (r) => escapeHtml(nameOf(r.affiliate_id)) },
      { key: 'amount', label: 'Amount', render: (r) => money(r.amount, r.currency) },
      { key: 'status', label: 'Status', render: (r) => statusBadge(r.status, r.status) },
      { key: 'reference', label: 'Ref', render: (r) => escapeHtml(r.reference || '—') },
    ],
    rows: payouts,
    page: 1, pageSize: 100, total: payouts.length,
    rowActions: (r) => r.status === 'requested' || r.status === 'processing'
      ? `<button class="button button-primary !min-h-7 !px-2 text-xs" data-aff-payout-paid="${r.id}">Mark paid</button>
         <button class="button button-danger !min-h-7 !px-2 text-xs" data-aff-payout-fail="${r.id}">Fail</button>`
      : '',
    emptyMessage: 'No payout requests.',
  });
}

document.querySelector('#refresh-affiliates')?.addEventListener('click', loadAffiliates);
initTabs(document.querySelector('#aff-tabs-root'), { url: viewInQuery('affiliates') });

document.querySelector('[data-adm-panel="affiliates"]')?.addEventListener('click', async (event) => {
  const t = event.target.closest('button[data-aff-approve], button[data-aff-reject], button[data-aff-suspend], button[data-aff-rate], button[data-aff-reverse], button[data-aff-payout-paid], button[data-aff-payout-fail]');
  if (!t) return;
  let result;

  if (t.dataset.affApprove) {
    result = await supabase.from('affiliates').update({ status: 'approved', approved_at: new Date().toISOString() }).eq('id', t.dataset.affApprove);
  } else if (t.dataset.affReject) {
    if (!(await confirmDialog({ title: 'Reject application?', body: 'The applicant can re-apply later.', confirmLabel: 'Reject' }))) return;
    result = await supabase.from('affiliates').update({ status: 'rejected' }).eq('id', t.dataset.affReject);
  } else if (t.dataset.affSuspend) {
    if (!(await confirmDialog({ title: 'Suspend affiliate?', body: 'Their link stops earning until reinstated.', confirmLabel: 'Suspend' }))) return;
    result = await supabase.from('affiliates').update({ status: 'suspended' }).eq('id', t.dataset.affSuspend);
  } else if (t.dataset.affRate) {
    const current = prompt(`Commission rate for ${t.dataset.code} (%). Leave blank to use the platform / seller default.`);
    if (current === null) return;
    const rate = current.trim() === '' ? null : Number(current);
    if (rate !== null && (Number.isNaN(rate) || rate < 0 || rate > 100)) { toast('Enter 0–100 or leave blank.', 'error'); return; }
    result = await supabase.from('affiliates').update({ commission_rate: rate }).eq('id', t.dataset.affRate);
  } else if (t.dataset.affReverse) {
    if (!(await confirmDialog({ title: 'Reverse this commission?', body: 'It will not be paid out.', confirmLabel: 'Reverse' }))) return;
    result = await supabase.from('affiliate_earnings').update({ status: 'reversed' }).eq('id', t.dataset.affReverse);
  } else if (t.dataset.affPayoutPaid) {
    const ref = prompt('Payment reference (optional):') || null;
    result = await supabase.from('affiliate_payouts').update({ status: 'paid', reference: ref, processed_at: new Date().toISOString() }).eq('id', t.dataset.affPayoutPaid);
  } else if (t.dataset.affPayoutFail) {
    const reason = prompt('Failure reason:') || 'Payment failed';
    result = await supabase.from('affiliate_payouts').update({ status: 'failed', failure_reason: reason, processed_at: new Date().toISOString() }).eq('id', t.dataset.affPayoutFail);
    if (!result.error) {
      // release the earnings so they can be requested again
      await supabase.from('affiliate_earnings').update({ status: 'available', payout_id: null }).eq('payout_id', t.dataset.affPayoutFail);
    }
  }

  if (result?.error) { toast(result.error.message, 'error'); return; }
  toast('Done.');
  await loadAffiliates();
});

/* ==========================================================================
   A07 — CMS / Content editor (the deep screen)
   ========================================================================== */

/* `rich: true` swaps the plain textarea for the js/rte.js rich-text editor.
   On save its HTML is serialised to whatever shape the storefront expects for
   that document type (legal → block array, post → HTML, others → markdown);
   see formatForType() in js/rte.js. */
const CMS_TYPE_FIELDS = {
  page: [
    { key: 'heading', label: 'Heading', type: 'text' },
    { key: 'subheading', label: 'Subheading', type: 'text' },
    { key: 'body', label: 'Body', type: 'rich' },
    { key: 'seo_title', label: 'SEO title', type: 'text' },
    { key: 'seo_description', label: 'SEO description', type: 'textarea', rows: 2 },
  ],
  post: [
    { key: 'excerpt', label: 'Excerpt', type: 'textarea', rows: 2 },
    { key: 'body', label: 'Article body', type: 'rich', minHeight: 420 },
    { key: 'cover_url', label: 'Cover image URL', type: 'text' },
    { key: 'tags', label: 'Tags (comma separated)', type: 'text' },
  ],
  author: [
    { key: 'name', label: 'Display name', type: 'text' },
    { key: 'role', label: 'Role / title', type: 'text' },
    { key: 'avatar_url', label: 'Avatar URL', type: 'text' },
    { key: 'bio', label: 'Bio', type: 'rich', minHeight: 200 },
  ],
  faq: [
    { key: 'question', label: 'Question', type: 'text' },
    { key: 'answer', label: 'Answer', type: 'rich', minHeight: 220 },
    { key: 'category', label: 'Category', type: 'text' },
  ],
  announcement: [
    { key: 'message', label: 'Message', type: 'textarea', rows: 2 },
    { key: 'cta_label', label: 'CTA label', type: 'text' },
    { key: 'cta_href', label: 'CTA link', type: 'text' },
  ],
  legal: [
    { key: 'effective_date', label: 'Effective date', type: 'text' },
    { key: 'summary', label: 'Summary', type: 'textarea', rows: 2 },
    { key: 'body', label: 'Document body', type: 'rich', minHeight: 480 },
  ],
  navigation: [
    { key: 'label', label: 'Label', type: 'text' },
    { key: 'href', label: 'Link', type: 'text' },
    { key: 'group', label: 'Group', type: 'text' },
  ],
  homepage: [
    { key: 'section_key', label: 'Section key', type: 'text' },
    { key: 'heading', label: 'Heading', type: 'text' },
    { key: 'body', label: 'Body', type: 'rich', minHeight: 200 },
    { key: 'cta_label', label: 'CTA label', type: 'text' },
    { key: 'cta_href', label: 'CTA link', type: 'text' },
  ],
};

const CMS_TYPE_LABELS = {
  page: 'Page', post: 'Blog post', author: 'Author', faq: 'FAQ',
  announcement: 'Announcement', legal: 'Legal', navigation: 'Navigation', homepage: 'Homepage block',
};

let cmsDocs = [];
let cmsSelectedId = null;
let cmsHeldLock = false;
let cmsLockTimer = null;
let cmsLoaded = false;

let cmsPickerClose = null;
let cmsEditorDoc = null;
let cmsEditorLocked = false;

async function loadCms(force = false) {
  if (cmsLoaded && !force) return;
  const { data, error } = await supabase.from('cms_documents')
    .select('id,type,slug,title,status,version,updated_at,published_at')
    .order('updated_at', { ascending: false })
    .limit(300);
  if (error) {
    document.querySelector('#cms-editor-blank').innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load content', body: error.message });
    return;
  }
  cmsLoaded = true;
  cmsDocs = data || [];
  paintCmsList();
  if (cmsSelectedId && cmsDocs.some((d) => d.id === cmsSelectedId)) { /* keep current selection */ }
  else if (cmsDocs.length) selectCmsDoc(cmsDocs[0].id);
  else paintCmsEmptyEditor();
}

function paintCmsEmptyEditor() {
  document.querySelector('#cms-editor').classList.add('hidden');
  const blank = document.querySelector('#cms-editor-blank');
  blank.innerHTML = `${emptyState({
    icon: 'file-text', title: 'No document open',
    body: 'Open the document picker to choose one, or start a new document.',
  })}
    <div style="display:flex;gap:8px;justify-content:center;margin-top:-8px">
      <button type="button" class="button" id="cms-blank-browse">Browse documents</button>
      <button type="button" class="button button-primary" id="cms-blank-new">+ New document</button>
    </div>`;
  blank.querySelector('#cms-blank-browse').addEventListener('click', openCmsDocPicker);
  blank.querySelector('#cms-blank-new').addEventListener('click', openCmsNewDoc);
  renderIcons();
}

function paintCmsList() {
  const host = document.querySelector('#cms-doc-list');
  if (!host) return;
  const search = (document.querySelector('#cms-search')?.value || '').trim().toLowerCase();
  const typeFilter = document.querySelector('#cms-type-filter')?.value || '';
  const rows = cmsDocs.filter((d) => {
    if (typeFilter && d.type !== typeFilter) return false;
    if (!search) return true;
    return (d.title || '').toLowerCase().includes(search) || (d.slug || '').toLowerCase().includes(search);
  });
  host.innerHTML = rows.length ? rows.map((d) => `
    <button type="button" class="adm-cms-doc ${d.id === cmsSelectedId ? 'is-active' : ''}" data-cms-select="${d.id}">
      <div class="adm-cms-doc__head"><strong>${escapeHtml(d.title || 'Untitled')}</strong>${statusBadge(d.status)}</div>
      <div class="adm-cms-doc__meta"><span>${escapeHtml(CMS_TYPE_LABELS[d.type] || d.type)}</span><span>·</span><span>v${d.version}</span><span>·</span><span>${shortDate(d.updated_at)}</span></div>
    </button>`).join('') : emptyState({ icon: 'search', title: 'No documents match', body: 'Try a different search or type filter.' });
  host.querySelectorAll('[data-cms-select]').forEach((btn) => btn.addEventListener('click', () => {
    cmsPickerClose?.();
    cmsPickerClose = null;
    if (btn.dataset.cmsSelect !== cmsSelectedId) backToCmsEdit();
    selectCmsDoc(btn.dataset.cmsSelect);
  }));
}

const CMS_TYPE_OPTIONS = Object.entries(CMS_TYPE_LABELS)
  .map(([value, label]) => `<option value="${value}">${label}</option>`).join('');

/* The document list lives in a modal, not a fixed side column — that keeps the
   editor itself full-width. */
function openCmsDocPicker() {
  const { dialog, close } = openModal({
    id: 'cms-doc-picker',
    title: 'Documents',
    body: `
      <div class="cms-picker__filters">
        <input id="cms-search" class="field cms-picker__search" type="search" placeholder="Search by title or slug…">
        <select id="cms-type-filter" class="field cms-picker__type">
          <option value="">All types</option>${CMS_TYPE_OPTIONS}
        </select>
      </div>
      <div id="cms-doc-list" class="cms-picker__list"></div>`,
    footer: `<button type="button" class="button" data-uk-cancel>Close</button><button type="button" class="button button-primary" id="cms-picker-new">+ New document</button>`,
  });
  dialog.classList.add('uk-modal--wide');
  cmsPickerClose = close;
  dialog.addEventListener('close', () => { if (cmsPickerClose === close) cmsPickerClose = null; });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => close());
  dialog.querySelector('#cms-search').addEventListener('input', paintCmsList);
  dialog.querySelector('#cms-type-filter').addEventListener('change', paintCmsList);
  dialog.querySelector('#cms-picker-new').addEventListener('click', () => { close(); openCmsNewDoc(); });
  paintCmsList();
}

function openCmsNewDoc() {
  const { dialog, close } = openModal({
    id: 'cms-new-doc-modal',
    title: 'New document',
    body: `<label class="adm-field"><span class="label">Document type</span>
      <select class="field" id="cms-new-type">${CMS_TYPE_OPTIONS}</select></label>
      <p class="adm-panel-note" style="margin-top:10px">Pick the type that matches where this content appears on the storefront. You can't change it later.</p>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="button" class="button button-primary" id="cms-new-create">Create draft</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => close());
  dialog.querySelector('#cms-new-create').addEventListener('click', async () => {
    const type = dialog.querySelector('#cms-new-type').value || 'page';
    close();
    await releaseCmsLock();
    cmsSelectedId = null;
    cmsHeldLock = false;
    backToCmsEdit();
    renderCmsEditor({ id: null, type, title: '', slug: '', draft: {}, published: null, version: 0, status: 'draft', updated_at: new Date().toISOString() }, { held_by_me: true });
  });
}

async function releaseCmsLock() {
  if (cmsLockTimer) { clearInterval(cmsLockTimer); cmsLockTimer = null; }
  if (cmsHeldLock && cmsSelectedId) {
    try { await supabase.rpc('cms_release_lock', { p_id: cmsSelectedId }); } catch { /* best effort */ }
  }
  cmsHeldLock = false;
}

async function selectCmsDoc(id) {
  if (id === cmsSelectedId) return;
  await releaseCmsLock();
  cmsSelectedId = id;
  paintCmsList();

  const { data: fresh, error } = await supabase.from('cms_documents').select('*').eq('id', id).maybeSingle();
  if (error || !fresh) { toast(error?.message || 'Document not found.', 'error'); return; }

  let lock = null;
  try {
    const res = await supabase.rpc('cms_claim_lock', { p_id: id });
    lock = res.data || null;
  } catch { /* soft lock is best-effort; editing still works without it */ }
  cmsHeldLock = lock ? lock.held_by_me : true;
  if (cmsHeldLock) {
    cmsLockTimer = setInterval(() => {
      supabase.rpc('cms_claim_lock', { p_id: id }).then(() => { }, () => { });
    }, 90000);
  }

  renderCmsEditor(fresh, lock);
}

function cmsExtraFields(doc) {
  const schemaKeys = new Set((CMS_TYPE_FIELDS[doc.type] || []).map((f) => f.key));
  const extra = {};
  Object.entries(doc.draft || {}).forEach(([k, v]) => { if (!schemaKeys.has(k)) extra[k] = v; });
  return extra;
}

// Edit, Version history and Media library: /admin?tab=content&view=history
const cmsView = viewInQuery('content');

function showCmsView() {
  const editor = document.querySelector('#cms-editor');
  const key = ['history', 'media'].includes(cmsView.read()) ? cmsView.read() : 'edit';
  editor.querySelectorAll('.adm-cms-tab-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.cmsTab === key));
  editor.querySelectorAll('.adm-cms-tabpanel').forEach((p) => p.classList.toggle('is-active', p.dataset.cmsTabpanel === key));
  if (!cmsEditorDoc) return;
  if (key === 'history') loadCmsHistory(cmsEditorDoc.id);
  if (key === 'media') loadCmsMedia();
}
window.addEventListener('popstate', () => { if (currentScreen === 'content') showCmsView(); });

/** Another document, or an older version of this one, opens on its text. */
function backToCmsEdit() {
  if (cmsView.read()) history.replaceState(null, '', cmsView.href(''));
}

function renderCmsEditor(doc, lock) {
  document.querySelector('#cms-editor-blank').innerHTML = '';
  const editor = document.querySelector('#cms-editor');
  editor.classList.remove('hidden');
  const fields = CMS_TYPE_FIELDS[doc.type] || [];
  const draft = doc.draft || {};
  const locked = lock && !lock.held_by_me;
  const typeLabel = CMS_TYPE_LABELS[doc.type] || doc.type;

  // Rich fields load into a contenteditable surface — build their seed HTML up
  // front (out of the template string, so document markup can't break out).
  const richHtml = {};
  fields.filter((f) => f.type === 'rich').forEach((f) => { richHtml[f.key] = valueToHtml(draft[f.key]); });

  editor.innerHTML = `
    <div id="cms-lock-banner" class="adm-lock-banner" ${locked ? '' : 'hidden'}>
      ${icon('lock', 14)} <span>Being edited by ${escapeHtml(lock?.holder_name || 'another admin')} — you can view but changes may conflict.</span>
    </div>

    <div class="adm-cms-editor-head" data-uk-popover-anchor>
      <input class="field adm-cms-title-input" id="cms-title" placeholder="Untitled document" value="${escapeHtml(doc.title || '')}" ${locked ? 'disabled' : ''}>
      <button type="button" class="button adm-cms-actions-trigger" id="cms-actions-trigger">${icon('sliders-horizontal', 14)} Actions ${icon('chevron-down', 13)}</button>
      <input type="hidden" id="cms-slug" value="${escapeHtml(doc.slug || '')}">
    </div>
    <p class="adm-cms-meta">
      <span class="uk-badge uk-badge--neutral">${escapeHtml(typeLabel)}</span>
      <span>v${doc.version}</span>
      ${doc.id ? `<span>updated ${shortDate(doc.updated_at)}</span>` : '<span>new draft</span>'}
      ${doc.published_at ? `<span>· published ${shortDate(doc.published_at)}</span>` : ''}
      <span class="adm-cms-meta__slug">/<span id="cms-slug-display">${escapeHtml(doc.slug || '—')}</span>${locked ? '' : ` <button type="button" class="linklike" id="cms-edit-slug">edit</button>`}</span>
    </p>

    <div class="adm-cms-tabs" role="tablist">
      <button type="button" class="adm-cms-tab-btn is-active" data-cms-tab="edit">Edit</button>
      <button type="button" class="adm-cms-tab-btn" data-cms-tab="history">Version history</button>
      <button type="button" class="adm-cms-tab-btn" data-cms-tab="media">Media library</button>
    </div>

    <div class="adm-cms-tabpanel is-active" data-cms-tabpanel="edit">
      <div id="cms-field-form">
        ${fields.map((f) => `
          <div class="adm-field-group">
            <label class="label" for="cms-f-${f.key}">${escapeHtml(f.label)}</label>
            ${f.type === 'rich'
      ? `<div id="cms-rte-${f.key}">${buildRte({ id: `cms-f-${f.key}`, minHeight: f.minHeight || 320, disabled: locked })}</div>`
      : f.type === 'textarea'
        ? `<textarea class="field" id="cms-f-${f.key}" rows="${f.rows || 4}" ${locked ? 'disabled' : ''}>${escapeHtml(draft[f.key] ?? '')}</textarea>`
        : `<input class="field" id="cms-f-${f.key}" value="${escapeHtml(draft[f.key] ?? '')}" ${locked ? 'disabled' : ''}>`}
          </div>`).join('')}
        <details class="adm-cms-advanced">
          <summary>Advanced: extra fields (JSON, merged in on save)</summary>
          <textarea class="field font-mono text-xs" id="cms-extra-json" rows="4" ${locked ? 'disabled' : ''}>${escapeHtml(JSON.stringify(cmsExtraFields(doc), null, 2))}</textarea>
        </details>
        ${doc.published ? `<p class="adm-panel-note" style="margin-top:4px">This document has unpublished changes: the storefront still shows the last <strong>published</strong> snapshot until you press Publish.</p>` : ''}
      </div>
    </div>

    <div class="adm-cms-tabpanel" data-cms-tabpanel="history">
      <div id="cms-history-list">Loading…</div>
    </div>

    <div class="adm-cms-tabpanel" data-cms-tabpanel="media">
      <div class="adm-media-toolbar">
        <span class="adm-media-toolbar__count" id="cms-media-count">Media library</span>
        <label class="button button-primary !min-h-9 !px-4 text-xs" style="cursor:pointer">${icon('upload', 13)} Upload image<input type="file" id="cms-media-upload-input" accept="image/*" class="hidden"></label>
      </div>
      <div id="cms-media-grid" class="adm-media-grid"></div>
    </div>`;

  // Rich-text editors: attach behaviour and seed content.
  fields.filter((f) => f.type === 'rich').forEach((f) => {
    wireRte(editor.querySelector(`#cms-rte-${f.key} .cms-rte`), richHtml[f.key], { disabled: locked });
  });

  editor.querySelectorAll('.adm-cms-tab-btn').forEach((btn) => btn.addEventListener('click', () => {
    goTo(cmsView.href(btn.dataset.cmsTab === 'edit' ? '' : btn.dataset.cmsTab));
  }));

  // The five document actions live in a popover so the title gets the full row.
  const actionsTrigger = editor.querySelector('#cms-actions-trigger');
  const pop = attachPopover(actionsTrigger, `
    <button type="button" id="cms-save-draft" ${locked ? 'disabled' : ''}>${icon('save', 14)} Save draft</button>
    <button type="button" id="cms-publish" ${locked ? 'disabled' : ''}>${icon('upload-cloud', 14)} Publish</button>
    ${doc.published ? `<button type="button" id="cms-unpublish">${icon('eye-off', 14)} Unpublish</button>` : ''}
    <button type="button" id="cms-duplicate" ${doc.id ? '' : 'disabled'}>${icon('copy', 14)} Duplicate</button>
    <span class="uk-popover__sep"></span>
    <button type="button" class="is-danger" id="cms-delete" ${doc.id ? '' : 'disabled'}>${icon('trash-2', 14)} Delete</button>`, { align: 'right' });
  const closePop = () => pop?.close();
  editor.querySelector('#cms-save-draft')?.addEventListener('click', () => { closePop(); saveCmsDraft(doc); });
  editor.querySelector('#cms-publish')?.addEventListener('click', () => { closePop(); publishCms(doc); });
  editor.querySelector('#cms-unpublish')?.addEventListener('click', () => { closePop(); unpublishCms(doc); });
  editor.querySelector('#cms-duplicate')?.addEventListener('click', () => { closePop(); duplicateCms(doc); });
  editor.querySelector('#cms-delete')?.addEventListener('click', () => { closePop(); deleteCms(doc); });

  editor.querySelector('#cms-edit-slug')?.addEventListener('click', () => {
    const next = window.prompt('URL slug (lowercase, hyphens). Changing it breaks existing links to this document.', doc.slug || slugify(document.querySelector('#cms-title')?.value || ''));
    if (next == null) return;
    const clean = slugify(next);
    document.querySelector('#cms-slug').value = clean;
    document.querySelector('#cms-slug-display').textContent = clean || '—';
  });

  editor.querySelector('#cms-media-upload-input')?.addEventListener('change', (e) => {
    const picked = e.target.files?.[0];
    if (picked) editImage(picked).then(uploadCmsMedia); else uploadCmsMedia(picked);
  });

  // Ctrl/Cmd+S saves the current draft. Wired once on the persistent editor
  // element (renderCmsEditor replaces its innerHTML, not the element itself);
  // the handler reads the live doc/lock from module state.
  cmsEditorDoc = doc;
  cmsEditorLocked = locked;
  if (!editor.dataset.saveShortcutWired) {
    editor.dataset.saveShortcutWired = 'true';
    editor.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (cmsEditorDoc && !cmsEditorLocked) saveCmsDraft(cmsEditorDoc);
      }
    });
  }

  showCmsView();
  renderIcons();
}

function collectCmsDraft(doc) {
  const fields = CMS_TYPE_FIELDS[doc.type] || [];
  const draft = {};
  fields.forEach((f) => {
    if (f.type === 'rich') {
      const root = document.querySelector(`#cms-rte-${f.key} .cms-rte`);
      draft[f.key] = getRteValue(root, formatForType(doc.type));
    } else {
      draft[f.key] = document.querySelector(`#cms-f-${f.key}`)?.value ?? '';
    }
  });
  const extraRaw = document.querySelector('#cms-extra-json')?.value || '{}';
  try {
    Object.assign(draft, JSON.parse(extraRaw || '{}'));
  } catch {
    toast('Extra fields JSON is invalid — it was ignored.', 'error');
  }
  return draft;
}

async function saveCmsDraft(doc, { silent = false } = {}) {
  const button = document.querySelector('#cms-save-draft') || document.querySelector('#cms-actions-trigger');
  const title = document.querySelector('#cms-title')?.value.trim() || 'Untitled';
  // Slug is auto-derived from the title for brand-new docs; for existing docs
  // it stays put unless explicitly changed via the "edit" affordance.
  const rawSlug = document.querySelector('#cms-slug')?.value.trim();
  const slug = rawSlug || (doc.id ? null : slugify(title)) || null;
  const draft = collectCmsDraft(doc);
  setBusy(button, true, 'Saving…');
  const { data, error } = await supabase.rpc('cms_save', {
    p_id: doc.id || null, p_type: doc.type, p_draft: draft, p_title: title, p_slug: slug, p_expected_version: doc.id ? doc.version : null,
  });
  setBusy(button, false);
  if (error) { toast(error.message, 'error'); return null; }
  if (!silent) toast('Draft saved.');
  cmsLoaded = false;
  await loadCms(true);
  cmsSelectedId = data.id;
  paintCmsList();
  const { data: fresh } = await supabase.from('cms_documents').select('*').eq('id', data.id).maybeSingle();
  if (fresh) renderCmsEditor(fresh, { held_by_me: true });
  return data;
}

async function publishCms(doc) {
  const saved = await saveCmsDraft(doc, { silent: true });
  const target = saved || doc;
  const ok = await confirmDialog({ title: 'Publish this document?', body: 'The draft becomes visible on the live storefront immediately.', confirmLabel: 'Publish', danger: false });
  if (!ok) return;
  const { error } = await supabase.rpc('cms_publish', { p_id: target.id, p_expected_version: target.version });
  if (error) { toast(error.message, 'error'); return; }
  toast('Published.');
  cmsLoaded = false;
  await loadCms(true);
  const { data: fresh } = await supabase.from('cms_documents').select('*').eq('id', target.id).maybeSingle();
  if (fresh) renderCmsEditor(fresh, { held_by_me: true });
}

async function unpublishCms(doc) {
  const ok = await confirmDialog({ title: 'Unpublish this document?', body: 'It disappears from the live storefront. The draft is kept.', confirmLabel: 'Unpublish', danger: true });
  if (!ok) return;
  const { error } = await supabase.rpc('cms_unpublish', { p_id: doc.id });
  if (error) { toast(error.message, 'error'); return; }
  toast('Unpublished.');
  cmsLoaded = false;
  await loadCms(true);
  const { data: fresh } = await supabase.from('cms_documents').select('*').eq('id', doc.id).maybeSingle();
  if (fresh) renderCmsEditor(fresh, { held_by_me: true });
}

async function duplicateCms(doc) {
  const { data, error } = await supabase.rpc('cms_duplicate', { p_id: doc.id });
  if (error) { toast(error.message, 'error'); return; }
  toast('Document duplicated.');
  backToCmsEdit();
  cmsLoaded = false;
  cmsSelectedId = null;
  await loadCms(true);
  await selectCmsDoc(data.id);
}

async function deleteCms(doc) {
  const ok = await confirmDialog({ title: `Delete "${doc.title}"?`, body: 'This permanently removes the document and its revision history.', confirmLabel: 'Delete document' });
  if (!ok) return;
  const { error } = await supabase.rpc('cms_delete', { p_id: doc.id });
  if (error) { toast(error.message, 'error'); return; }
  toast('Document deleted.');
  backToCmsEdit();
  await releaseCmsLock();
  cmsSelectedId = null;
  cmsLoaded = false;
  await loadCms(true);
  if (!cmsDocs.length) paintCmsEmptyEditor();
}

async function loadCmsHistory(documentId) {
  const host = document.querySelector('#cms-history-list');
  if (!host) return;
  const { data, error } = await supabase.from('cms_revisions')
    .select('id,version,action,title,actor_email,created_at')
    .eq('document_id', documentId).order('created_at', { ascending: false }).limit(50);
  if (error) { host.innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load history', body: error.message }); return; }
  if (!data?.length) { host.innerHTML = emptyState({ icon: 'history', title: 'No revisions yet' }); return; }
  host.innerHTML = `<div class="adm-version-list">${data.map((r) => `
    <div class="adm-version-row">
      <div class="adm-version-row__meta">
        <strong>v${r.version} · ${escapeHtml(r.action)}</strong>
        <span>${escapeHtml(r.actor_email || 'system')} · ${dateTime(r.created_at)}</span>
      </div>
      <button type="button" class="button !min-h-8 !px-3 text-xs" data-restore-revision="${r.id}">${icon('rotate-ccw', 12)} Restore</button>
    </div>`).join('')}</div>`;
  renderIcons();
  host.querySelectorAll('[data-restore-revision]').forEach((btn) => btn.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Restore this revision?', body: 'The current draft is replaced with this older snapshot. This does not affect what is currently published until you publish again.', confirmLabel: 'Restore', danger: true });
    if (!ok) return;
    const { error } = await supabase.rpc('cms_restore', { p_id: documentId, p_revision_id: btn.dataset.restoreRevision });
    if (error) { toast(error.message, 'error'); return; }
    toast('Revision restored to draft.');
    backToCmsEdit();
    cmsLoaded = false;
    await loadCms(true);
    const { data: fresh } = await supabase.from('cms_documents').select('*').eq('id', documentId).maybeSingle();
    if (fresh) renderCmsEditor(fresh, { held_by_me: true });
  }));
}

async function loadCmsMedia() {
  const host = document.querySelector('#cms-media-grid');
  if (!host) return;
  const { data, error } = await supabase.from('cms_assets').select('*').order('created_at', { ascending: false }).limit(60);
  const countEl = document.querySelector('#cms-media-count');
  if (error) { host.innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load media', body: error.message }); return; }
  if (!data?.length) { host.innerHTML = emptyState({ icon: 'image', title: 'No media uploaded yet', body: 'Upload an image to start the library.' }); if (countEl) countEl.textContent = 'Media library'; return; }
  if (countEl) countEl.textContent = `${data.length} file${data.length === 1 ? '' : 's'}`;
  const isImg = (a) => (a.mime_type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(a.filename || a.url || '');
  host.innerHTML = data.map((a) => `
    <div class="adm-media-card">
      <button type="button" class="adm-media-card__thumb" data-view-asset="${escapeHtml(a.url)}" data-view-name="${escapeHtml(a.filename || '')}" aria-label="Preview ${escapeHtml(a.filename || 'asset')}">
        ${isImg(a) ? `<img src="${escapeHtml(a.url)}" alt="${escapeHtml(a.alt || a.filename || '')}" loading="lazy">` : fileGlyph(a.filename || a.url, 44)}
      </button>
      <div class="adm-media-card__body">
        <strong title="${escapeHtml(a.filename)}">${escapeHtml(a.filename)}</strong>
        <span>${a.width && a.height ? `${a.width}×${a.height} · ` : ''}${a.size_bytes ? `${(a.size_bytes / 1024).toFixed(0)} KB` : ''}</span>
        <div style="display:flex;gap:4px;margin-top:6px">
          <button type="button" class="button !min-h-7 !px-2 text-xs" style="flex:1" data-copy-asset="${escapeHtml(a.url)}">Copy URL</button>
          <button type="button" class="button button-danger !min-h-7 !px-2 text-xs" data-delete-asset="${a.id}">${icon('trash-2', 11)}</button>
        </div>
      </div>
    </div>`).join('');
  host.querySelectorAll('[data-view-asset]').forEach((btn) => btn.addEventListener('click', () => openFileViewer({ src: btn.dataset.viewAsset, name: btn.dataset.viewName })));
  host.querySelectorAll('[data-copy-asset]').forEach((btn) => btn.addEventListener('click', () => { navigator.clipboard.writeText(btn.dataset.copyAsset); toast('Asset URL copied.'); }));
  host.querySelectorAll('[data-delete-asset]').forEach((btn) => btn.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Delete this asset?', body: 'Any content still referencing this URL will show a broken image.', confirmLabel: 'Delete asset' });
    if (!ok) return;
    const { error } = await supabase.from('cms_assets').delete().eq('id', btn.dataset.deleteAsset);
    if (error) { toast(error.message, 'error'); return; }
    toast('Asset deleted.');
    loadCmsMedia();
  }));
  renderIcons();
}

async function uploadCmsMedia(file) {
  if (!file) return;
  const path = `cms/${Date.now()}-${file.name.replace(/[^a-z0-9._-]/gi, '_')}`;
  const { data: up, error } = await supabase.storage.from('product-images').upload(path, file, { upsert: true, contentType: file.type || undefined });
  if (error) { toast(error.message, 'error'); return; }
  const { data: pub } = supabase.storage.from('product-images').getPublicUrl(up.path);
  const { data: assetRow, error: insertError } = await supabase.from('cms_assets').insert({
    bucket: 'product-images', path: up.path, url: pub.publicUrl, filename: file.name,
    mime_type: file.type || null, size_bytes: file.size || null, uploaded_by: account.user.id,
  }).select('id').single();
  if (insertError) { toast(insertError.message, 'error'); return; }
  toast('Uploaded to media library.');
  loadCmsMedia();
  if (file.type?.startsWith('image/') && assetRow) {
    const img = new Image();
    img.onload = () => { supabase.from('cms_assets').update({ width: img.naturalWidth, height: img.naturalHeight }).eq('id', assetRow.id).then(() => loadCmsMedia()); };
    img.src = pub.publicUrl;
  }
}

document.querySelector('#cms-new-doc')?.addEventListener('click', openCmsNewDoc);

/* AI blog drafts (daily-content → OpenRouter). The draft lands in the CMS as an
   unpublished post for review; publishing mirrors it to the public blog. */
function openCmsAiDraft() {
  const { dialog, close } = openModal({
    id: 'cms-ai-draft-modal',
    title: 'Draft a blog post with AI',
    body: `<label class="adm-field"><span class="label">Topic (optional)</span>
        <input class="field" id="cms-ai-topic" maxlength="200" placeholder="e.g. How to price a Notion template"></label>
      <label class="adm-field" style="margin-top:10px"><span class="label">Target keywords (optional)</span>
        <input class="field" id="cms-ai-keywords" maxlength="200" placeholder="notion templates, pricing digital products"></label>
      <p class="adm-panel-note" style="margin-top:10px">Leave the topic empty to pick a fresh niche news story or an evergreen topic. The result is saved as a <strong>draft</strong> with SEO title, meta description, tags and an FAQ — review it before publishing.</p>
      <p class="status-line text-xs" id="cms-ai-status" aria-live="polite"></p>`,
    footer: `<button type="button" class="button" data-uk-cancel>Cancel</button><button type="button" class="button button-primary" id="cms-ai-go">Generate draft</button>`,
  });
  dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => close());
  dialog.querySelector('#cms-ai-go').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const status = dialog.querySelector('#cms-ai-status');
    btn.disabled = true;
    status.className = 'status-line text-xs';
    status.textContent = 'Writing… this usually takes 20–60 seconds.';
    const { data, error } = await supabase.functions.invoke('daily-content', {
      body: { topic: dialog.querySelector('#cms-ai-topic').value, keywords: dialog.querySelector('#cms-ai-keywords').value },
    });
    let message = data?.error;
    if (error && !message) { try { message = (await error.context.json()).error; } catch { message = error.message; } }
    if (message || !data?.post?.id) {
      btn.disabled = false;
      status.className = 'status-line error text-xs';
      status.textContent = message || 'Generation failed.';
      return;
    }
    close();
    toast(`Draft ready: ${data.post.title}`);
    backToCmsEdit();
    await loadCms(true);
    selectCmsDoc(data.post.id);
  });
}
document.querySelector('#cms-ai-draft')?.addEventListener('click', openCmsAiDraft);
document.querySelector('#cms-open-picker')?.addEventListener('click', openCmsDocPicker);

/* ==========================================================================
   A10 — Site settings
   ========================================================================== */

let settingsLoaded = false;

async function loadSettings(force = false) {
  if (settingsLoaded && !force) return;
  const { data } = await supabase.from('site_settings').select('*').eq('id', 1).maybeSingle();
  settingsLoaded = true;
  const form = document.querySelector('#settings-form');
  if (!form || !data) return;
  form.elements.site_title.value = data.site_title || '';
  form.elements.support_email.value = data.support_email || '';
  form.elements.default_currency.value = data.default_currency || 'USD';
  form.elements.tagline.value = data.tagline || '';
  form.elements.announcement.value = data.announcement || '';
  form.elements.announcement_active.value = String(Boolean(data.announcement_active));
  form.elements.announcement_ends_at.value = data.announcement_ends_at ? toLocalDateTimeValue(data.announcement_ends_at) : '';
  enhanceDateTimeInput(form.elements.announcement_ends_at);
  form.elements.announcement_ends_at.dispatchEvent(new Event('change', { bubbles: true }));
  form.elements.checkout_note.value = data.checkout_note || '';
  const social = data.social || {};
  const socialHost = document.querySelector('#settings-social');
  if (socialHost && !socialHost.dataset.built) {
    socialHost.dataset.built = 'true';
    socialHost.innerHTML = SOCIAL_LINKS.map((s) => `
      <label class="adm-field"><span class="label" style="font-size:.72rem">${escapeHtml(s.label)}</span>
        <input class="field text-xs" name="social_${s.key}" type="url" placeholder="${escapeHtml(s.placeholder)}"></label>`).join('');
  }
  SOCIAL_LINKS.forEach((s) => { if (form.elements[`social_${s.key}`]) form.elements[`social_${s.key}`].value = social[s.key] || ''; });
  form.elements.default_commission_rate.value = data.default_commission_rate ?? 15;
  form.elements.refund_rate_percent.value = data.refund_rate_percent ?? 30;
  form.elements.ad_min_wallet_balance.value = data.ad_min_wallet_balance ?? 100;
  form.elements.ad_listing_deposit.value = data.ad_listing_deposit ?? 50;
  form.elements.max_product_file_mb.value = Math.round((data.max_product_file_bytes ?? 5242880) / 1048576);
  form.elements.affiliate_program_enabled.value = String(data.affiliate_program_enabled ?? true);
  form.elements.affiliate_commission_rate.value = data.affiliate_commission_rate ?? 10;
  form.elements.affiliate_commission_basis.value = data.affiliate_commission_basis || 'gross';
  form.elements.affiliate_commission_source.value = data.affiliate_commission_source || 'platform';
  form.elements.affiliate_cookie_days.value = data.affiliate_cookie_days ?? 90;
  form.elements.affiliate_hold_days.value = data.affiliate_hold_days ?? 14;
  form.elements.affiliate_min_payout.value = data.affiliate_min_payout ?? 50;
  document.querySelectorAll('#settings-form select').forEach((s) => s.dispatchEvent(new Event('change', { bubbles: true })));
}

document.querySelector('#settings-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const feedback = document.querySelector('#settings-feedback');
  const payload = {
    id: 1,
    site_title: form.elements.site_title.value.trim() || null,
    support_email: form.elements.support_email.value.trim() || null,
    default_currency: (form.elements.default_currency.value.trim() || 'USD').toUpperCase(),
    tagline: form.elements.tagline.value.trim() || null,
    announcement: form.elements.announcement.value.trim() || null,
    announcement_active: form.elements.announcement_active.value === 'true',
    announcement_ends_at: form.elements.announcement_ends_at.value ? new Date(form.elements.announcement_ends_at.value).toISOString() : null,
    checkout_note: form.elements.checkout_note.value.trim() || null,
    social: Object.fromEntries(SOCIAL_LINKS
      .map((s) => [s.key, (form.elements[`social_${s.key}`]?.value || '').trim()])
      .filter(([, v]) => v)),
    default_commission_rate: Number(form.elements.default_commission_rate.value) || 0,
    refund_rate_percent: Number(form.elements.refund_rate_percent.value) || 0,
    ad_min_wallet_balance: Number(form.elements.ad_min_wallet_balance.value) || 0,
    ad_listing_deposit: Number(form.elements.ad_listing_deposit.value) || 0,
    max_product_file_bytes: Math.max(1, Number(form.elements.max_product_file_mb.value) || 5) * 1048576,
    affiliate_program_enabled: form.elements.affiliate_program_enabled.value === 'true',
    affiliate_commission_rate: Number(form.elements.affiliate_commission_rate.value) || 0,
    affiliate_commission_basis: form.elements.affiliate_commission_basis.value,
    affiliate_commission_source: form.elements.affiliate_commission_source.value,
    affiliate_cookie_days: Math.max(1, Number(form.elements.affiliate_cookie_days.value) || 90),
    affiliate_hold_days: Math.max(0, Number(form.elements.affiliate_hold_days.value) || 0),
    affiliate_min_payout: Math.max(0, Number(form.elements.affiliate_min_payout.value) || 0),
    updated_by: account.user.id,
  };
  setBusy(button, true, 'Saving…');
  const { error } = await supabase.from('site_settings').upsert(payload);
  setBusy(button, false);
  if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
  feedback.textContent = 'Settings saved.';
  feedback.className = 'status-line success text-xs my-0';
  toast('Site settings saved.');
});

/* ==========================================================================
   A10b — Ad rate card (per-placement CPM/CPC/CPA, public.ad_rate_card)
   ========================================================================== */

const AD_PLACEMENT_LABELS = { featured: 'Featured (home rails)', search: 'Search results', category: 'Category page' };
let adRatesLoaded = false;

async function loadAdRates(force = false) {
  if (adRatesLoaded && !force) return;
  const { data } = await supabase.from('ad_rate_card').select('*').order('placement');
  adRatesLoaded = true;
  const host = document.querySelector('#ad-rates-fields');
  if (!host || !data) return;
  host.innerHTML = `
    <div class="adm-rate-card-grid">
      <span></span><span class="label">CPM (per 1,000 views)</span><span class="label">CPC (per click)</span><span class="label">CPA (% of sale)</span>
      ${data.map((row) => `
        <span class="label">${escapeHtml(AD_PLACEMENT_LABELS[row.placement] || row.placement)}</span>
        <input class="field" data-rate="${row.placement}:cpm_rate" type="number" step=".01" min="0" value="${row.cpm_rate}">
        <input class="field" data-rate="${row.placement}:cpc_rate" type="number" step=".01" min="0" value="${row.cpc_rate}">
        <input class="field" data-rate="${row.placement}:cpa_percent" type="number" step=".01" min="0" max="100" value="${row.cpa_percent}">
      `).join('')}
    </div>`;
}

document.querySelector('#ad-rates-form')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const feedback = document.querySelector('#ad-rates-feedback');
  const rows = new Map();
  document.querySelectorAll('#ad-rates-fields [data-rate]').forEach((input) => {
    const [placement, field] = input.dataset.rate.split(':');
    if (!rows.has(placement)) rows.set(placement, { placement });
    rows.get(placement)[field] = Number(input.value) || 0;
  });
  setBusy(button, true, 'Saving…');
  const { error } = await supabase.from('ad_rate_card').upsert([...rows.values()]);
  setBusy(button, false);
  if (error) { feedback.textContent = error.message; feedback.className = 'status-line error text-xs my-0'; return; }
  feedback.textContent = 'Rate card saved.';
  feedback.className = 'status-line success text-xs my-0';
  toast('Ad rate card saved.');
});

/* ==========================================================================
   A11 — Audit log (read-only)
   ========================================================================== */

let auditRows = [];
let auditLoaded = false;
let auditPage = 1;
const AUDIT_PAGE_SIZE = 20;

async function loadAudit(force = false) {
  if (auditLoaded && !force) return;
  const host = document.querySelector('#audit-table');
  const { data, error } = await supabase.from('audit_log')
    .select('id,actor_email,action,entity_type,entity_id,summary,created_at')
    .order('created_at', { ascending: false }).limit(300);
  if (error) { host.innerHTML = emptyState({ icon: 'triangle-alert', title: 'Could not load the audit log', body: error.message }); return; }
  auditLoaded = true;
  auditRows = data || [];
  const entitySelect = document.querySelector('#audit-entity-filter');
  if (entitySelect && entitySelect.options.length <= 1) {
    const types = [...new Set(auditRows.map((r) => r.entity_type))].sort();
    entitySelect.innerHTML = `<option value="">All entities</option>${types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}`;
    refreshSelect(entitySelect);
  }
  paintAudit();
}

function paintAudit() {
  const host = document.querySelector('#audit-table');
  if (!host) return;
  const search = (document.querySelector('#audit-search')?.value || '').trim().toLowerCase();
  const entity = document.querySelector('#audit-entity-filter')?.value || '';
  const rows = auditRows.filter((r) => {
    if (entity && r.entity_type !== entity) return false;
    if (!search) return true;
    return [r.action, r.summary, r.actor_email, r.entity_id].some((v) => (v || '').toLowerCase().includes(search));
  });
  const start = (auditPage - 1) * AUDIT_PAGE_SIZE;
  const pageRows = rows.slice(start, start + AUDIT_PAGE_SIZE);
  renderDataTable(host, {
    columns: [
      { key: 'action', label: 'Action', render: (r) => `<strong style="font-family:var(--font-mono);font-size:.78rem">${escapeHtml(r.action)}</strong>` },
      { key: 'entity_type', label: 'Entity', render: (r) => `${escapeHtml(r.entity_type)}${r.entity_id ? ` <span style="color:var(--text-soft);font-size:.7rem">#${escapeHtml(String(r.entity_id).slice(0, 8))}</span>` : ''}` },
      { key: 'summary', label: 'Summary', render: (r) => `<span style="max-width:340px;display:inline-block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(r.summary || '—')}</span>` },
      { key: 'actor_email', label: 'Actor', render: (r) => escapeHtml(r.actor_email || 'system') },
      { key: 'created_at', label: 'When', render: (r) => dateTime(r.created_at) },
    ],
    rows: pageRows, page: auditPage, pageSize: AUDIT_PAGE_SIZE, total: rows.length,
    onPage: (p) => { auditPage = p; paintAudit(); },
    emptyMessage: 'No matching audit entries.',
  });
}

document.querySelector('#audit-search')?.addEventListener('input', () => { auditPage = 1; paintAudit(); });
document.querySelector('#audit-entity-filter')?.addEventListener('change', () => { auditPage = 1; paintAudit(); });
document.querySelector('#refresh-audit')?.addEventListener('click', () => loadAudit(true));

/* ==========================================================================
   Recognition & rewards — badge catalogue, month close, plaque queue
   ========================================================================== */

const REWARD_KIND_LABEL = {
  commission_discount: 'Commission discount', store_credit: 'Store credit',
  featured_placement: 'Homepage spotlight', affiliate_bonus: 'Affiliate bonus', plaque: 'Physical plaque',
};
let recognitionWired = false;

async function loadRecognition() {
  const queueHost = document.querySelector('#rec-plaque-queue');
  const rewardsHost = document.querySelector('#rec-rewards');
  const defsHost = document.querySelector('#rec-defs');
  queueHost.innerHTML = '<p class="text-xs" style="color:var(--text-muted)">Loading…</p>';

  const { data, error } = await supabase.rpc('admin_recognition_overview');
  if (error) {
    queueHost.innerHTML = `<p style="color:var(--danger)">${escapeHtml(error.message)}</p>`;
    return;
  }

  const queue = data.plaque_queue || [];
  queueHost.innerHTML = queue.length ? queue.map((r) => `
    <div class="reward-card" data-reward="${escapeHtml(r.id)}">
      <div class="reward-card__body">
        <div class="reward-card__title">${escapeHtml(r.name || 'Digistorify member')} — ${escapeHtml(r.source)}</div>
        <div class="reward-card__meta">${escapeHtml([r.ship_to_name, r.ship_to_address, r.ship_to_country].filter(Boolean).join(', ') || 'Awaiting address from recipient')} · ${escapeHtml(r.status)}</div>
      </div>
      ${r.status === 'active'
        ? `<button type="button" class="button button-primary" data-rec-ship="${escapeHtml(r.id)}">Mark shipped</button>`
        : '<span class="uk-badge uk-badge--neutral">Awaiting address</span>'}
    </div>`).join('') : '<p class="text-xs" style="color:var(--text-muted)">No plaques in the queue.</p>';

  const rewards = data.recent_rewards || [];
  rewardsHost.innerHTML = rewards.length ? `
    <table class="uk-table"><thead><tr><th>Recipient</th><th>Reward</th><th>Status</th><th>Source</th><th>When</th></tr></thead><tbody>
    ${rewards.map((r) => `<tr>
      <td>${escapeHtml(r.name || '—')}</td>
      <td>${escapeHtml(REWARD_KIND_LABEL[r.kind] || r.kind)}${r.value ? ` (${escapeHtml(String(r.value))})` : ''}</td>
      <td>${statusBadge(r.status)}</td>
      <td style="font-size:.72rem;color:var(--text-soft)">${escapeHtml(r.source)}</td>
      <td>${dateTime(r.created_at)}</td>
    </tr>`).join('')}
    </tbody></table>` : '<p class="text-xs" style="color:var(--text-muted)">No rewards granted yet.</p>';

  const defs = data.defs || [];
  const byAudience = {};
  defs.forEach((d) => { (byAudience[d.audience] ||= []).push(d); });
  defsHost.innerHTML = Object.entries(byAudience).map(([aud, list]) => `
    <h4 style="text-transform:capitalize;margin:12px 0 6px;color:var(--text)">${escapeHtml(aud)}</h4>
    <div class="badge-row">${list.map((d) => `
      <span class="badge-chip badge-chip--${escapeHtml(d.tier || 'bronze')}" title="${escapeHtml(d.description || '')}">
        ${icon(d.icon || 'award', 13)}<span>${escapeHtml(d.title)}${d.metric !== 'monthly_winner' ? ` · ${escapeHtml(String(d.threshold))}` : ''}${d.reward_kind ? ` · ${escapeHtml(REWARD_KIND_LABEL[d.reward_kind] || d.reward_kind)}` : ''}</span>
      </span>`).join('')}</div>`).join('');

  renderIcons();
  wireRecognition();
}

function wireRecognition() {
  if (recognitionWired) return;
  recognitionWired = true;

  document.querySelector('#rec-refresh')?.addEventListener('click', () => loadRecognition());

  document.querySelector('#rec-close-month')?.addEventListener('click', async () => {
    const period = window.prompt('Close which month? Leave blank for the month that just ended. Format YYYY-MM.', '');
    if (period === null) return;
    const trimmed = period.trim();
    if (trimmed && !/^\d{4}-\d{2}$/.test(trimmed)) { toast('Use YYYY-MM.', 'error'); return; }
    const force = window.confirm('Rebuild if this month was already closed? OK = force rebuild, Cancel = skip if already closed.');
    const { data, error } = await supabase.rpc('admin_run_month_close', {
      p_period: trimmed || null, p_force: force,
    });
    if (error) { toast(error.message, 'error'); return; }
    toast(`Month close: ${data?.status || 'done'} (${data?.snapshot_rows ?? 0} rows).`);
    loadRecognition();
  });

  document.querySelector('#rec-plaque-queue')?.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-rec-ship]');
    if (!btn) return;
    const tracking = window.prompt('Tracking reference (optional):', '');
    if (tracking === null) return;
    const { error } = await supabase.rpc('admin_fulfil_reward', {
      p_reward_id: btn.dataset.recShip, p_tracking_ref: tracking.trim() || null,
    });
    if (error) { toast(error.message, 'error'); return; }
    toast('Marked shipped.');
    loadRecognition();
  });
}

SCREEN_LOADERS.recognition = loadRecognition;
SCREEN_LOADERS.moderation = loadModeration;
SCREEN_LOADERS.affiliates = loadAffiliates;
SCREEN_LOADERS.content = () => loadCms();
SCREEN_LOADERS.settings = () => { loadSettings(); loadAdRates(); };
SCREEN_LOADERS.audit = () => loadAudit();
SCREEN_LOADERS.stores = () => paintStores();
SCREEN_LOADERS.admins = () => paintAdmins();
SCREEN_LOADERS.notifications = () => loadNotifications();

/* ==========================================================================
   Shared busy-button helper (bridges ui.js and uikit.js conventions)
   ========================================================================== */

function setBusy(button, busy, label) {
  setButtonBusy(button, busy, label);
}

/* ==========================================================================
   Dashboard sidebar (mobile off-canvas drawer)
   Mirrors the `setDrawer`-style open/close pattern in js/ui.js, scoped to the
   dashboard's own sidebar nav below the 980px breakpoint it already switches
   layout at.
   ========================================================================== */

function wireDashSidebar() {
  const sidebar = document.querySelector('#dash-sidebar');
  const menuButton = document.querySelector('#dash-menu-button');
  const closeButton = document.querySelector('#dash-sidebar-close');
  const scrim = document.querySelector('#dash-scrim');
  if (!sidebar || !menuButton) return;

  const setOpen = (open) => {
    sidebar.classList.toggle('is-open', open);
    scrim?.classList.toggle('is-open', open);
    menuButton.setAttribute('aria-expanded', String(open));
    document.body.style.overflow = open ? 'hidden' : '';
  };

  menuButton.addEventListener('click', () => setOpen(true));
  closeButton?.addEventListener('click', () => setOpen(false));
  scrim?.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });
  // Picking a section closes the drawer — otherwise it stays open over the
  // panel that just became active.
  sidebar.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => setOpen(false)));
}

/* ==========================================================================
   Boot
   ========================================================================== */

async function boot() {
  mountHeader();
  mountFooter();
  account = await getAccount();

  if (!account.user) {
    redirectToAuth('signin', { replace: true });
    return;
  }
  if (account.profile?.role !== 'admin') {
    location.replace('./account');
    return;
  }

  document.querySelector('#admin-gate').classList.add('hidden');
  document.querySelector('#admin-shell').classList.remove('hidden');
  document.querySelector('#admin-user').textContent = account.user.email;
  document.querySelector('#admin-avatar').textContent = (account.profile?.full_name || account.user.email || 'A').trim().charAt(0).toUpperCase();

  wireDashSidebar();
  enhanceSelects('#admin-shell select', {
    'customer-role-filter': 'Role',
    'txn-provider': 'Payment provider',
    'products-category-filter': 'Category',
    'overview-vendor': 'Store',
    'overview-category': 'Category',
    'cms-new-type': 'Document type',
    'cms-type-filter': 'Filter by type',
    'ticket-status-filter': 'Status',
    'audit-entity-filter': 'Entity',
    'notif-audience': 'Audience',
  });

  document.querySelectorAll('#admin-signout').forEach((btn) => btn.addEventListener('click', async () => {
    await releaseCmsLock();
    await supabase.auth.signOut();
    location.href = './';
  }));

  activateScreen();
  await loadOverview();
  loadModeration().catch(() => { });
  renderIcons();
  finishPageLoader();
}

boot().catch((error) => {
  console.error('Admin initialization error:', error);
  toast(error.message || 'The admin console could not be loaded.', 'error');
  finishPageLoader();
});
