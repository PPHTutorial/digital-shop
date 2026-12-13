#!/usr/bin/env node
/**
 * Rewrites every hard-coded storefront origin to the canonical domain.
 *
 *   node tools/set-domain.mjs                       # → PROD_DOMAIN from .env (or digistorify.com)
 *   node tools/set-domain.mjs https://example.com   # → explicit target
 *   node tools/set-domain.mjs --dry                 # report only
 *
 * Old hosts are listed in LEGACY_HOSTS. Applied migrations are never touched
 * (editing them causes schema drift), nor node_modules / .git / scratchpad.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const LEGACY_HOSTS = ['digistore.codeinktechnologies.com', 'www.digistorify.com'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'scratchpad', '.claude', 'migrations', '.temp']);
const EXTS = new Set(['.html', '.js', '.mjs', '.ts', '.xml', '.txt', '.json', '.md', '.yml', '.yaml', '.ps1', '.webmanifest', '']);

function envDomain() {
  const p = join(ROOT, '.env');
  if (!existsSync(p)) return null;
  const m = readFileSync(p, 'utf8').match(/^PROD_DOMAIN\s*=\s*"?([^"\r\n]+)"?/m);
  return m ? m[1].trim() : null;
}

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const target = (args.find((a) => !a.startsWith('--')) || envDomain() || 'https://digistorify.com').replace(/\/$/, '');
const targetHost = new URL(target).host;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else if (EXTS.has(extname(name)) && s.size < 2_000_000) yield p;
  }
}

let files = 0, hits = 0;
for (const file of walk(ROOT)) {
  if (file.endsWith('set-domain.mjs')) continue;
  const src = readFileSync(file, 'utf8');
  let out = src;
  for (const host of LEGACY_HOSTS) {
    if (host === targetHost) continue;
    out = out.split(host).join(targetHost);
  }
  if (out !== src) {
    const n = LEGACY_HOSTS.reduce((t, h) => t + (src.split(h).length - 1), 0);
    files++; hits += n;
    console.log(`${dry ? '[dry] ' : ''}${relative(ROOT, file)}  (${n})`);
    if (!dry) writeFileSync(file, out);
  }
}
if (!dry) writeFileSync(join(ROOT, 'CNAME'), `${targetHost}\n`);
console.log(`\n${dry ? 'Would rewrite' : 'Rewrote'} ${hits} reference(s) in ${files} file(s) → ${targetHost}`);
