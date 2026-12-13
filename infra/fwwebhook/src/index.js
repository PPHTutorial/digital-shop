/**
 * fwwebhook: the single Flutterwave / Paystack webhook URL shared by several
 * apps (one Flutterwave account allows one webhook URL).
 *
 *   1. Verify the signature on the RAW body (Flutterwave V4 base64
 *      HMAC-SHA256 `flutterwave-signature`; Paystack hex HMAC-SHA512).
 *   2. Route by the event's reference prefix (ROUTES var).
 *   3. Forward the raw body and the original signature header UNCHANGED, so
 *      each app re-verifies the signature itself.
 *
 * ROUTES (JSON): { "<prefix>": "<https url>" | { "<provider>": "<https url>", "v4_only"?: true } }
 * A route with "v4_only": true only receives Flutterwave events signed with
 * `flutterwave-signature`; legacy `verif-hash` events are never forwarded to it.
 *
 * Bindings: FLW_SECRET (secret hash), PAYSTACK_SECRET_KEYS (comma list),
 * ROUTES, optional KV SEEN (dedupe) / UNROUTED (keeps unroutable events), optional WEBHOOK_QUEUE.
 */
const enc = new TextEncoder();
const FORWARD_TIMEOUT_MS = 10_000;
const MAX_BODY = 256 * 1024;
const OPTION_KEYS = new Set(['v4_only']);

/** Hardening on every response this worker sends. */
const SECURITY_HEADERS = {
  'content-type': 'text/plain; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function hmac(hash, secret, raw) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, raw));
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export async function verify(request, raw, env) {
  const paystackSig = request.headers.get('x-paystack-signature');
  if (paystackSig) {
    for (const secret of list(env.PAYSTACK_SECRET_KEYS)) {
      if (safeEqual(hex(await hmac('SHA-512', secret, raw)), paystackSig.toLowerCase())) {
        return { provider: 'paystack', via: 'x-paystack-signature', headers: { 'x-paystack-signature': paystackSig } };
      }
    }
    return null;
  }
  const flwSig = request.headers.get('flutterwave-signature');
  const verifHash = request.headers.get('verif-hash');
  const flwSecret = env.FLW_SECRET_HASH ?? env.FLW_SECRET;
  if (!flwSecret) return null;
  // V4: base64 HMAC-SHA256 of the raw body. Only this header is passed on.
  if (flwSig && safeEqual(b64(await hmac('SHA-256', flwSecret, raw)), flwSig)) {
    return { provider: 'flutterwave', via: 'flutterwave-signature', headers: { 'flutterwave-signature': flwSig } };
  }
  // Legacy V3 form, kept only for routes that are not v4_only.
  if (!flwSig && verifHash && safeEqual(verifHash, flwSecret)) {
    return { provider: 'flutterwave', via: 'verif-hash', headers: { 'verif-hash': verifHash } };
  }
  return null;
}

export function referenceOf(event) {
  const data = event?.data ?? event;
  const ref = data?.reference ?? data?.tx_ref ?? data?.txRef ?? null;
  return typeof ref === 'string' ? ref : null;
}

/** provider:type:id:status, so a later status change of the same object is not mistaken for a duplicate. */
export function eventKey(provider, event) {
  const data = event?.data ?? event;
  const id = data?.id ?? event?.id ?? referenceOf(event);
  if (id == null) return null;
  return `${provider}:${event?.event ?? event?.type ?? 'event'}:${id}:${String(data?.status ?? '').toLowerCase()}`;
}

export function parseRoutes(json) {
  let obj;
  try {
    obj = typeof json === 'object' && json ? json : JSON.parse(json ?? '{}');
  } catch {
    throw new Error('ROUTES is not valid JSON');
  }
  const https = (u) => {
    try { return new URL(u).protocol === 'https:'; } catch { return false; }
  };
  const table = [];
  for (const [prefix, target] of Object.entries(obj)) {
    if (!prefix) throw new Error('ROUTES has an empty prefix');
    const raw = typeof target === 'string' ? { '*': target } : (target ?? {});
    const targets = {};
    for (const [p, u] of Object.entries(raw)) {
      if (OPTION_KEYS.has(p)) continue;
      if (!https(u)) throw new Error(`ROUTES "${prefix}" ${p}: target must be an https URL`);
      targets[p] = u;
    }
    table.push({ prefix, targets, v4Only: raw.v4_only === true });
  }
  return table.sort((a, b) => b.prefix.length - a.prefix.length);
}

export function routeFor(reference, provider, table) {
  if (!reference) return null;
  const hit = table.find((r) => reference.startsWith(r.prefix));
  return hit ? { prefix: hit.prefix, target: hit.targets[provider] ?? hit.targets['*'] ?? null, v4Only: hit.v4Only } : null;
}

export async function forward(target, raw, headers, fetchImpl = fetch) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FORWARD_TIMEOUT_MS);
  try {
    const res = await fetchImpl(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'fwwebhook-router/2', 'x-webhook-router': '1', ...headers },
      body: raw,
      signal: ctl.signal,
      // Never let a redirect carry a signed payload to another host.
      redirect: 'manual',
    });
    return res.status;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

