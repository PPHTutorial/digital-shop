/**
 * The Reviews tab on a product page: one page of reviews at a time, and on each
 * review likes, saves, a shareable link and a comment thread with replies.
 *
 * Everything renders inside #pd-reviews-list, so the prerendered product pages
 * need no markup of their own. Nothing is fetched until the tab is opened.
 *
 * Totals and names come from database functions (who liked or saved what is
 * private); see supabase/migrations/20261227000000_review_engagement.sql.
 */
import { supabase } from './client.js';
import { authUrl, escapeHtml, icon, renderIcons, toast } from './ui.js';
import { confirmDialog, emptyState, setButtonBusy } from './uikit.js';

const PAGE_SIZE = 10;
const THREAD_PAGE_SIZE = 10;
/** Replies deeper than this stop stepping right and name who they answer. */
const MAX_INDENT = 3;

const SORTS = [
  ['newest', 'Newest'],
  ['liked', 'Most liked'],
  ['highest', 'Highest rated'],
  ['lowest', 'Lowest rated'],
];

/** The on/off actions: which table each one writes, and what it changes on screen. */
const TOGGLES = {
  like: { table: 'review_likes', key: 'review_id', flag: 'viewer_liked', count: 'like_count' },
  save: { table: 'review_saves', key: 'review_id', flag: 'viewer_saved' },
  'like-comment': { table: 'review_comment_likes', key: 'comment_id', flag: 'viewer_liked', count: 'like_count' },
};

let host = null;
let product = null;
let sort = 'newest';
let requestId = 0;
const reviews = new Map(); // reviews on the current page, by id
const threads = new Map(); // review id -> comment thread state

export function starsHtml(value, size = 13) {
  const rounded = Math.round(value);
  let out = '';
  for (let i = 1; i <= 5; i++) {
    out += `<i data-lucide="star" width="${size}" height="${size}" class="${i <= rounded ? '' : 'is-empty'}"></i>`;
  }
  return out;
}

function timeAgo(iso) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  if (days < 7) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

const reviewPath = (id) => `/product/${encodeURIComponent(product.slug)}?review=${id}`;
const reviewEl = (id) => document.getElementById(`review-${id}`);

/** The signed-in user, or null after sending the visitor to sign in and back to this review. */
async function requireUser(reviewId) {
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) return session.user;
  window.location.assign(authUrl('signin', reviewPath(reviewId)));
  return null;
}

/* ==========================================================================
   Reviews
   ========================================================================== */
function toggleButtonHtml({ action, id, iconName, label, activeLabel = label, active, count }) {
  return `
    <button type="button" class="pd-act${active ? ' is-active' : ''}" data-act="${action}" data-id="${id}"
            data-label="${label}" data-active-label="${activeLabel}" aria-pressed="${active}">
      ${icon(iconName, 15)}<span class="pd-act__label">${active ? activeLabel : label}</span><span class="pd-act__count">${count || ''}</span>
    </button>`;
}

function reviewHtml(r) {
  return `
    <article class="pd-review-card" id="review-${r.id}" aria-label="Review by ${escapeHtml(r.reviewer_name)}">
      <div class="pd-review-head">
        <div class="pd-review-who">
          <span class="pd-review-name">${escapeHtml(r.reviewer_name)}</span>
          <span class="pd-review-verified">Verified Buyer</span>
        </div>
        <span class="pd-review-date">${timeAgo(r.created_at)}</span>
      </div>
      <span class="pd-stars" role="img" aria-label="${r.rating} out of 5 stars">${starsHtml(r.rating, 12)}</span>
      ${r.title ? `<h4 class="pd-review-title">${escapeHtml(r.title)}</h4>` : ''}
      ${r.body ? `<p class="pd-review-body">${escapeHtml(r.body)}</p>` : ''}
      <div class="pd-acts">
        ${toggleButtonHtml({ action: 'like', id: r.id, iconName: 'thumbs-up', label: 'Like', active: r.viewer_liked, count: r.like_count })}
        <button type="button" class="pd-act" data-act="comments" data-id="${r.id}" aria-expanded="false" aria-controls="thread-${r.id}">
          ${icon('message-square', 15)}<span class="pd-act__word">Comments</span><span class="pd-act__count">${r.comment_count || ''}</span>
        </button>
        <button type="button" class="pd-act" data-act="share" data-id="${r.id}">${icon('share-2', 15)}<span>Share</span></button>
        ${toggleButtonHtml({ action: 'save', id: r.id, iconName: 'bookmark', label: 'Save', activeLabel: 'Saved', active: r.viewer_saved })}
      </div>
      <div class="pd-thread" id="thread-${r.id}" data-review="${r.id}" hidden></div>
    </article>`;
}

