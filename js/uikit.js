/**
 * uikit — Phase 0 shared UI primitives.
 *
 * Framework-agnostic vanilla JS, mirroring the conventions in js/ui.js
 * (string-template mounting, `icon()`/`escapeHtml()` reuse, plain `export
 * function`s). Every page script includes this the same way it includes
 * ui.js: `<script type="module" src="./js/uikit.js"></script>` or an
 * `import { ... } from './uikit.js'` from another module.
 */
import { icon, escapeHtml, renderIcons, enhanceControls } from './ui.js';

// enhanceControls now lives in ui.js (it runs site-wide from mountHeader);
// re-exported here for the page scripts that import it from uikit.
export { enhanceControls } from './ui.js';

// Every openModal() call funnels arbitrary form markup (selects, checkboxes,
// radios, date inputs) into the DOM at once — enhance it immediately rather
// than waiting for the site-wide observer's next frame.
const enhanceModalControls = (scopeEl) => enhanceControls(scopeEl);

/* ==========================================================================
   Modal / dialog primitive
   ========================================================================== */

/**
 * Opens a generic `<dialog>` modal built from a title/body/footer, and
 * returns the dialog element plus a `close()` helper. Escape and backdrop
 * click both close it (native <dialog> behaviour); the caller is responsible
 * for removing the node from the DOM once done if it does not want it to
 * linger (usually not necessary — a repeat call reuses/replaces by id).
 */
export function openModal({ id, title, body = '', footer = '', danger = false, onClose } = {}) {
  document.querySelector(id ? `#${id}` : '.uk-modal[data-uk-transient]')?.remove();

  const dlg = document.createElement('dialog');
  if (id) dlg.id = id;
  else dlg.dataset.ukTransient = 'true';
  dlg.className = `uk-modal${danger ? ' uk-modal--danger' : ''}`;
  dlg.innerHTML = `
    <div class="uk-modal__head">
      <div>
        <h3>${escapeHtml(title || '')}</h3>
      </div>
      <button type="button" class="uk-modal__close" aria-label="Close">${icon('x', 16)}</button>
    </div>
    <div class="uk-modal__body">${body}</div>
    ${footer ? `<div class="uk-modal__foot">${footer}</div>` : ''}
  `;
  document.body.append(dlg);
  renderIcons();
  enhanceModalControls(dlg);

  const close = () => {
    dlg.close();
  };
  dlg.querySelector('.uk-modal__close').addEventListener('click', close);
  dlg.addEventListener('close', () => {
    onClose?.();
    dlg.remove();
  });
  // Clicking the ::backdrop lands directly on the <dialog> element itself.
  dlg.addEventListener('click', (event) => {
    if (event.target === dlg) close();
  });

  dlg.showModal();
  return { dialog: dlg, close };
}

/* ==========================================================================
   Confirmation dialog (destructive-action pattern)
   ========================================================================== */

/**
 * confirmDialog({title, body, confirmLabel, cancelLabel, danger}) -> Promise<boolean>
 * Resolves true if the user confirms, false on cancel/dismiss/Escape.
 */
export function confirmDialog({ title = 'Are you sure?', body = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = true } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const { dialog, close } = openModal({
      title,
      body: `<p>${escapeHtml(body)}</p>`,
      danger,
      footer: `
        <button type="button" class="button" data-uk-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="button ${danger ? 'button-danger' : 'button-primary'}" data-uk-confirm>${escapeHtml(confirmLabel)}</button>
      `,
      onClose: () => {
        if (!settled) { settled = true; resolve(false); }
      },
    });
    dialog.querySelector('[data-uk-cancel]').addEventListener('click', () => close());
    dialog.querySelector('[data-uk-confirm]').addEventListener('click', () => {
      settled = true;
      resolve(true);
      close();
    });
  });
}

/* ==========================================================================
   Tooltip primitive
   ========================================================================== */

/**
 * Attaches a CSS-driven tooltip to `el`. Nothing to tear down — it is pure
 * markup (`.uk-tip` + `data-uk-tip`), this helper just applies it.
 */
export function attachTooltip(el, text) {
  if (!el) return;
  el.classList.add('uk-tip');
  el.setAttribute('data-uk-tip', text);
  if (!el.hasAttribute('tabindex') && !['A', 'BUTTON', 'INPUT'].includes(el.tagName)) {
    el.setAttribute('tabindex', '0');
  }
}

