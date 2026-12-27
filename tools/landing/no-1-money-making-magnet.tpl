<style>
    @font-face { font-family: Lustria; src: url(/fonts/lustria.woff2) format("woff2"); font-display: swap; }
    /* Violet and gold from the book's cover, green from the bowl's glaze, orange from the toffees. */
    :root { --violet: #3A1860; --gold: #FFC83C; --glaze: #1F6B3A; --toffee: #C4500F; --ink: #1F1626; --gap: clamp(3.5rem, 8vw, 6.5rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.125rem/1.55 "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif; color: var(--ink); background: #fff; }
    h1, h2, h3, .lus { font-family: Lustria, Georgia, serif; font-weight: 400; line-height: 1.08; text-wrap: balance; }
    h2 { font-size: clamp(2rem, 4.4vw, 3.2rem); }
    h3 { font-size: 1.6rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--glaze); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--toffee); outline-offset: 3px; }
    .in { max-width: 74rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    .buy { display: inline-block; font: 1.4rem/1.15 Lustria, Georgia, serif; background: var(--gold); color: #2A0F48; padding: 1rem 1.6rem 1.05rem; text-decoration: none; }
    .buy:hover { background: #fff; }
    p + p, h2 + p, h3 + p { margin-top: 1rem; }

    /* Opening: the name, and the bowl running off the page */
    .top { background: var(--violet); color: #fff; overflow: hidden; }
    .top .in { position: relative; padding-bottom: clamp(2.5rem, 6vw, 5rem); }
    .home { padding-block: 1.1rem; }
    .home a, .top a:not(.buy) { color: #fff; }
    h1 { font-size: clamp(2.9rem, 7.6vw, 6rem); line-height: 1; margin-top: clamp(1rem, 5vw, 4.5rem); }
    h1 span { display: block; font-size: 1.9em; line-height: .9; color: var(--gold); margin-left: -.03em; }
    .lead { font-size: 1.3rem; line-height: 1.45; max-width: 25em; margin-block: 1.4rem 1.8rem; }
    .top .bowl { width: 132%; max-width: none; margin: 2.2rem 0 -46% -4%; }
    .top small { display: block; margin-top: .9rem; font-size: 1rem; }

    /* Soul day finder */
    .find { background: var(--gold); }
    .find .in { display: grid; gap: 2rem 4rem; }
    .find h2 { color: #2A0F48; }
    .row { display: grid; grid-template-columns: 1fr 1.8fr 1.2fr; gap: .5rem; }
    .row label { font-size: 1rem; }
    .row select, .row input { display: block; width: 100%; height: 3.5rem; margin-top: .2rem; padding: 0 .7rem; border: 0; border-radius: 0; background: #fff; color: var(--ink); font: 1.25rem/1 "Palatino Linotype", Palatino, Georgia, serif; }
    .find button { width: 100%; margin-top: .5rem; border: 0; cursor: pointer; background: var(--violet); color: #fff; }
    .find button:hover { background: #2A0F48; }
    #finder-note { margin-top: .7rem; font-size: 1rem; }
    #finder-note.wrong { background: #fff; padding: .5rem .7rem; }
    #answer { grid-column: 1 / -1; border-top: 3px solid var(--violet); padding-top: 1.8rem; }
    #answer:focus { outline: 0; }
    #o-day { font-size: clamp(3rem, 9vw, 6rem); color: var(--violet); }
    .dates { list-style: none; padding: 0; margin-top: 1.6rem; display: grid; gap: .9rem 1.5rem; }
    .dates b { display: block; font: 1.35rem/1.2 Lustria, Georgia, serif; color: #2A0F48; }

    /* The things themselves, laid out like a table before the work starts */
    .lay { display: grid; grid-template-columns: 1fr 1fr; gap: 1.6rem .8rem; margin-top: 2rem; }
    .lay figure { display: flex; flex-direction: column; min-width: 0; }
    .lay .big, .lay .wide { grid-column: span 2; }
    .lay img { width: 100%; object-fit: cover; flex: 1; min-height: 0; }
    .lay figcaption { font-size: 1rem; line-height: 1.4; padding-top: .45rem; }
    .lay b { font: 1.3rem/1.2 Lustria, Georgia, serif; color: var(--glaze); }
    .set { display: grid; gap: 1.5rem 4rem; align-items: end; }
    .second { margin-top: var(--gap); }

    /* Counting from the soul day */
    .count { background: #F1EAF7; }
    .count ol { list-style: none; padding: 0; margin-top: 2.2rem; }
    .count li { display: grid; grid-template-columns: 4.6rem 1fr; padding-block: 1.1rem 1.2rem; border-top: 1px solid #B9A6CC; }
    .count li > b { font: 2.7rem/1 Lustria, Georgia, serif; color: var(--violet); }
    .count h3 { font-size: 1.45rem; }
    .count li p { margin-top: .3rem; max-width: 34em; }

    /* Inside */
    .pages { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-top: 2.2rem; }
    .pages img { box-shadow: 0 2px 14px rgba(31, 22, 38, .28); }
    .plain { display: grid; gap: 2rem 4rem; }
    .plain ul { padding-left: 1.2em; }
    .plain li { margin-bottom: .5rem; }
    .leaf img { width: 100%; }

    .year { background: var(--toffee); color: #fff; }
    .year a { color: #fff; }
    .year p { max-width: 38em; }

    #price { background: var(--glaze); color: #fff; }
    #price .in { display: grid; gap: 1.5rem 4rem; align-items: center; }
    .cost { font: clamp(9rem, 27vw, 18rem)/.8 Lustria, Georgia, serif; color: var(--gold); }
    #price a:not(.buy) { color: #fff; }
    #price .buy { margin-top: .4rem; }

    .qa dt { font: 1.5rem/1.2 Lustria, Georgia, serif; color: var(--violet); }
    .qa dd { margin: .4rem 0 1.7rem; max-width: 40em; }
    .qa dl { margin-top: 2rem; }

    .end { background: var(--violet); color: #fff; padding-block: 2.6rem 3rem; font-size: 1rem; }
    .end a { color: #fff; }
    .end nav { display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; }
    .end nav + nav { margin-top: .8rem; }
    .end p { margin-top: 1.4rem; max-width: 46em; }

    #bar { position: fixed; inset: auto 0 0; z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: 1rem; background: #2A0F48; color: #fff; padding: .6rem 1.25rem calc(.6rem + env(safe-area-inset-bottom)); transform: translateY(110%); visibility: hidden; transition: transform .2s, visibility .2s; }
    #bar.on { transform: none; visibility: visible; }
    #bar p { font-size: 1rem; line-height: 1.25; }
    #bar .buy { font-size: 1.2rem; padding: .7rem 1.1rem .75rem; white-space: nowrap; }

    @media (max-width: 47.99rem) { .end { padding-bottom: 7rem; } }
    @media (min-width: 48rem) {
      #bar { display: none; }
      .find .in { grid-template-columns: 5fr 6fr; align-items: end; }
      .dates { grid-template-columns: repeat(5, 1fr); }
      .set { grid-template-columns: 5fr 6fr; }
      .lay { grid-template-columns: repeat(6, 1fr); grid-template-rows: 15rem 15rem; gap: 1.4rem 1rem; }
      .lay .big { grid-row: span 2; }
      .count .in { display: grid; grid-template-columns: 4fr 7fr; gap: 4rem; }
      .count ol { margin-top: 0; }
      .pages { grid-template-columns: repeat(4, 1fr); gap: 1.4rem; }
      .plain { grid-template-columns: 1fr 1fr; }
      #price .in { grid-template-columns: auto 1fr; }
      .qa .in { display: grid; grid-template-columns: 4fr 7fr; gap: 4rem; }
      .qa dl { margin-top: .3rem; }
    }
    @media (min-width: 60rem) {
      .top .in { min-height: min(46rem, 96svh); }
      .top .bowl { position: absolute; right: -19rem; top: 3.5rem; width: 50rem; margin: 0; }
      .top .words { max-width: 35rem; }
    }
    @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
  </style>

<body>
  <header class="top">
    <div class="in">
      <p class="home"><a href="/">Digistorify</a></p>
      <div class="words">
        <h1><span>No. 1</span> Money Making Magnet</h1>
        <p class="lead">A money bowl for 2027, the leaf wash that comes before it, and the thirty working days that come after.</p>
        <p><a class="buy" href="{{BUY}}">Get the book, {{PRICE}}</a></p>
        <small>52 pages, PDF, by Samuel Ayeh Oteng. Or <a href="#finder">find your soul day first</a>, which is free.</small>
      </div>
      <img class="bowl" src="/img/no-1-money-making-magnet/bowl-mixed.webp" width="1000" height="1000" fetchpriority="high" alt="A green bowl from above, filled with raw rice and cinnamon, with coins and golden toffees lying in it">
    </div>
  </header>

  <main>
    <section class="find sec">
      <div class="in">
        <div>
          <h2>Which night is yours?</h2>
          <p>Everything in this practice is counted from your soul day, the weekday you were born on. Put in a birthday and you will have the dates.</p>
        </div>
        <form id="finder" novalidate>
          <div class="row">
            <label for="f-day">Day <select id="f-day" autocomplete="bday-day"><option value=""></option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option><option value="5">5</option><option value="6">6</option><option value="7">7</option><option value="8">8</option><option value="9">9</option><option value="10">10</option><option value="11">11</option><option value="12">12</option><option value="13">13</option><option value="14">14</option><option value="15">15</option><option value="16">16</option><option value="17">17</option><option value="18">18</option><option value="19">19</option><option value="20">20</option><option value="21">21</option><option value="22">22</option><option value="23">23</option><option value="24">24</option><option value="25">25</option><option value="26">26</option><option value="27">27</option><option value="28">28</option><option value="29">29</option><option value="30">30</option><option value="31">31</option></select></label>
            <label for="f-month">Month <select id="f-month" autocomplete="bday-month"><option value=""></option><option value="1">January</option><option value="2">February</option><option value="3">March</option><option value="4">April</option><option value="5">May</option><option value="6">June</option><option value="7">July</option><option value="8">August</option><option value="9">September</option><option value="10">October</option><option value="11">November</option><option value="12">December</option></select></label>
            <label for="f-year">Year <input id="f-year" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="bday-year"></label>
          </div>
          <button class="buy" type="submit">Find my soul day</button>
          <p id="finder-note" role="status">Nothing you type leaves this page.</p>
        </form>
        <div id="answer" tabindex="-1" hidden>
          <p>Your soul day is</p>
          <p class="lus" id="o-day"></p>
          <p id="o-name"></p>
          <ol class="dates">
            <li><b id="o-0"></b> Begin to abstain, and settle quarrels</li>
            <li><b id="o-1"></b> Pluck the leaves and mash them</li>
            <li><b id="o-2"></b> Leave the bucket covered</li>
            <li><b id="o-3"></b> Wash, from 10:50 pm to midnight</li>
            <li><b id="o-4"></b> Set the bowl</li>
          </ol>
        </div>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <div class="set">
          <h2>First, the leaves</h2>
          <p>Asante families in Ghana were washing the soul with adwera on its own weekday long before anyone wrote it down, and in 1945 a teacher named T. E. Kyei did write it down. The book follows him where he can be followed and says so where it is new.</p>
        </div>
        <div class="lay">
          <figure class="big"><img src="/img/no-1-money-making-magnet/adwera.webp" width="800" height="860" loading="lazy" alt="Purslane growing flat over stony ground, with small thick leaves and reddish stems"><figcaption><b>Adwera</b> which is purslane. Thick, smooth leaves on reddish stems</figcaption></figure>
          <figure class="big"><img src="/img/no-1-money-making-magnet/leaf-of-life.webp" width="800" height="860" loading="lazy" alt="A leaf of life plant from above, its pale green leaves scalloped along the edge"><figcaption><b>Leaf of life</b> Look for the scalloped edge</figcaption></figure>
          <figure><img src="/img/no-1-money-making-magnet/salt.webp" width="460" height="400" loading="lazy" alt="Coarse white sea salt crystals, close up"><figcaption><b>Sea salt</b> in big crystals. Seven go in the water</figcaption></figure>
          <figure><img src="/img/no-1-money-making-magnet/garlic.webp" width="460" height="400" loading="lazy" alt="Whole garlic bulbs with their skins on"><figcaption><b>Garlic</b> if you like, whole</figcaption></figure>
          <figure class="wide"><img src="/img/no-1-money-making-magnet/bucket.webp" width="900" height="400" loading="lazy" alt="A metal bucket full to the brim with clear water"><figcaption><b>A new bucket</b> metal or green, and rain, stream or well water, boiled</figcaption></figure>
        </div>

        <div class="set second">
          <h2>Then the money bowl, and what each thing in it is for</h2>
          <p>People in many countries keep a money bowl or a wealth bowl by the door or the till, and no two put quite the same things in it. This is the author's. You fetch the money bowl ingredients by hand and do not count, not even the coins.</p>
        </div>
        <div class="lay">
          <figure class="big"><img src="/img/no-1-money-making-magnet/bowl-candle.webp" width="1000" height="1000" loading="lazy" alt="The green bowl set for the candle: toffees and coins moved to the rim, a small green candle standing in the rice"><figcaption><b>The green bowl</b> a place that can receive</figcaption></figure>
          <figure><img src="/img/no-1-money-making-magnet/rice.webp" width="460" height="400" loading="lazy" alt="A metal scoop heaped with raw white rice"><figcaption><b>Raw rice</b> Nobody can count it, so let the money not cease</figcaption></figure>
          <figure><img src="/img/no-1-money-making-magnet/cinnamon.webp" width="460" height="400" loading="lazy" alt="Cinnamon powder in a small glass bowl"><figcaption><b>Cinnamon</b> for protection</figcaption></figure>
          <figure><img src="/img/no-1-money-making-magnet/toffees.webp" width="460" height="400" loading="lazy" alt="Golden toffees in clear twisted wrappers"><figcaption><b>Toffees</b> for sweetness, long life and good health</figcaption></figure>
          <figure><img src="/img/no-1-money-making-magnet/coins.webp" width="460" height="400" loading="lazy" alt="A pile of silver and copper coins"><figcaption><b>Coins</b> earned by your own work</figcaption></figure>
          <figure class="wide"><img src="/img/no-1-money-making-magnet/candle.webp" width="900" height="400" loading="lazy" alt="A lit green candle against a dark room"><figcaption><b>A green candle</b> light that shows the way</figcaption></figure>
          <figure class="wide"><img src="/img/no-1-money-making-magnet/perfume.webp" width="900" height="400" loading="lazy" alt="A plain glass perfume bottle with a blank label"><figcaption><b>or perfume</b> a scent that goes ahead of you</figcaption></figure>
        </div>
      </div>
    </section>

    <section class="count sec">
      <div class="in">
        <div>
          <h2>Five days of care, then thirty of work</h2>
          <p>The bowl takes an evening. The book does not stop there. It goes on to what you do the next morning, because that is where a customer comes from.</p>
        </div>
        <ol>
          <li><b>3</b><div><h3>days before</h3><p>You abstain, pay one small debt or say one sorry, and clean the place where money comes in.</p></div></li>
          <li><b>2</b><div><h3>days before</h3><p>You pay for the leaves with a coin on the soil, pray while you pluck, and mash them with your hands that evening.</p></div></li>
          <li><b>0</b><div><h3>your soul day</h3><p>You wash from head to foot, one way only, and let the air dry you.</p></div></li>
          <li><b>1</b><div><h3>day after</h3><p>You set the bowl. You say your own name three times and then the author's words, seven times over. Then you pray your own prayer, taking the rice, the cinnamon, the toffees and the coins one by one.</p></div></li>
          <li><b>30</b><div><h3>working days</h3><p>One small selling job a day, each under an hour. Message five people who have paid you before. Put your price where it can be seen. Ring the one who owes you. A tenth of the profit goes into a fund called <em>dwetire</em>, and it is for the work, not for the weekend.</p></div></li>
        </ol>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Some of the 52 pages</h2>
        <p>The bars stand in for the words. Your copy has every word.</p>
        <div class="pages">
          <img src="/img/no-1-money-making-magnet/page-days.webp" width="720" height="1016" loading="lazy" alt="A page from the book: for each soul day, the days to abstain, pluck, cover, wash and set the bowl, and the first soul day of every month in 2027">
          <img src="/img/no-1-money-making-magnet/page-elements.webp" width="720" height="1016" loading="lazy" alt="A page from the book: photographs of the bowl, rice, cinnamon, toffees, coins, candle and perfume with what each stands for">
          <img src="/img/no-1-money-making-magnet/page-bowl.webp" width="720" height="1016" loading="lazy" alt="A page from the book: how to set the bowl, with a labelled picture from above and the seven steps hidden">
          <img src="/img/no-1-money-making-magnet/page-thirty.webp" width="720" height="1016" loading="lazy" alt="A page from the book: the first fifteen of thirty working days, one job on each line with a box to tick, most of them hidden">
        </div>
      </div>
    </section>

    <section class="sec" style="padding-top:0">
      <div class="in plain">
        <div class="leaf"><img src="/img/no-1-money-making-magnet/plucking.webp" width="1100" height="620" loading="lazy" alt="Two hands plucking fresh green leaves in the morning light"></div>
        <div>
          <h2>What it asks of you, and what it will not do</h2>
          <ul style="margin-top:1rem">
            <li>You need work already: a job, a trade, something to sell. If you have none, the book starts you with fourteen days of finding some.</li>
            <li>You come with a clean intention. It may not be used to harm, cheat or control anybody.</li>
            <li>It is belief, taught as belief. It does not promise a sum, a customer or a date.</li>
            <li>The mixture is never drunk, the skin test comes first, and nobody leaves a lit candle alone.</li>
          </ul>
        </div>
      </div>
    </section>

    <section class="year sec">
      <div class="in">
        <h2>Why it was made for 2027</h2>
        <p>The Year of the Fire Goat begins on 6 February 2027. Red is the lucky colour for 2027 on most lists, with orange beside it for the fire and brown for the earth, and the goat's own colours are usually given as green and purple. They are the colours of this book, and the bowl is green for the same reason it always was: green things grow.</p>
        <p>The book has the first soul day of every month of the year in one table, and a page for sitting down four times in the year with the bowl and the money record together. People also ask about cinnamon on the first of the month. This practice goes by your own weekday and not by the date, and the cinnamon stays in the bowl, where it cannot fly into a flame or your lungs.</p>
        <p>If you want the year itself, <a href="/2027">read what 2027 holds for your birthday</a>. It is free.</p>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 52 pages, with real photographs of everything you need, the words to say, prayers for different faiths, a shopping list and a thirty-day record to fill in. Print it for yourself as often as you like.</p>
          <p><a class="buy" href="{{BUY}}">Get the book, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions people ask about a money bowl</h2>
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
      <p>This book describes a spiritual and cultural practice for adults. It is offered as teaching and belief, and it is not financial, medical or legal advice. The bowl in the pictures was arranged from photographs of real things.</p>
    </div>
  </footer>

  <div id="bar"><p>No. 1 Money Making Magnet</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/soul-day.js"></script>
</body>
