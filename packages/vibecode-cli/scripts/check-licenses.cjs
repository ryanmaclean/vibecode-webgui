#!/usr/bin/env node
'use strict';
// Fails if the production dependency tree of this package contains a licence
// that is not on the allowlist. Run after `npm ci`:  npm run check:licenses
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Python-2.0',
  'CC0-1.0',
]);

// Packages accepted individually. Keep this list short and explain each entry.
const EXCEPTIONS = {
  // Not on the allowlist; each needs an explicit licence decision.
  // LGPL-3.0, TOML parser used by fly-status.
  '@ltd/j-toml': 'LGPL-3.0',
  // Unlicense, transitive deps of dockerode.
  'stream-buffers': 'Unlicense',
  tweetnacl: 'Unlicense',
};

const root = path.resolve(__dirname, '..');
const out = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable', '--long'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});

const pkgDirs = [...new Set(out.split('\n').map((l) => l.split(':')[0]).filter(Boolean))].filter(
  (d) => d !== root,
);

const licenceOf = (pkg) => {
  const l = pkg.license ?? pkg.licenses;
  if (Array.isArray(l)) return l.map((x) => x.type ?? x).join(' OR ');
  return typeof l === 'object' && l ? l.type : l;
};

// An SPDX expression passes if every AND-term has at least one allowed OR-option.
const expressionAllowed = (expr) =>
  expr
    .replace(/[()]/g, ' ')
    .split(/\s+AND\s+/)
    .every((term) => term.split(/\s+OR\s+/).some((id) => ALLOWED.has(id.trim())));

const rows = [];
const bad = [];
for (const dir of pkgDirs) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lic = licenceOf(pkg) || 'UNKNOWN';
  const ok = expressionAllowed(lic) || EXCEPTIONS[pkg.name] === lic;
  rows.push({ name: pkg.name, version: pkg.version, license: lic, ok });
  if (!ok) bad.push(`${pkg.name}@${pkg.version}: ${lic}`);
}

const counts = {};
for (const r of rows) counts[r.license] = (counts[r.license] ?? 0) + 1;
console.log(`Production packages: ${rows.length}`);
for (const [l, n] of Object.entries(counts).sort()) console.log(`  ${l}: ${n}`);

if (bad.length) {
  console.error('\nNon-allowlisted licences in the production tree:');
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log('OK: all production licences are allowlisted.');