/* ==========================================================================
   Popover primitive (generalizes the account-popover pattern)
   ========================================================================== */

let popoverWired = false;
const openPopovers = new Set();

function closeAllPopovers(except) {
  openPopovers.forEach((p) => {
    if (p !== except) { p.classList.remove('is-open'); openPopovers.delete(p); }
  });
}

/**
 * Wires `trigger` to toggle a `.uk-popover` panel of `contentHtml`, anchored
 * under the trigger. Returns {panel, open, close, toggle}. Panel is appended
 * once next to the trigger's parent and repositioned on open.
 */
export function attachPopover(trigger, contentHtml, { align = 'left' } = {}) {
  if (!trigger) return null;
  const panel = document.createElement('div');
  panel.className = 'uk-popover';
  panel.innerHTML = contentHtml;
  trigger.style.position ||= 'relative';
  const anchor = trigger.closest('[data-uk-popover-anchor]') || trigger.parentElement || trigger;
  if (getComputedStyle(anchor).position === 'static') anchor.style.position = 'relative';
  anchor.append(panel);
  panel.style.top = 'calc(100% + 8px)';
  if (align === 'right') panel.style.right = '0';
  else panel.style.left = '0';

  const open = () => { closeAllPopovers(panel); panel.classList.add('is-open'); openPopovers.add(panel); renderIcons(); };
  const close = () => { panel.classList.remove('is-open'); openPopovers.delete(panel); };
  const toggle = () => (panel.classList.contains('is-open') ? close() : open());

  trigger.addEventListener('click', (event) => { event.stopPropagation(); toggle(); });

  if (!popoverWired) {
    popoverWired = true;
    document.addEventListener('click', () => closeAllPopovers());
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeAllPopovers(); });
  }
  panel.addEventListener('click', (event) => event.stopPropagation());

  return { panel, open, close, toggle };
}

/* ==========================================================================
   Row-action menu — collapses a row of table-action buttons into a single
   "⋯" trigger + a fixed-positioned menu (fixed, so `.uk-table-wrap`'s
   `overflow: auto` cannot clip it). Pair `rowMenu()` (markup, used inside a
   renderDataTable `rowActions`) with `wireRowMenus()` (behaviour, called on
   the table host afterwards).
   ========================================================================== */

let openRowMenu = null;
function closeRowMenu() {
  if (!openRowMenu) return;
  openRowMenu.panel.remove();
  openRowMenu = null;
}
let rowMenuWired = false;

/**
 * @param {Array<{label?:string, icon?:string, act?:string, id?:string|number,
 *   data?:Record<string,string|number>, danger?:boolean, sep?:boolean}>} items
 */
export function rowMenu(items = []) {
  const body = items.filter(Boolean).map((it) => {
    if (it.sep) return '<span class="uk-popover__sep"></span>';
    const extra = Object.entries(it.data || {}).map(([k, v]) => `data-${k}="${escapeHtml(String(v))}"`).join(' ');
    return `<button type="button" class="${it.danger ? 'is-danger' : ''}" data-act="${escapeHtml(it.act || '')}" data-id="${escapeHtml(String(it.id ?? ''))}" ${extra}>${it.icon ? icon(it.icon, 14) : ''}${escapeHtml(it.label || '')}</button>`;
  }).join('');
  return `<div class="uk-rowmenu">
    <button type="button" class="uk-rowmenu__trigger" data-uk-rowmenu aria-label="Row actions">${icon('more-horizontal', 16)}</button>
    <div class="uk-rowmenu__tpl" hidden>${body}</div>
  </div>`;
}

/**
 * @param {Element} host  the element renderDataTable rendered into
 * @param {Record<string, (id:string, btn:HTMLButtonElement)=>void>} handlers
 *        keyed by the item `act`; receives the item id and the clicked button
 *        (read `btn.dataset.*` for any extra `data`).
 */
