/**
 * In-app payment page (/pay?order=<id> or /pay?funding=<id>).
 *
 * Every payment is collected here — no hosted gateway redirect, no gateway
 * SDK. Card / mobile money / bank transfer run through Flutterwave V4 direct
 * charges and crypto through NOWPayments, both via the `pay` Edge Function,
 * which prices, converts, encrypts card fields and verifies. This page only
 * says what is being paid for and how.
 */
import { supabase } from './client.js';
import { CONFIG } from './config.js';
import { escapeHtml, finishPageLoader, getAccount, mountFooter, mountHeader, renderIcons, setButtonLoading, toast, redirectToAuth } from './ui.js';
import { formatCurrency } from './currency.js';
import { COUNTRIES } from './geo.js';
import { refreshSelect } from './select.js';

const q = new URLSearchParams(location.search);
const kind = q.get('funding') ? 'funding' : 'order';
const targetId = q.get('funding') || q.get('order') || '';
const returnState = q.get('state');

const $ = (s) => document.querySelector(s);
const show = (el, on = true) => { if (el) el.hidden = !on; };

let summary = null;
let provider = q.get('provider') === 'nowpayments' ? 'nowpayments' : 'flutterwave';
let method = 'card';
let savedCardId = null; // null = enter a new card
let quote = null;
let pollTimer = null;
let pollUntil = 0;
let busy = false;

/* Real brand logos (img/pay/, sources and licences in img/pay/LICENSES.md). */
const LOGO = (name) => `./img/pay/${name}.svg`;
const logoImg = (name, alt = '') => `<img src="${LOGO(name)}" alt="${escapeHtml(alt)}" width="38" height="24" loading="lazy" decoding="async">`;
/** Brands with no public logo show their name in a neutral badge instead. */
const logoOrBadge = (name, label) => (name ? logoImg(name) : `<span class="pay-tile__badge">${escapeHtml(label.split(/[\s(]/)[0])}</span>`);
const NETWORK_LOGO = { MTN: 'mtn', AIRTEL: 'airtel', MPESA: 'mpesa', ORANGE: 'orange', ORANGEMONEY: 'orange', MOOV: 'moov', WAVE: 'wave', ZAMTEL: 'zamtel', MOBICASH: 'mobicash', FREEMONEY: 'free' };
/** Same API value, different brand by country. null = no public logo (Telecel Cash, Tigo Pesa, E-Money). */
const NETWORK_LOGO_BY_COUNTRY = { GH: { AIRTEL: 'airteltigo', VODAFONE: null }, TZ: { VODAFONE: 'mpesa', TIGO: null }, SN: { EMONEY: null } };
const networkLogo = (country, n) => (n in (NETWORK_LOGO_BY_COUNTRY[country] || {}) ? NETWORK_LOGO_BY_COUNTRY[country][n] : (NETWORK_LOGO[n] || null));
const COIN_LOGO = { usdttrc20: 'usdt', usdtbsc: 'usdt', usdterc20: 'usdt', usdc: 'usdc', btc: 'btc', eth: 'eth', sol: 'sol', ltc: 'ltc', trx: 'trx', bnbbsc: 'bnb', doge: 'doge', ton: 'ton', xrp: 'xrp' };
const CARD_LOGO = { VISA: 'visa', MASTERCARD: 'mastercard', VERVE: 'verve', AMEX: 'amex' };

/**
 * Value of the checked tile in a radio-tile group (networks, coins). Tile
 * radios carry data-enhanced="true" so ui.js doesn't add its own radio dot:
 * the tile's border already shows the choice.
 */
const tileValue = (sel) => document.querySelector(`${sel} input:checked`)?.value || '';

