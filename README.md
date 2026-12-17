# Northstar Books — Secure Digital Shop Prototype

> The storefront is now branded as **Digistorify**, powered by Codeink Technologies, and should be configured for `https://digistorify.com`.

A static HTML + JavaScript + Tailwind storefront with a Supabase/Postgres backend layer for authentication, CMS, support tickets, payment verification, and protected digital downloads.

**Current architecture docs** (these supersede older notes further down):
- [docs/PAYMENTS.md](docs/PAYMENTS.md): in-app checkout at `/pay` (Flutterwave V4 card, mobile money and bank transfer, plus NOWPayments crypto). No hosted gateway pages.
- [docs/SECURITY.md](docs/SECURITY.md): CSP, security headers, webhook verification, settlement rules.
- AI journal drafts: `daily-content` uses OpenRouter, files SEO-structured drafts into the CMS ("Draft with AI" in Admin → Content), and publishing mirrors posts to the public blog.
- `npm run build` stamps CSS and hardens every page (`tools/harden-pages.mjs`). `npm run set-domain` rewrites the canonical domain everywhere.

## Design direction

The visual direction combines current premium Tailwind ecommerce patterns: roomy product cards, rounded containers, strong typography, dense admin tables, and checkout/support coverage. The implementation is original and does not copy proprietary template source. The reference direction was informed by Preline's premium ecommerce storefront/admin page structure. citeturn940323search7turn940323search9

## Security model

- Never put Flutterwave secret keys or NOWPayments API/IPN secrets in frontend files.
- Customer passwords are handled by Supabase Auth, not stored in your own tables.
- Payment redirects are not treated as proof of payment.
- Flutterwave is re-verified server-side before marking an order paid. Their current docs explicitly require server-side verification and recommend checking status, amount, currency, and tx_ref before releasing value. citeturn940323search1turn940323search3
- NOWPayments is created server-side using its API key and uses a signed IPN callback. NOWPayments documents IPN secrets for authenticity verification. citeturn951093search0turn951093search4
- Books live in a private storage bucket and are released through short-lived signed URLs.
- RLS policies protect profiles/orders/tickets/CMS from ordinary users.

## GitHub Pages temporary hosting

GitHub Pages can host the static frontend, but it cannot safely hold payment-provider secrets or run the payment verification endpoints. Deploy `/supabase` to Supabase and keep the frontend on GitHub Pages during the interim.

### Configure

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the SQL editor.
3. Create a private Storage bucket named `books` and upload your PDFs/EPUBs.
4. Put the exact file path into each product's `file_path`.
5. Set `js/config.js` with the Supabase URL, anon key, and Functions base URL. The browser must only receive the publishable/anon key.
6. Deploy the Edge Functions and set secrets:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `PUBLIC_SITE_URL`
   - `STORE_NAME`
   - `FLUTTERWAVE_V4_CLIENT_ID`, `FLUTTERWAVE_V4_CLIENT_SECRET`, `FLUTTERWAVE_V4_ENC_KEY`, `FLUTTERWAVE_V4_WEBHOOK_HASH` (charges and vendor payouts)
   - `NOWPAYMENTS_API_KEY`
   - `NOWPAYMENTS_IPN_SECRET`
   - `SUPABASE_FUNCTIONS_URL`
7. `create-flutterwave-payment` already points the provider redirect at `flutterwave-callback`, which verifies the transaction and creates the one-time download token before returning the customer to the static success page.
8. In NOWPayments, set the IPN callback URL to the deployed `nowpayments-ipn` function.
9. Create one admin user, then update its `profiles.role` to `admin` in SQL.
10. Add products through the admin CMS/catalog workflow.

## Authentication and deployment checklist