export function wireRowMenus(host, handlers = {}) {
  closeRowMenu(); // drop any menu left open by a previous render of this table
  if (!rowMenuWired) {
    rowMenuWired = true;
    document.addEventListener('click', closeRowMenu);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRowMenu(); });
    window.addEventListener('resize', closeRowMenu);
    window.addEventListener('scroll', closeRowMenu, true);
  }
  host.querySelectorAll('.uk-rowmenu').forEach((menu) => {
    const trigger = menu.querySelector('[data-uk-rowmenu]');
    const tpl = menu.querySelector('.uk-rowmenu__tpl');
    if (!trigger || !tpl) return;
    const html = tpl.innerHTML;
    tpl.remove();
    trigger.addEventListener('click', (event) => {
      event.stopPropagation();
      if (openRowMenu?.trigger === trigger) { closeRowMenu(); return; }
      closeRowMenu();
      const panel = document.createElement('div');
      panel.className = 'uk-popover uk-popover--fixed is-open';
      panel.innerHTML = html;
      document.body.append(panel);
      const r = trigger.getBoundingClientRect();
      let left = Math.max(8, r.right - panel.offsetWidth);
      let top = r.bottom + 6;
      if (top + panel.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - panel.offsetHeight - 6);
      panel.style.left = `${Math.round(left)}px`;
      panel.style.top = `${Math.round(top)}px`;
      panel.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-act]');
        closeRowMenu();
        if (btn) handlers[btn.dataset.act]?.(btn.dataset.id, btn);
      });
      renderIcons();
      openRowMenu = { trigger, panel };
    });
  });
}

/* ==========================================================================
   Skeleton loaders
   ========================================================================== */

/** Inline/section skeleton: a grid of product-card-shaped placeholders. */
export function skeletonCardGrid(count = 4) {
  const card = `
    <div class="uk-skel-card">
      <div class="uk-skel uk-skel-card__media"></div>
      <div class="uk-skel-card__body">
        <div class="uk-skel uk-skel-line" style="width:40%"></div>
        <div class="uk-skel uk-skel-line" style="width:85%"></div>
        <div class="uk-skel uk-skel-line" style="width:55%"></div>
      </div>
    </div>`;
  return `<div class="uk-skel-grid">${card.repeat(count)}</div>`;
}

/** Renders a skeleton grid into `host` immediately. */
export function paintSkeletonGrid(host, count = 4) {
  if (host) host.innerHTML = skeletonCardGrid(count);
}

/** Small inline spinner for in-place async state, e.g. inside a stat tile. */
export function inlineSpinner(label = '') {
  return `<span class="uk-spin" role="status" aria-label="${escapeHtml(label || 'Loading')}"></span>${label ? ` <span>${escapeHtml(label)}</span>` : ''}`;
}

/** Button "Saving…"-style loading state; mirrors ui.js's setButtonLoading but keeps the uikit spinner visuals. */
export function setButtonBusy(button, busy, busyLabel = 'Saving…') {
  if (!button) return;
  if (busy) {
    button.dataset.ukLabel = button.dataset.ukLabel || button.innerHTML;
    button.disabled = true;
    button.classList.add('uk-btn-loading');
    button.innerHTML = `${inlineSpinner()} ${escapeHtml(busyLabel)}`;
  } else {
    button.disabled = false;
    button.classList.remove('uk-btn-loading');
    if (button.dataset.ukLabel) button.innerHTML = button.dataset.ukLabel;
  }
}

/* ==========================================================================
   Empty state
   ========================================================================== */

export function emptyState({ icon: iconName = 'inbox', title, body = '', ctaLabel, ctaHref } = {}) {
  return `
    <div class="uk-empty">
      <span class="uk-empty__icon">${icon(iconName, 26)}</span>
      <strong class="uk-empty__title">${escapeHtml(title || '')}</strong>
      ${body ? `<p class="uk-empty__body">${escapeHtml(body)}</p>` : ''}
      ${ctaLabel && ctaHref ? `<a class="button button-primary uk-empty__cta" href="${escapeHtml(ctaHref)}">${escapeHtml(ctaLabel)}</a>` : ''}
    </div>`;
}

/* ==========================================================================
   Status / badge pill — one color-mapping helper reused across every
   status field in the data model (orders, vendors, campaigns, reviews,
   tickets, CMS documents, payouts...).
   ========================================================================== */

const STATUS_MAP = {
  // success / positive
  paid: 'success', approved: 'success', active: 'success', published: 'success',
  completed: 'success', verified: 'success', available: 'success', closed: 'success',
  // warning / in-progress
  pending: 'warning', processing: 'warning', draft: 'warning', requested: 'warning',
  changed: 'warning', open: 'warning',
  // danger / negative
  failed: 'danger', rejected: 'danger', suspended: 'danger', cancelled: 'danger',
  refunded: 'danger', reversed: 'danger', blocked: 'danger', terminated: 'danger',
  removed: 'danger',
  // info / neutral-but-notable
  unpublished: 'info', paused: 'info',
  // admin tiers
  super_admin: 'danger', admin: 'success', moderator: 'info', support: 'neutral',
  // store team roles
  owner: 'success', manager: 'info', staff: 'neutral',
};

