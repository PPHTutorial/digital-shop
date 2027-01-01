<style>
    /* From the book: palm oil red, plantain leaf green, cassava flour, charcoal, and thatch. */
    :root { --palm: #B83A17; --leaf: #3D7A35; --flour: #F4EEDF; --char: #231F1C; --thatch: #C9A15B; --soft: #5E5751; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.125rem/1.6 Cambria, Georgia, "Times New Roman", serif; color: var(--char); background: #fff; }
    h1, h2, h3 { font-family: "Cooper Black", "Bookman Old Style", Cambria, Georgia, serif; font-weight: 700; line-height: 1.05; text-wrap: balance; }
    h2 { font-size: clamp(2rem, 4.4vw, 3.1rem); }
    h3 { font-size: 1.4rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--palm); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--leaf); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p { margin-top: 1rem; }
    .buy { display: inline-block; font: 700 1.3rem/1.1 "Cooper Black", "Bookman Old Style", Cambria, serif; background: var(--flour); color: var(--palm); padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: #fff; }

    .top { background: var(--palm); color: #fff; }
    .top a:not(.buy) { color: #fff; }
    .top .photo { width: 100%; aspect-ratio: 16 / 7; object-fit: cover; }
    .home { padding-block: 1rem; font-weight: 700; }
    .top .in { padding-bottom: clamp(2.5rem, 6vw, 4.5rem); }
    h1 { font-size: clamp(2.8rem, 7.5vw, 5.8rem); margin-top: clamp(1.5rem, 4vw, 3rem); }
    h1 span { color: var(--flour); }
    .lead { font-size: 1.25rem; max-width: 34em; margin-block: 1.2rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: 1rem; }

    .finder { background: var(--flour); }
    .finder .in { display: grid; gap: 2rem 4rem; }
    fieldset { border: 0; padding: 0; margin-top: 1.4rem; }
    legend { font-weight: 700; color: var(--leaf); margin-bottom: .4rem; }
    .opts { display: flex; flex-wrap: wrap; gap: .5rem; }
    .opts label { display: inline-flex; align-items: center; gap: .45rem; background: #fff; padding: .55rem .9rem; cursor: pointer; font-size: 1.05rem; }
    .opts input { accent-color: var(--palm); width: 1.1rem; height: 1.1rem; }
    .finder button { margin-top: 1.6rem; border: 0; cursor: pointer; background: var(--palm); color: #fff; }
    .finder button:hover { background: var(--char); }
    #fit-answer { background: #fff; padding: 1.6rem; align-self: start; }
    #fit-answer:focus { outline: 0; }
    #fit-count { font: 700 1.5rem/1.2 "Cooper Black", "Bookman Old Style", Cambria, serif; color: var(--palm); }
    #fit-list { margin-top: 1rem; padding-left: 1.2rem; }
    #fit-list li + li { margin-top: .6rem; }
    #fit-list b { color: var(--leaf); }

    .groups { display: grid; gap: 2.6rem 3rem; margin-top: 2.2rem; }
    .groups figure img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; }
    .groups h3 { margin-top: .9rem; color: var(--palm); }
    .groups p { margin-top: .4rem; }
    .why { background: var(--char); color: #fff; }
    .why .in { display: grid; gap: 2rem 4rem; align-items: center; }
    .why h2 { color: var(--thatch); }
    .pages { display: grid; gap: 2rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .5rem; font-size: 1rem; color: var(--soft); }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font: 700 clamp(4rem, 12vw, 8rem)/1 "Cooper Black", "Bookman Old Style", Cambria, serif; color: var(--palm); }
    #price .buy { background: var(--palm); color: #fff; }
    #price .buy:hover { background: var(--char); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.15rem; }
    .qa dd { margin-top: .4rem; }
    .end { border-top: 6px solid var(--leaf); padding-block: 3rem 6rem; font-size: 1rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: var(--palm); color: #fff; }
    #bar p { font-weight: 700; }
    #bar .buy { font-size: 1.05rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .finder .in, .why .in { grid-template-columns: 1.15fr 1fr; }
      .groups { grid-template-columns: 1fr 1fr; }
      .pages { grid-template-columns: 1fr 1fr; }
      #price .in { grid-template-columns: auto 1fr; }
    }
  </style>
</head>

<body>
  <header class="top">
    <img class="photo" src="/img/village-business-ideas-2027/shed.webp" width="1400" height="612" alt="Watermelons piled in a wooden roadside shed, with two baskets and a low stool on the earth floor" fetchpriority="high">
    <div class="in">
      <p class="home"><a href="/">Digistorify</a></p>
      <h1>Business ideas for village life, <span>2027</span></h1>
      <p class="lead">Twelve businesses you can already see working on the road to town in Ghana and Nigeria. Find the ones that fit your money, power and land, then cost them with this week's prices at your own market.</p>
      <p><a class="buy" href="{{BUY}}">Get the book, {{PRICE}}</a></p>
      <small>19 fillable A4 pages. Instant download.</small>
    </div>
  </header>

  <main>
    <section class="finder sec" aria-labelledby="fit-h">
      <div class="in">
        <form id="fit">
          <h2 id="fit-h">Which village business fits you?</h2>
          <p>Choose what you have today. The finder shows which of the book's twelve businesses fit. Nothing you choose leaves this page.</p>
          <fieldset><legend>Money to start</legend><div class="opts">
            <label><input type="radio" name="money" value="1" checked> A little</label>
            <label><input type="radio" name="money" value="2"> Some savings</label>
            <label><input type="radio" name="money" value="3"> More, or a partner</label></div></fieldset>
          <fieldset><legend>Power</legend><div class="opts">
            <label><input type="radio" name="power" value="0" checked> None</label>
            <label><input type="radio" name="power" value="1"> Solar or a generator</label>
            <label><input type="radio" name="power" value="2"> Mains, most days</label></div></fieldset>
          <fieldset><legend>Land</legend><div class="opts">
            <label><input type="radio" name="land" value="0" checked> None</label>
            <label><input type="radio" name="land" value="1"> A plot or a backyard</label>
            <label><input type="radio" name="land" value="2"> A farm</label></div></fieldset>
          <fieldset><legend>Water close by, all year</legend><div class="opts">
            <label><input type="radio" name="water" value="1"> Yes</label>
            <label><input type="radio" name="water" value="0" checked> No</label></div></fieldset>
          <fieldset><legend>I can sew, or will learn</legend><div class="opts">
            <label><input type="radio" name="sew" value="1"> Yes</label>
            <label><input type="radio" name="sew" value="0" checked> No</label></div></fieldset>
          <button class="buy" type="submit">Show what fits</button>
        </form>
        <div id="fit-answer" tabindex="-1" hidden aria-live="polite">
          <p id="fit-count"></p>
          <ul id="fit-list"></ul>
          <p>Each one has a full page in the book: who buys, the busy months, what to watch out for, and a cost sheet for your market.</p>
        </div>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Twelve businesses, in four groups</h2>
        <p>These are not ideas from far away. Each is a business you can see from a village road in Ghana or Nigeria, and that is the point: someone nearby is already doing it, and you can go and ask them how.</p>
        <div class="groups">
          <figure><img src="/img/village-business-ideas-2027/onions.webp" width="1000" height="750" alt="Basins of red onions and peppers set out on the ground at an open market" loading="lazy"><h3>Sell and serve</h3><p>A provisions kiosk, a mobile money or POS agent, and tailoring and mending. What every household needs, close to home.</p></figure>
          <figure><img src="/img/village-business-ideas-2027/eggs.webp" width="1000" height="662" alt="Brown eggs lying in a nest of straw" loading="lazy"><h3>Raise and sell</h3><p>Layers for eggs, broilers timed for Christmas, Easter or Sallah, and snails for the dry season when wild ones are scarce.</p></figure>
        </div>
        <p>The other two groups are grow and sell (vegetables for town buyers, a seedling nursery and oyster mushrooms) and make it worth more (red palm oil, gari and a grinding mill). For each one, the book gives what it is, who buys, the busy months and what to watch out for.</p>
      </div>
    </section>

    <section class="why sec">
      <div class="in">
        <div>
          <h2>Why there are no prices in it</h2>
          <p>Most lists of business ideas for village people put a price on everything: what a mill costs, what you will earn from fifty birds. Those numbers are out of date before you read them, and they are rarely from your market.</p>
          <p>So every business has a short list of what it needs, with a blank beside each item. Ask at your own market, write in what you are told in cedis or naira, and the plan you make is built on real numbers.</p>
        </div>
        <img src="/img/village-business-ideas-2027/filled.webp" width="1200" height="900" alt="Two pages filled in as an example: a vegetable cost sheet priced in cedis at Techiman market, and a score sheet for all twelve businesses" loading="lazy">
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Then run it well</h2>
        <p>A business in a village lives or dies on credit and records. The book has a sales book, a credit book with rules you set before anyone asks, and a savings card for susu, esusu or ajo. It plans 2027 on one page, with the rains, the harvest, school reopening and the festivals where you live, and it tells you who to ask about the rules in Ghana and in Nigeria.</p>
        <div class="pages">
          <figure><img src="/img/village-business-ideas-2027/records.webp" width="1200" height="900" alt="Two pages: a credit book with a paid column, and who to ask about the rules in Ghana and in Nigeria" loading="lazy"><figcaption>The credit book, and stay legal, keep money safe.</figcaption></figure>
          <div>
            <h3>Start smaller than you want to</h3>
            <p>Ten layers before a hundred. One sack of cassava before a lorry load. Talk to buyers before you build, and keep business money apart from house money, in its own tin or account, from the very first sale.</p>
            <h3 style="margin-top:1.6rem">Keep money safe</h3>
            <p>Never tell anyone your mobile money PIN. If someone says they sent money to you by mistake, check your own balance, not their message. And be careful with money lenders: ask what you will pay back in total, in writing, before you take anything.</p>
          </div>
        </div>
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One A4 PDF, 19 fillable pages: what the village already buys, twelve businesses with cost sheets, a score sheet, a start-up budget, 2027 on one page, sales and credit books, a savings card, who to ask about the rules, and your first ninety days. Real photographs of markets and farms.</p>
          <p><a class="buy" href="{{BUY}}">Get the book, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions about business ideas for village life</h2>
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
      <p>This book is for planning. It gives no prices, fees or incomes and is not legal, tax or financial advice. Ask the offices it names for the rules where you live. Photographs used under the Unsplash licence and CC0.</p>
    </div>
  </footer>

  <div id="bar"><p>Village business ideas for 2027</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/village-fit.js"></script>
</body>