1. In Supabase Auth URL Configuration, set the Site URL to the deployed storefront URL and add `https://YOUR-DOMAIN/auth.html` to Redirect URLs. This enables email-confirmation links to return to the store.
2. Run the updated `supabase/schema.sql`. It is safe to rerun and creates a profile automatically for every new Auth user.
3. Deploy all five Edge Functions again. Checkout now invokes the payment functions with the customer's access token, and those functions verify that the requested order belongs to that customer.
4. Rotate the Supabase service-role key, Flutterwave secret key, NOWPayments API key, and NOWPayments IPN secret. They were previously committed in the frontend configuration and must be considered exposed. Set the replacements only with `supabase secrets set`; never put them in `js/config.js`.

## Admin access and promotion codes

After creating your account, grant it administrator access in the Supabase SQL Editor (replace the email):

```sql
update public.profiles
set role = 'admin'
where id = (select id from auth.users where email = 'you@digistorify.com');
```

Create promotion codes in the SQL Editor; checkout validates them again on the server before a payment is created:

```sql
insert into public.promo_codes (code, discount_type, discount_value, ends_at)
values ('WELCOME10', 'percent', 10, '2027-01-01T00:00:00Z');
```

## Branded Supabase Auth email

In Supabase Dashboard, open **Authentication → Emails → SMTP Settings** and enable Custom SMTP. Use a verified sender such as `no-reply@digistorify.com`, set the sender name to `Digistorify`, and enter the SMTP host, port, username, and password supplied by your email provider. Configure SPF, DKIM, and DMARC records for the sending domain. Then use **Authentication → Emails → Email Templates** to set the confirmation and recovery subjects/content to Digistorify, keeping `{{ .ConfirmationURL }}` in the confirmation template. Set **Authentication → URL Configuration** Site URL to `https://digistorify.com`, and add `https://digistorify.com/auth.html` to Redirect URLs.

## One-command deployment

Use PowerShell from the repository root:

```powershell
.\scripts\deploy.ps1 -ProjectRef synnepvvxpluoydkmphb
```

The script logs into and links Supabase, securely prompts for the required server secrets, creates the first tracked migration from `supabase/schema.sql` when required, previews then applies database migrations, deploys every Edge Function, and commits/pushes the static site to GitHub. It never stores prompted secrets in the repository. Configure GitHub Pages once to deploy from the root of `main`; thereafter each script run pushes the frontend update.

## Scheduled publishing and search indexing

Use **Supabase Dashboard → Integrations → Cron** to create and monitor schedules; the admin dashboard links directly to that page. Keep `CRON_SECRET` in Supabase Vault and use it only in the scheduled request, never in browser code. Schedule `daily-content` once per day and `search-index` every 5–15 minutes according to catalog activity. Supabase Cron uses `pg_cron` and can invoke Edge Functions using `pg_net`; the official guide shows the current Vault-based configuration pattern: [Scheduling Edge Functions](https://supabase.com/docs/guides/functions/schedule-functions). Authenticated admins may also run either operation on demand from the Admin → Publishing operations panel.

## Data minimization

The requested form includes age, gender, occupation, and address. Those fields are included in the prototype, but they should be retained only when they serve a real business/compliance purpose. Do not send them to payment gateways unless actually needed.

## Payment notes

Payments are collected in-app. See [docs/PAYMENTS.md](docs/PAYMENTS.md). Flutterwave V4 direct charges (OAuth client credentials, AES-256-GCM card encryption) and NOWPayments `POST /v1/payment` are both driven from the `pay` Edge Function. Every success is re-verified with the gateway and amount-checked before delivery.

## Preview

Open `index.html` locally or serve this directory with any static server. Replace the Supabase placeholders before expecting catalog, auth, payments, and admin features to work.


supabase functions deploy create-flutterwave-payment --project-ref synnepvvxpluoydkmphb --use-api --debug
supabase functions deploy flutterwave-callback --project-ref synnepvvxpluoydkmphb --use-api --debug
supabase functions deploy create-nowpayments-payment --project-ref synnepvvxpluoydkmphb --use-api --debug
supabase functions deploy nowpayments-ipn --project-ref synnepvvxpluoydkmphb --use-api --debug
supabase functions deploy download-book --project-ref synnepvvxpluoydkmphb --use-api --debug
supabase functions deploy download-book --project-ref synnepvvxpluoydkmphb --use-api --debug
