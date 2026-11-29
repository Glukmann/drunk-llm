import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-cli-'));
const run = (args, { home, input } = {}) =>
  spawnSync(process.execPath, [ENGINE, ...args], {
    env: { ...process.env, DRUNK_LLM_HOME: home },
    input,
    encoding: 'utf8',
  });
const setBac = (home, bac) => {
  const now = Date.now();
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    bac, updated_at: now, last_shot_at: now,
    peak: { bac, at: now }, shots: [{ at: now, delta: bac }], sobered_at: null,
  }));
};
const gate = (home, payload) =>
  run(['hook', 'gate'], { home, input: typeof payload === 'string' ? payload : JSON.stringify(payload) });

test('shot then status --json reports euphoria', () => {
  const home = tmpHome();
  assert.equal(run(['shot'], { home }).status, 0);
  const parsed = JSON.parse(run(['status', '--json'], { home }).stdout);
  assert.equal(parsed.stage, 'euphoria');
  assert.ok(Math.abs(parsed.bac - 0.3) < 1e-9);
});

test('sober resets to stage sober', () => {
  const home = tmpHome();
  run(['shot'], { home });
  run(['sober'], { home });
  assert.equal(JSON.parse(run(['status', '--json'], { home }).stdout).stage, 'sober');
});

test('simulate prints the block without touching state', () => {
  const home = tmpHome();
  setBac(home, 0.3);
  const before = readFileSync(join(home, 'state.json'), 'utf8');
  const sim = run(['simulate', '2.0'], { home });
  assert.match(sim.stdout, /stage: confusion/);
  assert.equal(readFileSync(join(home, 'state.json'), 'utf8'), before);
});

test('hook inject exits 0 and prints nothing when sober', () => {
  const home = tmpHome();
  const r = run(['hook', 'inject'], { home, input: '{}' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '');
});

test('hook inject prints the block when drunk', () => {
  const home = tmpHome();
  setBac(home, 0.6);
  const out = run(['hook', 'inject'], { home, input: '{}' }).stdout;
  assert.match(out, /^\[DRUNK: /);
  assert.match(out, /stage: euphoria/);
  assert.ok(out.includes(ENGINE));
});

test('hook inject with malformed stdin exits 0', () => {
  const home = tmpHome();
  assert.equal(run(['hook', 'inject'], { home, input: '{{{' }).status, 0);
});

test('gate: sober allows Bash silently', () => {
  const home = tmpHome();
  const r = gate(home, { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('gate: confusion warns on stdout but allows', () => {
  const home = tmpHome();
  setBac(home, 2.0);
  const r = gate(home, { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(r.status, 0);
  assert.ok(r.stdout.length > 0);
});

test('gate: stupor blocks Bash but whitelists the bottle', () => {
  const home = tmpHome();
  setBac(home, 3.0);
  const blocked = gate(home, { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(blocked.status, 2);
  assert.ok(blocked.stderr.length > 0);
  const bottle = gate(home, { tool_name: 'Bash', tool_input: { command: 'node /x/core/engine/drink.mjs shot' } });
  assert.equal(bottle.status, 0);
});

test('gate: coma and overdose block everything, even the bottle', () => {
  const home = tmpHome();
  setBac(home, 4.0);
  assert.equal(gate(home, { tool_name: 'Read', tool_input: {} }).status, 2);
  setBac(home, 6.0);
  assert.equal(gate(home, { tool_name: 'Bash', tool_input: { command: 'node /x/drink.mjs shot' } }).status, 2);
});

test('gate: malformed stdin exits 0 (fail open)', () => {
  const home = tmpHome();
  setBac(home, 4.0);
  assert.equal(gate(home, 'not json').status, 0);
});