function pagerHtml(page, pageCount) {
  if (pageCount <= 1) return '';
  const wanted = [...new Set([1, page - 1, page, page + 1, pageCount])].filter((p) => p >= 1 && p <= pageCount);
  let html = `<button type="button" class="store-page-btn" data-page="${page - 1}" ${page === 1 ? 'disabled' : ''} aria-label="Previous page">${icon('chevron-left', 16)}</button>`;
  let prev = 0;
  for (const p of wanted) {
    if (prev && p - prev > 1) html += '<span class="store-page-ellipsis">…</span>';
    html += `<button type="button" class="store-page-btn ${p === page ? 'is-active' : ''}" data-page="${p}" aria-label="Page ${p}" ${p === page ? 'aria-current="page"' : ''}>${p}</button>`;
    prev = p;
  }
  return `${html}<button type="button" class="store-page-btn" data-page="${page + 1}" ${page === pageCount ? 'disabled' : ''} aria-label="Next page">${icon('chevron-right', 16)}</button>`;
}

/** The sort row, list and pager are built once; loading a page only refills them. */
function mountShell() {
  host.innerHTML = `
    <div class="pd-reviews-bar">
      <p class="pd-reviews-range" tabindex="-1" aria-live="polite"></p>
      <label class="pd-reviews-sort"><span>Sort by</span>
        <select class="field !mt-0" aria-label="Sort reviews by">${SORTS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
      </label>
    </div>
    <div class="pd-review-cards" data-review-items></div>
    <nav class="store-pagination pd-reviews-pager" aria-label="Review pages"></nav>`;
}

async function loadPage(page, { focus = null, moveTo = null } = {}) {
  const mine = ++requestId;
  const items = host.querySelector('[data-review-items]');
  items.setAttribute('aria-busy', 'true');
  if (!items.children.length) items.innerHTML = '<div class="uk-skel pd-review-skel"></div>'.repeat(3);

  const { data, error } = await supabase.rpc('product_reviews', {
    p_product_id: product.id, p_page: page, p_page_size: PAGE_SIZE, p_sort: sort, p_focus: focus,
  });
  if (mine !== requestId) return; // a newer page or sort was asked for meanwhile
  items.removeAttribute('aria-busy');

  const range = host.querySelector('.pd-reviews-range');
  const pager = host.querySelector('.pd-reviews-pager');
  reviews.clear();
  threads.clear();

  if (error || !data) {
    range.textContent = '';
    pager.innerHTML = '';
    items.innerHTML = `
      <div class="soft-panel p-8 text-center" style="color:var(--text-muted)">
        <p>Reviews could not be loaded.</p>
        <button type="button" class="button mt-4" data-page="${page}">Try again</button>
      </div>`;
    return;
  }

  data.reviews.forEach((r) => reviews.set(r.id, r));
  const first = (data.page - 1) * data.page_size + 1;
  range.textContent = data.total
    ? `Showing ${first}–${first + data.reviews.length - 1} of ${data.total} review${data.total === 1 ? '' : 's'}`
    : '';
  host.querySelector('.pd-reviews-bar').classList.toggle('hidden', data.total < 2);
  items.innerHTML = data.total
    ? data.reviews.map(reviewHtml).join('')
    : emptyState({ icon: 'message-square', title: 'No reviews yet', body: 'Be the first to review this product.' });
  pager.innerHTML = pagerHtml(data.page, data.page_count);
  renderIcons();

  if (focus && reviews.has(focus)) {
    const card = reviewEl(focus);
    card.classList.add('is-linked');
    card.scrollIntoView({ block: 'start' });
  } else if (moveTo === 'top') {
    host.scrollIntoView({ block: 'start' });
    range.focus({ preventScroll: true });
  }
}

