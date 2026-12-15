// Stronghold declaration adapter for the workspace's feature / improvement / fix rule.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function parse(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-optimize(\d+))?(?:-fix(\d+))?(?:-([a-z][a-z0-9]*(?:-[a-z0-9]+)*))?$/.exec(text);
  if (!m || /^(optimize|fix)(-|$)/.test(m[6])) throw new Error(`Invalid version: ${text}`);
  return m;
}

export function nextVersion(text, kind, ltsc = false) {
  const [, major, minor, patch, opt, fix] = parse(text);
  let v = `${major}.${minor}.`;
  if (kind === 'feature') v += Number(patch) + 1;
  else if (kind === 'improvement') v += `${patch}-optimize${Number(opt || 0) + 1}`;
  else if (kind === 'fix') v += `${patch}${opt ? `-optimize${opt}` : ''}-fix${Number(fix || 0) + 1}`;
  else throw new Error('Expected feature, improvement or fix');
  return v + (ltsc ? '-ltsc' : '');
}

// Check every declaration before writing any. Never rewrite old release notes or plugin ranges.
export function declarations() {
  const files = new Map();
  let version;
  for (const [file, pattern, badge] of [
    ['shared/constants.js', /(?<=export const APP_VERSION = ')[^']+/g],
    ['package.json', /(?<=^  "version": ")[^"]+/gm],
    ['package-lock.json', /(?<=^  "version": ")[^"]+/gm],
    ['package-lock.json', /(?<=^    "": \{\r?\n      "name": "[^"]+",\r?\n      "version": ")[^"]+/gm],
    ['README.md', /(?<=badge\/version-)[\w.-]+(?=-2ea44f\))/g, true],
    ['README.md', /(?<=当前版本 )[\w.-]+(?=：)/g],
  ]) {
    const url = new URL('../' + file, import.meta.url);
    const entry = files.get(file) || { url, source: readFileSync(url, 'utf8'), edits: [] };
    const matches = entry.source.match(pattern);
    if (matches?.length !== 1) throw new Error(`${file}: expected one ${pattern}`);
    version ??= parse(matches[0])[0];
    if (matches[0] !== (badge ? version.replaceAll('-', '--') : version)) throw new Error(`${file}: version mismatch`);
    entry.edits.push({ pattern, badge });
    files.set(file, entry);
  }
  return { version, files };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [action = 'show', value, ...opts] = process.argv.slice(2);
  if (!['show', 'next', 'apply', 'set'].includes(action) || opts.some(o => !['--dry-run', '--ltsc'].includes(o))) {
    throw new Error('Expected show | next/apply <kind> [--ltsc] [--dry-run] | set <version> [--dry-run]');
  }
  const { version, files } = declarations();
  const next = action === 'show' ? version : action === 'set' ? parse(value)[0] : nextVersion(version, value, opts.includes('--ltsc'));
  console.log(action === 'show' ? version : `${version} → ${next}`);
  if (action === 'apply' || action === 'set') {
    for (const [name, { url, source, edits }] of files) {
      let out = source;
      for (const { pattern, badge } of edits) out = out.replace(pattern, badge ? next.replaceAll('-', '--') : next);
      console.log(name);
      if (!opts.includes('--dry-run')) writeFileSync(url, out);
    }
  }
}
