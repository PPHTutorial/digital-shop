import { supabase } from './client.js';
import { escapeHtml, finishPageLoader, getAccount, icon, mountFooter, mountHeader, renderIcons, setButtonLoading, setCanonical, setJsonLd, SITE_ORIGIN, toast, authUrl } from './ui.js';
import { wishlistButton, loadWishlist, paintWishlist, wireWishlist } from './wishlist.js';
import { AD_LISTING_COLS, stripAdListings } from './ad-listing.js';

const PAGE_SIZE = 9;
let allPosts = [];
let currentPage = 1;

let currentPostId = null;
let currentUser = null;
let engagement = { like_count: 0, viewer_liked: false, viewer_saved: false, comment_count: 0, comments: [] };
let listingCounts = new Map();

function cardStatsHtml(postId) {
  const c = listingCounts.get(postId);
  if (!c) return '';
  const items = [
    `<span class="blog-card__stat" title="Likes">${icon('heart', 13)}<span>${Number(c.like_count || 0)}</span></span>`,
    `<span class="blog-card__stat" title="Comments">${icon('message-circle', 13)}<span>${Number(c.comment_count || 0)}</span></span>`,
  ];
  if (c.save_count !== undefined && c.save_count !== null) {
    items.push(`<span class="blog-card__stat" title="Saves">${icon('bookmark', 13)}<span>${Number(c.save_count || 0)}</span></span>`);
  }
  return `<span class="blog-card__stats">${items.join('')}</span>`;
}

