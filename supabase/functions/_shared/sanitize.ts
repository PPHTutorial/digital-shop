/**
 * Conservative HTML sanitizer for generated/imported article bodies.
 *
 * Article HTML is injected verbatim by the prerenderer and the blog page, so
 * anything a model (or a prompt-injected news headline) emits must be reduced
 * to inert formatting. Allow-list of tags; every attribute dropped except
 * href/src/alt/title on the tags that need them; only http(s)/mailto/relative
 * URLs survive.
 */
const ALLOWED = new Set(['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'a', 'blockquote', 'code', 'pre', 'br', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'figure', 'figcaption']);
const KEEP_ATTR: Record<string, string[]> = { a: ['href', 'title'], img: ['src', 'alt', 'title'] };

const safeUrl = (u: string) => /^(https?:|mailto:|\/|#|\.\/)/i.test(u.trim()) && !/^\s*(javascript|data|vbscript):/i.test(u);
const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function sanitizeHtml(input: string): string {
  let html = String(input || '');
  // Drop dangerous elements together with their content.
  html = html.replace(/<(script|style|iframe|object|embed|form|svg|math|template|noscript|link|meta|base)[\s\S]*?(<\/\1\s*>|$)/gi, '');
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<\/?([a-z0-9]+)([^>]*)>/gi, (tag, name: string, attrs: string) => {
    const n = name.toLowerCase();
    if (!ALLOWED.has(n)) return '';
    if (tag.startsWith('</')) return `</${n}>`;
    const keep = KEEP_ATTR[n] || [];
    const out: string[] = [];
    for (const m of attrs.matchAll(/([a-z-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const key = m[1].toLowerCase();
      const val = m[3] ?? m[4] ?? m[5] ?? '';
      if (!keep.includes(key)) continue;
      if ((key === 'href' || key === 'src') && !safeUrl(val)) continue;
      out.push(`${key}="${escAttr(val)}"`);
    }
    if (n === 'a') out.push('rel="noopener nofollow"');
    if (n === 'img') out.push('loading="lazy"');
    return `<${n}${out.length ? ' ' + out.join(' ') : ''}>`;
  });
  return html.trim();
}

export const stripTags = (s: string) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