const COIN_LABELS = {
  usdttrc20: 'USDT · TRON (TRC20) — lowest fees', usdtbsc: 'USDT · BNB Chain (BEP20)', usdterc20: 'USDT · Ethereum (ERC20)',
  usdc: 'USDC', btc: 'Bitcoin (BTC)', eth: 'Ethereum (ETH)', sol: 'Solana (SOL)', ltc: 'Litecoin (LTC)', trx: 'TRON (TRX)',
  bnbbsc: 'BNB (BEP20)', doge: 'Dogecoin (DOGE)', ton: 'Toncoin (TON)', xrp: 'XRP',
};
/** Currencies in which Flutterwave offers mobile money and/or bank transfer (mirrors FW_MOMO_COUNTRIES + FW_BANK_CURRENCIES). */
const LOCAL_METHOD_CURRENCIES = ['GHS', 'NGN', 'KES', 'UGX', 'RWF', 'TZS', 'ZMW', 'MWK', 'XOF', 'XAF'];
/**
 * Device timezone → country, used only when the buyer has no country on file.
 * Shared zones (Africa/Abidjan is also Ghana's zone on some systems) are left out on purpose.
 */
const TZ_COUNTRY = {
  'Africa/Accra': 'GH', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE', 'Africa/Kampala': 'UG', 'Africa/Kigali': 'RW',
  'Africa/Dar_es_Salaam': 'TZ', 'Africa/Lusaka': 'ZM', 'Africa/Blantyre': 'MW', 'Africa/Douala': 'CM',
  'Africa/Dakar': 'SN', 'Africa/Ouagadougou': 'BF',
};
let localCurrency = null; // the buyer's own currency when it unlocks mobile money / bank transfer
let buyerCountry = null; // ISO code, preselects the mobile money country
/** "GHS:bank_transfer" style keys the gateway refused during this visit; offered again on reload. */
const refusedHere = new Set();

const COUNTRY_NAMES = { GH: 'Ghana', KE: 'Kenya', UG: 'Uganda', RW: 'Rwanda', TZ: 'Tanzania', ZM: 'Zambia', MW: 'Malawi', CI: "Côte d'Ivoire", SN: 'Senegal', BF: 'Burkina Faso', CM: 'Cameroon' };
/** Network names as buyers know them; the same API value means different brands in different countries. */
const MOMO_BRANDS = {
  GH: { MTN: 'MTN MoMo', VODAFONE: 'Telecel Cash', AIRTEL: 'AirtelTigo Money' },
  TZ: { VODAFONE: 'Vodacom M-Pesa', TIGO: 'Tigo Pesa (Mixx by Yas)' },
  SN: { FREEMONEY: 'Free Money', EMONEY: 'E-Money (Expresso)' },
  BF: { ORANGEMONEY: 'Orange Money', MOBICASH: 'Moov Africa (Mobicash)' },
};
const momoLabel = (country, n) => MOMO_BRANDS[country]?.[n] || MOMO_LABELS[n] || n;
const MOMO_PLACEHOLDER = { GH: '24 123 4567', KE: '712 345 678', UG: '772 123 456', RW: '788 123 456', TZ: '754 123 456', ZM: '97 123 4567', MW: '99 123 4567', CI: '07 01 23 45 67', SN: '77 123 45 67', BF: '70 12 34 56', CM: '6 71 23 45 67' };

/** Sets "Pay in" from code; the styled dropdown only follows clicks, so it is told to re-read. */
function setPayCurrency(cur) {
  const sel = document.querySelector('#pay-currency');
  sel.value = cur;
  refreshSelect(sel);
}
const MOMO_LABELS = { MTN: 'MTN MoMo', VODAFONE: 'Telecel (Vodafone) Cash', AIRTELTIGO: 'AirtelTigo Money', MPESA: 'M-Pesa', AIRTEL: 'Airtel Money', VODACOM: 'Vodacom M-Pesa', TIGO: 'Tigo Pesa', HALOTEL: 'Halopesa', ZAMTEL: 'Zamtel Kwacha', ORANGE: 'Orange Money', MOOV: 'Moov Money', WAVE: 'Wave' };

/* --------------------------------------------------------------------------
   API
   -------------------------------------------------------------------------- */
