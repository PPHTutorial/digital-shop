<style>
    @font-face { font-family: Lustria; src: url(/fonts/lustria.woff2) format("woff2"); font-display: swap; }
    /* From the ledger: an old account book. Ledger cloth green, ledger ruling red, ink, ledger paper green. */
    :root { --green: #2D5645; --red: #B8362B; --paper: #EEF3E6; --ink: #1D211E; --cream: #F3EEDC; --soft: #535B54; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.0625rem/1.65 Candara, "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #fff; }
    h1, h2, h3, .cost, .col b { font-family: Lustria, Georgia, serif; font-weight: 400; line-height: 1.08; text-wrap: balance; }
    h2 { font-size: clamp(1.9rem, 4.2vw, 2.9rem); }
    h3 { font-size: 1.35rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--green); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--red); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p, h2 + ol, p + ol { margin-top: 1rem; }
    .buy { display: inline-block; font: 700 1.15rem/1.1 Candara, "Segoe UI", system-ui, sans-serif; background: var(--red); color: #fff; padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: var(--ink); }
    .mono { font-family: "Courier New", Courier, monospace; font-weight: 700; }
    .ruled { border-bottom: 1px solid var(--red); box-shadow: 0 3px 0 #fff, 0 4px 0 var(--red); padding-bottom: .5rem; }

    .top { background: var(--green); color: var(--cream); }
    .top a { color: var(--cream); }
    .home { padding-block: 1.1rem; font-weight: 700; }
    .top .in { display: grid; gap: 2rem 3rem; padding-bottom: clamp(2.5rem, 6vw, 4.5rem); }
    h1 { font-size: clamp(3.2rem, 9vw, 6.8rem); margin-top: clamp(.5rem, 3vw, 2.5rem); }
    .lead { font-size: 1.2rem; max-width: 31em; margin-block: 1.3rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: .95rem; }

    .build { background: var(--paper); }
    .build .in { display: grid; gap: 2rem 4rem; }
    .build label { display: block; margin-top: 1.1rem; font-weight: 700; }
    .build input { display: block; width: 100%; height: 3rem; margin-top: .3rem; padding: 0 .8rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; color: var(--ink); font: 1.05rem Candara, "Segoe UI", sans-serif; }
    .build button { margin-top: 1.4rem; border: 0; cursor: pointer; }
    #b-note { margin-top: .8rem; font-size: .95rem; color: var(--soft); }
    #b-note.wrong { color: var(--red); font-weight: 700; }
    #b-out { background: #fff; padding: 1.6rem 1.6rem 1.8rem; align-self: start; }
    #b-out:focus { outline: 0; }
    #b-out h3 { margin-top: 1.4rem; font-size: 1.15rem; color: var(--green); }
    #b-out h3:first-child { margin-top: 0; }
    #o-head, #o-note, #o-follow { margin-top: .5rem; font: 700 1rem/1.6 "Courier New", Courier, monospace; }
    #o-count { margin-top: .3rem; font-size: .9rem; color: var(--soft); }

    .cols ol { list-style: none; padding: 0; display: grid; gap: 1.4rem 2rem; margin-top: 2rem; }
    .col b { display: block; font-size: 1.6rem; color: var(--green); }
    .col:last-child b { color: var(--red); }
    .col p { margin-top: .3rem; font-size: 1rem; }

    .pages { display: grid; gap: 2.5rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .6rem; font-size: .95rem; color: var(--soft); }

    .msgs { background: var(--ink); color: #fff; }
    .msgs dl { display: grid; gap: 1.6rem 3rem; margin-top: 2rem; }
    .msgs dt { font-weight: 700; color: var(--cream); }
    .msgs dd { margin-top: .4rem; font: 700 .98rem/1.6 "Courier New", Courier, monospace; }
    .msgs dd + dd { font: .95rem/1.5 Candara, "Segoe UI", sans-serif; color: #c9cfc9; }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font-size: clamp(4rem, 12vw, 8rem); color: var(--red); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.1rem; }
    .qa dd { margin-top: .4rem; }

    .end { border-top: 6px solid var(--green); padding-block: 3rem 6rem; font-size: .95rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: var(--paper); border-top: 2px solid var(--green); }
    #bar p { font-weight: 700; }
    #bar .buy { font-size: 1rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .top .in { grid-template-columns: 1fr 1fr; align-items: end; }
      .build .in { grid-template-columns: 1fr 1fr; }
      .cols ol { grid-template-columns: repeat(3, 1fr); }
      .msgs dl { grid-template-columns: repeat(2, 1fr); }
      .pages { grid-template-columns: 1fr 1fr; }
      .pages .wide { grid-column: span 2; }
      #price .in { grid-template-columns: auto 1fr; }
    }
    @media (min-width: 72rem) { .cols ol { grid-template-columns: repeat(6, 1fr); } }
  </style>
</head>

<body>
  <header class="top">
    <div class="in">
      <div>
        <p class="home"><a href="/">Digistorify</a></p>
        <h1>The client ledger</h1>
        <p class="lead">How to get clients on LinkedIn without pitching strangers: know who pays you, say it in your headline, and spend twenty minutes a day moving a few named people one step closer to a yes. This printable ledger shows you every step, and exactly where people get stuck.</p>
        <p><a class="buy" href="{{BUY}}">Get the ledger, {{PRICE}}</a></p>
        <small>16 printable, fillable US Letter pages. Instant download.</small>
      </div>
      <img src="/img/client-ledger-get-clients/cover.webp" width="1200" height="900" alt="The ledger cover on dark green, with the people ledger filled in with names and dates, and the messages page" fetchpriority="high">
    </div>
  </header>

  <main>
    <section class="build sec" aria-labelledby="build-h">
      <div class="in">
        <form id="builder" novalidate>
          <h2 id="build-h">Your headline and first message</h2>
          <p>Answer four short questions. You get a headline that says who you help, a connection note that sells nothing, and a follow-up question. Change the words until they sound like you. Nothing you type leaves this page.</p>
          <label for="b-who">I help (who, as specifically as you can)</label>
          <input id="b-who" autocomplete="off" value="physiotherapy clinics">
          <label for="b-what">to (the result they want)</label>
          <input id="b-what" autocomplete="off" value="fill their schedules without paying for ads">
          <label for="b-proof">Proof, if you have it (optional)</label>
          <input id="b-proof" autocomplete="off" value="8 years in healthcare marketing">
          <label for="b-post">Something real they posted about</label>
          <input id="b-post" autocomplete="off" value="hiring a second receptionist">
          <button class="buy" type="submit">Build them</button>
          <p id="b-note">Examples are filled in. Replace them with your own.</p>
        </form>
        <div id="b-out" tabindex="-1" hidden aria-live="polite">
          <h3>Headline</h3>
          <p id="o-head"></p>
          <p id="o-count"></p>
          <h3>Connection note</h3>
          <p id="o-note"></p>
          <h3>After they accept</h3>
          <p id="o-follow"></p>
        </div>
      </div>
    </section>

    <section class="cols sec">
      <div class="in">
        <h2>Six columns from stranger to client</h2>
        <p>Every person you would like as a client sits in one of six columns. Your whole job each day is to move a few of them one column to the right. When you count the columns each Friday, the place where the numbers drop is the one thing to fix next week.</p>
        <ol>
          <li class="col"><b>Stranger</b><p>Could need you, does not know you yet. You find them and read what they post.</p></li>
          <li class="col"><b>Connected</b><p>They accepted a note that mentioned something real of theirs.</p></li>
          <li class="col"><b>Talking</b><p>At least one real exchange, in comments or messages.</p></li>
          <li class="col"><b>Call</b><p>They described a problem you solve, and you asked for twenty minutes.</p></li>
          <li class="col"><b>Proposal</b><p>They have one page with three options, sent within a day.</p></li>
          <li class="col"><b>Client</b><p>They said yes. Often after the day 3 or day 7 follow-up.</p></li>
        </ol>
      </div>
    </section>

    <section class="msgs sec">
      <div class="in">
        <h2>Messages that start conversations, not pitches</h2>
        <p>The fastest way to get ignored is a sales pitch in the first message. These examples from the ledger each have one job. The names are made up.</p>
        <dl>
          <div><dt>The connection note</dt><dd>Hi Dana, your post about reception workload was the most honest thing I read this week. I work with clinics on recall, would be glad to connect.</dd><dd>Mention something real of theirs. Sell nothing.</dd></div>
          <div><dt>After they accept</dt><dd>Thanks for connecting, Dana. How long have you been running operations at the clinic?</dd><dd>One question about them. Then wait.</dd></div>
          <div><dt>When they post about a need</dt><dd>Saw you are hiring for reception. If recall calls are part of why, happy to share what worked for two other clinics, no strings.</dd><dd>Offer help with the thing they said.</dd></div>
          <div><dt>Re-opening an old contact</dt><dd>Hi Marcus, it has been a while. I have been doing recall systems for clinics since we worked together. How is the new practice going?</dd><dd>News, then a question. No pitch.</dd></div>
        </dl>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Inside the ledger</h2>
        <p>Sixteen pages that follow the order you need them: set up in week one, then twenty minutes a day, a few minutes every Friday, and a page for when someone says yes. If you have been wondering how to get clients on LinkedIn as a freelancer or consultant, start with page 3: who pays you.</p>
        <div class="pages">
          <figure class="wide"><img src="/img/client-ledger-get-clients/filled.webp" width="1200" height="900" alt="The people ledger and the weeks ledger filled in as an example, with names moving across the columns and weekly counts of posts, comments and calls" loading="lazy"><figcaption>The two ledgers, filled in as an example. Your pages come blank.</figcaption></figure>
          <figure><img src="/img/client-ledger-get-clients/posts.webp" width="1200" height="900" alt="Three pages: comments that get noticed, one post written in five parts, and the follow-up rhythm" loading="lazy"><figcaption>Comments, one post written out, and the follow-up rhythm.</figcaption></figure>
          <figure><img src="/img/client-ledger-get-clients/profile.webp" width="1200" height="900" alt="Two pages: your profile rewritten, with headline examples, and from chat to call, with six questions for a twenty-minute call" loading="lazy"><figcaption>Your profile, rewritten, and the twenty-minute call.</figcaption></figure>
          <figure class="wide"><img src="/img/client-ledger-get-clients/numbers.webp" width="1200" height="900" alt="Two pages: the proposal on one page with three options, and what the numbers say, a table of what to fix" loading="lazy"><figcaption>The one-page proposal, and what the numbers say.</figcaption></figure>
        </div>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 16 printable, fillable US Letter pages: how the ledger works, your offer, your profile, the first twenty-five names, comments, twelve weeks of posts, messages, the call, the proposal, the people and weeks ledgers, follow-ups, what the numbers say and the twelve-week review. It promises no number of clients. It shows you where to work.</p>
          <p><a class="buy" href="{{BUY}}">Get the ledger, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2 class="ruled">Questions about getting clients on LinkedIn</h2>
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
      <p>An independent workbook. Not made or endorsed by, or affiliated with, LinkedIn or any other network. LinkedIn is a trademark of its owner.</p>
    </div>
  </footer>

  <div id="bar"><p>The client ledger</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/client-note.js"></script>
</body>
