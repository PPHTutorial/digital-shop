
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, randomBytes } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}
const SEED_DOMAIN = 'seed.example.com';
const SEED_PROVIDER = 'seed';
const SEED_SLUG_PREFIX = 'seed-';

// ---------------------------------------------------------------------------
// Args + target guard
// ---------------------------------------------------------------------------

const [command = 'help', ...flags] = process.argv.slice(2);
const args = Object.fromEntries(
  flags.map((a) => {
    const [k, v = 'true'] = a.replace(/^--/, '').split('=');
    return [k, v];
  }),
);

if (!['seed', 'purge', 'status', 'engage'].includes(command)) {
  console.log('Usage: node tools/seed-test-data.mjs <seed|engage|status|purge> [--users=1000] [--new-only] [--slug=a,b] [--post-ids=id1,id2] [--count=N] [--allow-remote=<ref>] [--allow-prod]');
  process.exit(command === 'help' ? 0 : 1);
}

const BASE = (process.env.SEED_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const KEY = (process.env.SEED_SERVICE_KEY || '').trim();
if (!BASE || !KEY) {
  console.error('Set SEED_SUPABASE_URL and SEED_SERVICE_KEY (from `npx supabase start` or a staging project).');
  process.exit(1);
}

const configJs = await readFile(path.join(ROOT, 'js', 'config.js'), 'utf8');
const prodRef = configJs.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
const host = new URL(BASE).hostname;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '0.0.0.0', 'host.docker.internal', 'kong']);

/** A legacy JWT key names its project in the payload's `ref` claim. */
function keyRef(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).ref;
  } catch {
    return undefined;
  }
}
if (prodRef && (BASE.includes(prodRef) || keyRef(KEY) === prodRef)) {
  if (args['allow-remote'] !== prodRef || args['allow-prod'] !== 'true') {
    console.error(`Refusing: ${BASE} is the production project (${prodRef}). Pass --allow-remote=${prodRef} --allow-prod to target it explicitly.`);
    process.exit(2);
  }
}
if (!LOCAL_HOSTS.has(host)) {
  const ref = host.split('.')[0];
  if (args['allow-remote'] !== ref) {
    console.error(`Refusing: ${host} is not local. For a staging project pass --allow-remote=${ref}.`);
    process.exit(2);
  }
}

// Fast mode: with SEED_DB_URL set, users are written straight into auth.users
// (bypassing GoTrue) and purged with one DELETE. Same guard as the API URL.
//   local stack: postgresql://postgres:postgres@127.0.0.1:54322/postgres
const DB_URL = (process.env.SEED_DB_URL || '').trim();
let db = null;
if (DB_URL) {
  const dbHost = new URL(DB_URL).hostname;
  if (prodRef && DB_URL.includes(prodRef) && args['allow-prod'] !== 'true') {
    console.error(`Refusing: SEED_DB_URL points at the production project (${prodRef}). Pass --allow-prod to target it explicitly.`);
    process.exit(2);
  }
  if (!LOCAL_HOSTS.has(dbHost) && !(args['allow-remote'] && DB_URL.includes(args['allow-remote']))) {
    console.error(`Refusing: ${dbHost} is not local. For a staging project pass --allow-remote=<its ref>.`);
    process.exit(2);
  }
  const { default: pg } = await import('pg');
  db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
}

const MANIFEST = path.join(ROOT, 'tools', '.seed', `${host.replace(/[^a-z0-9.-]/gi, '_')}.json`);

// ---------------------------------------------------------------------------
// HTTP helpers (PostgREST + GoTrue admin)
// ---------------------------------------------------------------------------

const authHeaders = { apikey: KEY, ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}) };

async function api(method, url, body, extra = {}) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { ...authHeaders, 'Content-Type': 'application/json', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url.slice(0, 120)} → ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}
const rest = (method, table, query = '', body, prefer = 'return=minimal') =>
  api(method, `/rest/v1/${table}${query ? `?${query}` : ''}`, body, { Prefer: prefer });

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
const inList = (ids) => `in.(${ids.join(',')})`;

/** Reads every row of a filtered query, 1000 at a time. */
async function selectAll(table, query) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const page = await api('GET', `/rest/v1/${table}?${query}`, undefined, { Range: `${from}-${from + 999}` });
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