/** status string -> uk-badge variant (success/warning/danger/info/neutral). */
export function statusVariant(status) {
  return STATUS_MAP[String(status || '').toLowerCase()] || 'neutral';
}

/** Renders a `<span class="uk-badge uk-badge--…">` for any status string. */
export function statusBadge(status, label) {
  const variant = statusVariant(status);
  return `<span class="uk-badge uk-badge--${variant}">${escapeHtml(label || status || '—')}</span>`;
}

/* ==========================================================================
   Tabs primitive
   ========================================================================== */

/**
 * Wires a tab list to its panels. `root` must contain `[data-uk-tab]`
 * buttons (each with a matching `data-uk-tab-panel` target elsewhere in the
 * document) — used for dashboard sub-navigation (vendor/admin consoles).
 *
 * When there are 5+ tabs (or `root` carries `data-tabs-collapse`), a
 * dropdown trigger is injected: below the `--bp-lg` breakpoint the strip
 * collapses into a popover so the tabs never wrap into an unreadable block.
 * Purely additive — the trigger is `display:none` on wide screens.
 *
 * Pass `url` (tabInQuery() or viewInQuery()) to give every tab its own address.
 * Tabs whose button is `hidden` cannot be opened from the address.
 */
export function initTabs(root, { onChange, url } = {}) {
  if (!root) return;
  const buttons = [...root.querySelectorAll('[data-uk-tab]')];
  const list = root.querySelector('.uk-tabs__list');

  const collapsible = !!list && (buttons.length >= 5 || root.hasAttribute('data-tabs-collapse'));
  let toggle = null;
  let setOpen = () => {};
  if (collapsible) {
    root.classList.add('uk-tabs', 'uk-tabs--collapse');
    // Wrap the trigger + list in their own head so the collapsed dropdown
    // anchors just under the toggle, not the full height of the panel (which
    // otherwise pushes it below all the tab content).
    const head = document.createElement('div');
    head.className = 'uk-tabs__collapse-head';
    root.insertBefore(head, list);
    head.appendChild(list);
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'uk-tabs__toggle';
    toggle.setAttribute('aria-haspopup', 'true');
    toggle.setAttribute('aria-expanded', 'false');
    head.insertBefore(toggle, list);
    setOpen = (open) => {
      root.classList.toggle('is-tabs-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      setOpen(!root.classList.contains('is-tabs-open'));
    });
    list.addEventListener('click', (event) => { if (event.target.closest('[data-uk-tab]')) setOpen(false); });
    document.addEventListener('click', (event) => { if (!root.contains(event.target)) setOpen(false); });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
  }

  let current = null;
  const activate = (key) => {
    current = key;
    buttons.forEach((b) => b.classList.toggle('is-active', b.dataset.ukTab === key));
    root.querySelectorAll('[data-uk-tab-panel]').forEach((p) => {
      p.classList.toggle('is-active', p.dataset.ukTabPanel === key);
    });
    if (toggle) {
      const active = buttons.find((b) => b.dataset.ukTab === key);
      if (active) toggle.innerHTML = active.innerHTML;
    }
    onChange?.(key);
  };
  const first = root.querySelector('[data-uk-tab].is-active')?.dataset.ukTab || buttons[0]?.dataset.ukTab;
  const fromUrl = () => {
    const key = url?.read();
    return buttons.some((b) => b.dataset.ukTab === key && !b.hidden) ? key : first;
  };
  buttons.forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.ukTab;
    if (url && key !== current) history.pushState(null, '', url.href(key === first ? '' : key));
    activate(key);
  }));
  // Back and forward move between tabs.
  if (url) window.addEventListener('popstate', () => { if (fromUrl() !== current) activate(fromUrl()); });
  if (first) activate(fromUrl());
  return { activate };
}

/**
 * Where a tab strip keeps its open tab: read() gives the tab named by the
 * address, href(key) the address for a tab ('' for the first one, which keeps
 * the page's plain address).
 */

