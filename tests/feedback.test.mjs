import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { VERSION, REPO_URL } from '../core/engine/drink.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const ISSUES = `${REPO_URL}/issues`;
const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-feedback-'));
const run = (args, { home } = {}) =>
  spawnSync(process.execPath, [ENGINE, ...args], {
    env: { ...process.env, DRUNK_LLM_HOME: home },
    encoding: 'utf8',
  });

test('engine VERSION matches package.json (drift guard)', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(VERSION, pkg.version);
});

test('status prints the version and the issues link', () => {
  const home = tmpHome();
  const r = run(['status'], { home });
  assert.equal(r.status, 0);
  assert.match(r.stdout, new RegExp(`drunk-llm v${VERSION.replaceAll('.', '\\.')}`));
  assert.ok(r.stdout.includes(ISSUES));
});

test('status --json carries the version for bug reports', () => {
  const home = tmpHome();
  const parsed = JSON.parse(run(['status', '--json'], { home }).stdout);
  assert.equal(parsed.version, VERSION);
});

test('help exits 0 and points to repo and issues', () => {
  const home = tmpHome();
  for (const alias of ['help', '--help', '-h']) {
    const r = run([alias], { home });
    assert.equal(r.status, 0, alias);
    assert.ok(r.stdout.includes(`drunk-llm v${VERSION}`), alias);
    assert.ok(r.stdout.includes('usage:'), alias);
    assert.ok(r.stdout.includes(REPO_URL), alias);
    assert.ok(r.stdout.includes(ISSUES), alias);
  }
});

test('unknown command exits 2 and points to help', () => {
  const home = tmpHome();
  const r = run(['frobnicate'], { home });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage:/);
  assert.match(r.stderr, /drink\.mjs help/);
});
