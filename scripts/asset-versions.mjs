// Phones keep the app's files in the service worker cache, and browsers keep them in their own cache, under
// the ?v= number. A file that changes while its number stays the same never reaches those phones.
// asset-versions.json records a fingerprint of every file in public/css, public/js and public/img, and of
// public/manifest.webmanifest, with the numbers they go out under. The check compares today's files with
// the record as last committed: any file that changed needs a higher number than that record has. When
// every change is covered, the record is brought up to date, so commit it with the change.
// Run by scripts/check-strings.mjs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const TEXT = /\.(css|js|svg|webmanifest|json|html|txt)$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// Text files are fingerprinted with LF line ends, so a Windows checkout and a Linux one agree.
function fingerprint(file) {
  let buf = readFileSync(file);
  if (TEXT.test(file)) buf = Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
  return createHash('sha256').update(buf).digest('hex').slice(0, 20);
}

// icons.svg has its own number (sw.js and ui.js); everything else goes with the main ?v=.
function versionKey(path) { return path === 'img/icons.svg' ? 'icons' : 'v'; }
const LABEL = { v: 'the ?v= in the pages and sw.js', icons: 'the icons.svg ?v= in sw.js and ui.js' };

export function currentAssets(publicDir) {
  const sw = readFileSync(join(publicDir, 'sw.js'), 'utf8');
  const v = Number((sw.match(/const V = '\?v=(\d+)'/) || [])[1]);
  const icons = Number((sw.match(/icons\.svg\?v=(\d+)/) || [])[1]);
  const files = {};
  const list = ['css', 'js', 'img'].flatMap((d) => (existsSync(join(publicDir, d)) ? walk(join(publicDir, d)) : []));
  if (existsSync(join(publicDir, 'manifest.webmanifest'))) list.push(join(publicDir, 'manifest.webmanifest'));
  for (const f of list) files[relative(publicDir, f).split(sep).join('/')] = fingerprint(f);
  return { v, icons, files };
}

// The record as it is in the last commit, or undefined when there is no git or no committed record.
export function committedRecord(recordFile) {
  try {
    const dir = dirname(recordFile);
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const rel = relative(top, recordFile).split(sep).join('/');
    return JSON.parse(execFileSync('git', ['show', 'HEAD:' + rel], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch {
    return undefined;
  }
}

function sameRecord(a, b) {
  if (!a || !b || a.v !== b.v || a.icons !== b.icons) return false;
  const ka = Object.keys(a.files || {}), kb = Object.keys(b.files || {});
  return ka.length === kb.length && ka.every((k) => a.files[k] === b.files[k]);
}

// Returns a list of problems. baseline is the record to compare with (the committed one); without it the
// record on disk is used. With nothing wrong and write on, the record on disk is brought up to date.
export function checkAssetVersions(publicDir, recordFile, { baseline, write = true } = {}) {
  const now = currentAssets(publicDir);
  if (!Number.isInteger(now.v) || !Number.isInteger(now.icons)) return ['sw.js: cannot read V or the icons.svg version'];
  const onDisk = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null;
  const base = baseline || onDisk;
  const problems = [];
  if (base) {
    for (const k of ['v', 'icons']) {
      if (now[k] < base[k]) problems.push(`${LABEL[k]} went down from ${base[k]} to ${now[k]}`);
    }
    const names = [...new Set([...Object.keys(base.files || {}), ...Object.keys(now.files)])].sort();
    for (const f of names) {
      const was = (base.files || {})[f], is = now.files[f];
      if (was === is) continue;
      const k = versionKey(f);
      const what = !is ? 'was removed' : !was ? 'is new' : 'changed';
      if (now[k] <= base[k]) problems.push(`public/${f} ${what}, but ${LABEL[k]} is still ${now[k]}. Raise it to ${base[k] + 1} so phones get the new file.`);
    }
  }
  if (!problems.length && write && !sameRecord(onDisk, now)) {
    const out = { about: 'Kept by scripts/check-strings.mjs. Fingerprints of the files phones cache and the version numbers they go out under. Commit it with the change.', ...now };
    writeFileSync(recordFile, JSON.stringify(out, null, 2) + '\n');
  }
  return problems;
}
