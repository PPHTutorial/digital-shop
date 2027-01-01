<style>
    /* From the book: poster board green (the hand-made sale sign), sign marker black, marker red, till paper. */
    :root { --board: #A6DE55; --ink: #1C1B1F; --red: #D3262E; --till: #F2EFE6; --soft: #55535A; --gap: clamp(3.5rem, 8vw, 6rem); }
    * { box-sizing: border-box; margin: 0; }
    html { -webkit-text-size-adjust: 100%; }
    body { font: 1.0625rem/1.6 Verdana, "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #fff; }
    h1, h2, h3, .sign { font-family: "Segoe UI Black", "Arial Black", "Helvetica Neue", system-ui, sans-serif; font-weight: 900; font-style: italic; line-height: 1.02; letter-spacing: -.01em; text-wrap: balance; }
    h2 { font-size: clamp(1.9rem, 4.2vw, 3rem); }
    h3 { font-size: 1.35rem; }
    p, dd, li, figcaption { text-wrap: pretty; }
    img { display: block; max-width: 100%; height: auto; }
    a { color: var(--ink); text-underline-offset: .18em; }
    :focus-visible { outline: 3px solid var(--red); outline-offset: 3px; }
    .in { max-width: 72rem; margin: 0 auto; padding-inline: clamp(1.25rem, 5vw, 3.5rem); }
    .sec { padding-block: var(--gap); }
    p + p, h2 + p, h3 + p, h2 + ol, h2 + ul { margin-top: 1rem; }
    .buy { display: inline-block; font: italic 900 1.3rem/1.1 "Segoe UI Black", "Arial Black", system-ui, sans-serif; background: var(--ink); color: #fff; padding: 1rem 1.5rem; text-decoration: none; }
    .buy:hover { background: var(--red); }
    .mono { font-family: "Courier New", Courier, monospace; font-weight: 700; }

    .top { background: var(--board); }
    .home { padding-block: 1.1rem; font-weight: 700; }
    .top .in { display: grid; gap: 2rem 3rem; padding-bottom: clamp(2.5rem, 6vw, 4.5rem); }
    h1 { font-size: clamp(3rem, 9vw, 7rem); margin-top: clamp(.5rem, 3vw, 2.5rem); }
    h1 em { color: var(--red); font-style: inherit; }
    .lead { font-size: 1.2rem; max-width: 30em; margin-block: 1.3rem 1.6rem; }
    .top small { display: block; margin-top: .8rem; font-size: .95rem; }

    .calc { background: var(--till); }
    .calc .in { display: grid; gap: 2rem 4rem; }
    .fields { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-top: 1.4rem; }
    .fields label { font-size: .95rem; font-weight: 700; }
    .fields input { display: block; width: 100%; height: 3.3rem; margin-top: .25rem; padding: 0 .8rem; border: 0; border-bottom: 3px solid var(--ink); border-radius: 0; background: #fff; color: var(--ink); font: 700 1.25rem/1 "Courier New", Courier, monospace; }
    .calc button { margin-top: 1.2rem; border: 0; cursor: pointer; }
    #n-note { margin-top: .8rem; font-size: .95rem; color: var(--soft); }
    #n-note.wrong { color: var(--red); font-weight: 700; }
    #n-answer { background: #fff; padding: 1.6rem 1.6rem 1.8rem; align-self: start; clip-path: polygon(0 8px, 4% 0, 8% 8px, 12% 0, 16% 8px, 20% 0, 24% 8px, 28% 0, 32% 8px, 36% 0, 40% 8px, 44% 0, 48% 8px, 52% 0, 56% 8px, 60% 0, 64% 8px, 68% 0, 72% 8px, 76% 0, 80% 8px, 84% 0, 88% 8px, 92% 0, 96% 8px, 100% 0, 100% 100%, 0 100%); }
    #n-answer:focus { outline: 0; }
    #o-day { font: 700 clamp(2.8rem, 8vw, 4.5rem)/1 "Courier New", Courier, monospace; color: var(--red); margin-block: .3rem .6rem; }
    #o-how { margin-top: 1rem; padding-left: 1.2rem; }
    #o-how li + li { margin-top: .5rem; }

    .three ol { list-style: none; padding: 0; display: grid; gap: 2.2rem 3rem; margin-top: 2rem; }
    .three li { display: grid; grid-template-columns: 3.2rem 1fr; gap: .2rem 1rem; }
    .three b.sign { grid-row: span 2; font-size: 3rem; color: var(--red); line-height: .9; }
    .three h3 { align-self: end; }

    .pages { display: grid; gap: 2.5rem; margin-top: 2rem; }
    .pages figcaption { margin-top: .6rem; font-size: .95rem; color: var(--soft); }
    .flags { background: var(--ink); color: #fff; }
    .flags a { color: #fff; }
    .flags ul { margin-top: 1.2rem; padding-left: 1.2rem; }
    .flags li + li { margin-top: .6rem; }
    .flags .in { display: grid; gap: 2rem 4rem; align-items: center; }

    #price .in { display: grid; gap: 1.5rem 3rem; align-items: center; }
    .cost { font: 700 clamp(4rem, 12vw, 8rem)/1 "Courier New", Courier, monospace; color: var(--red); }
    .qa dl { margin-top: 2rem; display: grid; gap: 1.6rem; max-width: 48rem; }
    .qa dt { font-weight: 700; font-size: 1.1rem; }
    .qa dd { margin-top: .4rem; }

    .end { border-top: 6px solid var(--board); padding-block: 3rem 6rem; font-size: .95rem; }
    .end nav { display: flex; flex-wrap: wrap; gap: .6rem 1.4rem; margin-bottom: 1.2rem; }
    #bar { position: fixed; inset: auto 0 0 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: .6rem clamp(1rem, 4vw, 2rem); background: var(--board); border-top: 2px solid var(--ink); }
    #bar p { font-weight: 700; }
    #bar .buy { font-size: 1.05rem; padding: .7rem 1.1rem; }

    @media (min-width: 52rem) {
      .top .in { grid-template-columns: 1fr 1fr; align-items: end; }
      .calc .in, .flags .in { grid-template-columns: 1.1fr 1fr; }
      .three ol { grid-template-columns: repeat(3, 1fr); }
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
        <h1>Make money from home, <em>fast.</em></h1>
        <p class="lead">You need money this month, not a course or a starter kit. Here is how to make money from home fast and honestly: the money you already have, the things you no longer use, and an hour of what you can already do, all written down so nothing is wasted.</p>
        <p><a class="buy" href="{{BUY}}">Get the cash book, {{PRICE}}</a></p>
        <small>15 fillable US Letter pages. Instant download.</small>
      </div>
      <img src="/img/make-money-from-home-fast/cover.webp" width="1200" height="900" alt="The cash book cover on green, with two filled-in pages: Your number and the till roll for days 1 to 15" fetchpriority="high">
    </div>
  </header>

  <main>
    <section class="calc sec" aria-labelledby="calc-h">
      <div class="in">
        <form id="number" novalidate>
          <h2 id="calc-h">What do you need each day?</h2>
          <p>Put in the amount and the days you have. Add a typical price for something you could sell, or an hourly rate, and it shows how many sales or hours that takes. Nothing you type leaves this page.</p>
          <div class="fields">
            <label>I need ($)<input id="n-need" inputmode="decimal" autocomplete="off" value="1200"></label>
            <label>Days I have<input id="n-days" inputmode="numeric" autocomplete="off" value="30"></label>
            <label>Already found ($)<input id="n-found" inputmode="decimal" autocomplete="off" value="0"></label>
            <label>Typical sale ($)<input id="n-sale" inputmode="decimal" autocomplete="off" value="40"></label>
            <label>Hourly rate ($)<input id="n-rate" inputmode="decimal" autocomplete="off" value="20"></label>
          </div>
          <button class="buy" type="submit">Work it out</button>
          <p id="n-note">Example: 1,200 dollars in 30 days is 40 dollars a day.</p>
        </form>
        <div id="n-answer" tabindex="-1" hidden aria-live="polite">
          <p class="mono">EACH DAY</p>
          <p id="o-day"></p>
          <p id="o-left"></p>
          <ul id="o-how"></ul>
        </div>
      </div>
    </section>

    <section class="three sec">
      <div class="in">
        <h2>Three kinds of money, in this order</h2>
        <p>People who search how to make money from home fast are mostly shown apps, surveys and courses. Some pay a little and some cost you. The money that arrives quickest usually comes from three plainer places.</p>
        <ol>
          <li><b class="sign">1</b><h3>Money you already have</h3><p>Every US state keeps a free list of unclaimed property: old wages, deposits and refunds. Add money people owe you, returns still inside the window, subscriptions you do not use and bills you can lower with one phone call.</p></li>
          <li><b class="sign">2</b><h3>Things you no longer use</h3><p>Walk each room with a bag. Tools, kids' gear they have outgrown, furniture that fits in a car and electronics with their chargers sell well. Price from sold listings, not asking prices, and show the flaw in a photo.</p></li>
          <li><b class="sign">3</b><h3>An hour of what you can do</h3><p>Tutoring online, mending, typing, proofreading, help with a résumé, or baking to order once you have checked your state's home food rules. No stock and no start-up money, and your first customers are people who already know you.</p></li>
        </ol>
      </div>
    </section>

    <section class="sec">
      <div class="in">
        <h2>Inside the cash book</h2>
        <p>A till roll runs through the book. Every page finds, prices or rings up one kind of money, and the running total is the only number that matters. You can type into every page, or print it and use a pen.</p>
        <div class="pages">
          <figure class="wide"><img src="/img/make-money-from-home-fast/filled.webp" width="1200" height="900" alt="Your number and the till roll filled in as an example, with a running total of 361 dollars and 98 cents after eight days" loading="lazy"><figcaption>Your number, and the till roll, filled in as an example. Your pages come blank.</figcaption></figure>
          <figure><img src="/img/make-money-from-home-fast/sell.webp" width="1200" height="900" alt="Three pages: a room-by-room floor plan, six photo shots that sell, and four price cards" loading="lazy"><figcaption>Room by room, photos that sell, and price it in two minutes.</figcaption></figure>
          <figure><img src="/img/make-money-from-home-fast/hours.webp" width="1200" height="900" alt="Two pages: nine kinds of work to sell by the hour from home, and a chart of what paid best per hour" loading="lazy"><figcaption>Sell an hour, and what paid best per hour.</figcaption></figure>
        </div>
      </div>
    </section>

    <section class="flags sec">
      <div class="in">
        <div>
          <h2>Before you say yes to anything</h2>
          <p>People who need money fast are exactly who scammers look for. Walk away if an offer:</p>
          <ul>
            <li>asks you to pay first, for training, a kit or a check,</li>
            <li>sends a check for more than you are owed and asks for the difference back,</li>
            <li>wants gift cards, crypto or a wire transfer,</li>
            <li>asks you to move money or parcels for someone else,</li>
            <li>offers a job after a chat, with no real interview.</li>
          </ul>
          <p>In the US you can report a scam at <a href="https://reportfraud.ftc.gov" rel="noopener">ReportFraud.ftc.gov</a>.</p>
        </div>
        <img src="/img/make-money-from-home-fast/scam.webp" width="1200" height="900" alt="Two pages: Is it a scam, with six red flags to tick, and Keep some back, with a set-aside record and safety checks for meeting a buyer" loading="lazy">
      </div>
    </section>

    <section id="price" class="sec">
      <div class="in">
        <div class="cost">{{PRICE}}</div>
        <div>
          <h2>{{TITLE}}</h2>
          <p>One PDF, 15 fillable US Letter pages: your number, money you may already have, a room-by-room plan, price cards, photos and listings, home work by the hour, a twenty-person ask list, a thirty-day till roll, scam checks, records, and what paid best. It promises no amount of money. It makes sure none of yours is wasted.</p>
          <p><a class="buy" href="{{BUY}}">Get the cash book, {{PRICE}}</a></p>
          <p>Card, mobile money, bank transfer or crypto. <a href="{{PRODUCT}}">See it in the shop</a></p>
        </div>
      </div>
    </section>

    <section class="qa sec">
      <div class="in">
        <h2>Questions about making money from home</h2>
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
      <p>This book is for planning and record keeping. It is not tax, legal or financial advice. Check IRS.gov or a tax professional about tax on money you earn, and your state's rules before selling food made at home.</p>
    </div>
  </footer>

  <div id="bar"><p>The 30-day cash book</p><a class="buy" href="{{BUY}}">Get it, {{PRICE}}</a></div>
  <script type="module" src="/js/cash-number.js"></script>
</body>