async function api(action, extra = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/pay`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: CONFIG.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${session?.access_token || ''}`,
    },
    body: JSON.stringify({ action, kind, id: targetId, ...extra }),
    // A hung status/quote call must not freeze the page. 'start' and
    // 'authorize' are never cut short: the charge may already exist.
    ...(['start', 'authorize'].includes(action) ? {} : { signal: AbortSignal.timeout(25_000) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Payment service error (${res.status})`);
  return body;
}

/* --------------------------------------------------------------------------
   Rendering
   -------------------------------------------------------------------------- */
function setError(message) {
  const el = $('#pay-error');
  el.textContent = message || '';
  show(el, Boolean(message));
}

function banner(message, tone = 'info') {
  const el = $('#pay-banner');
  el.className = `pay-banner pay-banner--${tone}`;
  el.textContent = message;
  show(el, Boolean(message));
}

function renderSummary() {
  const s = summary;
  $('#pay-title').textContent = kind === 'funding' ? 'Fund your ad wallet' : 'Complete your payment';
  $('#pay-sub').textContent = kind === 'funding'
    ? `Top-up of ${formatCurrency(s.amount, s.currency)} — credited the moment payment clears.`
    : `${s.label} · ${formatCurrency(s.amount, s.currency)}`;
  $('#pay-ref').textContent = s.ref ? `#${s.ref}` : '';
  $('#pay-items').innerHTML = s.items.map((it) => `
    <div class="checkout-summary-item">
      ${it.cover_url ? `<img src="${escapeHtml(it.cover_url)}" alt="" loading="lazy">` : '<span></span>'}
      <div class="checkout-summary-item__meta">
        <strong>${escapeHtml(it.title)}</strong>
        <span>${it.quantity} × ${formatCurrency(it.unit_price, s.currency)}</span>
      </div>
      <span class="checkout-summary-item__price">${formatCurrency(it.unit_price * it.quantity, s.currency)}</span>
    </div>`).join('');
  $('#pay-total').textContent = formatCurrency(s.amount, s.currency);

  const pill = $('#pay-status-pill');
  pill.textContent = s.status === 'failed' ? 'Previous attempt declined' : s.status === 'pending' ? 'Awaiting payment' : s.status;
  show(pill, true);

  // Provider availability
  const fwOk = s.providers.flutterwave, npOk = s.providers.nowpayments;
  document.querySelector('[data-provider="flutterwave"]').hidden = !fwOk;
  document.querySelector('[data-provider="nowpayments"]').hidden = !npOk;
  if (!fwOk && npOk) provider = 'nowpayments';
  if (!npOk) provider = 'flutterwave';

  const cur = $('#pay-currency');
  cur.innerHTML = s.currencies.map((c) => `<option value="${c}">${c}${c === s.currency ? ' (price currency)' : ''}</option>`).join('');
  cur.value = s.currency;

  $('#crypto-coin').innerHTML = s.coins.map((c, i) => {
    const [name, chain = ''] = String(COIN_LABELS[c] || c.toUpperCase()).split(' · ');
    return `<label class="pay-tile">
      <input type="radio" name="crypto-coin" value="${escapeHtml(c)}" data-enhanced="true" ${i === 0 ? 'checked' : ''}>
      <span class="pay-tile__logo">${logoOrBadge(COIN_LOGO[c], name)}</span>
      <span class="pay-tile__text"><span class="pay-tile__name">${escapeHtml(name)}</span>${chain ? `<span class="pay-tile__sub">${escapeHtml(chain)}</span>` : ''}</span>
    </label>`;
  }).join('');
}

function selectProvider(p) {
  provider = p;
  document.querySelectorAll('.pay-provider').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.provider === p)));
  show($('#fw-panel'), p === 'flutterwave');
  show($('#np-panel'), p === 'nowpayments');
  setError('');
  updateGoLabel();
}

