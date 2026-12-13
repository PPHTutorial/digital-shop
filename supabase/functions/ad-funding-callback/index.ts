/**
 * Legacy ad-funding callback URL — kept so older links and webhook settings keep working.
 * Logic lives in _shared/fw-callback.ts (signature-checked webhook + verified browser return).
 */
import { handleFlutterwaveCallback } from '../_shared/fw-callback.ts';

Deno.serve(handleFlutterwaveCallback);
