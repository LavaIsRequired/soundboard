const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root } = require('./helpers.js');

const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const files = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(path.join(root, f)).isFile());

test('every script parses', () => {
  for (const f of ['src', 'electron', 'scripts'].flatMap(files).filter((x) => /\.[cm]?js$/.test(x))) {
    const run = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
    assert.equal(run.status, 0, `${f}\n${run.stderr}`);
  }
});

test('the version is the same everywhere', () => {
  const { version } = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  assert.match(read('CHANGELOG.md'), new RegExp(`^## \\[${version.replaceAll('.', '\\.')}\\]`, 'm'));
});

test('the interface loads nothing from the web', () => {
  for (const f of files('src')) assert.doesNotMatch(read(f), /(?:src|href|url\(|import\(?)\s*=?\s*["'(]?https?:/, f);
});

test('no private key is in the project', () => {
  for (const f of ['src', 'electron', 'scripts', 'build', '.github'].flatMap(files)) assert.doesNotMatch(read(f), /-----BEGIN [A-Z ]*PRIVATE KEY/, f);
});