function selectMethod(m) {
  method = m;
  document.querySelectorAll('#fw-method-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.method === m)));
  show($('#fw-card-fields'), m === 'card');
  show($('#fw-momo-fields'), m === 'mobile_money');
  show($('#fw-bank-hint'), m === 'bank_transfer');
  setError('');
  updateGoLabel();
}

function applyMethodAvailability() {
  const m = quote?.methods || { card: true };
  const cur = quote?.currency || '';
  const ok = (k) => Boolean(m[k]) && !refusedHere.has(`${cur}:${k}`);
  const avail = { card: ok('card'), mobile_money: ok('mobile_money'), bank_transfer: ok('bank_transfer') };
  document.querySelectorAll('#fw-method-seg button').forEach((b) => { b.disabled = !avail[b.dataset.method]; });
  if (!avail[method]) {
    const first = Object.keys(avail).find((k) => avail[k]);
    if (first) selectMethod(first);
  }
  // Mobile money and bank transfer only exist in local currencies: say how to unlock them.
  const hint = $('#fw-local-hint');
  if (hint) {
    const locked = !avail.mobile_money && !avail.bank_transfer;
    hint.innerHTML = !locked ? '' : localCurrency
      ? `Paying with mobile money or bank transfer? <button type="button" class="pay-copy" data-local-currency="${localCurrency}">Pay in ${localCurrency}</button>`
      : 'Paying with mobile money or bank transfer? Choose your local currency (GHS, NGN, KES, UGX…) under <b>Pay in</b>.';
    show(hint, locked);
  }

  const none = !Object.values(avail).some(Boolean);
  const warn = $('#fw-unavailable');
  warn.textContent = none ? `No payment methods support ${quote?.currency}. Choose another currency.` : '';
  show(warn, none);

  if (m.mobile_money) renderMomoCountries(m.mobile_money);
}

/**
 * Mobile money is per country: XOF alone covers Côte d'Ivoire, Senegal and
 * Burkina Faso, each with its own dial code and networks. The country picker
 * only appears when the currency spans more than one.
 */
function renderMomoCountries(mm) {
  const countries = mm.countries?.length ? mm.countries : [{ code: '', dial: mm.country, networks: mm.networks }];
  const sel = $('#momo-country');
  const keep = sel.value;
  sel.innerHTML = countries.map((c) => `<option value="${c.code}">${escapeHtml(COUNTRY_NAMES[c.code] || c.code)} (+${c.dial})</option>`).join('');
  const pick = [keep, buyerCountry].find((code) => code && countries.some((c) => c.code === code));
  sel.value = pick || countries[0].code;
  refreshSelect(sel);
  show($('#momo-country-field'), countries.length > 1);
  sel.onchange = () => renderMomoNetworks(countries);
  renderMomoNetworks(countries);
}

function renderMomoNetworks(countries) {
  const c = countries.find((x) => x.code === $('#momo-country').value) || countries[0];
  const keep = tileValue('#momo-network');
  const pick = c.networks.includes(keep) ? keep : c.networks[0];
  $('#momo-network').innerHTML = c.networks.map((n) => `<label class="pay-tile">
      <input type="radio" name="momo-network" value="${escapeHtml(n)}" data-enhanced="true" ${n === pick ? 'checked' : ''}>
      <span class="pay-tile__logo">${logoOrBadge(networkLogo(c.code, n), momoLabel(c.code, n))}</span>
      <span class="pay-tile__name">${escapeHtml(momoLabel(c.code, n))}</span>
    </label>`).join('');
  $('#momo-prefix').textContent = `+${c.dial}`;
  $('#momo-phone').placeholder = MOMO_PLACEHOLDER[c.code] || '';
}

async function refreshQuote() {
  const currency = $('#pay-currency').value;
  $('#pay-quote').textContent = 'Converting…';
  try {
    quote = await api('quote', { currency });
    const same = quote.currency === summary.currency;
    $('#pay-quote').innerHTML = same
      ? `<b>${formatCurrency(quote.amount, quote.currency)}</b>`
      : `<b>${formatCurrency(quote.amount, quote.currency)}</b><span>1 ${summary.currency} ≈ ${Number(quote.rate).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${quote.currency}</span>`;
    const note = $('#pay-total-note');
    note.textContent = same ? '' : `Charged as ${formatCurrency(quote.amount, quote.currency)} at today's rate.`;
    show(note, !same);
  } catch (e) {
    quote = { currency, amount: null, methods: { card: true } };
    $('#pay-quote').textContent = e.message;
  }
  applyMethodAvailability();
  updateGoLabel();
}

/**
 * The Pay button keeps its #pay-go-label span at all times: startPolling() and
 * updateGoLabel() write into it. (The shared setButtonLoading() rewrites the
 * button's contents, which deleted the span, so every in-app payment threw the
 * moment it reached "approve on your phone" and the page never polled.)
 */
function setGoBusy(text) {
  const btn = $('#pay-go');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span><span id="pay-go-label"></span>';
  $('#pay-go-label').textContent = text;
}

function setGoIdle() {
  $('#pay-go').innerHTML = '<span id="pay-go-label"></span>';
  updateGoLabel();
}

function updateGoLabel() {
  const label = $('#pay-go-label');
  const btn = $('#pay-go');
  if (!summary || !label) return;
  btn.disabled = !summary.payable || busy;
  if (provider === 'nowpayments') {
    const coin = tileValue('#crypto-coin');
    label.textContent = `Pay ${formatCurrency(summary.amount, summary.currency)} in ${(COIN_LABELS[coin] || coin).split(' ')[0]}`;
    return;
  }
  const amount = quote?.amount != null ? formatCurrency(quote.amount, quote.currency) : formatCurrency(summary.amount, summary.currency);
  label.textContent = method === 'bank_transfer' ? `Get transfer details · ${amount}` : `Pay ${amount}`;
}

/* --------------------------------------------------------------------------
   Card input helpers
   -------------------------------------------------------------------------- */
function cardBrand(n) {
  if (/^4/.test(n)) return 'VISA';
  if (/^(5[1-5]|2[2-7])/.test(n)) return 'MASTERCARD';
  if (/^(506[01]|507[89]|650)/.test(n)) return 'VERVE';
  if (/^3[47]/.test(n)) return 'AMEX';
  if (/^6/.test(n)) return 'DISCOVER';
  return 'CARD';
}

function wireCardInputs() {
  const num = $('#card-number');
  num.addEventListener('input', () => {
    const digits = num.value.replace(/\D/g, '').slice(0, 19);
    num.value = digits.replace(/(\d{4})(?=\d)/g, '$1 ');
    const brand = cardBrand(digits);
    const badge = $('#card-brand');
    badge.innerHTML = CARD_LOGO[brand] ? logoImg(CARD_LOGO[brand], brand) : escapeHtml(brand);
    badge.classList.toggle('pay-brand--logo', Boolean(CARD_LOGO[brand]));
  });
  const exp = $('#card-expiry');
  exp.addEventListener('input', () => {
    const d = exp.value.replace(/\D/g, '').slice(0, 4);
    exp.value = d.length > 2 ? `${d.slice(0, 2)} / ${d.slice(2)}` : d;
  });
  $('#card-cvv').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });
}

