// The weekly cap calculator on /side-hustle-full-time-workers. Nothing typed here leaves the page.
const hm = (h) => { const m = Math.round(h * 60 / 15) * 15; return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}`; };

function start() {
  const form = document.querySelector('#cap');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#c-out'); const note = $('#c-note'); const plain = note.textContent;
  const ids = ['c-work', 'c-commute', 'c-days', 'c-sleep', 'c-home', 'c-family'];
  let first = true; // the example answer shows on load, without moving the page
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const v = ids.map((id) => Number($(`#${id}`).value.replace(',', '.')));
    const bad = v.findIndex((n) => !Number.isFinite(n) || n < 0);
    if (bad >= 0) { note.textContent = 'Use plain numbers, such as 8 or 7.5.'; note.classList.add('wrong'); out.hidden = true; $(`#${ids[bad]}`).focus(); return; }
    const [work, commute, days, sleep, home, family] = v;
    if (days > 7 || sleep > 14 || work + commute > 20) { note.textContent = 'One of those looks too big for a week. Check the numbers.'; note.classList.add('wrong'); out.hidden = true; return; }
    note.textContent = plain; note.classList.remove('wrong');
    const free = 168 - days * (work + commute) - 7 * (sleep + home) - family;
    const list = $('#c-list'); list.replaceChildren();
    const add = (s) => { const li = document.createElement('li'); li.textContent = s; list.append(li); };
    if (free < 2) {
      $('#c-cap').textContent = 'Not yet';
      $('#c-free').textContent = `On these numbers your week has ${free > 0 ? hm(free) : 'no hours'} to spare. A side hustle now would come out of sleep or family.`;
      add('Look at the biggest number above. Could one thing shrink for a few months?');
      add('Or start with a single two-hour session at the weekend, and see how the week feels.');
    } else {
      const cap = Math.min(10, Math.max(1, Math.round(free * 0.5 * 2) / 2));
      $('#c-cap').textContent = `${hm(cap)} a week`;
      $('#c-free').textContent = `Your week has about ${hm(free)} free. Half of that leaves room for a bad week, a sick child or a late night at work.`;
      if (free * 0.5 > 10) add('You could give it more, but start at 10 hours and earn the rest: raise the cap after a month with no red weeks.');
      // evenings after work stay at 90 minutes at most; the rest goes to the weekend, split over two days when it is long
      const ev = cap >= 5 ? 2 : cap >= 3 ? 1 : 0, wk = cap - ev * 1.5;
      const end = wk > 4 ? `a Saturday session of ${hm(Math.ceil(wk / 2 * 4) / 4)} and a Sunday session of ${hm(wk - Math.ceil(wk / 2 * 4) / 4)}` : `a weekend session of ${hm(wk)}`;
      add(`As sessions: ${ev ? `${ev === 2 ? 'two evenings' : 'one evening'} of 1 h 30 and ` : ''}${end}.`);
      add('Put the sessions in your best energy slots, not just the empty ones.');
    }
    out.hidden = false; if (!first) out.focus(); first = false;
  });
  form.requestSubmit();
}
start();
