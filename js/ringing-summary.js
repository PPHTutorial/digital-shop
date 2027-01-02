// The appointment summary on /ringing-ears-diary. Nothing typed here leaves the page.
const clean = (s) => s.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

function start() {
  const form = document.querySelector('#summary');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#s-out'); const note = $('#s-note'); const plain = note.textContent; const alert = $('#s-alert');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const started = clean($('#s-start').value), worse = clean($('#s-worse').value), loud = $('#s-loud').value.trim();
    const wrong = (msg, el) => { note.textContent = msg; note.classList.add('wrong'); out.hidden = true; el.focus(); };
    if (!started) return wrong('Say roughly when it started, even "in the spring".', $('#s-start'));
    if (!/^(10|[0-9])$/.test(loud)) return wrong('Give the loudness as a whole number from 0 to 10.', $('#s-loud'));
    note.textContent = plain; note.classList.remove('wrong');
    const ticked = [...form.querySelectorAll('input[type=checkbox]:checked')];
    const today = ticked.filter((i) => i.hasAttribute('data-today')).map((i) => i.value);
    const sound = $('#s-sound').value, pulse = /pulse/.test(sound), oneEar = /only/.test($('#s-ear').value);
    let text = `I have had ${sound} in ${$('#s-ear').value} since ${started}. Most days it is about ${loud} out of 10, where 10 is the loudest I can imagine.`;
    text += worse ? ` It gets louder with ${worse}.` : '';
    text += ticked.length ? ` Since it started I have also had ${list(ticked.map((i) => i.value))}.` : ' I have had no hearing loss, dizziness or ear pain with it.';
    text += ' I would like to know what might be causing it, whether I need a hearing test, and what I can do to make it bother me less.';
    $('#s-text').textContent = text;
    const soon = pulse || oneEar;
    alert.hidden = !(today.length || soon);
    alert.textContent = today.length
      ? `You ticked ${list(today)}. Please get medical help today rather than waiting for an appointment. In an emergency in the US, call 911.`
      : 'Ringing that follows your pulse, or is in one ear only, is worth seeing a doctor about soon rather than waiting.';
    out.hidden = false; out.focus();
  });
  $('#s-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#s-text').textContent); $('#s-copy').textContent = 'Copied'; } catch { $('#s-copy').textContent = 'Select the text and copy it'; }
  });
}
start();