/** Luhn check — catches typos before a round-trip to the gateway. */
function luhn(n) {
  let sum = 0, alt = false;
  for (let i = n.length - 1; i >= 0; i--) {
    let d = Number(n[i]);
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d; alt = !alt;
  }
  return n.length >= 12 && sum % 10 === 0;
}

/* --------------------------------------------------------------------------
   Saved cards — the server returns display fields only (network, last 4,
   expiry); the card itself stays tokenized at Flutterwave.
   -------------------------------------------------------------------------- */
const NETWORK_LABELS = { visa: 'Visa', mastercard: 'Mastercard', verve: 'Verve', amex: 'Amex', 'american express': 'Amex', discover: 'Discover' };

function renderSavedCards() {
  const host = $('#saved-cards');
  const cards = summary?.saved_cards || [];
  if (!host || !cards.length) { if (host) host.hidden = true; return; }
  savedCardId = cards[0].id;
  const opt = (id, label, sub, checked) => `
    <label class="pay-saved__opt">
      <input type="radio" name="saved-card" value="${escapeHtml(id)}" ${checked ? 'checked' : ''}>
      <span class="pay-saved__label">${label}</span>${sub ? `<span class="pay-saved__sub">${sub}</span>` : ''}
    </label>`;
  host.innerHTML = cards.map((c, i) => opt(
    c.id,
    `${escapeHtml(NETWORK_LABELS[String(c.network || '').toLowerCase()] || 'Card')} •••• ${escapeHtml(c.last4 || '----')}`,
    c.exp_month && c.exp_year ? `Expires ${String(c.exp_month).padStart(2, '0')}/${String(c.exp_year).slice(-2)}` : '',
    i === 0,
  )).join('') + opt('', 'Use a new card', '', false);
  host.hidden = false;
  host.addEventListener('change', (e) => {
    if (e.target.name !== 'saved-card') return;
    savedCardId = e.target.value || null;
    syncSavedCardFields();
  });
  syncSavedCardFields();
}

