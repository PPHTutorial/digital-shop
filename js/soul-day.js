// The soul day finder on /no-1-money-making-magnet. Nothing typed here leaves the page.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Akan day names, as the book's chapter 4 gives them: man, woman.
const NAMES = [['Kwasi', 'Akosua or Esi'], ['Kwadwo or Kojo', 'Adwoa'], ['Kwabena', 'Abena'], ['Kwaku', 'Akua'], ['Yaw', 'Yaa'], ['Kofi', 'Afua or Afia'], ['Kwame', 'Ama']];

export function isRealDate(y, m, d) {
  const t = new Date(Date.UTC(2000, m - 1, d)); t.setUTCFullYear(y);
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
export function weekday(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }

/** The five dates for the next soul day whose three days of abstaining can still be kept. */
export function plan(day, today) {
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  let wash = start + 3 * 86400000;
  while (new Date(wash).getUTCDay() !== day) wash += 86400000;
  return [-3, -2, -1, 0, 1].map((n) => new Date(wash + n * 86400000));
}
export const say = (t) => `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;

function start() {
  const form = document.querySelector('#finder');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const note = $('#finder-note'); const plain = note.textContent;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const d = Number($('#f-day').value); const m = Number($('#f-month').value); const y = Number($('#f-year').value.trim());
    const wrong = (msg, el) => { note.textContent = msg; note.classList.add('wrong'); el.focus(); };
    const now = new Date();
    if (!d) return wrong('Choose the day.', $('#f-day'));
    if (!m) return wrong('Choose the month.', $('#f-month'));
    if (!Number.isInteger(y) || y < 1900 || y > now.getFullYear()) return wrong(`The year needs four figures, from 1900 to ${now.getFullYear()}.`, $('#f-year'));
    if (!isRealDate(y, m, d)) return wrong(`${MONTHS[m - 1]} ${y} had no day ${d}.`, $('#f-day'));
    note.textContent = plain; note.classList.remove('wrong');
    const w = weekday(y, m, d);
    $('#o-day').textContent = DAYS[w];
    $('#o-name').textContent = `Among the Akan of Ghana a man born on a ${DAYS[w]} is ${NAMES[w][0]}, and a woman is ${NAMES[w][1]}.`;
    plan(w, now).forEach((t, i) => { $(`#o-${i}`).textContent = say(t); });
    $('#answer').hidden = false;
    $('#answer').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
    $('#answer').focus({ preventScroll: true });
  });
  // On phones the buy bar appears once the opening has gone and the price is not on screen.
  const bar = $('#bar'); const seen = new Map([[$('.top'), true], [$('#price'), false]]);
  if (bar && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((list) => {
      list.forEach((e) => seen.set(e.target, e.isIntersecting));
      bar.classList.toggle('on', ![...seen.values()].some(Boolean));
    });
    for (const el of seen.keys()) io.observe(el);
  }
}
if (typeof document !== 'undefined') start();
