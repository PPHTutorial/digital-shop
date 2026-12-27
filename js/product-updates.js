/**
 * Product updates, both ends of them.
 *
 *   Buyers:     the Updates tab on a product page. Only people who bought the
 *               product get it (and its seller and admins, to check their work).
 *   Publishers: the "Tell buyers about an update" fields in the product editor,
 *               shared by the admin and the seller centre.
 *
 * Who may read or publish is decided in the database; see
 * supabase/migrations/20261227100000_review_approval_and_product_updates.sql.
 */
import { supabase } from './client.js';
import { authUrl, escapeHtml, renderMarkdown } from './ui.js';
import { confirmDialog } from './uikit.js';

/* ==========================================================================
   Buyers: the Updates tab
   ========================================================================== */

/** Adds the tab, hidden until loadUpdatesTab() says the visitor may see it. */
export function addUpdatesTab(root) {
  root.querySelector('.uk-tabs__list').insertAdjacentHTML('beforeend',
    '<button type="button" class="uk-tabs__btn" data-uk-tab="updates" hidden>Updates</button>');
  root.insertAdjacentHTML('beforeend', '<div class="uk-tabs__panel" data-uk-tab-panel="updates"></div>');
}

function updateHtml(update) {
  const date = new Date(update.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  return `
    <article class="pd-update">
      <p class="pd-update__meta"><time datetime="${escapeHtml(update.created_at)}">${date}</time>${update.version ? ` · Version ${escapeHtml(update.version)}` : ''}</p>
      <h3>${escapeHtml(update.title)}</h3>
      <div class="pd-tab-body pd-markdown">${renderMarkdown(update.body)}</div>
    </article>`;
}

/**
 * Fills the tab and reveals it to people who may see it. `requested` is true
 * when the address asked for this tab, as links in emails and notifications do;
 * then someone signed out is offered sign-in instead of silence.
 * Returns 'shown', 'signed-out', 'not-a-buyer' or 'failed'.
 */
export async function loadUpdatesTab(root, product, requested) {
  const button = root.querySelector('[data-uk-tab="updates"]');
  const panel = root.querySelector('[data-uk-tab-panel="updates"]');

  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    if (!requested) return 'signed-out';
    const next = `/product/${encodeURIComponent(product.slug)}?tab=updates`;
    panel.innerHTML = `<p class="pd-tab-body">Updates are for people who bought this product. <a class="pd-update__link" href="${escapeHtml(authUrl('signin', next))}">Sign in</a> with the account you bought it with.</p>`;
    button.hidden = false;
    return 'signed-out';
  }

  const { data, error } = await supabase.rpc('my_product_updates', { p_product_id: product.id });
  if (error) return 'failed';
  if (!data?.access) return 'not-a-buyer';

  const intro = data.access === 'buyer'
    ? `<p>You own this product, so every new version is yours at no extra cost.</p>
       <a class="button button-primary" href="/success?order_id=${encodeURIComponent(data.order_id)}">Download the latest version</a>`
    : '<p>Only buyers see this tab. You see it because you manage this product.</p>';
  panel.innerHTML = `
    <div class="pd-updates__intro">${intro}</div>
    ${data.updates.length
      ? data.updates.map(updateHtml).join('')
      : '<p class="pd-tab-body">No updates yet. When something changes, it is listed here and buyers are notified.</p>'}`;
  button.textContent = data.updates.length ? `Updates (${data.updates.length})` : 'Updates';
  button.hidden = false;
  return 'shown';
}

/* ==========================================================================
   Publishers: fields in the product editor
   ========================================================================== */

/** Whether a product can have updates: live, and a file rather than an external link. */
export const canHaveUpdates = (product) => Boolean(product?.id && product.is_published && !product.is_ad);

export function updateFieldsHtml(product) {
  if (!canHaveUpdates(product)) return '';
  return `
    <fieldset class="pd-update-fields" id="product-update-fields">
      <legend>Tell buyers about an update</legend>
      <p class="help">Fill this in when you change what buyers get, such as a new file. Everyone who bought this product gets a notification and an email, and can read it in the product's Updates tab. Leave it empty for small edits.</p>
      <div class="adm-modal-grid">
        <label class="adm-field"><span class="label">Update title</span><input class="field" name="update_title" maxlength="120" placeholder="e.g. 2027 dates added"></label>
        <label class="adm-field"><span class="label">Version (optional)</span><input class="field" name="update_version" maxlength="20" placeholder="e.g. 1.2"></label>
      </div>
      <label class="adm-field"><span class="label">What changed</span><textarea class="field" name="update_body" rows="4" maxlength="5000" placeholder="Start a line with - to make a list"></textarea></label>
    </fieldset>`;
}

/** The update typed into the editor: null when left empty, `problem` when half filled in. */
export function readUpdate(form) {
  const value = (name) => form.elements[name]?.value.trim() || '';
  const update = { title: value('update_title'), version: value('update_version'), body: value('update_body') };
  if (!update.title && !update.version && !update.body) return null;
  if (update.title.length < 3 || !update.body) {
    return { problem: 'To tell buyers about an update, fill in both its title and what changed. To send nothing, clear all three update fields.' };
  }
  return update;
}

/** Says how many people it reaches, because an email cannot be taken back. */
export async function confirmUpdate(productId) {
  const { data: count, error } = await supabase.rpc('product_update_audience', { p_product_id: productId });
  const people = error ? 'everyone who bought this product' : `${count} ${count === 1 ? 'buyer' : 'buyers'}`;
  return confirmDialog({
    title: 'Publish this update?',
    body: count === 0 && !error
      ? 'Nobody has bought this product yet, so nobody is notified. Future buyers will see it in the Updates tab.'
      : `It notifies ${people}. Emails cannot be taken back once sent.`,
    confirmLabel: 'Save and publish',
    danger: false,
  });
}

/** Publishes, then starts the emails without waiting for them; the hourly job sends whatever is left. */
export async function publishUpdate(productId, update) {
  const { data, error } = await supabase.rpc('publish_product_update', {
    p_product_id: productId, p_title: update.title, p_body: update.body, p_version: update.version || null,
  });
  if (error) return { error: error.message };
  supabase.functions.invoke('product-update-emails', { body: { update_id: data.id } }).catch(() => {});
  return { buyers: data.buyers };
}
