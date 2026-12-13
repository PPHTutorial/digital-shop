/**
 * Shared response helpers for every Edge Function.
 *
 * CORS stays permissive ("*") on purpose: these APIs authenticate with a
 * bearer token in the Authorization header, never with cookies, so a foreign
 * origin gains nothing it couldn't do with curl. The security headers below
 * harden the responses themselves (no sniffing, no framing, no caching of
 * personal data, no referrer leakage). Payment endpoints are stricter: see
 * browserApi() below.
 */
import { isAllowedOrigin, SITE_URL } from './site.ts';

export const securityHeaders: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-auth, prefer',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Max-Age': '86400',
  ...securityHeaders,
};

export function json(body: unknown, init: ResponseInit = {}) {
  return Response.json(body, {
    ...init,
    headers: { ...corsHeaders, ...(init.headers || {}) },
  });
}

/** A redirect that still carries the hardening headers. */
export function redirect(url: string, status = 302) {
  return new Response(null, { status, headers: { ...securityHeaders, Location: url } });
}

/**
 * Wraps a browser-facing money endpoint (pay, create-*-payment). Unlike the
 * shared `*` default:
 *   - CORS is granted only to PUBLIC_SITE_URL / ALLOWED_ORIGINS (echoed, with
 *     Vary: Origin), so no other site's page can drive a checkout or read
 *     its responses with a stolen session.
 *   - A request carrying any other Origin is refused with 403 before the
 *     handler runs. Requests without an Origin (server to server) pass
 *     through, since they still need a valid bearer token.
 */
export function browserApi(handler: (request: Request) => Response | Promise<Response>) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin');
    const ok = !origin || isAllowedOrigin(origin);
    const allow = { 'Access-Control-Allow-Origin': ok && origin ? origin : SITE_URL, Vary: 'Origin' };
    if (!ok) return Response.json({ error: 'Origin not allowed' }, { status: 403, headers: { ...securityHeaders, Vary: 'Origin' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...corsHeaders, ...allow } });
    if (request.method !== 'POST' && request.method !== 'GET') {
      return Response.json({ error: 'Method not allowed' }, { status: 405, headers: { ...corsHeaders, ...allow, Allow: 'GET, POST, OPTIONS' } });
    }
    const res = await handler(request);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(allow)) headers.set(k, v);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}

/** Constant-time string comparison for secrets and signatures. */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(String(a ?? ''));
  const y = new TextEncoder().encode(String(b ?? ''));
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
