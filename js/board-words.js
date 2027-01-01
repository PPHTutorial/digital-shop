// The word finder on /vision-board-2027. Nothing chosen here leaves the page.
const WORDS = {
  home: [['A calm home', 'Clear one surface tonight and keep it clear for a week.'], ['Fewer things', 'One bag out of the house every Saturday.'], ['Paint the bedroom', 'Buy three sample pots and paint squares on the wall.'], ['Sunday dinners', 'Invite two people for the first Sunday of February.'], ['A reading corner', 'Move one chair and one lamp to the same corner.'], ['Fix what is broken', 'List every broken thing on one page, then fix the smallest.']],
  work: [['Ask for the raise', 'Write down three things you did last year that saved or made money.'], ['New job by summer', 'Update your resume this week and send it to one person.'], ['Leave on time', 'Pick two days a week and put the leaving time in your calendar.'], ['Start the side business', 'Tell three people what you will sell and ask if they would buy it.'], ['Finish the course', 'Book thirty minutes for it, same time, twice a week.'], ['Say no more often', 'Practice one polite no out loud before Monday.']],
  money: [['Debt-free', 'List every balance on one page, smallest first.'], ['Emergency fund', 'Open a separate savings account and move in the first small amount.'], ['Spend on purpose', 'Write down everything you spend for one week, no judging.'], ['No new debt', 'Take the saved card details out of your phone and browser.'], ['Save for a trip', 'Pick the place and the month, then divide the cost by the months left.'], ['Invest a little', 'Read one plain guide from an official source before choosing anything.']],
  body: [['Walk every day', 'Shoes by the door tonight. Ten minutes counts.'], ['In bed by 11', 'Set a phone alarm for 10:30 that says "start now".'], ['Cook at home', 'Plan three dinners and buy only those ingredients.'], ['Run a 5K', 'Pick a local 5K in the spring and put it in your calendar.'], ['Book the checkup', 'Call this week and take the first appointment offered.'], ['Stretch every morning', 'Five minutes, before the phone. Leave a mat where you will see it.']],
  people: [['Call home every week', 'Choose the day and make it a repeating reminder.'], ['Host a dinner', 'Send the invitation today, for a date three weeks away.'], ['Make new friends', 'Join one club, class or team that meets every week.'], ['Date night', 'Book the first one and the sitter for the same week.'], ['Show up', 'Put three birthdays you always miss in your calendar now.'], ['Write letters', 'Buy stamps, then write one card this Sunday.']],
  learning: [['Read 12 books', 'Join the library this week and borrow one.'], ['A new language', 'Ten minutes a day, same time, for the first thirty days.'], ['Learn to swim', 'Call the local pool and ask when adult lessons start.'], ['Play an instrument', 'Borrow one before you buy one, and find one free lesson.'], ['Take a class', 'Choose one that starts in February and sign up today.'], ['Finish what I start', 'Write down the three things you started and stopped, and pick one.']],
  fun: [['See the ocean', 'Look up the nearest coast and the cheapest weekend to get there.'], ['A trip with friends', 'Send one message with two possible dates.'], ['Dance more', 'Find one class or night out in the next month.'], ['A weekend with no phone', 'Pick the weekend and tell people now.'], ['Sleep under the stars', 'Borrow a tent and choose a campsite within two hours.'], ['Say yes', 'The next invitation you would usually decline, accept.']],
  giving: [['Volunteer monthly', 'Call one local charity and ask what they need on weekends.'], ['Give blood', 'Check whether you are eligible and book the first slot.'], ['Teach someone', 'Offer one hour of something you know well to someone starting out.'], ['Help a neighbor', 'Introduce yourself to one neighbor you have not met.'], ['Clear out and donate', 'One box by the door for things to give away.'], ['Be kind online', 'Before posting, ask whether you would say it to their face.']],
};
const ONE = { calm: ['Calm', 'Steady', 'Rest', 'Enough'], brave: ['Brave', 'Bold', 'Begin', 'Yes'], free: ['Free', 'Light', 'Less', 'Joy'], strong: ['Strong', 'Grow', 'Finish', 'Focus'], close: ['Together', 'Home', 'Kind', 'Show up'] };
const pick = (list, n) => [...list].sort(() => Math.random() - 0.5).slice(0, n);

function start() {
  const form = document.querySelector('#finder');
  if (!form) return;
  const $ = (s) => document.querySelector(s);
  const out = $('#f-out'); const note = $('#f-note'); const plain = note.textContent;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const areas = [...form.querySelectorAll('input[name="area"]:checked')].map((x) => x.value);
    if (!areas.length) { note.textContent = 'Tick at least one part of life.'; note.classList.add('wrong'); out.hidden = true; return; }
    note.textContent = areas.length > 4 ? 'That is a lot for one year. Try the four that matter most: a board with eight to twelve words is easier to act on.' : plain;
    note.classList.remove('wrong');
    $('#f-one').textContent = pick(ONE[$('#f-feel').value] || ONE.calm, 1)[0];
    const tiles = areas.flatMap((a) => pick(WORDS[a], 2)).map(([w, s]) => { const li = document.createElement('li'); li.className = 'tile'; li.append(Object.assign(document.createElement('b'), { textContent: w }), Object.assign(document.createElement('span'), { textContent: `First step: ${s}` })); return li; });
    $('#f-tiles').replaceChildren(...tiles);
    out.hidden = false; out.focus();
  });
}
start();
