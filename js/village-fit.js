// The business finder on /village-business-ideas-2027. Nothing chosen here leaves the page.
// money: 1 little, 2 some, 3 more. power: 0 none, 1 solar or a generator, 2 mains. land: 0 none, 1 a plot, 2 a farm.
const IDEAS = [
  { n: 'Vegetables for town buyers', money: 1, power: 0, land: 1, water: true, why: 'Land near water and a buyer in town are most of what it takes.' },
  { n: 'Seedling nursery', money: 1, power: 0, land: 1, water: true, why: 'A shaded corner, trays and water. Farmers buy before each rainy season.' },
  { n: 'Oyster mushrooms', money: 2, power: 0, land: 0, why: 'A clean, cool room is enough, once you have learnt it at a training centre.' },
  { n: 'Layers for eggs', money: 3, power: 0, land: 1, why: 'Steady sales all year, but feed costs money every single month.' },
  { n: 'Broilers for the festivals', money: 2, power: 0, land: 1, why: 'One batch timed for Christmas, Easter or Sallah, with buyers lined up first.' },
  { n: 'Snail rearing', money: 1, power: 0, land: 1, why: 'Cheap to begin and quiet work, but the first sales take months.' },
  { n: 'Red palm oil', money: 2, power: 0, land: 0, why: 'Where palm fruit grows, the oil sells all year. Hot, heavy work.' },
  { n: 'Gari processing', money: 2, power: 0, land: 0, why: 'Cassava in, gari out. Everyone buys it, and traders buy in bags.' },
  { n: 'Grinding mill', money: 3, power: 1, land: 0, why: 'Every household pays by the bowl, if you have steady power or fuel.' },
  { n: 'Provisions kiosk', money: 2, power: 0, land: 0, why: 'Daily sales from a room on the road, if you keep credit under control.' },
  { n: 'Mobile money or POS agent', money: 2, power: 1, land: 0, why: 'You sign up with a licensed provider and need float and a phone that stays charged.' },
  { n: 'Tailoring and mending', money: 1, power: 0, land: 0, skill: true, why: 'A treadle machine needs no electricity, and school reopening brings work.' },
];

function start() {
  const form = document.querySelector('#fit');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const pick = (name) => Number(form.querySelector(`input[name="${name}"]:checked`)?.value ?? 0);
    const money = pick('money') || 1, power = pick('power'), land = pick('land'), water = pick('water') === 1, sew = pick('sew') === 1;
    const fits = IDEAS.filter((i) => i.money <= money && i.power <= power && i.land <= land && (!i.water || water) && (!i.skill || sew));
    const list = $('#fit-list');
    list.replaceChildren(...fits.map((i) => { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = i.n; li.append(b, ' ', i.why); return li; }));
    $('#fit-count').textContent = fits.length ? `${fits.length} of the 12 fit what you have.` : 'None of the 12 fits yet. Try more starting money, or a plot of land: start small and save toward it.';
    const out = $('#fit-answer'); out.hidden = false; out.focus();
  });
}
start();
