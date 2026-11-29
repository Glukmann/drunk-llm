import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  defaultHome, loadConfig, loadState, saveState,
  recordShot, computeBac, soberState,
} from '../core/engine/drink.mjs';

const HOUR = 3_600_000;
const T0 = 1_800_000_000_000;

const fresh = () => ({ bac: 0, updated_at: null, last_shot_at: null, peak: null, shots: [], sobered_at: null });
const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-'));

test('missing state file yields fresh sober state', () => {
  const s = loadState(tmpHome());
  assert.equal(s.bac, 0);
  assert.equal(s.updated_at, null);
  assert.deepEqual(s.shots, []);
});

test('corrupt state file yields fresh sober state', () => {
  const home = tmpHome();
  writeFileSync(join(home, 'state.json'), 'not json{{{');
  assert.equal(loadState(home).bac, 0);
});

test('default shot gives 0.3 promille', () => {
  const config = loadConfig(tmpHome());
  const s = recordShot(fresh(), config, {}, T0);
  assert.ok(Math.abs(computeBac(s, config, T0).bac - 0.3) < 1e-9);
});

test('shot history prunes beyond the tolerance window', () => {
  const config = loadConfig(tmpHome());
  const eightDays = 8 * 24 * HOUR;
  let s = recordShot(fresh(), config, {}, T0);
  s = recordShot(s, config, {}, T0 + eightDays);
  assert.equal(s.shots.length, 1, 'the stale shot fell out of the log');
  assert.equal(s.shots[0].at, T0 + eightDays);
  const wide = { ...config, tolerance: { ...config.tolerance, window_days: 30 } };
  let w = recordShot(fresh(), wide, {}, T0);
  w = recordShot(w, wide, {}, T0 + eightDays);
  assert.equal(w.shots.length, 2, 'a wider window keeps both');
});

test('bac decays with metabolism and floors at 0', () => {
  const config = loadConfig(tmpHome());
  const s = recordShot(fresh(), config, {}, T0);
  assert.ok(Math.abs(computeBac(s, config, T0 + 2 * HOUR).bac - 0.06) < 1e-9);
  assert.equal(computeBac(s, config, T0 + 10 * HOUR).bac, 0);
});

test('custom 60ml/40% shot scales to 0.45', () => {
  const config = loadConfig(tmpHome());
  const s = recordShot(fresh(), config, { ml: 60, abv: 40 }, T0);
  assert.ok(Math.abs(computeBac(s, config, T0).bac - 0.45) < 1e-9);
});

test('clock skew: now before updated_at does not change bac', () => {
  const config = loadConfig(tmpHome());
  const s = recordShot(fresh(), config, {}, T0);
  assert.ok(Math.abs(computeBac(s, config, T0 - HOUR).bac - 0.3) < 1e-9);
});

test('branch is rising within absorption window, falling after', () => {
  const config = loadConfig(tmpHome());
  const s = recordShot(fresh(), config, {}, T0);
  assert.equal(computeBac(s, config, T0 + 30 * 60_000).branch, 'rising');
  assert.equal(computeBac(s, config, T0 + 60 * 60_000).branch, 'falling');
  assert.equal(computeBac(fresh(), config, T0).branch, 'falling');
});

test('soberState zeroes bac but keeps shots', () => {
  const config = loadConfig(tmpHome());
  let s = recordShot(fresh(), config, {}, T0);
  s = soberState(s, T0 + HOUR);
  assert.equal(s.bac, 0);
  assert.equal(s.sobered_at, T0 + HOUR);
  assert.equal(s.shots.length, 1);
});

test('peak tracks the maximum', () => {
  const config = loadConfig(tmpHome());
  let s = recordShot(fresh(), config, {}, T0);
  assert.deepEqual(s.peak, { bac: 0.3, at: T0 });
  s = recordShot(s, config, {}, T0 + 10 * HOUR);
  assert.deepEqual(s.peak, { bac: 0.3, at: T0 });
  s = recordShot(s, config, {}, T0 + 10 * HOUR);
  assert.deepEqual(s.peak, { bac: 0.6, at: T0 + 10 * HOUR });
});

test('state round-trips through save/load', () => {
  const home = tmpHome();
  const config = loadConfig(home);
  const s = recordShot(fresh(), config, {}, T0);
  saveState(home, s);
  assert.deepEqual(loadState(home), s);
});

test('defaultHome honors DRUNK_LLM_HOME', () => {
  const prev = process.env.DRUNK_LLM_HOME;
  process.env.DRUNK_LLM_HOME = '/tmp/drunk-test-home';
  try {
    assert.equal(defaultHome(), '/tmp/drunk-test-home');
  } finally {
    if (prev === undefined) delete process.env.DRUNK_LLM_HOME;
    else process.env.DRUNK_LLM_HOME = prev;
  }
});
