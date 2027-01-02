<style>
    /* From a punch-clock time card: manila card stock, time-clock ribbon red and black, pale manila. */
    :root { --manila: #E2C98A; --red: #C3262B; --ink: #1C1B19; --tint: #F7F0DC; --soft: #5B5750; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.03rem/1.65 Verdana, "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #fff; }
    h1, h2, h3, .cost, .mono, .card td, .card th, #c-cap { font-family: "Courier New", Courier, monospace; font-weight: 700; }
    h1, h2, h3, .cost { line-height: 1.08; text-wrap: balance; }
    h2 { font-size: clamp(1.8rem, 4vw, 2.7rem); }
    h3 { font-size: 1.3rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--ink); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--red); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p, p + ol, h2 + ol { margin-top: 1rem; }
    .buy { display: inline-block; font: 700 1.1rem/1.1 Verdana, "Segoe UI", sans-serif; background: var(--red); color: #fff; padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: var(--ink); }
    .red { color: var(--red); }

    .top { background: var(--manila); }
    .home { padding-block: 1.1rem; font-weight: 700; }
    .top .in { display: grid; gap: 2rem 3rem; padding-bottom: clamp(2.5rem, 6vw, 4.5rem); }
    h1 { font-size: clamp(3rem, 8vw, 4.9rem); margin-top: clamp(.5rem, 3vw, 2rem); }
    .lead { font-size: 1.15rem; max-width: 32em; margin-block: 1.3rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: .9rem; }

    .card { background: #FBF7EA; padding: 1.4rem 1.4rem 1rem; align-self: center; }
    .card table { width: 100%; border-collapse: collapse; font-size: 1rem; }
    .card caption { text-align: left; font: 700 1rem "Courier New", monospace; padding-bottom: .6rem; border-bottom: 2px solid var(--ink); }
    .card caption span { float: right; color: var(--red); }
    .card th { text-align: left; font: 700 .8rem Verdana, sans-serif; padding: .6rem .3rem .3rem; }
    .card td { padding: .45rem .3rem; border-bottom: 1px solid #cfc6ad; }
    .card td:first-child { font: 700 .85rem Verdana, sans-serif; }
    .card p { margin-top: .6rem; font-size: .85rem; color: var(--soft); }

    .calc { background: var(--tint); }
    .calc .in { display: grid; gap: 2rem 4rem; }
    .calc label { display: block; margin-top: 1.1rem; font-weight: 700; }
    .calc input { display: block; width: 100%; max-width: 12rem; height: 3rem; margin-top: .3rem; padding: 0 .8rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; color: var(--ink); font: 700 1.2rem "Courier New", monospace; }
    .calc button { margin-top: 1.4rem; border: 0; cursor: pointer; }
    #c-note { margin-top: .8rem; font-size: .9rem; color: var(--soft); }
    #c-note.wrong { color: var(--red); font-weight: 700; }
    #c-out { background: #fff; padding: 1.6rem; align-self: start; }
    #c-out:focus { outline: 0; }
    #c-cap { font-size: clamp(2.6rem, 6vw, 3.8rem); color: var(--red); line-height: 1; margin-top: .4rem; }
    #c-out ul { margin-top: 1rem; padding-left: 1.2rem; }

    .rules ol { list-style: none; padding: 0; margin-top: 2rem; display: grid; gap: 1.6rem 3rem; }
    .rules li b { display: block; font: 700 1.3rem "Courier New", monospace; }
    .rules li b span { color: var(--red); margin-right: .6rem; }
    .rules li p { margin-top: .3rem; }

    .fit { background: var(--ink); color: #fff; }
    .fit a { color: #fff; }
    .fit table { width: 100%; border-collapse: collapse; margin-top: 2rem; font-size: .95rem; }
    .fit th { text-align: left; font-size: .8rem; padding: .5rem .5rem .5rem 0; border-bottom: 2px solid #fff; }
    .fit td { padding: .6rem .5rem .6rem 0; border-bottom: 1px solid #555; vertical-align: top; }
    .fit .wrap { overflow-x: auto; }
    .fit p.small { margin-top: 1rem; font-size: .9rem; color: #c8c3b8; }

    .pages { display: grid; gap: 2.5rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .6rem; font-size: .9rem; color: var(--soft); }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font-size: clamp(4rem, 12vw, 8rem); color: var(--red); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.05rem; }
    .qa dd { margin-top: .4rem; }

    .end { border-top: 6px solid var(--manila); padding-block: 3rem 6rem; font-size: .9rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: var(--tint); border-top: 2px solid var(--ink); }
    #bar p { font-weight: 700; font-family: "Courier New", monospace; }
    #bar .buy { font-size: 1rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .top .in { grid-template-columns: 1.1fr .9fr; align-items: end; }
      .calc .in { grid-template-columns: 1fr 1fr; }
      .rules ol { grid-template-columns: repeat(2, 1fr); }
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
        <h1>The second <span class="red">shift</span></h1>
        <p class="lead">The best side hustle for full time workers is the one that fits the hours you really have. This printable planner treats your side hustle as a second shift: you check your contract, find your free hours, set a weekly cap, and clock in and out of every session, so your job, your sleep and your family still get theirs.</p>
        <p><a class="buy" href="{{BUY}}">Get the planner, {{PRICE}}</a></p>
        <small>13 printable, fillable US Letter pages. Instant download.</small>
      </div>
      <div class="card">
        <table>
          <caption>Week of Jan 11 <span>Cap: 8 h</span></caption>
          <thead><tr><th>Day</th><th>In</th><th>Out</th><th>In</th><th>Out</th></tr></thead>
          <tbody>
            <tr><td>Sun</td><td>9:00</td><td>11:30</td><td></td><td></td></tr>
            <tr><td>Tue</td><td>20:30</td><td>21:45</td><td></td><td></td></tr>
            <tr><td>Thu</td><td>20:45</td><td>22:00</td><td></td><td></td></tr>
            <tr><td>Sat</td><td>8:30</td><td>10:30</td><td>14:00</td><td class="red">15:15</td></tr>
          </tbody>
        </table>
        <p>An example week: 8 h 15 against a cap of 8 hours. The last punch is red because it went over.</p>
      </div>
    </div>
  </header>

  <main>
    <section class="calc sec" aria-labelledby="calc-h">
      <div class="in">
        <form id="cap" novalidate>
          <h2 id="calc-h">How many hours can your side hustle really have?</h2>
          <p>Six numbers about a normal week. You get the hours that are really free, and a weekly cap to start with. Nothing you type leaves this page.</p>
          <label for="c-work">Hours at work on a workday, with breaks</label>
          <input id="c-work" inputmode="decimal" autocomplete="off" value="8.5">
          <label for="c-commute">Commute, there and back, per workday</label>
          <input id="c-commute" inputmode="decimal" autocomplete="off" value="1">
          <label for="c-days">Workdays a week</label>
          <input id="c-days" inputmode="decimal" autocomplete="off" value="5">
          <label for="c-sleep">Hours of sleep you need a night</label>
          <input id="c-sleep" inputmode="decimal" autocomplete="off" value="7.5">
          <label for="c-home">Meals, chores, getting ready, per day</label>
          <input id="c-home" inputmode="decimal" autocomplete="off" value="3">
          <label for="c-family">Family, friends, exercise and rest a week</label>
          <input id="c-family" inputmode="decimal" autocomplete="off" value="25">
          <button class="buy" type="submit">Work out my cap</button>
          <p id="c-note">Examples are filled in. Replace them with your own.</p>
        </form>
        <div id="c-out" tabindex="-1" hidden aria-live="polite">
          <h3>Start with a cap of</h3>
          <p id="c-cap"></p>
          <p id="c-free"></p>
          <ul id="c-list"></ul>
        </div>
      </div>
    </section>

    <section class="rules sec">
      <div class="in">
        <h2>Four rules for a side hustle with a full-time job</h2>
        <p>Most side hustles started by people with jobs die the same way: a burst of late nights, then exhaustion, then nothing. These rules from the planner are there to stop that.</p>
        <ol>
          <li><b><span>1</span>Set a cap</b><p>Decide how many hours a week the side hustle gets before you start, from the hours that are really free.</p></li>
          <li><b><span>2</span>Clock in and out</b><p>Every session goes on the week's time card, with the time you started and stopped. No card, no session.</p></li>
          <li><b><span>3</span>Red means over</b><p>Anything past the cap is written in red. One red week is fine. Three in a row means the cap or the plan is wrong.</p></li>
          <li><b><span>4</span>Sunday, ten minutes</b><p>Total the card, put next week's sessions into real slots, and drop one thing for good.</p></li>
        </ol>
      </div>
    </section>

    <section class="fit sec">
      <div class="in">
        <h2>Side hustle ideas for full time workers, checked against the clock</h2>
        <p>Before you fall for an idea, ask one question: does it ever need me between nine and five? This is the first table in the planner.</p>
        <div class="wrap">
          <table>
            <thead><tr><th>Kind</th><th>For example</th><th>Live calls?</th><th>When</th><th>Start cost</th></tr></thead>
            <tbody>
              <tr><td>Sell a skill to clients</td><td>Writing, design, bookkeeping, editing, coding</td><td>Some</td><td>Evenings</td><td>Low</td></tr>
              <tr><td>Teach or coach</td><td>Tutoring, music, fitness, languages</td><td>Yes</td><td>Evenings, weekends</td><td>Low</td></tr>
              <tr><td>Make and sell things</td><td>Crafts, baking, prints, refurbished items</td><td>Little</td><td>Weekends</td><td>Medium</td></tr>
              <tr><td>Digital products</td><td>Templates, guides, courses, stock photos</td><td>No</td><td>Any</td><td>Low</td></tr>
              <tr><td>Local services</td><td>Handyman, cleaning, pet care, photography</td><td>Yes</td><td>Weekends</td><td>Low to medium</td></tr>
              <tr><td>Resell</td><td>Thrift and clearance finds, sold online</td><td>Little</td><td>Any</td><td>Medium</td></tr>
            </tbody>
          </table>
        </div>
        <p class="small">Examples only. What any of them earns depends on you, your market and your prices, so nobody can promise a figure.</p>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Inside the planner</h2>
        <p>Thirteen pages in the order you need them: a week to set up, a slip for every session, a card every week, and a page each month. If you are weighing side hustle jobs while working full time, start with page 3: check your first job first.</p>
        <div class="pages">
          <figure class="wide"><img src="/img/side-hustle-full-time-workers/filled.webp" width="1200" height="900" alt="The weekly time card and the money card filled in as an example, with evening and weekend sessions, a total over the cap in red, and three months of profit and real hourly rate" loading="lazy"><figcaption>The weekly time card and the money card, filled in as an example. Your pages come blank.</figcaption></figure>
          <figure><img src="/img/side-hustle-full-time-workers/fit.webp" width="1200" height="900" alt="Three pages: your energy hour by hour, a hustle that fits the hours with a score sheet, and the session slips" loading="lazy"><figcaption>Your energy, a hustle that fits the hours, and the session slips.</figcaption></figure>
          <figure><img src="/img/side-hustle-full-time-workers/job.webp" width="1200" height="900" alt="Two pages: check your first job first, with six contract clauses to look for, and the money card" loading="lazy"><figcaption>Check your first job first, and the money card.</figcaption></figure>
          <figure class="wide"><img src="/img/side-hustle-full-time-workers/rules.webp" width="1200" height="900" alt="Two pages: the stop rules, with signs you are overdoing it, and Sunday ten minutes, four weekly reviews on one page" loading="lazy"><figcaption>The stop rules, and four Sunday reviews on one page.</figcaption></figure>
        </div>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 13 printable, fillable US Letter pages: how it works, check your first job, your 168 hours, your energy, a hustle that fits the hours, the first paid job in 30 days, the weekly time card, session slips, the money card, the stop rules, Sunday reviews and three months on. It promises no income. It keeps the side hustle inside the hours you can give it.</p>
          <p><a class="buy" href="{{BUY}}">Get the planner, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions about a side hustle for full time workers</h2>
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
      <p>General information, not legal, tax or financial advice.</p>
    </div>
  </footer>

  <div id="bar"><p>The second shift</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/second-shift-cap.js"></script>
</body>