async function listSeedUsers() {
  if (db) {
    return (await db.query(`select id, email from auth.users where email like '%@' || $1`, [SEED_DOMAIN])).rows;
  }
  const users = [];
  for (let page = 1; ; page++) {
    const res = await api('GET', `/auth/v1/admin/users?page=${page}&per_page=1000`);
    const batch = res.users || [];
    users.push(...batch.filter((u) => u.email?.endsWith(`@${SEED_DOMAIN}`)));
    if (batch.length < 1000) return users;
  }
}

// ---------------------------------------------------------------------------
// Random content
// ---------------------------------------------------------------------------

const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
const sample = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, Math.min(n, arr.length));
const daysAgo = (max) => new Date(Date.now() - Math.random() * max * 86400000).toISOString();
const emailSafe = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const seedEmail = (first, last) => {
  const f = emailSafe(first);
  const l = emailSafe(last);
  const num = 10 + rand(99990);
  const patterns = [`${f}.${l}${num}`, `${f[0]}.${l}${num}`, `${f}_${l}${num}`, `${f}${l[0]}.${num}`];
  return `${pick(patterns)}@${SEED_DOMAIN}`;
};

const FIRST = [
  'Kwame', 'Ama', 'Kofi', 'Akosua', 'Yaw', 'Efua', 'Abena', 'Kojo', 'Adjoa', 'Kwabena',
  'Chinedu', 'Ngozi', 'Tunde', 'Aisha', 'Emeka', 'Zainab', 'Ibrahim', 'Chioma', 'Babatunde', 'Funke',
  'Liam', 'Olivia', 'Noah', 'Emma', 'Ethan', 'Ava', 'Mason', 'Sophia', 'Logan', 'Isabella',
  'Mateo', 'Sofia', 'Santiago', 'Camila', 'Diego', 'Valentina', 'Alejandro', 'Lucia', 'Gabriel', 'Elena',
  'Arjun', 'Priya', 'Rohan', 'Ananya', 'Vikram', 'Kavya', 'Aditya', 'Neha', 'Siddharth', 'Meera',
  'Wei', 'Mei', 'Jing', 'Hao', 'Lin', 'Chen', 'Hiroshi', 'Yuki', 'Kenji', 'Sakura',
  'Lucas', 'Chloe', 'Hugo', 'Camille', 'Arthur', 'Manon', 'Leo', 'Ines', 'Raphael', 'Jade',
  'Omar', 'Fatima', 'Yusuf', 'Layla', 'Tariq', 'Nadia', 'Karim', 'Salma', 'Hassan', 'Amira',
  'Daniel', 'Grace', 'Samuel', 'Esther', 'David', 'Hannah', 'Benjamin', 'Rachel', 'Nathan', 'Sarah',
  'Thabo', 'Naledi', 'Sipho', 'Lindiwe', 'Bongani', 'Zanele', 'Kagiso', 'Palesa', 'Tshepo', 'Lerato',
  'Jonas', 'Lea', 'Lukas', 'Mia', 'Felix', 'Anna', 'Ivan', 'Anya', 'Dmitri', 'Katya',
  'Min-jun', 'Seo-yeon', 'Ji-hoon', 'Ha-eun', 'Minh', 'Linh', 'Rafael', 'Beatriz', 'Thiago', 'Mariana',
];
const LAST = [
  'Mensah', 'Owusu', 'Boateng', 'Asante', 'Appiah', 'Osei', 'Addo', 'Amoah', 'Darko', 'Bonsu',
  'Okafor', 'Adeyemi', 'Okonkwo', 'Bello', 'Balogun', 'Eze', 'Olawale', 'Nwosu', 'Adebayo', 'Chukwu',
  'Smith', 'Johnson', 'Brown', 'Taylor', 'Anderson', 'Thomas', 'Jackson', 'White', 'Harris', 'Martin',
  'Garcia', 'Martinez', 'Rodriguez', 'Lopez', 'Hernandez', 'Gonzalez', 'Perez', 'Sanchez', 'Ramirez', 'Torres',
  'Patel', 'Sharma', 'Kumar', 'Singh', 'Verma', 'Gupta', 'Reddy', 'Nair', 'Mehta', 'Joshi',
  'Chen', 'Wang', 'Li', 'Zhang', 'Liu', 'Yang', 'Tanaka', 'Sato', 'Suzuki', 'Takahashi',
  'Silva', 'Santos', 'Oliveira', 'Souza', 'Pereira', 'Costa', 'Ferreira', 'Almeida', 'Ribeiro', 'Carvalho',
  'Müller', 'Schmidt', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Hoffmann', 'Schäfer', 'Koch', 'Richter',
  'Dubois', 'Laurent', 'Moreau', 'Simon', 'Michel', 'Lefebvre', 'Leroy', 'Roux', 'Fournier', 'Girard',
  'Rossi', 'Russo', 'Ferrari', 'Esposito', 'Bianchi', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco',
  'Nkosi', 'Dlamini', 'Ndlovu', 'Khumalo', 'Mokoena', 'Zulu', 'Mthembu', 'Sithole', 'Tshabalala', 'Mahlangu',
  'Kim', 'Park', 'Lee', 'Choi', 'Jung', 'Nguyen', 'Tran', 'Le', 'Pham', 'Haddad',
];
const COUNTRIES = ['GH', 'GH', 'GH', 'NG', 'NG', 'KE', 'ZA', 'US', 'US', 'US', 'GB', 'GB', 'CA', 'IN', 'IN', 'DE', 'FR', 'BR', 'PH', 'AE', 'AU', 'SG', 'NL'];
const GENDERS = ['male', 'female', 'prefer_not_to_say'];
const OCCUPATIONS = [
  'Software Engineer', 'Product Designer', 'Digital Marketer', 'Entrepreneur', 'Student',
  'Content Creator', 'Freelancer', 'Business Analyst', 'Teacher', 'Consultant',
  'Project Manager', 'Data Analyst', 'Small Business Owner', 'Writer', 'Accountant',
];

