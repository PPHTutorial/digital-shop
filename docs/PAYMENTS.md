# In-app payments

All payments, both product orders and ad-wallet top-ups, are collected on Digistorify's own page, `/pay`. There is no redirect to a hosted gateway page and no gateway SDK in the browser. The flow mirrors client-portal's `/pay`, styled with Digistorify's design system.

```
checkout ──create_order()──▶ /pay?order=<id> ──▶ pay (Edge Function) ──▶ Flutterwave V4 /orchestration/direct-charges
vendor   ──create_ad_funding()──▶ /pay?funding=<id>                    └▶ NOWPayments /v1/payment (crypto)
                                       ▲
         flutterwave-callback (3DS return + signed webhook) ─┤ settle(): verify with gateway → amount/currency check → paid
         nowpayments-ipn / ad-funding-ipn (signed IPN) ──────┘
```

## `pay` function actions

| action | input | result |
|---|---|---|
| `summary` | `kind`, `id` | items, total, providers available, an in-flight payment to resume |
| `quote` | `currency` | server-side FX (rounded up), available methods for that currency |
| `start` | `provider: 'flutterwave'`, `currency`, `method` | next step: 3DS `url` · `nextAction` PIN/OTP · `bank` account · mobile-money `instruction` · `succeeded` |
| `start` | `provider: 'nowpayments'`, `pay_currency` | `crypto` address, exact amount, memo, expiry |
| `authorize` | `type: 'pin' \| 'otp'`, value | next step |
| `status` | — | re-verifies pending attempts with the gateway and settles them |

Every attempt gets its own reference in `payment_attempts`. If a buyer abandons a slow mobile-money prompt and pays by card instead, a late success on the first reference still finds its order.

## Methods per currency

- **Card:** USD, NGN, GHS, KES, ZAR, UGX, TZS, RWF, XOF, XAF, ZMW, EGP, GBP, EUR, CAD
- **Mobile money:** GHS (MTN, Telecel, AirtelTigo), KES (M-Pesa, Airtel), UGX, RWF, TZS, ZMW, XOF, XAF
- **Bank transfer (V4 dynamic virtual account, single use, 1 h):** NGN, GHS. KES is not offered: V4 requires the payer's own account number up front.

## Flutterwave dashboard setup

1. **Settings → Webhooks.** The account's single webhook URL is the `fwwebhook` Cloudflare Worker (`https://fwwebhook.otengs167252.workers.dev`), shared by client-portal, Quervix and Digistorify. It relays each event **unchanged** (raw body plus the `flutterwave-signature` header) to `https://synnepvvxpluoydkmphb.supabase.co/functions/v1/flutterwave-callback`, which verifies the base64 HMAC-SHA256 itself with `FLUTTERWAVE_V4_WEBHOOK_HASH`. Only V4 signatures are accepted; `verif-hash` (V3) and the bare hash are rejected.
2. **Sandbox testing.** `.env` holds both credential sets: `FLUTTERWAVE_V4_*` (live) and `FLUTTERWAVE_V4_TEST_*` (sandbox). Set `FLUTTERWAVE_ENV=sandbox` and the functions use the test set; `live` never reads it. The scratchpad harness that exercises every flow (card, PIN/OTP, mobile money, virtual accounts, saved cards, payouts, settlements, webhook signatures) runs the real `_shared` modules under Node against the sandbox.

## Deploy

```powershell
.\scripts\deploy.ps1 -ProjectRef synnepvvxpluoydkmphb
```

It reads secrets from `.env` (prompting for anything missing), applies migration `20261212000000_inapp_payments_and_cms_blog_bridge.sql`, and deploys `pay` plus the updated callbacks and IPNs.

## Vendor payouts (Flutterwave V4)

`run-payouts` (daily cron) → `claim_payout_for_transfer()` → `POST /direct-transfers` → `record_transfer_result()`; the terminal state comes from the `transfer.disburse` webhook (delivered to `flutterwave-callback`, the account's single webhook URL), re-verified with `GET /transfers/:id` before `apply_transfer_webhook()` marks the payout paid or releases the earnings. Code: `_shared/fw-transfers.ts`.

| Account | Rail |
| --- | --- |
| Mobile money in GH, UG, TZ, RW, CM, CI, SN | automatic (`type: mobile_money`, msisdn with calling code; XAF/XOF send `country`) |
| Local bank in NGN, GHS, KES, UGX, TZS, RWF, ZAR, XAF, XOF, ZMW, EGP | automatic (`type: bank`, account number + bank code) |
| PayPal, crypto, USD/EUR/GBP wires, NG wallets (OPay, PalmPay), Kenyan mobile money (V4 sandbox rejects every KE network code), unknown networks | **manual**: never claimed, stays `requested` in the admin queue |

Outcome rules: 2xx → pending until the webhook arrives. `REFERENCE_ALREADY_EXISTS`, 5xx or no response → pending (the transfer may exist, so it is never rolled back blind; `flag_stale_transfers` flags it after 12 h). Other 4xx → failed now, and the vendor's earnings go back to `available`. The payout's `idempotency_key` is sent as both `reference` and `X-Idempotency-Key`.

Before enabling `payout_auto_dispatch` in production, run one small sandbox transfer per rail you use (`FLUTTERWAVE_ENV=sandbox`). Check the mobile-money network codes in `NETWORKS` against your account, since Flutterwave's V4 reference pages were not reachable when this was written. The float check calls `GET /wallets/balances` and is skipped (`float_checked: false`) if that endpoint answers differently.

## No V3

Every Flutterwave call uses V4 (`f4bexperience.flutterwave.com` / `developersandbox-api.flutterwave.com`, OAuth client credentials). `FLW_SECRET_KEY` and `FLW_SECRET_HASH` are no longer read, and `deploy.ps1` unsets them.
