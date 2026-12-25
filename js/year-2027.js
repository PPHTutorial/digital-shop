/**
 * digistorify.com/2027: four answers from a birthday, worked out on the
 * visitor's own device. Nothing typed here is sent, stored or logged.
 *
 * The words live in 2027.html so that search engines and people without
 * JavaScript get them too; this file only does the sums and picks the entry.
 * The rules are those of the book (steps 1, 4, 6 and 7 of its Code Sheet) and
 * cover births from 1926 to 2026.
 */

const FIRST = 1926;
const LAST = 2026;
export const SIGNS = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'];
export const ANIMALS = ['Rat', 'Ox', 'Tiger', 'Rabbit', 'Dragon', 'Snake', 'Horse', 'Goat', 'Monkey', 'Rooster', 'Dog', 'Pig'];
export const ELEMENTS = ['Wood', 'Fire', 'Earth', 'Metal', 'Water'];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Lunar New Year, 1926 to 2027: days after 1 January, two base-36 figures each.
const LNY = '170w0m140t1b100p180y0n150u1d120q190z0o170w0l140s1b100q180x0n160u1c120r190z0o170w0k130t1b100q190x0m150u1c110r1a0z0o170w1e130s1b100q190y0m140u1d110r1a0z0n160v0l130s1c110p180x0m140u1d120r1a0z0o160v0l140s1b10';
// The Sun entering a new sign, every month from January 1926 to December 2026:
// minutes after 00:00 UT on the 18th, three base-36 figures each.
const SUN = [
  '3401jz3r136c49r4ni69p6l26gf6v65mg5493e01ty40z3g84jk4xa6jh6ut6q574v5w25du3nl23j36k2lt3p442u5p260h5vt6ai51o4jg2t61973gb2vm3z04cp5yt6a565g6k55bc4t5',
  '32x1j03q635i48u4mh68i6jq6f06tq5ky52s3ci1sg3zi3es4i34vs6hx6ta6on73f5up5ci3m72243562kg3nv41n5nu5z65ug69450a4i22rt17s3ev2u63xl4bc5xh68s6416io59t4rl',
  '31d1he3og33o46z4ko66u6i86dl6sc5jk51d3b41r43y63de4gp4ue6gl6s06ne7255tb5b13ko20l33m2iv3m73zy5m65xm5t267u4z14gr2qd1693d92sj3vx49o5vv67a62p6hi58s4qm',
  '30b1g83n732f45q4jg65l6gy6cb6r65ii50d3a31px3wt3bv4f34sr6f16qj6m170y5sa5a63jw1zs32o2hr3kz3yo5ky5wg5rx66r4y14fv2pm15k3ck2rr3uz48l5uq66561l6gf57q4pk',
  '2zc1fb3mb31f44l4i46476fm6b46q35hi4zg3971p43w33b84ef4s06e46pj6l06zw5r95953iv1yr31p2gu3k33xq5jw5va5qq65k4wv4er2oi14f3bd2qj3ts47g5tl64z60e6f856j4og',
  '2y91e93l930e43m4h863d6eq6a56oz5ga4y537w1ns3up39r4cx4qj6cq6o96jt6yq5q257v3hi1xd3092fd3im3wb5ik5u25pm64i4vt4dl2n91333a02p53sf4635s963o5z66e355g4nb',
  '2x01cu3jn2yn41r4fc61i6cz68j6nl5f24x136s1mm3te38c4bf4p16b96ms6id6xc5or56o3ge1w92z22e13h43up5gv5sf5o062y4uc4c72lx11t38p2np3qt44c5qg61x5xi6ci53y4lv',
  '2vn1bk3ih2xk40n4e66096bo6776m85dq4vo35e1l73rz36y4a04nj69p6l76gt6vv5nd55b3f01ut2xk2cj3fp3tc5fk5r35mn61m4t24az2kr10m37h2mh3pm4395pf60v5we6bc52r4kp',
  '2uh1ac3h62w33z34cl5yq6aa65x6kz5ch4ug3471k23qv35t48u4me68l6k76fw6uz5mf54a3dy1tq2wj2bi3em3s65ed5py5ln60q4s64a22jp0zh3682l73oa41u5o05zi5v66ab51w4jv',
  '2tm19f3g62v33y54bo5xu69c64z6k45bq4tr33i1j93pw34o47m4l467b6iy6en6tt5ld53e3d51sx2vm2af3de3qx5d55or5kh5zl4r34922it0yo35h2ke3ne40w5n05yj5u669a50t4is',
  '2sk18e3f52u03ww4a95wb67u63j6ir5ae4sg3281i03op33j46i4jz6646ho6de6sk5k45243bu1rl2ua2953c63pp5bv5nf5j25y54po47o2he0x733w2ir3lq3z75lc5wv5sj67n4z74h8',
  '2r016u3dk2sf3vd48v5v166m62b6hg5904r030p1gf3n231u44r4i864f6g36bx6r55iq50o3ab1pz2sm27d3ac3nu5a25lr5hl5wt4of46d2g00vp32d2h63k63xp5jw5vh5r966i4y64g8',
  '2py15n3c72qv3to4725t664t60m6fz57q4pw2zo1fe3lx30j43c4gq62y6eo6aj6pu5hj4zm39d1p42rq26f3993mo58u5ki5gc5vm4n945b2f20uu31i2g93j23we5ig5u05pt6554wv4ez',
  '2os14l3ba2q23sx46a5sc63x5zp6f156t4ox2yo1ed3ky2zn42i4fw6216dn69g6os5gi4ym38d1o22qm25b3863ln57u5jh5f95uh4m54482e00ts30f2f73i33vl5hs5te5p564d4w04e3',
  '2nv13n3a82ow3rn44z5r362r5ym6dy55n4nq2xh1d73jr2ye4174el60s6cj68i6nu5fi4xi3751ms2pc24236y3ke56m5ic5e95tm4lb43b2cy0sj2z22dq3gj3tw5g05ro5nj62y4ur4cw',
  '2mm12a38r2nc3q443i5po61e5xb6cq54k4mq2wg1c23ig2wy3zm4cz5z66ay66x6md5e54wa3601ln2o322l3593il54r5gi5ch5rw4jo41s2bj0r92xs2cf3f63sh5el5qa5m861n4th4bm',
  '2le11237j2m33op41x5ny5zl5vj6b252z4l72uz1am3h22vk3y84bj5xn69d65c6kt5co4uu34l1k82mo2193403he53l5fa5b75ql4ie40j2ab0pz2wh2b13dq3r05d35oq5km6014rv4a2',
  '2jv0zm3642ko3nd40o5mt5yk5uj6a051u4jz2to19b3fq2ua3wy4aa5wi68b64d6jv5bp4tt33h1j12lf1zy32n3g05275dz5a05pj4hd3zi2970os2v729r3ci3pw5c35nv5jw5zf4rb49j',
  '2ja0yv3572jl3m53zf5lj5xb5td68z50y4j82t118n3ey2ta3vt4915v86736376is5ap4sw32n1i92kn1z431p3f05175d05945on4gj3yp28g0o32uj2903bk3oq5aq5mf5ig5y24q048a',
  '2i20xp3442il3l53yc5kf5w55s767u4zu4i22rt17c3do2s33uo47y5u465w61z6hk59j4rs31i1h22jd1xr30b3dl4zq5bh57i5n14ey3x626y0mk2sy27d39z3na59h5l95hb5wu4or46z',
  '2gr0we32q2h23jk3wq5iu5un5qr66e4ye4gm2qd15x3c72qj3t04665sc64860f6g35824q82zw1fe2ho1w32yp3bz4y75a25685lx4dw3w425s0la2rk25w38f3lm57o5jf5fj5v74nb45n',
  '2fg0v03182fi3hy3v45h95t35p964z4x34fe2p714p3ax2p63rl44t5r062x5z56eu56w4p62yy1ei2gr1v02xg3al4wp58j54p5ke4ce3uo24g0k22qe24r37a3kg56k5ie5ek5ua4mc44n',
  '2ef0u03092ek3gz3u35g55ry5o563x4w24ef2o713q39x2o63ql43q5pu61p5xw6dn55p4o02xr1da2fi1tu2wd39m4vu57q53x5jm4bm3tw23o0j72ph23r3673jc55f5h85de5t34l543g',
  '2d90su2z42dd3fr3sv5f05qx5n662y4v14db2n012g38m2mv3pb42i5oq60q5x26cw54z4n72wv1c92ee1sm2v13884ud56952j5ic4ag3sq22g0hw2o222934p3hw5425fz5c95s34ka42n',
  '2cf0rv2xy2c03eb3re5dj5pg5ls61o4tw4cc2m611m37o2lq3nx40y5n25z15ve6b953f4lr2vj1b12d61rc2to36r4sw54v5185h34983rl21c0gv2n221833j3gi52h5ea5aj5qf4io413',
  '2ax0qg2wm2ar3d13q15c15nv5k56024sb4aq',
].join('');