function formatDate(iso) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function timeAgo(iso) {
  const then = new Date(iso).getTime();
  const days = Math.floor((Date.now() - then) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return '1 day ago';
  if (days < 7) return `${days} days ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`;
  return formatDate(iso);
}

function readTimeFor(html) {
  const words = String(html || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  return `${Math.max(1, Math.round(words / 200))} min read`;
}

function blogCardHtml(post) {
  const href = `./blog/${encodeURIComponent(post.slug)}`;
  return `
    <article class="blog-card is-clickable">
      <span class="blog-card__cover">
        ${post.cover_url ? `<img src="${escapeHtml(post.cover_url)}" alt="${escapeHtml(post.title)}" loading="lazy">` : ''}
      </span>
      <span class="blog-card__body">
        <h3>${escapeHtml(post.title)}</h3>
        ${post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''}
        <span class="blog-card__foot">
          <span>${formatDate(post.published_at)}</span>
          ${cardStatsHtml(post.id)}
        </span>
      </span>
      <a class="blog-card__link" href="${href}"><span class="sr-only">${escapeHtml(post.title)}</span></a>
    </article>`;
}

function renderFeatured(post) {
  const host = document.querySelector('#blog-featured-wrap');
  if (!host) return;
  if (!post) { host.innerHTML = ''; return; }

  const href = `./blog/${encodeURIComponent(post.slug)}`;
  host.innerHTML = `
    <article class="blog-featured is-clickable">
      <span class="blog-featured__cover">
        ${post.cover_url ? `<img src="${escapeHtml(post.cover_url)}" alt="${escapeHtml(post.title)}" loading="lazy">` : ''}
      </span>
      <div class="blog-featured__meta">
        <span class="blog-badge">Latest Publication</span>
        <h3>${escapeHtml(post.title)}</h3>
        ${post.excerpt ? `<p>${escapeHtml(post.excerpt)}</p>` : ''}
        <div class="blog-featured__foot">
          <span class="blog-featured__date">${formatDate(post.published_at)}</span>
          ${cardStatsHtml(post.id)}
        </div>
      </div>
      <a class="blog-card__link" href="${href}"><span class="sr-only">${escapeHtml(post.title)}</span></a>
    </article>`;
}

function renderGrid() {
  const host = document.querySelector('#blog-grid');
  const loadMoreRow = document.querySelector('#blog-grid-loadmore');
  if (!host) return;

  const rest = allPosts.slice(1);
  if (!rest.length) {
    host.innerHTML = allPosts.length
      ? ''
      : '<p class="col-span-full py-12 text-center text-sm" style="color:var(--text-muted)">New journal articles are coming soon.</p>';
    loadMoreRow?.classList.add('hidden');
    return;
  }

  // currentPage counts how many pages' worth are visible so far (cumulative,
  // not a jump-to-page control) — "Load more" just grows it by one page.
  const visibleCount = currentPage * PAGE_SIZE;
  const subset = rest.slice(0, visibleCount);
  host.innerHTML = subset.map(blogCardHtml).join('');
  renderIcons();

  if (loadMoreRow) {
    const remaining = rest.length - subset.length;
    loadMoreRow.classList.toggle('hidden', remaining <= 0);
    const countEl = document.querySelector('#blog-grid-count');
    if (countEl) countEl.textContent = remaining > 0 ? `Showing ${subset.length} of ${rest.length}` : '';
  }
}

function wireSubscribeForm() {
  document.querySelector('#subscribe-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = new FormData(e.currentTarget).get('email');
    const button = e.currentTarget.querySelector('button');
    setButtonLoading(button, true, 'Subscribing…');
    const { error: subError } = await supabase.from('subscribers').insert({ email });
    setButtonLoading(button, false);
    const status = document.querySelector('#subscribe-status');
    if (subError && subError.code !== '23505') {
      if (status) { status.textContent = 'Unable to subscribe. Please try again.'; status.className = 'status-line error px-6 pb-4'; }
      toast('Unable to subscribe. Please try again.', 'error');
    } else {
      if (status) { status.textContent = 'Thank you for subscribing to Digistorify updates!'; status.className = 'status-line success px-6 pb-4'; }
      e.currentTarget.reset();
    }
  });
}

/* ==========================================================================
   Related products — a blog post has no category of its own, so this is a
   generic "keep shopping" cross-sell rather than a topical match.
   ========================================================================== */
function relatedProductCardHtml(p) {
  const hasDiscount = p.original_price && Number(p.original_price) > Number(p.price);
  const href = `./product/${encodeURIComponent(p.slug || p.id)}`;
  return `
    <article class="catalog-card is-clickable" data-product-id="${p.id}">
      <span class="catalog-card__media">
        ${p.cover_url
          ? `<img src="${escapeHtml(p.cover_url)}" alt="${escapeHtml(p.title)}" loading="lazy">`
          : `<span class="catalog-card__placeholder"><i data-lucide="file-text" width="26" height="26"></i></span>`}
        ${p.is_featured ? `<span class="catalog-card__badges"><span class="catalog-card__badge catalog-card__badge--featured">Featured</span></span>` : ''}
      </span>
      ${wishlistButton(p.id, p.title)}
      <span class="catalog-card__body">
        <h3 class="catalog-card__title">${escapeHtml(p.title)}</h3>
        ${p.short_description ? `<span class="catalog-card__blurb">${escapeHtml(p.short_description)}</span>` : ''}
      </span>
      <span class="catalog-card__foot">
        <span class="catalog-card__price">
          ${hasDiscount ? `<span class="price-original">${p.currency} ${Number(p.original_price).toFixed(2)}</span>` : ''}
          <strong>${p.currency} ${Number(p.price).toFixed(2)}</strong>
        </span>
        <span class="catalog-card__go">${icon('arrow-right', 15)}</span>
      </span>
      <a class="catalog-card__link" href="${href}"><span class="sr-only">${escapeHtml(p.title)}</span></a>
    </article>`;
}

async function renderRelatedProducts() {
  const host = document.querySelector('#blog-related-grid');
  const section = document.querySelector('#blog-related');
  if (!host || !section) return;

  const { data } = await supabase
    .from('products')
    .select('id,title,slug,short_description,price,original_price,currency,cover_url,is_featured' + AD_LISTING_COLS)
    .eq('is_published', true)
    .order('is_featured', { ascending: false })
    .order('purchase_count', { ascending: false })
    .limit(8);

  const products = stripAdListings(data || []).slice(0, 4);
  if (!products.length) return;
  section.classList.remove('hidden');
  host.innerHTML = products.map(relatedProductCardHtml).join('');
  await loadWishlist();
  paintWishlist(host);
  wireWishlist(host);
  renderIcons();
}

/* ==========================================================================
   Comments — recursive threaded replies so replies to replies render and
   can be replied to and liked as well.
   ========================================================================== */
const BLOG_MAX_INDENT = 3;

function commentRowHtml(comment, byParent, depth = 0, parentAuthor = null) {
  const canManage = comment.is_own;
  const children = byParent.get(comment.id) || [];
  const nextIndent = depth < BLOG_MAX_INDENT;
  const likeCount = Number(comment.like_count || 0);
  const childrenHtml = children.length
    ? `<div class="blog-comment__replies${nextIndent ? ' is-nested' : ''}">${children.map((child) => commentRowHtml(child, byParent, depth + 1, comment.author_name)).join('')}</div>`
    : '';
  return `
    <div class="blog-comment" data-comment-id="${comment.id}">
      <div class="blog-comment__head">
        <strong>${escapeHtml(comment.author_name)}</strong>
        ${depth >= BLOG_MAX_INDENT && parentAuthor ? `<span class="blog-comment__to">replying to ${escapeHtml(parentAuthor)}</span>` : ''}
        <span class="blog-comment__dot" aria-hidden="true">·</span>
        <span>${timeAgo(comment.created_at)}</span>
      </div>
      <p class="blog-comment__body">${escapeHtml(comment.body)}</p>
      <div class="blog-comment__actions">
        ${likeCount || comment.viewer_liked !== undefined ? `<button type="button" class="blog-comment__action-btn${comment.viewer_liked ? ' is-active' : ''}" data-like-comment="${comment.id}" aria-pressed="${Boolean(comment.viewer_liked)}">${comment.viewer_liked ? 'Liked' : 'Like'}${likeCount ? ` · ${likeCount}` : ''}</button>` : ''}
        <button type="button" class="blog-comment__reply-btn" data-reply-to="${comment.id}">Reply</button>
        ${canManage ? `<button type="button" class="blog-comment__delete-btn" data-delete-comment="${comment.id}">Delete</button>` : ''}
      </div>
      <div class="blog-comment__reply-form-slot" data-reply-slot="${comment.id}"></div>
      ${childrenHtml}
    </div>`;
}

function renderComments() {
  const host = document.querySelector('#blog-comments-list');
  if (!host) return;

  document.querySelector('#blog-comments-title').textContent = `Comments (${engagement.comment_count})`;

  const byParent = new Map();
  const roots = [];
  for (const c of engagement.comments) {
    if (c.parent_id) {
      if (!byParent.has(c.parent_id)) byParent.set(c.parent_id, []);
      byParent.get(c.parent_id).push(c);
    } else {
      roots.push(c);
    }
  }

  if (!roots.length) {
    host.innerHTML = '<p class="text-sm py-6" style="color:var(--text-muted)">No comments yet. Be the first to share your thoughts.</p>';
    return;
  }

  host.innerHTML = roots.map((root) => commentRowHtml(root, byParent, 0, null)).join('');
  renderIcons();
}

function replyFormHtml(parentId) {
  return `
    <form class="blog-comment-form blog-comment-form--reply" data-reply-form="${parentId}">
      <textarea rows="2" placeholder="Write a reply…" maxlength="2000" required></textarea>
      <div class="flex items-center gap-2">
        <button type="submit" class="button button-primary !min-h-8 !px-3 text-xs font-bold">Reply</button>
        <button type="button" class="button !min-h-8 !px-3 text-xs" data-cancel-reply="${parentId}">Cancel</button>
      </div>
    </form>`;
}

async function loadEngagement(postId) {
  const { data, error } = await supabase.rpc('blog_post_engagement', { p_post_id: postId });
  if (error || !data) return;
  engagement = {
    like_count: data.like_count || 0,
    viewer_liked: Boolean(data.viewer_liked),
    viewer_saved: Boolean(data.viewer_saved),
    comment_count: data.comment_count || 0,
    comments: data.comments || [],
  };
  paintEngagement();
  renderComments();
}

/**
 * The action row is duplicated (top of the article and above comments), so
 * every paint/wire step here loops over all matches instead of assuming one.
 */
function paintEngagement() {
  document.querySelectorAll('.js-blog-like').forEach((btn) => {
    btn.classList.toggle('is-active', engagement.viewer_liked);
    btn.setAttribute('aria-pressed', String(engagement.viewer_liked));
  });
  document.querySelectorAll('.js-blog-like-count').forEach((el) => { el.textContent = engagement.like_count; });

  document.querySelectorAll('.js-blog-save').forEach((btn) => {
    btn.classList.toggle('is-active', engagement.viewer_saved);
    btn.setAttribute('aria-pressed', String(engagement.viewer_saved));
  });
  document.querySelectorAll('.js-blog-save-label').forEach((el) => { el.textContent = engagement.viewer_saved ? 'Saved' : 'Save'; });

  document.querySelectorAll('.js-blog-comment-count').forEach((el) => { el.textContent = engagement.comment_count; });
}

function signInRedirectUrl() {
  return authUrl('signin');
}

async function toggleLike() {
  if (!currentUser) { window.location.href = signInRedirectUrl(); return; }
  const wasLiked = engagement.viewer_liked;
  engagement.viewer_liked = !wasLiked;
  engagement.like_count += wasLiked ? -1 : 1;
  paintEngagement();
  try {
    if (wasLiked) {
      const { error } = await supabase.from('blog_post_likes').delete().eq('post_id', currentPostId).eq('user_id', currentUser.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('blog_post_likes').insert({ post_id: currentPostId, user_id: currentUser.id });
      if (error) throw error;
    }
  } catch (err) {
    engagement.viewer_liked = wasLiked;
    engagement.like_count += wasLiked ? 1 : -1;
    paintEngagement();
    toast(err.message || 'That did not save. Please try again.', 'error');
  }
}

async function toggleSave() {
  if (!currentUser) { window.location.href = signInRedirectUrl(); return; }
  const wasSaved = engagement.viewer_saved;
  engagement.viewer_saved = !wasSaved;
  paintEngagement();
  try {
    if (wasSaved) {
      const { error } = await supabase.from('blog_post_saves').delete().eq('post_id', currentPostId).eq('user_id', currentUser.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('blog_post_saves').insert({ post_id: currentPostId, user_id: currentUser.id });
      if (error) throw error;
      toast('Saved to your reading list.');
    }
  } catch (err) {
    engagement.viewer_saved = wasSaved;
    paintEngagement();
    toast(err.message || 'That did not save. Please try again.', 'error');
  }
}

async function shareArticle() {
  const url = window.location.href;
  const title = document.querySelector('#blog-article-title')?.textContent || 'Digistorify Journal';
  if (navigator.share) {
    try { await navigator.share({ title, url }); } catch { /* user cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied to clipboard.');
  } catch {
    toast('Could not copy the link.', 'error');
  }
}

// Delegated once on <main> so both the top and bottom copies of the action
// row (and any future copy) work without binding to each button by hand.
function wireEngagementActions() {
  const main = document.querySelector('main');
  if (!main || main.dataset.engagementWired === 'true') return;
  main.dataset.engagementWired = 'true';

  main.addEventListener('click', (event) => {
    if (event.target.closest('.js-blog-like')) { toggleLike(); return; }
    if (event.target.closest('.js-blog-save')) { toggleSave(); return; }
    if (event.target.closest('.js-blog-share')) { shareArticle(); return; }
  });
}

function wireComments() {
  const formWrap = document.querySelector('#blog-comment-form-wrap');
  const signInLink = document.querySelector('#blog-comment-signin');

  document.querySelector('#blog-comment-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const textarea = event.currentTarget.querySelector('textarea');
    const body = textarea.value.trim();
    if (!body) return;
    const button = event.currentTarget.querySelector('button');
    setButtonLoading(button, true, 'Posting…');
    const { error } = await supabase.from('blog_comments').insert({ post_id: currentPostId, user_id: currentUser.id, body });
    setButtonLoading(button, false);
    if (error) { toast(error.message, 'error'); return; }
    textarea.value = '';
    await loadEngagement(currentPostId);
  });

  document.querySelector('#blog-comments-list')?.addEventListener('click', async (event) => {
    const likeBtn = event.target.closest('[data-like-comment]');
    const replyBtn = event.target.closest('[data-reply-to]');
    const cancelBtn = event.target.closest('[data-cancel-reply]');
    const deleteBtn = event.target.closest('[data-delete-comment]');

    if (likeBtn) {
      if (!currentUser) { window.location.href = signInRedirectUrl(); return; }
      const commentId = likeBtn.dataset.likeComment;
      const comment = engagement.comments.find((c) => c.id === commentId);
      if (!comment) return;
      const wasLiked = Boolean(comment.viewer_liked);
      comment.viewer_liked = !wasLiked;
      comment.like_count = Math.max(0, Number(comment.like_count || 0) + (wasLiked ? -1 : 1));
      renderComments();
      try {
        const res = wasLiked
          ? await supabase.from('blog_comment_likes').delete().eq('comment_id', commentId).eq('user_id', currentUser.id)
          : await supabase.from('blog_comment_likes').insert({ comment_id: commentId, user_id: currentUser.id });
        if (res.error) throw res.error;
      } catch (err) {
        comment.viewer_liked = wasLiked;
        comment.like_count = Math.max(0, Number(comment.like_count || 0) + (wasLiked ? 1 : -1));
        renderComments();
        toast(err.message || 'Could not update like.', 'error');
      }
      return;
    }

    if (replyBtn) {
      if (!currentUser) { window.location.href = signInRedirectUrl(); return; }
      const slot = document.querySelector(`[data-reply-slot="${replyBtn.dataset.replyTo}"]`);
      if (slot) slot.innerHTML = slot.innerHTML ? '' : replyFormHtml(replyBtn.dataset.replyTo);
      return;
    }

    if (cancelBtn) {
      const slot = document.querySelector(`[data-reply-slot="${cancelBtn.dataset.cancelReply}"]`);
      if (slot) slot.innerHTML = '';
      return;
    }

    if (deleteBtn) {
      const ok = window.confirm('Delete this comment?');
      if (!ok) return;
      const { error } = await supabase.from('blog_comments').delete().eq('id', deleteBtn.dataset.deleteComment);
      if (error) { toast(error.message, 'error'); return; }
      await loadEngagement(currentPostId);
    }
  });

  document.querySelector('#blog-comments-list')?.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-reply-form]');
    if (!form) return;
    event.preventDefault();
    const parentId = form.dataset.replyForm;
    const textarea = form.querySelector('textarea');
    const body = textarea.value.trim();
    if (!body) return;
    const button = form.querySelector('button[type="submit"]');
    setButtonLoading(button, true, 'Posting…');
    const { error } = await supabase.from('blog_comments').insert({ post_id: currentPostId, user_id: currentUser.id, parent_id: parentId, body });
    setButtonLoading(button, false);
    if (error) { toast(error.message, 'error'); return; }
    await loadEngagement(currentPostId);
  });

  if (currentUser) {
    formWrap?.classList.remove('hidden');
    signInLink?.classList.add('hidden');
  } else {
    formWrap?.classList.add('hidden');
    if (signInLink) { signInLink.href = signInRedirectUrl(); signInLink.classList.remove('hidden'); }
  }
}

/* ==========================================================================
   Single article view — ?post=<slug>. Sitemap/search-index both link here,
   so this has to resolve to real content rather than the generic listing.
   ========================================================================== */
async function loadArticle(slug) {
  document.querySelector('#blog-hero')?.classList.add('hidden');
  document.querySelector('#blog-listing')?.classList.add('hidden');
  document.querySelector('#blog-article-wrap')?.classList.remove('hidden');

  // tools/prerender.mjs bakes the article into blog/<slug>.html. When that
  // markup is present we hydrate over it: the fetch still runs (for the post
  // id, engagement, and a live refresh), but a network failure leaves the
  // prerendered copy in place instead of flashing "not found".
  const article = document.querySelector('#blog-article-content');
  const prerendered = article?.dataset.prerendered === 'true';

  const { data, error } = await supabase
    .from('blog_posts')
    .select('id,title,excerpt,content,cover_url,published_at')
    .eq('status', 'published')
    .eq('slug', slug)
    .maybeSingle();

  document.querySelector('#blog-article-loading')?.classList.add('hidden');

  if (error || !data) {
    if (prerendered) {
      currentPostId = article.dataset.postId || null;
      if (currentPostId) {
        const { user } = await getAccount();
        currentUser = user;
        wireEngagementActions();
        wireComments();
        await loadEngagement(currentPostId);
      }
      finishPageLoader();
      return;
    }
    document.querySelector('#blog-article-not-found')?.classList.remove('hidden');
    finishPageLoader();
    return;
  }

  currentPostId = data.id;

  document.title = `${data.title} | Digistorify Journal`;
  const descMeta = document.querySelector('meta[name="description"]');
  if (descMeta && data.excerpt) descMeta.setAttribute('content', data.excerpt);
  document.querySelector('meta[property="og:title"]')?.setAttribute('content', `${data.title} | Digistorify`);
  document.querySelector('meta[property="og:description"]')?.setAttribute('content', data.excerpt || '');
  document.querySelector('meta[name="twitter:title"]')?.setAttribute('content', `${data.title} | Digistorify`);
  document.querySelector('meta[name="twitter:description"]')?.setAttribute('content', data.excerpt || '');

  // Articles live at /blog/<slug>; claim that as the canonical (otherwise
  // Google folds every article into /blog) and describe it with BlogPosting
  // structured data. prerender.mjs writes the same tags into the static file.
  const articleUrl = `${SITE_ORIGIN}/blog/${encodeURIComponent(slug)}`;
  setCanonical(articleUrl);
  setJsonLd({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: data.title,
    description: data.excerpt || '',
    image: data.cover_url || `${SITE_ORIGIN}/img/brand/og-image.png`,
    datePublished: data.published_at,
    dateModified: data.published_at,
    author: { '@type': 'Organization', name: 'Digistorify', url: SITE_ORIGIN },
    publisher: {
      '@type': 'Organization',
      name: 'Digistorify',
      logo: { '@type': 'ImageObject', url: `${SITE_ORIGIN}/img/brand/icon-192.png` },
    },
    mainEntityOfPage: articleUrl,
  });

  document.querySelector('#blog-article-date').textContent = formatDate(data.published_at);
  document.querySelector('#blog-article-readtime').textContent = readTimeFor(data.content);
  document.querySelector('#blog-article-title').textContent = data.title;
  document.querySelector('#blog-article-html').innerHTML = data.content || '';

  const coverWrap = document.querySelector('#blog-article-cover-wrap');
  const cover = document.querySelector('#blog-article-cover');
  if (data.cover_url) {
    cover.src = data.cover_url;
    cover.alt = data.title;
    coverWrap.classList.remove('hidden');
  }

  document.querySelector('#blog-article-content')?.classList.remove('hidden');
  renderIcons();

  const { user } = await getAccount();
  currentUser = user;
  wireEngagementActions();
  wireComments();
  await loadEngagement(currentPostId);
  await renderRelatedProducts();

  finishPageLoader();
}

async function loadListingCounts(posts) {
  const ids = (posts || []).map((p) => p.id).filter(Boolean);
  if (!ids.length) return;
  const { data, error } = await supabase.rpc('blog_post_counts', { p_post_ids: ids });
  if (!error && Array.isArray(data)) {
    listingCounts = new Map(data.map((r) => [r.post_id, r]));
    return;
  }
  // Fallback if the blog_post_counts migration has not been applied yet:
  // likes and visible comments are publicly readable.
  const [likesRes, commentsRes] = await Promise.all([
    supabase.from('blog_post_likes').select('post_id').in('post_id', ids).limit(50000),
    supabase.from('blog_comments').select('post_id').eq('status', 'visible').in('post_id', ids).limit(50000),
  ]);
  const map = new Map();
  for (const id of ids) map.set(id, { post_id: id, like_count: 0, comment_count: 0 });
  for (const row of likesRes.data || []) {
    const cur = map.get(row.post_id);
    if (cur) cur.like_count += 1;
  }
  for (const row of commentsRes.data || []) {
    const cur = map.get(row.post_id);
    if (cur) cur.comment_count += 1;
  }
  listingCounts = map;
}

async function loadListing() {
  setCanonical('/blog');
  const { data, error } = await supabase
    .from('blog_posts')
    .select('id,title,slug,excerpt,cover_url,published_at')
    .eq('status', 'published')
    .order('published_at', { ascending: false });

  if (error) {
    document.querySelector('#blog-grid').innerHTML = '<p class="col-span-full py-8 text-center" style="color:var(--text-muted)">The journal is unavailable right now.</p>';
    finishPageLoader();
    return;
  }

  allPosts = data || [];
  await loadListingCounts(allPosts);
  renderFeatured(allPosts[0]);
  renderGrid();
  finishPageLoader();
}

function wireLoadMore() {
  document.querySelector('#blog-loadmore-btn')?.addEventListener('click', () => {
    currentPage += 1;
    renderGrid();
  });
}

async function init() {
  mountHeader();
  mountFooter();
  wireSubscribeForm();
  wireLoadMore();

  // Articles live at /blog/<slug>. Legacy ?post=<slug> links (old index,
  // shared URLs) still resolve — render in place and quietly rewrite the bar
  // to the clean path rather than bouncing through a redirect.
  const params = new URLSearchParams(window.location.search);
  const legacySlug = params.get('post');
  const pathSlug = window.location.pathname.match(/^\/blog\/([^/]+)\/?$/)?.[1];
  const slug = pathSlug ? decodeURIComponent(pathSlug) : legacySlug;

  if (slug && legacySlug && !pathSlug) {
    window.history.replaceState(null, '', `/blog/${encodeURIComponent(slug)}`);
  }

  if (slug) {
    await loadArticle(slug);
  } else {
    await loadListing();
  }
}

init().catch(() => finishPageLoader());
