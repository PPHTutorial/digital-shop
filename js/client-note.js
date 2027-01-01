// The headline and first message builder on /client-ledger-get-clients. Nothing typed here leaves the page.
const clean = (s) => s.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function start() {
  const form = document.querySelector('#builder');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#b-out'); const note = $('#b-note'); const plain = note.textContent;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const who = clean($('#b-who').value), what = clean($('#b-what').value), proof = clean($('#b-proof').value), post = clean($('#b-post').value);
    const wrong = (msg, el) => { note.textContent = msg; note.classList.add('wrong'); out.hidden = true; el.focus(); };
    if (!who) return wrong('Say who you help: the more specific, the better.', $('#b-who'));
    if (!what) return wrong('Say what result they want from you.', $('#b-what'));
    note.textContent = /^(businesses|companies|people|everyone|anyone|clients)$/i.test(who) ? 'That is very wide. Try a trade, a size or a place, such as "family-run bakeries".' : plain;
    note.classList.toggle('wrong', note.textContent !== plain);
    const head = `I help ${who} ${what}${proof ? ` | ${cap(proof)}` : ''}`;
    $('#o-head').textContent = head;
    $('#o-count').textContent = `${head.length} characters. Check the length limit as you paste it in, and keep the words clients search for near the start.`;
    $('#o-note').textContent = post
      ? `Hi [name], I read your post about ${post}. I work with ${who} on exactly that kind of thing, and would be glad to connect.`
      : `Hi [name], I work with ${who} and try to share what actually works. I would be glad to connect.`;
    $('#o-follow').textContent = post
      ? `Thanks for connecting. How is it going with ${post}? Curious what made it a priority now.`
      : 'Thanks for connecting. What are you focused on at work this quarter?';
    out.hidden = false; out.focus();
  });
}
start();