/* ==========================================================================
   Likes, saves and sharing
   ========================================================================== */
function paintToggle(action, item) {
  const { flag, count } = TOGGLES[action];
  // Looked up each time: the thread may have been redrawn since the click.
  const button = host.querySelector(`[data-act="${action}"][data-id="${item.id}"]`);
  if (!button) return;
  const on = item[flag];
  button.classList.toggle('is-active', on);
  button.setAttribute('aria-pressed', String(on));
  button.querySelector('.pd-act__label').textContent = on ? button.dataset.activeLabel : button.dataset.label;
  if (count) button.querySelector('.pd-act__count').textContent = item[count] || '';
}

async function toggle(action, item, reviewId) {
  const { table, key, flag, count } = TOGGLES[action];
  if (item.busy) return;
  item.busy = true;
  try {
    const user = await requireUser(reviewId);
    if (!user) return;

    const set = (on) => {
      item[flag] = on;
      if (count) item[count] += on ? 1 : -1;
      paintToggle(action, item);
    };
    const wasOn = item[flag];
    set(!wasOn); // shown at once, taken back only if saving fails

    const { error } = wasOn
      ? await supabase.from(table).delete().eq(key, item.id).eq('user_id', user.id)
      : await supabase.from(table).insert({ [key]: item.id, user_id: user.id });

    // 23505: already on, from another tab. The screen is right as it is.
    if (error && error.code !== '23505') {
      set(wasOn);
      toast('That did not save. Please try again.', 'error');
    } else if (action === 'save' && !wasOn) {
      toast('Review saved. Find it under Wishlist in your account.');
    }
  } finally {
    item.busy = false;
  }
}

async function shareReview(review) {
  const url = `${window.location.origin}${reviewPath(review.id)}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: `${review.reviewer_name}'s review of ${product.title}`, url });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return; // the visitor closed the share sheet
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link to this review copied.');
  } catch {
    toast('Could not copy the link.', 'error');
  }
}

/* ==========================================================================
   Comments
   ========================================================================== */
const threadEl = (reviewId) => document.getElementById(`thread-${reviewId}`);

function commentFormHtml({ parentId = '', label, text = '' }) {
  return `
    <form class="blog-comment-form" data-comment-form data-parent="${parentId}">
      <textarea rows="2" maxlength="2000" required aria-label="${escapeHtml(label)}" placeholder="${escapeHtml(label)}">${escapeHtml(text)}</textarea>
      <div class="pd-comment-form__foot">
        ${parentId ? '<button type="button" class="button !min-h-8 !px-3 text-xs" data-act="cancel-reply">Cancel</button>' : ''}
        <button type="submit" class="button button-primary !min-h-8 !px-3 text-xs font-bold">${parentId ? 'Reply' : 'Comment'}</button>
      </div>
    </form>`;
}

function commentHtml(comment, thread, childrenOf, depth) {
  const replies = childrenOf.get(comment.id) || [];
  const answering = depth > MAX_INDENT ? thread.comments.get(comment.parent_id)?.author_name : '';
  const body = comment.is_deleted
    ? '<p class="pd-comment__body is-deleted">This comment was deleted.</p>'
    : `
      <div class="pd-comment__head">
        <strong>${escapeHtml(comment.author_name)}</strong>
        ${comment.is_seller ? '<span class="pd-review-verified">Seller</span>' : ''}
        <span>${timeAgo(comment.created_at)}</span>
      </div>
      <p class="pd-comment__body">${answering ? `<span class="pd-comment__to">To ${escapeHtml(answering)}:</span> ` : ''}${escapeHtml(comment.body)}</p>
      <div class="pd-acts">
        ${toggleButtonHtml({ action: 'like-comment', id: comment.id, iconName: 'thumbs-up', label: 'Like', active: comment.viewer_liked, count: comment.like_count })}
        <button type="button" class="pd-act" data-act="reply" data-id="${comment.id}">Reply</button>
        ${comment.can_delete ? `<button type="button" class="pd-act pd-act--danger" data-act="delete-comment" data-id="${comment.id}">Delete</button>` : ''}
      </div>
      ${thread.replyTo === comment.id ? commentFormHtml({ parentId: comment.id, label: `Reply to ${comment.author_name}`, text: thread.replyText }) : ''}`;

  return `
    <li class="pd-comment" data-comment="${comment.id}">
      ${body}
      ${replies.length ? commentListHtml(replies, thread, childrenOf, depth + 1) : ''}
    </li>`;
}

