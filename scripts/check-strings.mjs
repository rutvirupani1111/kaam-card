// Fails when a string is missing a language, when visible words sit in screen code instead of the strings
// files, when a banned word or mark is used, or when a file phones cache changed without a new ?v= number.
// Run: node scripts/check-strings.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { checkAssetVersions, committedRecord } from './asset-versions.mjs';

const root = new URL('../public/js/', import.meta.url);
const ctx = { window: {} };
vm.createContext(ctx);
for (const f of ['strings/public.js', 'strings/app.js']) vm.runInContext(readFileSync(new URL(f, root), 'utf8'), ctx);
const P = ctx.window.KC_PUBLIC, A = ctx.window.KC_APP;
const problems = [];
const all = { ...P, ...A };
for (const k of Object.keys(P)) if (k in A) problems.push(`key in both files: ${k}`);
const BANNED = [/\bverified\b/i, /\bofficial\b/i, /\bcertified\b/i, /\bguarantee/i, /accepted by banks/i, /\bproof\b/i,
  /सत्यापित/, /प्रमाणित/, /सबूत/, /गारंटी/, /आधिकारिक/, /ચકાસાયેલ/, /પ્રમાણિત/, /પુરાવો/, /ગેરંટી/, /સત્તાવાર/, /पुरावा/, /अधिकृत/];
for (const [k, v] of Object.entries(all)) {
  if (!Array.isArray(v) || v.length !== 4) { problems.push(`${k}: needs 4 languages`); continue; }
  v.forEach((s, i) => {
    const lang = ['en', 'hi', 'gu', 'mr'][i];
    if (typeof s !== 'string' || !s.trim()) problems.push(`${k} [${lang}]: empty`);
    if (/\u2014|\u2013/.test(s)) problems.push(`${k} [${lang}]: dash`);
    if (/!/.test(s)) problems.push(`${k} [${lang}]: exclamation mark`);
    if (/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(s)) problems.push(`${k} [${lang}]: emoji`);
    for (const b of BANNED) if (b.test(s)) problems.push(`${k} [${lang}]: banned word ${b}`);
    const want = (v[0].match(/\{\w+\}/g) || []).sort().join();
    const got = (s.match(/\{\w+\}/g) || []).sort().join();
    if (want !== got) problems.push(`${k} [${lang}]: placeholders ${got} differ from English ${want}`);
    if (i > 0 && s === v[0] && /[a-z]{3}/.test(s) && !/^(UPI|\{|[A-Z0-9]+$)/.test(s) && !/^\{name\}, \{day\}, \{value\}$/.test(s)) problems.push(`${k} [${lang}]: still English`);
  });
}

// Visible words in screen code: sentences in English, or Indian scripts, outside the strings files.
const ALLOWED_INDIC = new Set(['हिंदी', 'ગુજરાતી', 'मराठी', 'हि', 'ગુ', 'म']);
for (const f of ['app.js', 'public.js', 'ui.js', 'cardview.js', 'sync.js', 'db.js']) {
  const src = readFileSync(new URL(f, root), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const lits = src.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g) || [];
  for (const lit of lits) {
    const s = lit.slice(1, -1);
    if (/[\u0900-\u0DFF]/.test(s) && !ALLOWED_INDIC.has(s)) problems.push(`${f}: Indian-script text outside strings: ${lit}`);
    if (/^[A-Z][a-z]+(\s+[a-z]+){1,}[.?]?$/.test(s)) problems.push(`${f}: English words outside strings: ${lit}`);
  }
  // Every literal key passed to t() exists.
  for (const m of src.matchAll(/\bt\(\s*'([a-z0-9_]+)'/g)) {
    const k = m[1];
    if (k.endsWith('_')) { if (!Object.keys(all).some((x) => x.startsWith(k))) problems.push(`${f}: no keys start with ${k}`); continue; }
    if (!(k in all) && !(k + '_one' in all)) problems.push(`${f}: unknown string key ${k}`);
  }
}

// Asset versions: every ?v= in the pages and the service worker's list must match, or phones keep old files.
{
  const sw = readFileSync(new URL('../sw.js', root), 'utf8');
  const v = (sw.match(/const V = '\?v=(\d+)'/) || [])[1];
  const iconV = (sw.match(/icons\.svg\?v=(\d+)/) || [])[1];
  if (!sw.includes(`const VERSION = 'kaam-card-v${v}'`)) problems.push('sw.js: VERSION and V differ');
  for (const page of ['app.html', 'index.html', 'c.html', 'r.html', 'card.html', '404.html']) {
    const html = readFileSync(new URL('../' + page, root), 'utf8');
    for (const m of html.matchAll(/\?v=(\d+)/g)) if (m[1] !== v) problems.push(`${page}: ?v=${m[1]} but sw.js has ?v=${v}`);
  }
  const ui = readFileSync(new URL('ui.js', root), 'utf8');
  if (!ui.includes(`icons.svg?v=${iconV}#`)) problems.push('ui.js: icons.svg version differs from sw.js');
  // A cached file that changed since the last commit needs a higher number than that commit had
  // (scripts/asset-versions.mjs). The record is only rewritten when everything above passed too.
  const record = fileURLToPath(new URL('asset-versions.json', import.meta.url));
  problems.push(...checkAssetVersions(fileURLToPath(new URL('../', root)), record, { baseline: committedRecord(record), write: !problems.length }));
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n${problems.length} problem(s).`);
  process.exit(1);
}
console.log(`Strings check passed: ${Object.keys(all).length} keys, 4 languages each.`);
