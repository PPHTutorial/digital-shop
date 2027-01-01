<style>
    /* From the kit: the kitchen table on build night. Cork board, orange-handled scissors, glue-stick black, newsprint. */
    :root { --cork: #C9A37A; --or: #E8612C; --ink: #1F1B17; --news: #F3EFE7; --soft: #5A544C; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.0625rem/1.65 Constantia, Georgia, "Times New Roman", serif; color: var(--ink); background: #fff; }
    h1, h2, h3, .tile b { font-family: "Franklin Gothic Medium", "Arial Narrow", Arial, system-ui, sans-serif; font-weight: 600; line-height: 1.04; letter-spacing: -.005em; text-wrap: balance; }
    h2 { font-size: clamp(1.9rem, 4.2vw, 3rem); }
    h3 { font-size: 1.35rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--ink); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--or); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p, h2 + ol, h2 + ul, p + ul { margin-top: 1rem; }
    .buy { display: inline-block; font: 600 1.25rem/1.1 "Franklin Gothic Medium", Arial, system-ui, sans-serif; background: var(--ink); color: #fff; padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: var(--or); }

    .top { background: var(--cork); }
    .home { padding-block: 1.1rem; font-weight: 700; }
    .top .in { display: grid; gap: 2rem 3rem; padding-bottom: clamp(2.5rem, 6vw, 4.5rem); }
    h1 { font-size: clamp(3.4rem, 10vw, 7.5rem); margin-top: clamp(.5rem, 3vw, 2.5rem); }
    h1 em { color: var(--or); font-style: normal; display: block; }
    .lead { font-size: 1.2rem; max-width: 30em; margin-block: 1.3rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: .95rem; }

    .find { background: var(--news); }
    .find .in { display: grid; gap: 2rem 4rem; }
    .find fieldset { border: 0; padding: 0; margin-top: 1.4rem; }
    .find legend { font-weight: 700; margin-bottom: .6rem; }
    .areas { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem 1rem; }
    .areas label { display: flex; gap: .6rem; align-items: center; font-size: 1.05rem; }
    .areas input { width: 1.25rem; height: 1.25rem; accent-color: var(--or); }
    .find select { margin-top: .4rem; height: 2.8rem; padding: 0 .6rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; font: 1rem Constantia, Georgia, serif; color: var(--ink); }
    .find label.feel { display: block; margin-top: 1.2rem; font-weight: 700; }
    .find button { margin-top: 1.4rem; border: 0; cursor: pointer; }
    #f-note { margin-top: .8rem; font-size: .95rem; color: var(--soft); }
    #f-note.wrong { color: #A3261B; font-weight: 700; }
    #f-out { align-self: start; }
    #f-out:focus { outline: 0; }
    #f-tiles { list-style: none; padding: 0; display: grid; gap: .7rem; margin-top: 1rem; }
    .tile { background: #fff; padding: .9rem 1rem 1rem; outline: 1.5px dashed #A8A299; outline-offset: -1px; }
    .tile b { display: block; font-size: 1.55rem; }
    .tile:nth-child(3n+2) b { color: var(--or); }
    .tile span { display: block; margin-top: .35rem; font-size: .95rem; color: var(--soft); }
    #f-one { font: 600 clamp(2.4rem, 7vw, 3.6rem)/1 "Franklin Gothic Medium", Arial, sans-serif; background: var(--ink); color: #fff; display: inline-block; padding: .2rem .8rem .35rem; margin-top: .4rem; }

    .steps ol { list-style: none; padding: 0; display: grid; gap: 2.2rem 3rem; margin-top: 2rem; }
    .steps li b { display: block; font: 600 3rem/1 "Franklin Gothic Medium", Arial, sans-serif; color: var(--or); margin-bottom: .4rem; }

    .pages { display: grid; gap: 2.5rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .6rem; font-size: .95rem; color: var(--soft); }

    .ideas { background: var(--ink); color: #fff; }
    .ideas dl { display: grid; gap: 1.4rem 3rem; margin-top: 2rem; }
    .ideas dt { font: 600 1.3rem/1.2 "Franklin Gothic Medium", Arial, sans-serif; color: var(--cork); }
    .ideas dd { margin-top: .3rem; }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font: 600 clamp(4rem, 12vw, 8rem)/1 "Franklin Gothic Medium", Arial, sans-serif; color: var(--or); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.1rem; }
    .qa dd { margin-top: .4rem; }

    .end { border-top: 6px solid var(--cork); padding-block: 3rem 6rem; font-size: .95rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: var(--cork); border-top: 2px solid var(--ink); }
    #bar p { font-weight: 700; }
    #bar .buy { font-size: 1.05rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .top .in { grid-template-columns: 1fr 1fr; align-items: end; }
      .find .in { grid-template-columns: 1fr 1fr; }
      .areas { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .steps ol { grid-template-columns: repeat(3, 1fr); }
      .ideas dl { grid-template-columns: repeat(2, 1fr); }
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
        <h1>Vision board <em>2027</em></h1>
        <p class="lead">Most vision boards end up behind a door by March: lovely pictures, nothing to do about any of them. This vision board 2027 kit is the other kind. Every word you cut out has a line under it for the first step, so each wish on your wall comes with something you can do this week.</p>
        <p><a class="buy" href="{{BUY}}">Get the kit, {{PRICE}}</a></p>
        <small>17 printable, fillable US Letter pages. Instant download.</small>
      </div>
      <img src="/img/vision-board-2027/cover.webp" width="1200" height="900" alt="The kit cover on cork brown, with the 2027 calendar strip and a sheet of home and work words with first steps written under them" fetchpriority="high">
    </div>
  </header>

  <main>
    <section class="find sec" aria-labelledby="find-h">
      <div class="in">
        <form id="finder" novalidate>
          <h2 id="find-h">Find your board words</h2>
          <p>Tick the parts of life you want to change this year and choose how you want 2027 to feel. You get two board words for each part, each with a first step small enough for this week, and one word for the middle. Press again for others.</p>
          <fieldset>
            <legend>This year is about</legend>
            <div class="areas">
              <label><input type="checkbox" name="area" value="home" checked> Home</label>
              <label><input type="checkbox" name="area" value="work"> Work</label>
              <label><input type="checkbox" name="area" value="money" checked> Money</label>
              <label><input type="checkbox" name="area" value="body"> Body</label>
              <label><input type="checkbox" name="area" value="people" checked> People</label>
              <label><input type="checkbox" name="area" value="learning"> Learning</label>
              <label><input type="checkbox" name="area" value="fun"> Fun</label>
              <label><input type="checkbox" name="area" value="giving"> Giving</label>
            </div>
          </fieldset>
          <label class="feel" for="f-feel">I want 2027 to feel</label>
          <select id="f-feel">
            <option value="calm">Calmer</option>
            <option value="brave">Braver</option>
            <option value="free">Lighter and freer</option>
            <option value="strong">Stronger</option>
            <option value="close">Closer to people</option>
          </select>
          <br><button class="buy" type="submit">Show my words</button>
          <p id="f-note">Nothing you choose leaves this page.</p>
        </form>
        <div id="f-out" tabindex="-1" hidden aria-live="polite">
          <p><strong>One word for the middle</strong></p>
          <p id="f-one"></p>
          <ul id="f-tiles"></ul>
        </div>
      </div>
    </section>

    <section class="steps sec">
      <div class="in">
        <h2>How to make a vision board in three evenings</h2>
        <p>Making a vision board takes about three short evenings in January, and then five minutes at the end of every month. Doing it in one sitting usually means a board full of pictures you chose because they were in the magazine, not because they were yours.</p>
        <ol>
          <li><b>1</b><h3>Decide</h3><p>Score eight parts of life on a wheel, today and where you want them by December. Answer one honest question for each. The biggest gaps are where most of your board should go.</p></li>
          <li><b>2</b><h3>Cut and find</h3><p>Cut out the words that are yours and write the first step under each while you remember why. Then find pictures of the real thing: your own photos first, then old magazines and catalogs.</p></li>
          <li><b>3</b><h3>Build and hang</h3><p>Pick a layout, lay everything out loose for ten minutes, then glue from the middle outward. Leave a quarter empty for later. Hang it that night, somewhere you pass every day.</p></li>
        </ol>
      </div>
    </section>

    <section class="ideas sec">
      <div class="in">
        <h2>Vision board 2027 ideas that are easy to act on</h2>
        <p>The best vision board ideas are specific enough to photograph and small enough to start. A few from the kit, with the first step that goes under each:</p>
        <dl>
          <div><dt>Debt-free</dt><dd>First step: list every balance on one page, smallest first. The picture can be that page, with the total you are aiming for written beside it.</dd></div>
          <div><dt>A calm home</dt><dd>First step: clear one surface, the hall table or the counter, and keep it clear for a week.</dd></div>
          <div><dt>Walk every day</dt><dd>First step: shoes by the door tonight. A photo of the actual path you will walk beats one of a stranger on a beach.</dd></div>
          <div><dt>Read 12 books</dt><dd>First step: join the library this week and borrow one. Twelve is one a month, which is about ten pages a day.</dd></div>
          <div><dt>Call home every week</dt><dd>First step: pick the day and put it in your phone as a repeating reminder.</dd></div>
          <div><dt>Ask for the raise</dt><dd>First step: write down three things you did last year that saved or made money, then book the meeting.</dd></div>
        </dl>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Inside the kit</h2>
        <p>Words to cut for every part of life, one word for the year, deadlines and done stickers for when things happen, a 2027 calendar strip checked day by day, four layouts drawn as plans, and a check-in for every month. Your own pictures go on the board beside the words.</p>
        <div class="pages">
          <figure class="wide"><img src="/img/vision-board-2027/filled.webp" width="1200" height="900" alt="The eight-part wheel and the home and work words, filled in as an example, with first steps such as clear the hall table written under the words" loading="lazy"><figcaption>The wheel and the first word sheet, filled in as an example. Your pages come blank.</figcaption></figure>
          <figure><img src="/img/vision-board-2027/words.webp" width="1200" height="900" alt="Three pages: one word for 2027 in big tiles, blank tiles for your own words, and deadlines with done stickers" loading="lazy"><figcaption>One word for the year, your own words, and stickers for when it happens.</figcaption></figure>
          <figure><img src="/img/vision-board-2027/layouts.webp" width="1200" height="900" alt="Two pages: four board layouts drawn as plans, and build night with six steps and what you need" loading="lazy"><figcaption>Four layouts, and build night in six steps.</figcaption></figure>
          <figure class="wide"><img src="/img/vision-board-2027/year.webp" width="1200" height="900" alt="Two pages: a monthly check-in table for every month of 2027, and a December 2027 review" loading="lazy"><figcaption>Once a month, and December 2027.</figcaption></figure>
        </div>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 17 printable, fillable US Letter pages: the wheel, questions, wish to picture, words for eight parts of life, one word for 2027, deadlines and done stickers, the calendar strip, blank tiles, four layouts, build night, once a month and December 2027. It promises nothing magic. It makes your board something you can act on.</p>
          <p><a class="buy" href="{{BUY}}">Get the kit, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions about vision boards</h2>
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
      <p>The kit is words, plans and a calendar for your own board. Use your own photos, or pictures you are allowed to print for personal use.</p>
    </div>
  </footer>

  <div id="bar"><p>Vision board 2027: the kit</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/board-words.js"></script>
</body>