const ok = (status) => status >= 200 && status < 300;
export const reply = (status, text, extra = {}) => new Response(text, { status, headers: { ...SECURITY_HEADERS, ...extra } });
const host = (u) => {
  try { return new URL(u).host; } catch { return '?'; }
};

async function markSeen(env, key) {
  if (env.SEEN && key) await env.SEEN.put(key, '1', { expirationTtl: 7 * 86400 });
}

async function keepUnrouted(env, v, name, ref, raw, why) {
  if (env.UNROUTED) {
    await env.UNROUTED.put(`${v.provider}:${Date.now()}:${crypto.randomUUID()}`, JSON.stringify({
      provider: v.provider, event: name, reference: ref, why, received_at: new Date().toISOString(), body: b64(raw), headers: v.headers,
    }), { expirationTtl: 30 * 86400 });
  }
  console.error('UNROUTED', v.provider, name, why, ref ? `prefix ${ref.slice(0, 6)}…` : 'no reference', env.UNROUTED ? 'kept in UNROUTED' : 'NOT KEPT (bind UNROUTED KV)');
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'POST') return reply(405, 'Method Not Allowed', { allow: 'POST' });
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_BODY) return reply(413, 'Payload Too Large');
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.length > MAX_BODY) return reply(413, 'Payload Too Large');

    const v = await verify(request, raw, env);
    if (!v) {
      console.warn('rejected: signature invalid or missing');
      return reply(401, 'Unauthorized');
    }

    let event;
    try {
      event = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return reply(400, 'Bad Request');
    }
    const name = event?.event ?? event?.type ?? 'event';
    const ref = referenceOf(event);
    const key = eventKey(v.provider, event);

    let table;
    try {
      table = parseRoutes(env.ROUTES);
    } catch (e) {
      console.error('config error', e.message);
      return reply(503, 'Router misconfigured');
    }

    if (env.SEEN && key && await env.SEEN.get(key)) {
      console.log('duplicate acknowledged', v.provider, name);
      return reply(200, 'Duplicate');
    }

    const route = routeFor(ref, v.provider, table);
    if (!route?.target) {
      await keepUnrouted(env, v, name, ref, raw, 'no route');
      return reply(200, 'Received');
    }
    if (route.v4Only && v.provider === 'flutterwave' && v.via !== 'flutterwave-signature') {
      await keepUnrouted(env, v, name, ref, raw, 'route requires V4 signature');
      return reply(200, 'Received');
    }

    if (env.WEBHOOK_QUEUE) {
      await env.WEBHOOK_QUEUE.send({ target: route.target, body: b64(raw), headers: v.headers, provider: v.provider, event: name, key });
      console.log('queued', v.provider, v.via, name, route.prefix, host(route.target));
      return reply(200, 'Queued');
    }

    const status = await forward(route.target, raw, v.headers, env.__fetch ?? fetch);
    console.log('forwarded', v.provider, v.via, name, route.prefix, host(route.target), status || 'network error');
    if (ok(status)) {
      ctx?.waitUntil?.(markSeen(env, key));
      return reply(200, 'Delivered');
    }
    return reply(502, 'Destination unavailable; please retry');
  },

  /** Queue consumer: forward with exponential backoff; Cloudflare moves exhausted messages to the DLQ. */
  async queue(batch, env) {
    for (const msg of batch.messages) {
      const m = msg.body;
      const status = await forward(m.target, fromB64(m.body), m.headers, env.__fetch ?? fetch);
      if (ok(status)) {
        await markSeen(env, m.key);
        console.log('delivered', m.provider, m.event, host(m.target), status);
        msg.ack();
      } else {
        const delay = Math.min(3600, 30 * 2 ** Math.max(0, (msg.attempts ?? 1) - 1));
        console.warn('retrying', m.provider, m.event, host(m.target), status || 'network error', `attempt ${msg.attempts ?? 1}, next in ${delay}s`);
        msg.retry({ delaySeconds: delay });
      }
    }
  },
};
