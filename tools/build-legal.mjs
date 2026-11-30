#!/usr/bin/env node
// docs/PRIVACY(.ko).md + docs/terms(.ko).md → public/privacy/index.html, public/terms/index.html
// (bilingual, auto language + toggle). Tiny Markdown subset: #/##, paragraphs, lists, tables,
// **bold**, _italic_, `code`, links/autolinks. No dependencies. Runs before every `npm run build`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/(^|[\s(])_([^_]+)_(?=[\s).,]|$)/g, '$1<em>$2</em>')
  .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2">$1</a>')
  .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2">$2</a>');

export function md(src) {
  const lines = src.replace(/\r/g, '').split('\n');
  const out = [];
  let list = null, para = [];
  const flush = () => {
    if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
    if (list) { out.push(`</${list}>`); list = null; }
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { flush(); continue; }
    let m;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(l))) { flush(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
    if (/^\|/.test(l)) {
      flush();
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(rows[0]);
      const body = rows.slice(2).map(cells);
      out.push(`<table><thead><tr>${head.map((h) => `<th>${inline(h)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if ((m = /^\s*[-*]\s+(.*)$/.exec(l)) || (m = /^\s*\d+\.\s+(.*)$/.exec(l))) {
      if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; }
      const kind = /^\s*\d+\./.test(l) ? 'ol' : 'ul';
      if (list !== kind) { if (list) out.push(`</${list}>`); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline(m[1])}</li>`);
      continue;
    }
    if (list) { out.push(`</${list}>`); list = null; }
    para.push(l.trim());
  }
  flush();
  return out.join('\n');
}

function page(title, en, ko) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>${title}</title>
<style>
:root{--bg:#070b1e;--ink:#eaf4ff;--dim:#a9b9e3;--line:rgba(120,170,255,.25);--cyan:#40ecff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans KR",sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 64px}
nav{display:flex;gap:8px;justify-content:flex-end;position:sticky;top:0;padding:10px 0;background:var(--bg)}
button{font:inherit;color:var(--ink);background:rgba(30,44,100,.55);border:1px solid var(--line);border-radius:10px;min-height:44px;padding:0 14px;cursor:pointer}
button[aria-pressed=true]{border-color:var(--cyan);background:rgba(64,236,255,.18)}
h1{font-size:26px;line-height:1.25}h2{font-size:19px;margin-top:28px}a{color:var(--cyan)}
table{border-collapse:collapse;width:100%;font-size:14px;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:8px;text-align:left;vertical-align:top}
code{background:rgba(255,255,255,.08);padding:1px 5px;border-radius:5px}em{color:var(--dim)}
[hidden]{display:none!important}
</style></head><body><main>
<nav><button data-l="en">English</button><button data-l="ko">한국어</button></nav>
<article data-lang="en">${md(en)}</article>
<article data-lang="ko" lang="ko">${md(ko)}</article>
</main><script>
(function(){var q=new URLSearchParams(location.search).get('lang');var l=q||((navigator.language||'en').toLowerCase().indexOf('ko')===0?'ko':'en');
function set(x){document.querySelectorAll('article').forEach(function(a){a.hidden=a.dataset.lang!==x});document.querySelectorAll('nav button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.l===x))});document.documentElement.lang=x}
document.querySelectorAll('nav button').forEach(function(b){b.onclick=function(){set(b.dataset.l)}});set(l)})();
</script></body></html>`;
}

for (const [slug, title, en, ko] of [
  ['privacy', 'PRISM RUSH — Privacy Policy / 개인정보 처리방침', 'docs/PRIVACY.md', 'docs/PRIVACY.ko.md'],
  ['terms', 'PRISM RUSH — Terms of Use / 이용약관', 'docs/terms.md', 'docs/terms.ko.md'],
]) {
  const dir = join(root, 'public', slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), page(title, readFileSync(join(root, en), 'utf8'), readFileSync(join(root, ko), 'utf8')));
  console.log(`wrote public/${slug}/index.html`);
}