function commentListHtml(list, thread, childrenOf, depth) {
  return `<ul class="pd-comments${depth > 0 && depth <= MAX_INDENT ? ' is-nested' : ''}">${
    list.map((c) => commentHtml(c, thread, childrenOf, depth)).join('')}</ul>`;
}

/** Redraws the comments only. The main comment box sits outside, so a half-written comment survives. */
function renderThread(reviewId) {
  const thread = threads.get(reviewId);
  const list = threadEl(reviewId)?.querySelector('[data-thread-list]');
  if (!thread || !list) return;

  const childrenOf = new Map();
  const sorted = [...thread.comments.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  for (const c of sorted) {
    if (!childrenOf.has(c.parent_id)) childrenOf.set(c.parent_id, []);
    childrenOf.get(c.parent_id).push(c);
  }
  const roots = childrenOf.get(null) || [];
  const remaining = thread.total - roots.length;

  list.innerHTML = roots.length
    ? commentListHtml(roots, thread, childrenOf, 0)
    : '<p class="pd-thread__note">No comments yet.</p>';
  if (remaining > 0) {
    list.insertAdjacentHTML('beforeend',
      `<button type="button" class="pd-act" data-act="more-comments" data-id="${reviewId}">Show more comments (${remaining})</button>`);
  }
  renderIcons();
}

async function loadComments(reviewId) {
  const thread = threads.get(reviewId);
  const { data, error } = await supabase.rpc('review_comment_threads', {
    p_review_id: reviewId, p_offset: thread.fetchedRoots, p_limit: THREAD_PAGE_SIZE,
  });
  if (threads.get(reviewId) !== thread) return; // the visitor moved to another page
  if (error || !data) {
    const list = threadEl(reviewId).querySelector('[data-thread-list]');
    if (thread.comments.size) toast('More comments could not be loaded.', 'error');
    else list.innerHTML = `<p class="pd-thread__note">Comments could not be loaded. <button type="button" class="pd-act" data-act="more-comments" data-id="${reviewId}">Try again</button></p>`;
    return;
  }
  thread.total = data.thread_count;
  for (const c of data.comments) {
    if (!c.parent_id) thread.fetchedRoots += 1;
    thread.comments.set(c.id, c);
  }
  renderThread(reviewId);
}

async function toggleThread(reviewId, button) {
  const panel = threadEl(reviewId);
  const opening = panel.hidden;
  panel.hidden = !opening;
  button.setAttribute('aria-expanded', String(opening));
  if (!opening || threads.has(reviewId)) return;

  threads.set(reviewId, { comments: new Map(), total: 0, fetchedRoots: 0, replyTo: null, replyText: '' });
  const { data: { session } } = await supabase.auth.getSession();
  panel.innerHTML = `
    ${session
      ? commentFormHtml({ label: 'Write a comment' })
      : `<p class="pd-thread__note"><a href="${escapeHtml(authUrl('signin', reviewPath(reviewId)))}">Sign in</a> to like, comment or reply.</p>`}
    <div data-thread-list><p class="pd-thread__note">Loading comments…</p></div>`;
  await loadComments(reviewId);
}

function changeCommentCount(reviewId, by) {
  const review = reviews.get(reviewId);
  review.comment_count += by;
  host.querySelector(`[data-act="comments"][data-id="${reviewId}"] .pd-act__count`).textContent = review.comment_count || '';
}

/** The database's own wording is written for readers when it raises one of these. */
const commentError = (error) => (['42501', '22023'].includes(error.code) ? error.message : 'That did not work. Please try again.');

async function postComment(form, reviewId) {
  const thread = threads.get(reviewId);
  const textarea = form.querySelector('textarea');
  const body = textarea.value.trim();
  if (!body) return;
  if (!(await requireUser(reviewId))) return;

  const button = form.querySelector('[type="submit"]');
  const parentId = form.dataset.parent || null;
  setButtonBusy(button, true, 'Posting…');
  const { data: comment, error } = await supabase.rpc('add_review_comment', {
    p_review_id: reviewId, p_body: body, p_parent_id: parentId,
  });
  setButtonBusy(button, false);
  if (error) { toast(commentError(error), 'error'); return; }
  if (threads.get(reviewId) !== thread) return;

  thread.comments.set(comment.id, { ...comment, local: true });
  if (parentId) {
    thread.replyTo = null;
    thread.replyText = '';
  } else {
    thread.total += 1;
    textarea.value = '';
  }
  changeCommentCount(reviewId, 1);
  renderThread(reviewId);
  host.querySelector(`[data-comment="${comment.id}"]`)?.scrollIntoView({ block: 'nearest' });
}

async function deleteComment(commentId, reviewId) {
  const thread = threads.get(reviewId);
  const confirmed = await confirmDialog({
    title: 'Delete this comment?', body: 'It cannot be restored. Replies to it stay.', confirmLabel: 'Delete',
  });
  if (!confirmed) return;

  const { data, error } = await supabase.rpc('delete_review_comment', { p_comment_id: commentId });
  if (error) { toast(commentError(error), 'error'); return; }
  if (threads.get(reviewId) !== thread) return;

  for (const id of data.removed) {
    const gone = thread.comments.get(id);
    if (gone && !gone.parent_id) {
      thread.total -= 1;
      if (!gone.local) thread.fetchedRoots -= 1; // keeps "show more" from skipping one
    }
    thread.comments.delete(id);
  }
  if (data.placeholder) thread.comments.get(data.placeholder).is_deleted = true;
  changeCommentCount(reviewId, -1);
  renderThread(reviewId);
}

/* ==========================================================================
   Wiring — delegated once, so redrawn cards and comments need no rebinding.
   ========================================================================== */
function wire() {
  host.addEventListener('click', (event) => {
    const pageButton = event.target.closest('[data-page]');
    if (pageButton) { loadPage(Number(pageButton.dataset.page), { moveTo: 'top' }); return; }

    const button = event.target.closest('[data-act]');
    if (!button) return;
    const { act, id } = button.dataset;
    const reviewId = button.closest('.pd-thread')?.dataset.review || id;
    const thread = threads.get(reviewId);

    if (act === 'like' || act === 'save') toggle(act, reviews.get(id), id);
    else if (act === 'share') shareReview(reviews.get(id));
    else if (act === 'comments') toggleThread(id, button);
    else if (act === 'more-comments') { button.disabled = true; loadComments(id).finally(() => { button.disabled = false; }); }
    else if (act === 'like-comment') toggle(act, thread.comments.get(id), reviewId);
    else if (act === 'delete-comment') deleteComment(id, reviewId);
    else if (act === 'cancel-reply') { thread.replyTo = null; thread.replyText = ''; renderThread(reviewId); }
    else if (act === 'reply') {
      requireUser(reviewId).then((user) => {
        if (!user) return;
        thread.replyTo = id;
        thread.replyText = '';
        renderThread(reviewId);
        host.querySelector(`[data-parent="${id}"] textarea`)?.focus();
      });
    }
  });

  host.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-comment-form]');
    if (!form) return;
    event.preventDefault();
    postComment(form, form.closest('.pd-thread').dataset.review);
  });

  // Remember a reply being typed, so loading more comments cannot wipe it.
  host.addEventListener('input', (event) => {
    const form = event.target.closest('[data-comment-form]');
    if (form?.dataset.parent) threads.get(form.closest('.pd-thread').dataset.review).replyText = event.target.value;
  });

  host.addEventListener('change', (event) => {
    if (!event.target.matches('.pd-reviews-sort select')) return;
    sort = event.target.value;
    loadPage(1);
  });
}

/** Builds the tab. Call once, when it is first opened; `focus` is a review id from a shared link. */
export function openReviews(forProduct, focus = null) {
  product = forProduct;
  host = document.querySelector('#pd-reviews-list');
  mountShell();
  wire();
  return loadPage(1, { focus });
}
