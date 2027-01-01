// The daily number on /make-money-from-home-fast. Nothing typed here leaves the page.
const usd = (n) => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

function start() {
  const form = document.querySelector('#number');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#n-answer'); const note = $('#n-note'); const plain = note.textContent;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const need = Number($('#n-need').value.replace(/[$,\s]/g, ''));
    const days = Math.round(Number($('#n-days').value));
    const found = Number(($('#n-found').value || '0').replace(/[$,\s]/g, ''));
    const sale = Number(($('#n-sale').value || '0').replace(/[$,\s]/g, ''));
    const rate = Number(($('#n-rate').value || '0').replace(/[$,\s]/g, ''));
    const wrong = (msg, el) => { note.textContent = msg; note.classList.add('wrong'); out.hidden = true; el.focus(); };
    if (!(need > 0)) return wrong('Put in the amount you need, in dollars.', $('#n-need'));
    if (!(days >= 1 && days <= 366)) return wrong('Put in how many days you have, from 1 to 366.', $('#n-days'));
    if (!(found >= 0)) return wrong('Money you already have can be 0, but not less.', $('#n-found'));
    note.textContent = plain; note.classList.remove('wrong');
    const left = Math.max(0, need - found);
    $('#o-day').textContent = usd(left / days);
    $('#o-left').textContent = left ? `${usd(left)} still to earn over ${days} day${days === 1 ? '' : 's'}.` : 'What you already have covers it. Keep it safe.';
    const half = left / 2, lines = [];
    if (sale > 0) lines.push(`About ${Math.ceil(left / sale)} things sold at ${usd(sale)} each would cover all of it, or ${Math.ceil(half / sale)} for half.`);
    if (rate > 0) lines.push(`About ${Math.ceil(left / rate)} hours of work at ${usd(rate)} an hour would cover all of it, or ${Math.ceil(half / rate)} for half.`);
    if (sale > 0 && rate > 0) lines.push(`Half and half: ${Math.ceil(half / sale)} sales and ${Math.ceil(half / rate)} hours, which is about ${(Math.ceil(half / rate) / days).toFixed(1)} hours a day.`);
    if (!lines.length) lines.push('Add a typical price for the things you could sell, or an hourly rate, to see how many sales or hours that is.');
    $('#o-how').replaceChildren(...lines.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    out.hidden = false; out.focus();
  });
}
start();
