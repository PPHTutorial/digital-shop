/**
 * The canonical storefront origin, and the only origins a redirect may target.
 *
 * Callbacks used to take `site_url` from the query string and redirect to it,
 * which made them an open redirect — and the success redirect carries a
 * download token. Redirect targets are now restricted to PUBLIC_SITE_URL plus
 * ALLOWED_ORIGINS (comma separated, e.g. local dev servers).
 */
export const SITE_URL = (Deno.env.get('PUBLIC_SITE_URL') || 'https://digistorify.com').replace(/\/$/, '');

const allowed = new Set(
  [SITE_URL, ...(Deno.env.get('ALLOWED_ORIGINS') || '').split(',')]
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
);

/** True for PUBLIC_SITE_URL and ALLOWED_ORIGINS (exact origin match; "null" never matches). */
export function isAllowedOrigin(origin: string | null | undefined): boolean {
  return Boolean(origin) && allowed.has(String(origin).replace(/\/$/, ''));
}

/** Returns `candidate` only if it is an allow-listed origin, else the canonical site. */
export function safeSite(candidate?: string | null): string {
  if (!candidate) return SITE_URL;
  try {
    const origin = new URL(candidate).origin;
    return allowed.has(origin) ? origin : SITE_URL;
  } catch {
    return SITE_URL;
  }
}

export function functionsBase(): string {
  const url = (Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
  return (Deno.env.get('SUPABASE_FUNCTIONS_URL') || `${url}/functions/v1`).replace(/\/$/, '');
}