function syncSavedCardFields() {
  document.querySelectorAll('[data-new-card]').forEach((el) => { el.hidden = Boolean(savedCardId); });
}

function collectMethod() {
  if (method === 'card' && savedCardId) return { type: 'saved_card', savedId: savedCardId };
  if (method === 'card') {
    const cardNumber = $('#card-number').value.replace(/\D/g, '');
    const expiry = $('#card-expiry').value.replace(/\s/g, '');
    const cvv = $('#card-cvv').value;
    if (!luhn(cardNumber)) throw new Error('Check your card number.');
    if (!/^\d{2}\/\d{2}$/.test(expiry)) throw new Error('Enter the expiry as MM / YY.');
    const [mm, yy] = expiry.split('/').map(Number);
    const now = new Date();
    if (mm < 1 || mm > 12 || (2000 + yy < now.getFullYear()) || (2000 + yy === now.getFullYear() && mm < now.getMonth() + 1)) throw new Error('That card has expired.');
    if (cvv.length < 3) throw new Error('Enter the 3 or 4 digit security code.');
    return { type: 'card', cardNumber, expiry, cvv };
  }
  if (method === 'mobile_money') {
    const phone = $('#momo-phone').value.replace(/\D/g, '');
    if (phone.length < 7) throw new Error('Enter your mobile money number.');
    return { type: 'mobile_money', country: $('#momo-country').value || undefined, network: tileValue('#momo-network'), phone };
  }
  return { type: 'bank_transfer' };
}

function clearCardFields() {
  ['#card-number', '#card-expiry', '#card-cvv'].forEach((s) => { const el = $(s); if (el) el.value = ''; });
}

/* --------------------------------------------------------------------------
   Next steps
   -------------------------------------------------------------------------- */
function hideNextBoxes() {
  ['#auth-box', '#instruction-box', '#bank-box', '#crypto-box'].forEach((s) => show($(s), false));
}

function kv(label, value, copy = true) {
  return `<div class="pay-kv__item"><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value ?? '—'))}${copy && value ? `<button type="button" class="pay-copy" data-copy="${escapeHtml(String(value))}">Copy</button>` : ''}</b></div>`;
}

function lockForm(locked) {
  document.querySelectorAll('#fw-panel input, #fw-panel select, #fw-panel button, #np-panel input, .pay-provider').forEach((el) => { el.disabled = locked; });
  if (!locked) applyMethodAvailability();
}

function handleNext(next, meta = {}) {
  hideNextBoxes();
  if (!next) return;
  if (next.succeeded || next.state === 'paid') return done();

  if (next.url) {
    banner('Redirecting to your bank to confirm the payment…', 'info');
    location.href = next.url; // 3-D Secure; returns via flutterwave-callback
    return;
  }
  if (next.nextAction) {
    $('#auth-title').textContent = next.nextAction.type === 'pin' ? 'Enter your card PIN' : 'Enter the one-time code';
    $('#auth-note').textContent = next.nextAction.note;
    const input = $('#auth-input');
    input.value = '';
    input.type = next.nextAction.type === 'pin' ? 'password' : 'text';
    input.maxLength = next.nextAction.type === 'pin' ? 6 : 10;
    input.dataset.type = next.nextAction.type;
    show($('#auth-box'));
    input.focus();
    return;
  }
  if (next.bank) {
    const b = next.bank;
    $('#bank-grid').innerHTML = [
      kv('Amount', b.amount != null ? formatCurrency(b.amount, b.currency) : (meta.amount != null ? formatCurrency(meta.amount, meta.currency) : '—'), false),
      kv('Bank', b.bank, false),
      kv('Account number', b.account),
    ].join('');
    $('#bank-note').textContent = [b.note, b.expires ? `This account expires ${new Date(b.expires).toLocaleString()}.` : ''].filter(Boolean).join(' ') || 'Transfer the exact amount. We confirm it automatically — keep this page open or come back from your account.';
    show($('#bank-box'));
    lockForm(true);
    startPolling(30 * 60_000);
    return;
  }
  if (next.crypto) {
    const c = next.crypto;
    $('#crypto-grid').innerHTML = [
      kv('Amount', `${c.amount} ${c.currency}`),
      kv('Address', c.address),
      c.extra_id ? kv('Memo / tag (required)', c.extra_id) : '',
      c.network ? kv('Network', String(c.network).toUpperCase(), false) : '',
      c.expires ? kv('Pay before', new Date(c.expires).toLocaleString(), false) : '',
    ].join('');
    show($('#crypto-box'));
    lockForm(true);
    startPolling(60 * 60_000);
    return;
  }
  if (next.instruction) {
    $('#instruction-text').textContent = next.instruction;
    show($('#instruction-box'));
    lockForm(true);
    startPolling(10 * 60_000);
  }
}

