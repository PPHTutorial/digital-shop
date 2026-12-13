# Security model

## What is enforced where

| Layer | Control |
|---|---|
| Static pages (GitHub Pages) | `tools/harden-pages.mjs` injects a `<meta>` Content-Security-Policy (inline scripts allowed only by SHA-256 hash), `Referrer-Policy`, and `robots` directives (private pages are `noindex`). Re-run after editing pages; `npm run build` and `npm run prerender` do it for you. |
| CDN dependencies | Pinned exact versions: `lucide@0.468.0`, `@supabase/supabase-js@2.45.4`. |
| Edge Functions | Every response carries `X-Content-Type-Options`, `X-Frame-Options: DENY`, HSTS, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` and a deny-all CSP (`_shared/cors.ts`). |
| Redirects | Callbacks only redirect to `PUBLIC_SITE_URL` or an `ALLOWED_ORIGINS` entry (`_shared/site.ts`). The old `?site_url=` open redirect is gone. |
| Webhooks | Flutterwave: V4 base64 HMAC-SHA256 of the raw body (`flutterwave-signature`) only, constant time, 64 KB body cap; V3 `verif-hash` and the bare hash are rejected. NOWPayments: HMAC-SHA512 over sorted JSON, constant time. Unsigned requests get 401 and change nothing. |
| Fulfilment | Only `_shared/payments.ts → settle()` marks anything paid. It re-fetches the charge from the gateway, requires matching currency and an amount covering the attempt, and only transitions out of pending/failed/cancelled, so it is idempotent. Duplicate webhooks are dropped through `payment_events (provider, event_id)`. |
| Card data | Encrypted in the `pay` function with AES-256-GCM (Flutterwave V4 encryption key) before leaving it; never logged, never stored. Card data does pass through our function in memory, so treat the `pay` function as in PCI scope. |
| Database | RLS on everything. `payment_attempts` and `payment_events` are written only by the service role; buyers read their own attempts, admins read the ledger. |
| Content | AI and CMS article HTML is sanitised server-side (`_shared/sanitize.ts`) and again at prerender (`sanitizeArticle`) before being baked into static pages. |

## Headers GitHub Pages cannot send

`<meta>` cannot deliver HSTS, `frame-ancestors` / `X-Frame-Options`, `Permissions-Policy` or `X-Content-Type-Options`. To get them, put Cloudflare (free plan) in front of `digistorify.com`, then add a **Transform Rule → Modify response header** with:

```
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(self)
Cross-Origin-Opener-Policy: same-origin
Content-Security-Policy: frame-ancestors 'none'
```

If you move hosting to Netlify or Cloudflare Pages, the same lines go in a root `_headers` file under `/*`.

## Known follow-ups

- **`style-src 'unsafe-inline'`.** The Tailwind CDN is gone (`css/tailwind.css` is compiled by `npm run build:css`, and `cdn.tailwindcss.com` is out of `script-src`), but many JS templates still set inline `style="…"` attributes, so the style allowance stays until those move to classes.
- **Third-party scripts.** Tailwind is compiled (`css/tailwind.css`) and Lucide is self-hosted (`js/vendor/lucide-0.468.0.min.js`), so unpkg and cdn.tailwindcss.com are out of the CSP. `esm.sh` (supabase-js) is the only remaining script CDN.
- **Saved cards.** Only Flutterwave references (`cus_…`, `pmd_…`) plus network/last 4/expiry are stored (`saved_payment_methods`); buyers can't read the references (column grants) and a card is `active` only after a successful charge. Card numbers still pass through the `pay` function in memory to be encrypted, as before.
- **Marketing email.** Cart reminders go only to `profiles.marketing_opt_in = true`, carry a signed one-click unsubscribe link (RFC 8058 `List-Unsubscribe-Post`), and stop after two emails per cart.
- **No V3.** Charges, saved cards, payouts (`/direct-transfers`), settlements and webhooks all run on Flutterwave V4. `FLW_SECRET_KEY` / `FLW_SECRET_HASH` are not read and `deploy.ps1` unsets them.
- **Payment endpoint origins.** `pay` and `create-*-payment` grant CORS only to `PUBLIC_SITE_URL` / `ALLOWED_ORIGINS` (echoed with `Vary: Origin`) and refuse other browser origins with 403 (`browserApi()` in `_shared/cors.ts`).
- **Rotate exposed keys.** The OpenAI key in `.env` was never committed (`.env` is gitignored), but it has been on disk in plain text. Rotate it if this machine was shared.
