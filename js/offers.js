/**
 * Pack offers: automatic discounts for buying several different products.
 * Admins switch them on and off in Admin > Promotions. The database prices
 * them (`quote_offer_for_items`); this module only displays the answer, and
 * every helper stays quiet when offers are off or cannot be loaded.
 */
import { supabase } from './client.js';
import { escapeHtml, icon, renderIcons } from './ui.js';

const pct = (n) => `${Number(n)}%`;

/** Prices the live offers against a basket. Returns null if the quote failed. */
export async function quoteOffer(items) {
  if (!items.length) return null;
  const { data, error } = await supabase.rpc('quote_offer_for_items', {
    p_items: items.map((it) => ({ product_id: it.product_id, quantity: it.quantity })),
  });
  return error ? null : data;
}

/** The line shown in the cart and at checkout: what was earned, what is next. */
export function offerStatusHtml(quote) {
  if (!quote) return '';
  const earned = Number(quote.discount_amount) > 0;
  const next = quote.next;
  if (!earned && !next) return '';

  const lines = [];
  if (earned) lines.push(`<strong>${escapeHtml(quote.name)}: ${pct(quote.percent_off)} off applied.</strong>`);
  if (next) {
    lines.push(`Add ${next.needed} ${earned ? 'more ' : next.items ? 'more different ' : 'different '}product${next.needed === 1 ? '' : 's'} to get ${pct(next.percent_off)} off with the ${escapeHtml(next.name)}.`);
  }
  const excluded = quote.excluded_product_ids?.length || 0;
  if (excluded) lines.push(`${excluded} item${excluded === 1 ? ' in your cart is' : 's in your cart are'} not part of this offer.`);

  return `
    <div class="offer-status">
      ${icon('tag', 16)}
      <div>
        <p>${lines.join(' ')}</p>
        ${next ? `<progress max="${next.min_items}" value="${next.items}" aria-label="${next.items} of ${next.min_items} products"></progress>` : ''}
      </div>
    </div>`;
}

/** Announces the live offers on a browsing page. `place` receives the element. */
export async function mountOfferNotice(place) {
  const { data, error } = await supabase
    .from('store_offers')
    .select('name,min_items,percent_off,include_marketplace')
    .eq('is_active', true)
    .lte('starts_at', new Date().toISOString())
    .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
    .order('percent_off', { ascending: false });
  if (error || !data?.length) return;

  const [top, ...rest] = data;
  const others = rest.map((o) => `${o.min_items} products: ${pct(o.percent_off)} off`).join(', ');
  const el = document.createElement('aside');
  el.className = 'offer-notice';
  el.setAttribute('aria-label', 'Current offer');
  el.innerHTML = `
    ${icon('package', 20)}
    <p><strong>${escapeHtml(top.name)}: ${pct(top.percent_off)} off when you buy ${top.min_items} or more different products.</strong>
      ${others ? `Also ${others}.` : ''} The discount is applied in your cart, and you can download the whole order as one ZIP.
      ${top.include_marketplace ? '' : 'Some sellers’ products may not be included.'}</p>
    <a href="/cart">View cart</a>`;
  place(el);
  renderIcons();
}
