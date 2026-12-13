/**
 * NOWPayments IPN (ad-wallet top-ups). Same handler as nowpayments-ipn: the
 * payment_attempts ledger knows whether a reference is an order or a top-up,
 * and settle() never lets one fulfil the other.
 */
import { handleNowpaymentsIpn } from '../_shared/np-ipn.ts';

Deno.serve(handleNowpaymentsIpn);