function startPolling(ms) {
  stopPolling();
  pollUntil = Date.now() + ms;
  $('#pay-go-label').textContent = 'Waiting for confirmation…';
  $('#pay-go').disabled = true;
  const tick = async () => {
    try {
      const s = await api('status');
      if (s.state === 'paid' || s.status === 'paid') return done();
      if (s.state === 'failed') {
        stopPolling();
        hideNextBoxes();
        lockForm(false);
        summary.payable = true;
        setGoIdle();
        setError(s.reason === 'amount_mismatch'
          ? 'The amount received did not match. Our team has been notified and will contact you.'
          : 'The payment was declined or not completed. You can try again or choose another method.');
        return;
      }
    } catch { /* transient — keep polling */ }
    if (Date.now() < pollUntil) pollTimer = setTimeout(tick, 4000);
    else {
      stopPolling();
      banner('Still waiting for confirmation. You can leave this page — your order updates automatically and appears in your account once paid.', 'warn');
    }
  };
  pollTimer = setTimeout(tick, 4000);
}

function stopPolling() { if (pollTimer) clearTimeout(pollTimer); pollTimer = null; }

function done() {
  stopPolling();
  hideNextBoxes();
  banner('Payment confirmed. Redirecting…', 'success');
  setTimeout(() => {
    location.href = kind === 'order' ? `./success?order_id=${encodeURIComponent(targetId)}` : './vendor?funding=success#boost';
  }, 700);
}

/* --------------------------------------------------------------------------
   Actions
   -------------------------------------------------------------------------- */
async function pay() {
  if (busy || !summary?.payable) return;
  setError('');
  let payload;
  try {
    payload = provider === 'nowpayments'
      ? { provider, pay_currency: tileValue('#crypto-coin') }
      : {
        provider, currency: $('#pay-currency').value, method: collectMethod(), name: summary.name,
        save_card: method === 'card' && !savedCardId && Boolean($('#save-card')?.checked),
      };
  } catch (e) { setError(e.message); return; }

  busy = true;
  setGoBusy(provider === 'nowpayments' ? 'Creating payment address…' : 'Processing securely…');
  try {
    const res = await api('start', payload);
    clearCardFields();
    handleNext(res.next, { amount: res.amount, currency: res.currency });
  } catch (e) {
    // The gateway's own "Payment method is temporarily unavailable": stop
    // offering that method in this currency for this visit, and say what still works.
    if (provider === 'flutterwave' && /temporarily unavailable|not (enabled|available) for (this|your) (account|merchant)/i.test(e.message)) {
      const label = { card: 'Card', mobile_money: 'Mobile money', bank_transfer: 'Bank transfer' }[method];
      refusedHere.add(`${payload.currency}:${method}`);
      applyMethodAvailability();
      setError(`${label} payments in ${payload.currency} aren't available right now. Please choose another method above, or pay with crypto.`);
    } else {
      setError(e.message);
    }
  } finally {
    busy = false;
    // While polling, the button keeps its spinner and "Waiting for confirmation…".
    if (!pollTimer) setGoIdle();
  }
}

