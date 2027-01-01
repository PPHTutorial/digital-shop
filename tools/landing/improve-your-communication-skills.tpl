<style>
    /* From the book: a marked-up rehearsal script. Highlighter yellow, blue pencil, typewriter ribbon black, carbon-copy blue. */
    :root { --yel: #F6E35A; --blue: #2D5DA6; --ink: #1D1D1F; --tint: #EAF0F8; --soft: #50535C; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.0625rem/1.65 Georgia, "Times New Roman", serif; color: var(--ink); background: #fff; }
    h1, h2, h3 { font-family: Poppins, "Segoe UI", system-ui, sans-serif; font-weight: 800; line-height: 1.05; letter-spacing: -.015em; text-wrap: balance; }
    h2 { font-size: clamp(1.9rem, 4.2vw, 2.9rem); }
    h3 { font-size: 1.3rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--blue); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p, h2 + ol, h2 + ul, p + ul { margin-top: 1rem; }
    .buy { display: inline-block; font: 800 1.2rem/1.1 Poppins, "Segoe UI", system-ui, sans-serif; background: var(--blue); color: #fff; padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: var(--ink); }
    .mono { font-family: "Courier New", Courier, monospace; font-weight: 700; }
    mark { background: var(--yel); color: inherit; padding: 0 .1em; }
    s { color: #777a82; text-decoration-color: var(--blue); text-decoration-thickness: 2px; }
    u { text-decoration-color: var(--blue); text-decoration-thickness: 2px; text-underline-offset: .2em; }

    .top { background: var(--yel); }
    .home { padding-block: 1.1rem; font-weight: 700; }
    .home a { color: var(--ink); }
    .top .in { display: grid; gap: 2rem 3rem; padding-bottom: clamp(2.5rem, 6vw, 4.5rem); }
    h1 { font-size: clamp(3.2rem, 10vw, 7.5rem); margin-top: clamp(.5rem, 3vw, 2.5rem); }
    h1 em { color: var(--blue); font-style: normal; }
    .lead { font-size: 1.2rem; max-width: 31em; margin-block: 1.3rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: .95rem; }

    .check { background: var(--tint); }
    .check .in { display: grid; gap: 2rem 4rem; }
    .check label { display: block; margin-top: 1.4rem; font-weight: 700; }
    .check textarea { display: block; width: 100%; min-height: 11rem; margin-top: .4rem; padding: .9rem 1rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; color: var(--ink); font: 700 1rem/1.6 "Courier New", Courier, monospace; resize: vertical; }
    .check select { margin-top: .4rem; height: 2.8rem; padding: 0 .6rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; font: 1rem Georgia, serif; color: var(--ink); }
    .check button { margin-top: 1.2rem; border: 0; cursor: pointer; }
    #a-note { margin-top: .8rem; font-size: .95rem; color: var(--soft); }
    #a-note.wrong { color: #B3261E; font-weight: 700; }
    #a-out { background: #fff; padding: 1.6rem 1.6rem 1.8rem; align-self: start; }
    #a-out:focus { outline: 0; }
    #o-secs { font: 800 clamp(3rem, 9vw, 5rem)/1 Poppins, "Segoe UI", system-ui, sans-serif; color: var(--blue); margin-block: .3rem .5rem; }
    #o-script { margin-top: 1.2rem; font: 700 .98rem/1.9 "Courier New", Courier, monospace; }
    #o-tips { margin-top: 1rem; padding-left: 1.2rem; }
    #o-tips li + li { margin-top: .4rem; }

    .marks dl { display: grid; gap: 1.4rem 3rem; margin-top: 2rem; }
    .marks dt { font: 700 1.15rem/1.4 "Courier New", Courier, monospace; }
    .marks dd { margin-top: .2rem; }
    .pause { color: var(--blue); font-weight: 900; letter-spacing: -.1em; }

    .pages { display: grid; gap: 2.5rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .6rem; font-size: .95rem; color: var(--soft); }

    .work { background: var(--ink); color: #fff; }
    .work a { color: var(--yel); }
    .work ol { list-style: none; padding: 0; display: grid; gap: 2rem 3rem; margin-top: 2rem; }
    .work li b { display: block; font: 800 2.6rem/1 Poppins, "Segoe UI", system-ui, sans-serif; color: var(--yel); margin-bottom: .5rem; }
    .work .script { margin-top: .8rem; font: 700 .95rem/1.8 "Courier New", Courier, monospace; color: #fff; }
    .work mark { color: var(--ink); }
    .work s { color: #a9acb4; text-decoration-color: var(--yel); }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font: 800 clamp(4rem, 12vw, 8rem)/1 Poppins, "Segoe UI", system-ui, sans-serif; color: var(--blue); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.1rem; }
    .qa dd { margin-top: .4rem; }

    .end { border-top: 6px solid var(--yel); padding-block: 3rem 6rem; font-size: .95rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: var(--yel); border-top: 2px solid var(--ink); }
    #bar p { font-weight: 700; }
    #bar .buy { font-size: 1rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .top .in { grid-template-columns: 1fr 1fr; align-items: end; }
      .check .in { grid-template-columns: 1.1fr 1fr; }
      .marks dl { grid-template-columns: 1fr 1fr; }
      .work ol { grid-template-columns: repeat(3, 1fr); }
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
        <h1>Say it <em>better.</em></h1>
        <p class="lead">The way to improve communication skills is not another list of tips. It is practice, out loud, in the conversations you already have. This workbook marks up real talk like a rehearsal script, then gives you one small drill a day for three weeks.</p>
        <p><a class="buy" href="{{BUY}}">Get the workbook, {{PRICE}}</a></p>
        <small>15 fillable US Letter pages. Instant download.</small>
      </div>
      <img src="/img/improve-your-communication-skills/cover.webp" width="1200" height="900" alt="The workbook cover on yellow, with two pages: Listen so they can tell, and Say it in thirty seconds, both marked up in blue pencil" fetchpriority="high">
    </div>
  </header>

  <main>
    <section class="check sec" aria-labelledby="check-h">
      <div class="in">
        <form id="answer" novalidate>
          <h2 id="check-h">Is your answer thirty seconds?</h2>
          <p>Type or paste something you need to say: an answer for an interview, an update for a meeting, the start of a hard conversation. It shows about how long it takes to say out loud and strikes through the fillers. Nothing you type leaves this page.</p>
          <label for="a-text">What I want to say</label>
          <textarea id="a-text" spellcheck="true">So, um, I was basically looking at the numbers, and I think we should kind of move the launch to May, because the supplier cannot deliver until April 20, you know?</textarea>
          <label for="a-pace">How fast I talk</label>
          <select id="a-pace">
            <option value="120">Slowly, about 120 words a minute</option>
            <option value="150" selected>Usually, about 150 words a minute</option>
            <option value="175">Quickly, about 175 words a minute</option>
          </select>
          <br><button class="buy" type="submit">Check it</button>
          <p id="a-note">The speeds are typical of conversation, not exact. Time yourself once to find your own.</p>
        </form>
        <div id="a-out" tabindex="-1" hidden aria-live="polite">
          <p class="mono">SPOKEN, ABOUT</p>
          <p id="o-secs"></p>
          <p id="o-words"></p>
          <p id="o-script"></p>
          <ul id="o-tips"></ul>
        </div>
      </div>
    </section>

    <section class="marks sec">
      <div class="in">
        <h2>Four pencil marks that change how you sound</h2>
        <p>Actors mark their scripts before they say a line. Most of us never look at our own words at all. These are the four marks used on every example in the workbook, and they are worth using on anything you have to say that matters.</p>
        <dl>
          <div><dt><span class="pause">||</span> A pause</dt><dd>Stop for one breath and let the point land. A silent pause where you would have said um sounds more sure of itself than any word.</dd></div>
          <div><dt><u>Stress</u></dt><dd>Lean on the one word that carries the meaning. "Starting <u>Monday</u>" and "starting Monday, <u>every</u> customer" are two different promises.</dd></div>
          <div><dt><s>Cut</s></dt><dd>"I think", "basically", "just wanted to", "if that is OK". Most of what comes before the point is filler. Strike it and say the point first.</dd></div>
          <div><dt><mark>Keep</mark></dt><dd>The line that did the work: the question that opened them up, the sentence that said back what they meant. Notice it and use it again.</dd></div>
        </dl>
      </div>
    </section>

    <section class="work sec">
      <div class="in">
        <h2>Three habits that improve communication skills at work</h2>
        <p>If you only change three things this month, change these. Each one has a page in the workbook with a worked example before and after, and space to rewrite one of your own.</p>
        <ol>
          <li><b>1</b><h3>Point first, in thirty seconds</h3><p>Say the point, one reason, one example, then the point again. About seventy-five words.</p><p class="script"><s>So, I was looking at the numbers, and</s> <mark>We should move the launch to May.</mark></p></li>
          <li><b>2</b><h3>Speak in the first ten minutes</h3><p>Once, even briefly. The longer you wait in a meeting, the harder the first sentence gets. Have one point, one question and one person to back up by name.</p><p class="script"><mark>Building on what Ana said,</mark></p></li>
          <li><b>3</b><h3>The ask in the first line</h3><p>Put what you need, and by when, at the top of the email and in the subject. The workbook's example goes from 54 words to 22.</p><p class="script"><s>Quick question</s> <mark>Can you approve the May budget by Wed?</mark></p></li>
        </ol>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Inside the workbook</h2>
        <p>Every page does one job: a drill to try in a real conversation today, and a place to write one line about how it went. You score yourself on twelve honest lines on day 1, and again on day 21, so you can see what changed. Type into every page, or print it and use a pencil.</p>
        <div class="pages">
          <figure class="wide"><img src="/img/improve-your-communication-skills/filled.webp" width="1200" height="900" alt="Where you are now and Fewer fillers, filled in as an example, with filler counts falling from 44 to 10 over seven days" loading="lazy"><figcaption>The self-check and a week of filler counts, filled in as an example. Your pages come blank.</figcaption></figure>
          <figure><img src="/img/improve-your-communication-skills/voice.webp" width="1200" height="900" alt="Three pages: Talk less, ask more with the question ladder, Your voice with a marked read-aloud, and A hard conversation" loading="lazy"><figcaption>The question ladder, a read-aloud for your voice, and a hard conversation planned the night before.</figcaption></figure>
          <figure><img src="/img/improve-your-communication-skills/work.webp" width="1200" height="900" alt="Two pages: Disagree without a fight, with phrases to swap, and Emails and messages, with an email cut down to its ask" loading="lazy"><figcaption>Phrases that start fights and what to say instead, and an email cut to its ask.</figcaption></figure>
          <figure class="wide"><img src="/img/improve-your-communication-skills/days.webp" width="1200" height="900" alt="Two pages: Small talk, with openers and kind ways out, and Twenty-one days, with one drill for each day" loading="lazy"><figcaption>Small talk, and the twenty-one days: one drill a day, rest days included.</figcaption></figure>
        </div>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 15 fillable US Letter pages: the pencil marks, a self-check, the question ladder, listening, thirty-second answers, a filler tally, your voice, a hard conversation, phrases that stop fights, emails, meetings, small talk, a 21-day log and the day 21 rescore. Ten minutes a day.</p>
          <p><a class="buy" href="{{BUY}}">Get the workbook, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions about improving how you talk</h2>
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
      <p>This workbook is for everyday practice. If a conversation could put you at risk, do not have it alone: talk to someone you trust first.</p>
    </div>
  </footer>

  <div id="bar"><p>Say it better: the workbook</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/say-it-check.js"></script>
</body>
