/**
 * NOWPayments IPN (orders). Logic: _shared/np-ipn.ts — signature-checked,
 * re-verified with NOWPayments, amount-checked, idempotent.
 */
import { handleNowpaymentsIpn } from '../_shared/np-ipn.ts';

Deno.serve(handleNowpaymentsIpn);