async function authorize() {
  const input = $('#auth-input');
  const type = input.dataset.type;
  const value = input.value.trim();
  if (!value) { input.focus(); return; }
  const btn = $('#auth-submit');
  setButtonLoading(btn, true, 'Verifying…');
  setError('');
  try {
    const res = await api('authorize', { type, [type]: value });
    handleNext(res.next);
  } catch (e) {
    setError(e.message);
  } finally {
    setButtonLoading(btn, false);
  }
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
function countryFrom(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return null;
  return COUNTRIES.find((c) => c.code !== 'OTHER' && (c.code.toLowerCase() === raw || c.name.toLowerCase() === raw)) || null;
}

/**
 * The buyer's local currency, if paying in it unlocks mobile money or bank
 * transfer. The first country we know wins: the order's billing country, then
 * the profile, then the device timezone.
 */
async function buyerLocalCurrency(profile) {
  let country = null;
  if (kind === 'order') {
    const { data } = await supabase.from('orders').select('billing').eq('id', targetId).maybeSingle();
    country = countryFrom(data?.billing?.country);
  }
  country ||= countryFrom(profile?.country);
  if (!country) {
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* no Intl */ }
    country = countryFrom(TZ_COUNTRY[tz]);
  }
  buyerCountry = country?.code || null;
  const cur = country?.currency;
  return cur && LOCAL_METHOD_CURRENCIES.includes(cur) && summary.currencies.includes(cur) ? cur : null;
}

function showEmpty(title, copy) {
  show($('#pay-grid'), false);
  $('#pay-empty-title').textContent = title;
  $('#pay-empty-copy').textContent = copy;
  show($('#pay-empty'));
  finishPageLoader();
  renderIcons();
}

async function boot() {
  await mountHeader();
  mountFooter();
  if (kind === 'funding') show($('#checkout-progress'), false);

  const { user, profile } = await getAccount();
  if (!user) {
    redirectToAuth('signin');
    return;
  }
  if (!targetId) return showEmpty('Nothing to pay', 'Open this page from checkout or from an order in your account.');

  try {
    summary = await api('summary');
  } catch (e) {
    return showEmpty('Payment not available', e.message);
  }

  if (summary.status === 'paid') return done();
  if (!summary.payable) return showEmpty('This payment is closed', kind === 'order' ? 'This order was cancelled or refunded. Add the items to your cart to check out again.' : 'This top-up is no longer payable. Start a new one from your seller dashboard.');

  renderSummary();
  renderSavedCards();
  show($('#pay-grid'));
  selectProvider(provider);
  selectMethod('card');
  wireCardInputs();

  document.querySelectorAll('.pay-provider').forEach((b) => b.addEventListener('click', () => selectProvider(b.dataset.provider)));
  document.querySelectorAll('#fw-method-seg button').forEach((b) => b.addEventListener('click', () => selectMethod(b.dataset.method)));
  $('#pay-currency').addEventListener('change', refreshQuote);
  $('#crypto-coin').addEventListener('change', updateGoLabel);
  $('#pay-go').addEventListener('click', pay);
  $('#auth-submit').addEventListener('click', authorize);
  $('#auth-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); authorize(); } });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-local-currency]');
    if (!b) return;
    setPayCurrency(b.dataset.localCurrency);
    refreshQuote();
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied'); } catch { toast('Copy failed — select and copy manually', 'error'); }
  });

  // Default to a currency that unlocks local methods for the buyer's country, if we know it.
  localCurrency = await buyerLocalCurrency(profile).catch(() => null);
  if (localCurrency && !LOCAL_METHOD_CURRENCIES.includes(summary.currency)) setPayCurrency(localCurrency);
  await refreshQuote();

  if (returnState === 'failed') banner('Your bank did not approve that payment. Try again or choose another method.', 'error');
  else if (returnState === 'pending') { banner('We are still confirming your payment with the bank…', 'info'); startPolling(5 * 60_000); }

  // Resume an in-flight payment (bank transfer, mobile money or crypto) instead of starting over.
  if (summary.pending?.details && returnState !== 'failed') {
    const d = summary.pending.details;
    if (d.type === 'bank_transfer') handleNext({ bank: d });
    else if (d.type === 'crypto') { selectProvider('nowpayments'); handleNext({ crypto: d }); }
    else if (d.type === 'mobile_money') handleNext({ instruction: d.instruction });
    if (['bank_transfer', 'crypto', 'mobile_money'].includes(d.type)) banner('Picking up where you left off — complete the payment below.', 'info');
  }

  renderIcons();
  finishPageLoader();
}

window.addEventListener('beforeunload', stopPolling);
boot();
