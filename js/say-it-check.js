// The thirty-second answer checker on /improve-your-communication-skills. Nothing typed here leaves the page.
const FILLERS = ['you know', 'kind of', 'sort of', 'i mean', 'basically', 'actually', 'literally', 'honestly', 'um', 'uh', 'erm', 'er'];
const HEDGES = ['i think', 'i guess', 'just', 'maybe', 'a bit', 'if that is ok', 'if that\'s ok'];
const words = (s) => (s.match(/[A-Za-z0-9'’$€£%.,-]+/g) || []).filter((w) => /[A-Za-z0-9]/.test(w));
const pattern = (list) => new RegExp(`\\b(${list.map((w) => w.replace(/[.*+?^${}()|[\]\\']/g, '\\$&')).join('|')})\\b`, 'gi');

function start() {
  const form = document.querySelector('#answer');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#a-out'); const note = $('#a-note'); const plain = note.textContent;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('#a-text').value.trim();
    const pace = Number($('#a-pace').value) || 150;
    const n = words(text).length;
    if (n < 3) { note.textContent = 'Type or paste a few sentences first.'; note.classList.add('wrong'); out.hidden = true; $('#a-text').focus(); return; }
    note.textContent = plain; note.classList.remove('wrong');
    const secs = Math.round((n / pace) * 60);
    $('#o-secs').textContent = secs < 90 ? `${secs} seconds` : `${Math.round(secs / 6) / 10} minutes`;
    // Fillers are struck through, like the pencil marks in the book. "So" and "like" count only where they are padding.
    const strike = new RegExp(`${pattern(FILLERS).source}|^so\\b,?|(?<=,\\s*)like(?=,)`, 'gi');
    const found = text.match(strike) || [];
    const hedges = text.match(pattern(HEDGES)) || [];
    $('#o-words').textContent = `${n} words. ${found.length ? `${found.length} filler${found.length === 1 ? '' : 's'} struck through below.` : 'No fillers found.'}`;
    const parts = []; let at = 0;
    for (const m of text.matchAll(strike)) { parts.push(document.createTextNode(text.slice(at, m.index))); parts.push(Object.assign(document.createElement('s'), { textContent: m[0] })); at = m.index + m[0].length; }
    parts.push(document.createTextNode(text.slice(at)));
    $('#o-script').replaceChildren(...parts);
    const tips = [];
    if (secs > 35) tips.push(`Over thirty seconds at this pace. Keep the point, one reason and one example, and cut about ${Math.max(1, n - Math.round(pace / 2))} words.`);
    else tips.push('Thirty seconds or under. Now say it out loud and time it: it is always longer out loud.');
    const first = words(text.split(/(?<=[.!?])\s/)[0]).length;
    if (first > 20) tips.push(`Your first sentence is ${first} words. Try putting the point in the first twelve.`);
    if (hedges.length) tips.push(`Softeners such as "${hedges[0].toLowerCase()}" (${hedges.length} in all) make a point sound unsure. Keep one if it is kind, cut the rest.`);
    if (found.length) tips.push('Where a filler was, leave a silent pause instead. It sounds more sure of itself.');
    $('#o-tips').replaceChildren(...tips.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    out.hidden = false; out.focus();
  });
}
start();