/** /account?tab=orders. `drop` lists other parameters that only make sense on the tab being left. */
export function tabInQuery({ drop = [] } = {}) {
  return {
    read: () => new URLSearchParams(window.location.search).get('tab'),
    href(key) {
      const address = new URL(window.location.href);
      drop.forEach((name) => address.searchParams.delete(name));
      if (key) address.searchParams.set('tab', key); else address.searchParams.delete('tab');
      return address.href;
    },
  };
}

/** /admin?tab=moderation&view=payouts, for tabs inside a screen that is itself a tab. */
export function viewInQuery(screen) {
  const params = () => new URLSearchParams(window.location.search);
  return {
    read: () => (params().get('tab') === screen ? params().get('view') : null),
    href(key) {
      const address = new URL(window.location.href);
      if (key) address.searchParams.set('view', key); else address.searchParams.delete('view');
      return address.href;
    },
  };
}

/* ==========================================================================
   Data table primitive — sortable header click, row-actions slot,
   pagination footer. Consumer supplies columns + a page of rows; this stays
   presentation-only (no fetching), so it works the same in front of a
   Supabase query or a plain in-memory array.
   ========================================================================== */

/**
 * renderDataTable(host, {columns, rows, page, pageSize, total, sortKey, sortDir,
 *   onSort, onPage, rowActions, emptyMessage})
 * - columns: [{key, label, sortable, render?(row)}]
 * - rowActions?(row) -> html string, rendered right-aligned in its own column
 */
export function renderDataTable(host, opts) {
  if (!host) return;
  const {
    columns, rows = [], page = 1, pageSize = 20, total = rows.length,
    sortKey, sortDir = 'asc', onSort, onPage, rowActions, emptyMessage = 'Nothing to show yet.',
  } = opts;

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const headHtml = columns.map((col) => {
    const sorted = col.key === sortKey;
    return `<th ${col.sortable ? `data-sortable data-key="${col.key}"` : ''} class="${sorted ? 'is-sorted' : ''}">
      ${escapeHtml(col.label)}
      ${col.sortable ? `<span class="uk-sort-icon">${sorted ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}</span>` : ''}
    </th>`;
  }).join('') + (rowActions ? '<th></th>' : '');

  const bodyHtml = rows.length
    ? rows.map((row) => `
        <tr>
          ${columns.map((col) => `<td>${col.render ? col.render(row) : escapeHtml(row[col.key] ?? '—')}</td>`).join('')}
          ${rowActions ? `<td><div class="uk-table__actions">${rowActions(row)}</div></td>` : ''}
        </tr>`).join('')
    : `<tr><td colspan="${columns.length + (rowActions ? 1 : 0)}">${emptyState({ icon: 'inbox', title: 'No results', body: emptyMessage })}</td></tr>`;

  host.innerHTML = `
    <div class="uk-table-wrap">
      <table class="uk-table">
        <thead><tr>${headHtml}</tr></thead>
        <tbody>${bodyHtml}</tbody>
      </table>
      <div class="uk-table-foot">
        <span>${total ? `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : 'No rows'}</span>
        <div style="display:flex;gap:6px;align-items:center">
          <button type="button" class="uk-page-btn" data-uk-prev ${page <= 1 ? 'disabled' : ''} aria-label="Previous page">${icon('chevron-left', 15)}</button>
          <span>${page} / ${pageCount}</span>
          <button type="button" class="uk-page-btn" data-uk-next ${page >= pageCount ? 'disabled' : ''} aria-label="Next page">${icon('chevron-right', 15)}</button>
        </div>
      </div>
    </div>`;

  host.querySelectorAll('th[data-sortable]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key;
      const nextDir = key === sortKey && sortDir === 'asc' ? 'desc' : 'asc';
      onSort?.(key, nextDir);
    });
  });
  host.querySelector('[data-uk-prev]')?.addEventListener('click', () => page > 1 && onPage?.(page - 1));
  host.querySelector('[data-uk-next]')?.addEventListener('click', () => page < pageCount && onPage?.(page + 1));

  renderIcons();
}

/* ==========================================================================
   Theme toggle (light / dark / system) — the implementation lives in ui.js
   (so the site-wide header bootstrap can call it without a circular import);
   re-exported here for the callers that already reach for it via uikit.
   ========================================================================== */

export { getStoredTheme, applyTheme, setTheme, initTheme } from './ui.js';
