/**
 * Tailwind v3 build config: replaces the cdn.tailwindcss.com runtime.
 * Pages use the default theme (no inline tailwind.config existed), so the
 * output matches what the CDN generated. Regenerate with `npm run build:css`.
 * Classes built by string concatenation at runtime are not detected, so write
 * utility names out in full in JS templates.
 */
module.exports = {
  content: [
    './*.html',
    './blog/*.html',
    './product/*.html',
    './js/*.js',
    './tools/prerender.mjs',
    './supabase/functions/daily-content/index.ts',
  ],
  theme: { extend: {} },
  plugins: [],
};
