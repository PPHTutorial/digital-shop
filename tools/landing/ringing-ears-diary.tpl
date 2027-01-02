<style>
    /* From a hearing clinic file: anatomy-model rose, audiogram red (right ear, O), audiogram blue (left ear, X), print black. */
    :root { --rose: #E3B2A6; --red: #C2272D; --blue: #1F57A8; --ink: #1E1B1C; --tint: #F8ECE8; --soft: #5E5657; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.0625rem/1.65 "Segoe UI", system-ui, -apple-system, sans-serif; color: var(--ink); background: #fff; }
    h1, h2, h3, .cost, .scale b { font-family: Constantia, "Iowan Old Style", "Palatino Linotype", Georgia, serif; font-weight: 400; line-height: 1.08; text-wrap: balance; }
    h2 { font-size: clamp(1.9rem, 4.2vw, 2.8rem); }
    h3 { font-size: 1.3rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--blue); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p, p + ul, h2 + ul { margin-top: 1rem; }
    .buy { display: inline-block; font: 700 1.15rem/1.1 "Segoe UI", system-ui, sans-serif; background: var(--ink); color: #fff; padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: var(--red); }

    .top { background: var(--rose); overflow: hidden; }
    .top a:not(.buy) { color: var(--ink); }
    .home { padding-block: 1.1rem; font-weight: 700; }
    .top .in { display: grid; gap: 1rem 3rem; }
    h1 { font-size: clamp(3.2rem, 9.5vw, 7rem); margin-top: clamp(.5rem, 3vw, 2rem); }
    .lead { font-size: 1.2rem; max-width: 30em; margin-block: 1.3rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: .95rem; }
    .ear { mix-blend-mode: multiply; margin-bottom: -2rem; align-self: end; }
    .ears { display: flex; gap: 1.6rem; margin-top: 1.4rem; font-weight: 700; }
    .o { color: var(--red); } .x { color: var(--blue); }

    .tool { background: var(--tint); }
    .tool .in { display: grid; gap: 2rem 4rem; }
    fieldset { border: 0; padding: 0; margin-top: 1.2rem; }
    legend, .tool label.t { font-weight: 700; display: block; }
    .tool input[type=text], .tool select { display: block; width: 100%; height: 3rem; margin-top: .3rem; padding: 0 .8rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; color: var(--ink); font: 1.05rem "Segoe UI", system-ui, sans-serif; }
    .tool label.t { margin-top: 1.1rem; }
    .ticks { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem 1rem; margin-top: .5rem; }
    .ticks label { display: flex; gap: .5rem; align-items: center; }
    .ticks input { width: 1.2rem; height: 1.2rem; accent-color: var(--ink); }
    .tool button { margin-top: 1.4rem; border: 0; cursor: pointer; }
    #s-note { margin-top: .8rem; font-size: .95rem; color: var(--soft); }
    #s-note.wrong { color: var(--red); font-weight: 700; }
    #s-out { background: #fff; padding: 1.6rem 1.6rem 1.8rem; align-self: start; }
    #s-out:focus { outline: 0; }
    #s-alert { background: var(--red); color: #fff; padding: 1rem 1.2rem; font-weight: 700; margin-bottom: 1.2rem; }
    #s-text { font-size: 1.05rem; }
    #s-copy { margin-top: 1rem; font: 700 1rem "Segoe UI", sans-serif; background: none; border: 2px solid var(--ink); padding: .6rem 1rem; cursor: pointer; color: var(--ink); }

    .scale ol { list-style: none; padding: 0; margin-top: 2rem; display: grid; gap: 0; max-width: 46rem; }
    .scale li { display: grid; grid-template-columns: 3.5rem 1fr; align-items: baseline; padding-block: .55rem; border-bottom: 1px solid #d8cfcf; }
    .scale b { font-size: 2rem; color: var(--red); }

    .help { background: var(--red); color: #fff; }
    .help a { color: #fff; }
    .help .in { display: grid; gap: 2rem 4rem; }
    .help ul { padding-left: 1.2rem; }
    .help li + li { margin-top: .4rem; }
    .help ul { margin-top: .6rem; } .help .next { margin-top: 1.4rem; } .help ul + p { margin-top: 1.4rem; font-weight: 700; }

    .pages { display: grid; gap: 2.5rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .6rem; font-size: .95rem; color: var(--soft); }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font-size: clamp(4rem, 12vw, 8rem); color: var(--red); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.1rem; }
    .qa dd { margin-top: .4rem; }

    .end { border-top: 6px solid var(--rose); padding-block: 3rem 6rem; font-size: .95rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: #fff; border-top: 2px solid var(--ink); }
    #bar p { font-weight: 700; }
    #bar .buy { font-size: 1rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .top .in { grid-template-columns: 1.1fr .9fr; }
      .tool .in, .help .in { grid-template-columns: 1fr 1fr; }
      .pages { grid-template-columns: 1fr 1fr; }
      .pages .wide { grid-column: span 2; }
      #price .in { grid-template-columns: auto 1fr; }
    }
  </style>
</head>

<body>
  <header class="top">
    <div class="in">
      <div>
        <p class="home"><a href="/">Digistorify</a></p>
        <h1>The ringing ears diary</h1>
        <p class="lead">Ringing in ears that will not stop is exhausting, and "how to stop ringing in ears" rarely has a quick answer. What does help is knowing what makes yours louder, and walking into the appointment with one clear page instead of a vague memory. This printable diary takes two minutes an evening for four weeks.</p>
        <p><a class="buy" href="{{BUY}}">Get the diary, {{PRICE}}</a></p>
        <small>14 printable, fillable US Letter pages. Instant download.</small>
        <p class="ears"><span><span class="o" aria-hidden="true">O</span> Right ear</span><span><span class="x" aria-hidden="true">X</span> Left ear</span></p>
      </div>
      <img class="ear" src="/img/ringing-ears-diary/ear.webp" width="1200" height="1517" alt="An engraving of the human ear in cross section, from a health handbook of 1910, labelled helix, antihelix, lobule, external meatus and membrana tympanum" fetchpriority="high">
    </div>
  </header>

  <main>
    <section class="tool sec" aria-labelledby="tool-h">
      <div class="in">
        <form id="summary" novalidate>
          <h2 id="tool-h">Your appointment summary, in one minute</h2>
          <p>Doctors have a few minutes. Answer these and you get a short summary to read out or hand over, in the order they usually ask. Nothing you type leaves this page.</p>
          <label class="t" for="s-start">When did it start?</label>
          <input type="text" id="s-start" autocomplete="off" value="about six weeks ago, after a concert">
          <label class="t" for="s-ear">Which ear?</label>
          <select id="s-ear"><option>both ears, the same</option><option selected>both ears, left louder</option><option>both ears, right louder</option><option>the left ear only</option><option>the right ear only</option><option>inside my head</option></select>
          <label class="t" for="s-sound">What does it sound like?</label>
          <select id="s-sound"><option selected>a high ringing</option><option>a buzzing</option><option>a hissing</option><option>a low humming</option><option>a roaring</option><option>clicking</option><option>a whooshing in time with my pulse</option></select>
          <label class="t" for="s-loud">Usual loudness, 0 (silent) to 10 (the loudest you can imagine)</label>
          <input type="text" id="s-loud" inputmode="numeric" autocomplete="off" value="5">
          <label class="t" for="s-worse">What makes it louder?</label>
          <input type="text" id="s-worse" autocomplete="off" value="loud places, bad nights">
          <fieldset>
            <legend>Since it started, I have also had</legend>
            <div class="ticks">
              <label><input type="checkbox" value="sudden hearing loss" data-today> Sudden hearing loss</label>
              <label><input type="checkbox" value="dizziness or spinning" data-today> Dizziness or spinning</label>
              <label><input type="checkbox" value="weakness in my face" data-today> Weakness in my face</label>
              <label><input type="checkbox" value="a blow to the head" data-today> A blow to the head</label>
              <label><input type="checkbox" value="ear pain or discharge" data-soon> Ear pain or discharge</label>
              <label><input type="checkbox" value="trouble sleeping" data-soon> Trouble sleeping</label>
            </div>
          </fieldset>
          <button class="buy" type="submit">Write my summary</button>
          <p id="s-note">Examples are filled in. Replace them with your own.</p>
        </form>
        <div id="s-out" tabindex="-1" hidden aria-live="polite">
          <p id="s-alert" hidden></p>
          <h3>Read this out, or show it</h3>
          <p id="s-text"></p>
          <button id="s-copy" type="button">Copy the summary</button>
        </div>
      </div>
    </section>

    <section class="scale sec">
      <div class="in">
        <h2>Give the ringing a number</h2>
        <p>"It is bad" means something different every day. A number you define once, and use every evening, turns four weeks of ringing in ears into a line you can read. This is the scale the diary uses.</p>
        <ol>
          <li><b>0</b><span>Silent. I cannot hear it at all.</span></li>
          <li><b>2</b><span>Only when I listen for it in a quiet room.</span></li>
          <li><b>4</b><span>I notice it over quiet talk or the TV.</span></li>
          <li><b>6</b><span>Loud enough to distract me from reading.</span></li>
          <li><b>8</b><span>Hard to think or fall asleep over it.</span></li>
          <li><b>10</b><span>The loudest I can imagine.</span></li>
        </ol>
      </div>
    </section>

    <section class="help sec" aria-labelledby="help-h">
      <div class="in">
        <div>
          <h2 id="help-h">Do not wait four weeks if</h2>
          <p>Most ringing is not dangerous, but some signs need a doctor quickly. This diary is for noticing and describing, never for putting off care.</p>
        </div>
        <div>
          <h3>Get medical help the same day</h3>
          <ul><li>Sudden hearing loss in one or both ears</li><li>Ringing with dizziness, or the room spinning</li><li>Weakness or drooping on one side of your face</li><li>Ringing that began after a blow to the head</li></ul>
          <h3 class="next">See a doctor soon</h3>
          <ul><li>It beats or whooshes in time with your pulse</li><li>It is in one ear only, or one ear is much worse</li><li>It came with ear pain, discharge or a blocked feeling</li><li>It stops you sleeping, or makes you feel low</li></ul>
          <p>In an emergency in the US, call 911. If tinnitus ever makes you feel hopeless, call or text 988.</p>
        </div>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Inside the diary</h2>
        <p>Fourteen pages in the order you need them: fifteen minutes today to describe the sound, two minutes every evening, a page for after loud places, and three pages for before and after the appointment. If you searched for ringing in ears causes, start with page 3: most of the causes a doctor checks are on it.</p>
        <div class="pages">
          <figure class="wide"><img src="/img/ringing-ears-diary/filled.webp" width="1200" height="900" alt="Two pages filled in as an example: four weeks of evening loudness plotted as one line, and a hearing test copied onto a blank audiogram with red circles and blue crosses" loading="lazy"><figcaption>Four weeks on one line, and a hearing test copied. Filled in as an example; your pages come blank.</figcaption></figure>
          <figure><img src="/img/ringing-ears-diary/pages.webp" width="1200" height="900" alt="Three pages: what you hear, with a keyboard to mark the pitch; jaw, neck and medicines; and your ear part by part, with the engraving and numbered notes" loading="lazy"><figcaption>What you hear, jaw and medicines, and your ear part by part.</figcaption></figure>
          <figure><img src="/img/ringing-ears-diary/doctor.webp" width="1200" height="900" alt="Two pages: start here, with the warning signs in a red block, and one page for your doctor filled in as an example" loading="lazy"><figcaption>Start here, and the one page you hand to your doctor.</figcaption></figure>
          <figure class="wide"><img src="/img/ringing-ears-diary/nights.webp" width="1200" height="900" alt="Two pages: loud places, with the arm's length test and a log, and nights, showing how to set a bedside sound just below the ringing" loading="lazy"><figcaption>Loud places, and nights with a bedside sound set just below the ringing.</figcaption></figure>
        </div>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 14 printable, fillable US Letter pages: start here, what you hear, your ear part by part, the day log, four weeks on one line, loud places, nights, test one thing, jaw, neck and medicines, calmer days, the hearing test copied, one page for your doctor, and questions with space for the answers. It promises no cure. It helps you and your doctor see what matters for you.</p>
          <p><a class="buy" href="{{BUY}}">Get the diary, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions about ringing in ears</h2>
        <dl>
{{FAQ}}
        </dl>
      </div>
    </section>
  </main>

  <footer class="end">
    <div class="in">
      <nav aria-label="More from Digistorify">
{{MORE}}
      </nav>
      <nav aria-label="Shop">{{SITE_LINKS}}</nav>
      <p>General information, not medical advice. Always follow your own doctor's advice. The engraving is from The Practical Guide to Health by Frederick M. Rossiter (1910), in the public domain.</p>
    </div>
  </footer>

  <div id="bar"><p>The ringing ears diary</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/ringing-summary.js"></script>
</body>
