/**
 * Flutterwave V4 callback for orders and ad-wallet top-ups.
 * Logic lives in _shared/fw-callback.ts (signature-checked webhook + verified browser return).
 */
import { handleFlutterwaveCallback } from '../_shared/fw-callback.ts';

Deno.serve(handleFlutterwaveCallback);