const REVIEW_TEXT = {
  5: [
    ['Exactly what I needed — saved me days of work', 'The structure is clear, practical, and easy to follow from page one. I used the checklists and worked examples right away instead of piecing together notes from random blog posts. Having everything laid out in one clean PDF made a huge difference.'],
    ['Worth every cent and immediately actionable', 'I downloaded this on my laptop and tablet and started using the worksheets the same evening. Every section gets straight to the point with concrete steps, realistic numbers, and zero filler. Easily one of the most useful digital guides I have bought.'],
    ['Far better structured than free resources online', 'Most guides stay vague, but this one walks through real scenarios step by step and shows what good looks like. The summary tables and templates alone saved me hours of formatting. I have already recommended it to two colleagues.'],
    ['Clean layout, thorough examples, and easy to reference', 'You can tell care went into organizing the chapters and printable sheets. I keep coming back to the quick-reference checklist whenever I need a refresher. Everything opened cleanly and printed well on A4 without weird margins.'],
    ['Practical, realistic, and beginner-friendly', 'I was hesitant at first, but the step-by-step breakdown made a complicated topic feel completely manageable. The worked examples answered the exact questions I was stuck on. Great value for the price.'],
    ['Exceeded my expectations in depth and clarity', 'Not a thin pamphlet—there is genuine substance here with multiple templates, edge cases, and common mistakes explained clearly. It helped me avoid several costly errors and stay organized throughout the week.'],
    ['My go-to reference this month', 'Every worksheet has clear instructions and sample entries so you never stare at a blank page wondering what to write. Both the explanations and the printable pages feel polished and thoughtfully designed.'],
    ['Instant download and super practical from start to finish', 'Bought it for a specific project and ended up using almost every template in the pack. The pacing is spot-on, the tables are easy to scan, and the advice applies directly to real life.'],
  ],
  4: [
    ['Very useful and well organized', 'Solid, practical content with clear worksheets and good examples throughout. A couple of advanced edge cases could be explored a bit further, but for everyday use it covers everything I needed and saved plenty of time.'],
    ['Good guide with actionable templates', 'Easy to read in one sitting and straightforward to apply right away. I especially liked the summary checklists at the end of each section. A few extra worked examples would make it a full 5 stars.'],
    ['Worth the price for the checklists alone', 'Clean formatting and sensible advice without unnecessary fluff. Some parts felt familiar, yet having the entire process mapped out in one printable workbook kept me consistent.'],
    ['Helpful overview and clean layout', 'Great starting point if you want structure rather than scattered tips. The tables are easy to follow and the step-by-step flow makes it simple to pick up where you left off.'],
    ['Practical and easy to follow', 'Delivered what was promised. I adapted two of the worksheets to fit my own routine and saw immediate improvements in how organized I felt.'],
  ],
  3: [
    ['Decent foundation if you are starting from scratch', 'Covers the core concepts clearly and the printable checklists are handy. If you already have experience with the topic, parts of the early chapters may feel basic, though the templates are still useful.'],
    ['OK overall, good for beginners', 'Clear writing and neat layout, though I hoped for a few more advanced scenarios and troubleshooting tips. Still a fair resource if you want everything in one place.'],
    ['Helpful refresher, nothing groundbreaking', 'The structure is solid and easy to skim, and the examples make sense. I would have liked slightly deeper coverage in the middle chapters.'],
  ],
  2: [
    ['Expected more depth for my situation', 'The formatting is clean, but much of the material stayed at an introductory level when I needed more specialized, step-by-step scenarios.'],
    ['Too high-level in a few key sections', 'A couple of the checklists were useful, yet several chapters felt rushed and skimmed over the trickier parts.'],
  ],
  1: [
    ['Did not match what I was looking for', 'I was hoping for a more advanced reference rather than a beginner-oriented workbook. The layout is fine, just not the right fit for my needs.'],
    ['Too general for my specific use case', 'Covered mostly broad principles I already knew, so I did not end up using the worksheets.'],
  ],
};
const RATING_WEIGHTS = [[5, 50], [4, 28], [3, 12], [2, 6], [1, 4]];
function pickRating() {
  let r = rand(100);
  for (const [stars, w] of RATING_WEIGHTS) if ((r -= w) < 0) return stars;
  return 5;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function filterHouseProducts(products) {
  if (args['include-vendors'] === 'true') return products;
  const houseRows = await selectAll('house_stores', 'select=vendor_id').catch(() => []);
  const houseIds = new Set(houseRows.map((h) => h.vendor_id));
  return products.filter((p) => !p.vendor_id || houseIds.has(p.vendor_id));
}

async function ensureProducts() {
  let products = await filterHouseProducts(
    await selectAll('products', 'select=id,title,price,currency,vendor_id&is_published=eq.true&is_ad=not.is.true'),
  );
  if (products.length) return products;

  const n = Number(args.products || 60);
  console.log(`No published products on this database — creating ${n} placeholder "${SEED_SLUG_PREFIX}" products.`);
  const rows = Array.from({ length: n }, (_, i) => ({
    slug: `${SEED_SLUG_PREFIX}${i + 1}-${randomBytes(3).toString('hex')}`,
    title: `Test Product ${i + 1}`,
    category: pick(['Business', 'Finance', 'Health', 'Education', 'Lifestyle', 'Technology']),
    price: pick([4.99, 7.99, 9.99, 12.99, 19.99, 29.99]),
    file_path: 'seed/placeholder.pdf',
    file_type: 'pdf',
    file_size_bytes: 102400,
    is_published: true,
    published_at: daysAgo(200),
  }));
  products = [];
  for (const part of chunk(rows, 200)) {
    products.push(...(await rest('POST', 'products', 'select=id,title,price,currency', part, 'return=representation')));
  }
  return products;
}

async function seed() {
  const userCount = Number(args.users || 1000);
  const products = await ensureProducts();
  const posts = await selectAll('blog_posts', 'select=id').catch(() => []);
  console.log(`Target ${BASE}: ${products.length} products, ${posts.length} blog posts. Creating ${userCount} users…`);

  // 1. Users (profiles come from the handle_new_user trigger)
  const users = db ? await createUsersFast(userCount) : await createUsersViaAuth(userCount);
  await seedActivity(users, products, posts);
}

/**
 * Bulk insert into auth.users, 5,000 rows per statement. Dummy accounts get an
 * empty password hash (they can never sign in) and sign-up dates spread over
 * the last 180 days. The token columns are set to '' because GoTrue fails to
 * list users whose token columns are NULL.
 */
async function createUsersFast(count) {
  const users = Array.from({ length: count }, () => {
    const first = pick(FIRST);
    const last = pick(LAST);
    return {
      id: randomUUID(),
      email: seedEmail(first, last),
      name: `${first} ${last}`,
      country: pick(COUNTRIES),
      created: daysAgo(180),
    };
  });
  for (const [i, part] of chunk(users, 5000).entries()) {
    await db.query(
      `insert into auth.users (
         instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
         confirmation_token, recovery_token, email_change_token_new, email_change)
       select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, '', u.created,
              '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('full_name', u.name), u.created, u.created,
              '', '', '', ''
       from unnest($1::uuid[], $2::text[], $3::text[], $4::timestamptz[]) as u(id, email, name, created)`,
      [part.map((u) => u.id), part.map((u) => u.email), part.map((u) => u.name), part.map((u) => u.created)],
    );
    console.log(`  users ${Math.min((i + 1) * 5000, count)}/${count}`);
  }
  return users;
}

async function createUsersViaAuth(userCount) {
  let done = 0;
  return (
    await pool(Array.from({ length: userCount }), 20, async () => {
      const first = pick(FIRST);
      const last = pick(LAST);
      for (let attempt = 0; attempt < 3; attempt++) {
        const email = seedEmail(first, last);
        try {
          const u = await api('POST', '/auth/v1/admin/users', {
            email,
            password: randomBytes(18).toString('base64url'),
            email_confirm: true,
            user_metadata: { full_name: `${first} ${last}` },
          });
          if (++done % 250 === 0) console.log(`  users ${done}/${userCount}`);
          return {
            id: u.id ?? u.user?.id,
            email,
            name: `${first} ${last}`,
            country: pick(COUNTRIES),
            created: daysAgo(180),
          };
        } catch (e) {
          if (attempt === 2) {
            console.warn(`  user failed: ${e.message}`);
            return null;
          }
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
      }
    })
  ).filter(Boolean);
}

async function seedActivity(users, products, posts) {
  // Enrich trigger-created profiles with demographic fields.
  const profileRows = users.map((u) => ({
    id: u.id,
    full_name: u.name,
    country: u.country,
    gender: pick(GENDERS),
    occupation: pick(OCCUPATIONS),
    age: 18 + rand(47),
  }));
  for (const part of chunk(profileRows, 500)) {
    await rest('POST', 'profiles', 'on_conflict=id', part, 'resolution=merge-duplicates,return=minimal');
  }

  // 2. Orders + items. Inserted pending, then flipped to paid so the
  //    sync_product_sales / earnings / recognition triggers run as in real life.
  const orders = [];
  const items = [];
  for (const u of users) {
    for (let k = rand(10) < 3 ? 0 : 1 + rand(3); k > 0; k--) {
      const chosen = sample(products, 1 + (rand(5) === 0 ? 1 : 0));
      const id = randomUUID();
      const subtotal = chosen.reduce((s, p) => s + Number(p.price), 0);
      const signup = u.created ? Date.parse(u.created) : Date.now() - 180 * 86400000;
      const created = new Date(signup + Math.random() * (Date.now() - signup)).toISOString();
      const roll = rand(100);
      orders.push({
        id,
        user_id: u.id,
        product_id: chosen[0].id,
        customer_email: u.email,
        customer_name: u.name,
        customer_country: u.country,
        amount: subtotal.toFixed(2),
        subtotal: subtotal.toFixed(2),
        currency: chosen[0].currency || 'USD',
        provider: SEED_PROVIDER,
        provider_reference: `SEED-${id}`,
        status: 'pending',
        created_at: created,
        paid_at: roll < 93 ? created : null,
        _final: roll < 88 ? 'paid' : roll < 93 ? 'refunded' : 'failed',
      });
      for (const p of chosen) {
        items.push({ order_id: id, product_id: p.id, title_snapshot: p.title, unit_price: p.price, quantity: 1, currency: p.currency || 'USD', _user: u.id });
      }
    }
  }
  console.log(`Inserting ${orders.length} orders / ${items.length} items…`);
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
  for (const part of chunk(orders, 500)) await rest('POST', 'orders', '', part.map(strip));
  for (const part of chunk(items, 500)) await rest('POST', 'order_items', '', part.map(strip));

  const paidIds = orders.filter((o) => o._final !== 'failed').map((o) => o.id);
  for (const part of chunk(paidIds, 200)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'paid' });
  const refundIds = orders.filter((o) => o._final === 'refunded').map((o) => o.id);
  for (const part of chunk(refundIds, 200)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'refunded', refunded_at: new Date().toISOString() });
  const failIds = orders.filter((o) => o._final === 'failed').map((o) => o.id);
  for (const part of chunk(failIds, 200)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'failed' });

  // 3. Reviews from ~55% of paid line items, mostly approved, some left pending
  //    so the moderation queue has volume too.
  const paidSet = new Set(orders.filter((o) => o._final === 'paid').map((o) => o.id));
  const seen = new Set();
  const reviews = [];
  for (const it of items) {
    if (!paidSet.has(it.order_id) || rand(100) >= 55) continue;
    const key = `${it.product_id}:${it._user}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rating = pickRating();
    const [title, body] = pick(REVIEW_TEXT[rating]);
    reviews.push({ product_id: it.product_id, user_id: it._user, order_id: it.order_id, rating, title, body, status: rand(100) < 85 ? 'approved' : 'pending', created_at: daysAgo(150) });
  }
  console.log(`Inserting ${reviews.length} reviews…`);
  for (const part of chunk(reviews, 500)) await rest('POST', 'reviews', '', part);

  // 4. Wishlist saves, carts, blog likes/saves
  const wish = [], cart = [], likes = [], saves = [];
  for (const u of users) {
    for (const p of sample(products, rand(6))) wish.push({ user_id: u.id, product_id: p.id, added_at: daysAgo(120) });
    if (rand(10) < 2) for (const p of sample(products, 1 + rand(2))) cart.push({ user_id: u.id, product_id: p.id, quantity: 1, added_at: daysAgo(10) });
    for (const b of sample(posts, rand(4))) likes.push({ post_id: b.id, user_id: u.id });
    for (const b of sample(posts, rand(2))) saves.push({ post_id: b.id, user_id: u.id });
  }
  console.log(`Inserting ${wish.length} saves, ${cart.length} cart items, ${likes.length} blog likes, ${saves.length} blog saves…`);
  for (const part of chunk(wish, 1000)) await rest('POST', 'wishlist_items', '', part);
  for (const part of chunk(cart, 1000)) await rest('POST', 'cart_items', '', part);
  for (const part of chunk(likes, 1000)) await rest('POST', 'blog_post_likes', '', part);
  for (const part of chunk(saves, 1000)) await rest('POST', 'blog_post_saves', '', part);

  // 5. Product views — a counter column, so the amount added is recorded in a
  //    local manifest and subtracted again on a full purge.
  const manifest = await readManifest();
  const current = await selectAll('products', `select=id,view_count&id=${inList(products.map((p) => p.id))}`);
  await pool(current, 10, async (p) => {
    const add = 50 + rand(1500);
    manifest.views[p.id] = (manifest.views[p.id] || 0) + add;
    await rest('PATCH', 'products', `id=eq.${p.id}`, { view_count: p.view_count + add });
  });
  await writeManifest(manifest);

  console.log(`Done: ${users.length} users, ${orders.length} orders, ${reviews.length} reviews.`);
}

async function engage() {
  const rawUsers = await listSeedUsers();
  if (!rawUsers.length) {
    console.log('No seed users found — run `seed` first before `engage`.');
    return;
  }
  const users = rawUsers.map((u) => {
    const metaName = u.user_metadata?.full_name || u.email.split('@')[0].replace(/[._\d]+/g, ' ').trim();
    return { id: u.id, email: u.email, name: metaName || 'Customer', country: pick(COUNTRIES), created: u.created_at || daysAgo(180) };
  });

  const slugFilter = args.slug ? new Set(String(args.slug).split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const postFilter = args['post-ids'] ? new Set(String(args['post-ids']).split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const newOnly = args['new-only'] === 'true';

  const allProducts = await filterHouseProducts(
    await selectAll('products', 'select=id,slug,title,price,currency,view_count,vendor_id&is_published=eq.true&is_ad=not.is.true'),
  );
  const allPosts = await selectAll('blog_posts', 'select=id').catch(() => []);

  let targetProducts = allProducts;
  const reviewedIds = new Set();
  if (slugFilter) {
    targetProducts = allProducts.filter((p) => slugFilter.has(p.slug));
  } else if (newOnly) {
    // Engaged = has reviews and views. Orders alone do not count: a run that
    // stopped early leaves orders behind but no reviews or views.
    for (const r of await selectAll('reviews', 'select=product_id&order=id')) reviewedIds.add(r.product_id);
    targetProducts = allProducts.filter((p) => !reviewedIds.has(p.id) || Number(p.view_count || 0) === 0);
    console.log(`Skipping ${allProducts.length - targetProducts.length} product(s) that already have engagement.`);
  }

  let targetPosts = allPosts;
  if (postFilter) {
    targetPosts = allPosts.filter((b) => postFilter.has(b.id));
  } else if (newOnly && allPosts.length) {
    const liked = await selectAll('blog_post_likes', 'select=post_id').catch(() => []);
    const likedPostIds = new Set(liked.map((l) => l.post_id));
    targetPosts = allPosts.filter((b) => !likedPostIds.has(b.id));
  }

  if (!targetProducts.length && !targetPosts.length) {
    console.log('Nothing new to engage — all published products and blog posts already have activity.');
    return;
  }

  console.log(`Engaging ${targetProducts.length} product(s) and ${targetPosts.length} blog post(s) using ${users.length} existing seed users…`);

  if (targetProducts.length) {
    const manifest = await readManifest();
    let totalOrders = 0, totalReviews = 0, totalWish = 0, totalCart = 0;

    for (const batch of chunk(targetProducts, 5)) {
      const existingReviews = (await Promise.all(chunk(batch.map((p) => p.id), 100).map((ids) =>
        selectAll('reviews', `select=product_id,user_id&product_id=${inList(ids)}`),
      ))).flat();
      const seenReviews = new Set(existingReviews.map((r) => `${r.product_id}:${r.user_id}`));

      const orders = [], items = [], reviews = [], wish = [], cart = [];
      for (const p of batch) {
        if (reviewedIds.has(p.id)) continue; // only its views are missing
        const buyers = sample(users, 18 + rand(28));
        for (const u of buyers) {
          const id = randomUUID();
          const created = daysAgo(45);
          const roll = rand(100);
          const final = roll < 88 ? 'paid' : roll < 93 ? 'refunded' : 'failed';
          orders.push({
            id,
            user_id: u.id,
            product_id: p.id,
            customer_email: u.email,
            customer_name: u.name,
            customer_country: u.country,
            amount: Number(p.price).toFixed(2),
            subtotal: Number(p.price).toFixed(2),
            currency: p.currency || 'USD',
            provider: SEED_PROVIDER,
            provider_reference: `SEED-${id}`,
            status: 'pending',
            created_at: created,
            paid_at: roll < 93 ? created : null,
            _final: final,
          });
          items.push({ order_id: id, product_id: p.id, title_snapshot: p.title, unit_price: p.price, quantity: 1, currency: p.currency || 'USD' });
          if (final === 'paid' && rand(100) < 65) {
            const rk = `${p.id}:${u.id}`;
            if (!seenReviews.has(rk)) {
              seenReviews.add(rk);
              const rating = pickRating();
              const [title, body] = pick(REVIEW_TEXT[rating]);
              reviews.push({ product_id: p.id, user_id: u.id, order_id: id, rating, title, body, status: rand(100) < 85 ? 'approved' : 'pending', created_at: daysAgo(40) });
            }
          }
        }
        for (const u of sample(users, 25 + rand(36))) wish.push({ user_id: u.id, product_id: p.id, added_at: daysAgo(45) });
        for (const u of sample(users, 4 + rand(9))) cart.push({ user_id: u.id, product_id: p.id, quantity: 1, added_at: daysAgo(10) });
      }

      if (orders.length) {
        const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
        for (const part of chunk(orders, 200)) await rest('POST', 'orders', '', part.map(strip));
        for (const part of chunk(items, 200)) await rest('POST', 'order_items', '', part);
        const paidIds = orders.filter((o) => o._final !== 'failed').map((o) => o.id);
        for (const part of chunk(paidIds, 20)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'paid' });
        const refundIds = orders.filter((o) => o._final === 'refunded').map((o) => o.id);
        for (const part of chunk(refundIds, 20)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'refunded', refunded_at: new Date().toISOString() });
        const failIds = orders.filter((o) => o._final === 'failed').map((o) => o.id);
        for (const part of chunk(failIds, 20)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'failed' });

        for (const part of chunk(reviews, 200)) await rest('POST', 'reviews', '', part);
        for (const part of chunk(wish, 500)) await rest('POST', 'wishlist_items', '', part, 'resolution=ignore-duplicates,return=minimal');
        for (const part of chunk(cart, 500)) await rest('POST', 'cart_items', '', part, 'resolution=ignore-duplicates,return=minimal');
      }

      await pool(batch, 5, async (p) => {
        const add = 150 + rand(750);
        manifest.views[p.id] = (manifest.views[p.id] || 0) + add;
        await rest('PATCH', 'products', `id=eq.${p.id}`, { view_count: Number(p.view_count || 0) + add });
      });
      await writeManifest(manifest);

      totalOrders += orders.length;
      totalReviews += reviews.length;
      totalWish += wish.length;
      totalCart += cart.length;
      console.log(`  batch done (${batch.length} products): +${orders.length} orders, +${reviews.length} reviews`);
    }
    console.log(`  products total: +${totalOrders} orders, +${totalReviews} reviews, +${totalWish} saves, +${totalCart} cart items`);
  }

  if (targetPosts.length) {
    const likes = [], saves = [];
    for (const b of targetPosts) {
      for (const u of sample(users, 18 + rand(33))) likes.push({ post_id: b.id, user_id: u.id });
      for (const u of sample(users, 6 + rand(17))) saves.push({ post_id: b.id, user_id: u.id });
    }
    for (const part of chunk(likes, 1000)) await rest('POST', 'blog_post_likes', '', part, 'resolution=ignore-duplicates,return=minimal');
    for (const part of chunk(saves, 1000)) await rest('POST', 'blog_post_saves', '', part, 'resolution=ignore-duplicates,return=minimal');
    console.log(`  blog posts: +${likes.length} likes, +${saves.length} saves`);
  }
}

async function status() {
  const users = await listSeedUsers();
  const orders = await selectAll('orders', `select=id&provider=eq.${SEED_PROVIDER}`);
  let reviews = 0;
  if (db) {
    reviews = (await db.query(
      `select count(*)::int as n from public.reviews r join auth.users u on u.id = r.user_id where u.email like '%@' || $1`,
      [SEED_DOMAIN],
    )).rows[0].n;
  } else {
    for (const part of chunk(users.map((u) => u.id), 200)) reviews += (await selectAll('reviews', `select=id&user_id=${inList(part)}`)).length;
  }
  const placeholders = await selectAll('products', `select=id&slug=like.${SEED_SLUG_PREFIX}*`);
  console.log(`Target ${BASE}\n  test users:   ${users.length}\n  test orders:  ${orders.length}\n  test reviews: ${reviews}\n  placeholder products: ${placeholders.length}`);
}

async function purge() {
  const all = await listSeedUsers();
  const full = args.count === undefined;
  const victims = full ? all : sample(all, Number(args.count));
  console.log(`Removing ${victims.length} of ${all.length} test users and everything they created…`);

  // Orders: move paid ones off "paid" first so purchase_count / revenue_total
  // are decremented by the trigger, then delete (items + earnings cascade).
  const orderQuery = full
    ? [`select=id,status&provider=eq.${SEED_PROVIDER}`]
    : chunk(victims.map((u) => u.id), 200).map((p) => `select=id,status&provider=eq.${SEED_PROVIDER}&user_id=${inList(p)}`);
  const orders = (await Promise.all(orderQuery.map((q) => selectAll('orders', q)))).flat();
  const paid = orders.filter((o) => o.status === 'paid').map((o) => o.id);
  for (const part of chunk(paid, 200)) await rest('PATCH', 'orders', `id=${inList(part)}`, { status: 'cancelled' });
  for (const part of chunk(orders.map((o) => o.id), 200)) await rest('DELETE', 'orders', `id=${inList(part)}`);
  console.log(`  ${orders.length} orders removed`);

  // Users: profiles, reviews (rating trigger recalculates), wishlist, cart,
  // blog likes/saves, achievements all cascade from auth.users.
  if (db) {
    for (const part of chunk(victims.map((u) => u.id), 5000)) {
      await db.query(`delete from auth.users where id = any($1::uuid[]) and email like '%@' || $2`, [part, SEED_DOMAIN]);
    }
  } else {
    let n = 0;
    await pool(victims, 12, async (u) => {
      await api('DELETE', `/auth/v1/admin/users/${u.id}`);
      if (++n % 250 === 0) console.log(`  users ${n}/${victims.length}`);
    });
  }

  if (full) {
    const manifest = await readManifest();
    const ids = Object.keys(manifest.views);
    if (ids.length) {
      const current = (await Promise.all(chunk(ids, 200).map((p) => selectAll('products', `select=id,view_count&id=${inList(p)}`)))).flat();
      await pool(current, 10, (p) => rest('PATCH', 'products', `id=eq.${p.id}`, { view_count: Math.max(0, p.view_count - manifest.views[p.id]) }));
    }
    await rest('DELETE', 'products', `slug=like.${SEED_SLUG_PREFIX}*`).catch((e) => console.warn(`  placeholder products kept: ${e.message}`));
    await rm(MANIFEST, { force: true });
    await rest('POST', 'rpc/rebuild_product_sales', '', {}).catch(() => {});
  }
  console.log('Purge complete.');
}

async function readManifest() {
  try {
    return JSON.parse(await readFile(MANIFEST, 'utf8'));
  } catch {
    return { views: {} };
  }
}
async function writeManifest(m) {
  await mkdir(path.dirname(MANIFEST), { recursive: true });
  await writeFile(MANIFEST, JSON.stringify(m, null, 2));
}

try {
  await { seed, engage, status, purge }[command]();
} finally {
  await db?.end();
}