const digits = (n) => String(n).split('').reduce((sum, c) => sum + Number(c), 0);
export const reduce = (n) => (n < 10 ? n : reduce(digits(n)));

export function isRealDate(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** The Sun's change of sign in a given month, as UT milliseconds. */
function signChange(y, m) {
  const i = ((y - FIRST) * 12 + (m - 1)) * 3;
  return Date.UTC(y, m - 1, 18) + parseInt(SUN.slice(i, i + 3), 36) * 60000;
}

/** Everything a birthday alone can tell. Month and day count from 1. */
export function reading(y, m, d) {
  const midnight = Date.UTC(y, m - 1, d);
  const change = signChange(y, m);
  const entered = (m + 9) % 12; // January's change is into Aquarius
  const before = (entered + 11) % 12;
  // Local birthdays start up to 3 hours before and end up to 8 hours after the
  // UT day for nearly everybody, so a change inside that window needs a clock.
  const close = change >= midnight - 3 * 3600000 && change < midnight + 32 * 3600000;
  const i = (y - FIRST) * 2;
  const newYear = Date.UTC(y, 0, 1) + parseInt(LNY.slice(i, i + 2), 36) * 86400000;
  const lunar = midnight >= newYear ? y : y - 1;
  return {
    number: reduce(m + d + 2027),
    sum: [m + d + 2027, digits(m + d + 2027)],
    sign: midnight + 43200000 >= change ? entered : before,
    close: close ? { before, entered, at: change } : null,
    animal: (lunar - 4) % 12,
    element: Math.floor(((lunar - 4) % 10) / 2),
    lunarYear: lunar,
    weekday: new Date(midnight).getUTCDay(),
  };
}

function start() {
  const form = document.querySelector('#bday');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#mine');
  const note = $('#bday-note');
  const plain = note.textContent;
  const text = (s) => $(s)?.innerHTML || '';

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const d = Number($('#bd-day').value);
    const m = Number($('#bd-month').value);
    const y = Number($('#bd-year').value.trim());
    const say = (msg, el) => { note.textContent = msg; note.classList.add('is-wrong'); el.focus(); };
    if (!d) return say('Choose the day.', $('#bd-day'));
    if (!m) return say('Choose the month.', $('#bd-month'));
    if (!Number.isInteger(y) || y < FIRST || y > LAST) return say('The year needs four figures, from 1926 to 2026.', $('#bd-year'));
    if (!isRealDate(y, m, d)) return say(`${MONTHS[m - 1]} ${y} had no day ${d}.`, $('#bd-day'));
    note.textContent = plain;
    note.classList.remove('is-wrong');

    const r = reading(y, m, d);
    const sign = SIGNS[r.sign];
    const animal = ANIMALS[r.animal];
    const element = ELEMENTS[r.element];
    $('#r-num').textContent = r.number;
    $('#r-num-name').innerHTML = text(`#n${r.number} .name`);
    $('#r-num-sum').textContent = `${m} + ${d} + 2027 = ${r.sum[0]}, and the digits of that come down to ${r.number}.`;
    $('#r-num-text').innerHTML = text(`#n${r.number} .say`);
    $('#r-sign').textContent = r.close ? `${SIGNS[r.close.before]} or ${SIGNS[r.close.entered]}` : sign;
    if (r.close) {
      const t = new Date(r.close.at);
      const clock = `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
      $('#r-sign-who').innerHTML = '';
      $('#r-sign-text').innerHTML = `The Sun changed sign close to that birthday. It went into ${SIGNS[r.close.entered]} at ${clock} Universal Time on ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}. The time of birth decides it, and the book shows how.`;
      $('#r-sign-dates').innerHTML = '';
    } else {
      $('#r-sign-who').innerHTML = text(`#s-${sign.toLowerCase()} .who`);
      $('#r-sign-text').innerHTML = text(`#s-${sign.toLowerCase()} .say`);
      $('#r-sign-dates').innerHTML = text(`#s-${sign.toLowerCase()} .dates`);
    }
    $('#r-animal').textContent = `${element} ${animal}`;
    $('#r-animal-text').innerHTML = text(`#a-${animal.toLowerCase()} .say`);
    $('#r-element-text').innerHTML = text(`#e-${element.toLowerCase()} .say`);
    $('#r-animal-year').textContent = r.lunarYear === y ? '' : `The Lunar New Year of ${y} had not come yet, so this birthday belongs to ${r.lunarYear}.`;
    $('#r-day').textContent = DAYS[r.weekday];
    const day = $(`#d${r.weekday}`).dataset;
    $('#r-day-text').textContent = `Among the Akan of Ghana and Ivory Coast, a boy born on a ${DAYS[r.weekday]} is ${day.boy} and a girl is ${day.girl}.`;
    $('#share').dataset.text = `My number for 2027 is ${r.number}: ${$('#r-num-name').textContent.toLowerCase()}. What is yours?`;

    out.hidden = false;
    out.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    out.focus({ preventScroll: true });
  });

  $('#share').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const data = { text: btn.dataset.text, url: 'https://digistorify.com/2027' };
    try {
      if (navigator.share) { await navigator.share(data); return; }
      await navigator.clipboard.writeText(`${data.text} ${data.url}`);
      btn.textContent = 'Copied. Paste it to somebody.';
    } catch { /* closed the share sheet, or the clipboard is blocked */ }
  });

  // The buy bar on phones: only once the form has scrolled away.
  const bar = $('#buybar');
  const hero = $('.hero');
  const price = $('#price');
  if (bar && 'IntersectionObserver' in window) {
    const seen = new Map([[hero, true], [price, false]]);
    const io = new IntersectionObserver((list) => {
      list.forEach((e) => seen.set(e.target, e.isIntersecting));
      bar.classList.toggle('is-on', !seen.get(hero) && !seen.get(price));
    });
    io.observe(hero);
    io.observe(price);
  }
}

if (typeof document !== 'undefined') start();
