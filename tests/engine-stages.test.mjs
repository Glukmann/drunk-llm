import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadConfig, loadStages, toleranceMultiplier, resolveStage, computeFlags,
} from '../core/engine/drink.mjs';

const HOUR = 3_600_000;
const T0 = 1_800_000_000_000;
const tmpConfig = () => loadConfig(mkdtempSync(join(tmpdir(), 'drunk-')));
const stages = loadStages();

test('bac on overlapping boundary resolves to highest matching stage', () => {
  assert.equal(resolveStage(1.0, stages, 1).id, 'excitement');
});

test('bac below all ranges resolves to sober', () => {
  assert.equal(resolveStage(0.05, stages, 1).id, 'sober');
  assert.equal(resolveStage(0, stages, 1).id, 'sober');
});

test('bac above table resolves to overdose', () => {
  assert.equal(resolveStage(6.0, stages, 1).id, 'overdose');
});

test('tolerance multiplier shifts stage thresholds', () => {
  // mult 1.5: euphoria min becomes 0.45, so 0.4 stays subclinical
  assert.equal(resolveStage(0.4, stages, 1.5).id, 'subclinical');
  assert.equal(resolveStage(0.5, stages, 1.5).id, 'euphoria');
});

test('toleranceMultiplier: 25 shots in window hit the cap', () => {
  const cfg = tmpConfig();
  const shots = Array.from({ length: 25 }, (_, i) => ({ at: T0 - (2 + i * 0.2) * 24 * HOUR, delta: 0.3 }));
  assert.equal(toleranceMultiplier(shots, cfg, T0), 2.0);
});

test('toleranceMultiplier ignores fresh shots younger than min_age_hours', () => {
  const cfg = tmpConfig();
  assert.equal(toleranceMultiplier([{ at: T0 - HOUR, delta: 0.3 }], cfg, T0), 1);
  assert.equal(toleranceMultiplier([{ at: T0 - 25 * HOUR, delta: 0.3 }], cfg, T0), 1.05);
});

test('toleranceMultiplier: no shots -> 1, disabled -> 1', () => {
  const cfg = tmpConfig();
  assert.equal(toleranceMultiplier([], cfg, T0), 1);
  const disabled = { ...cfg, tolerance: { ...cfg.tolerance, enabled: false } };
  const shots = Array.from({ length: 25 }, () => ({ at: T0, delta: 0.3 }));
  assert.equal(toleranceMultiplier(shots, disabled, T0), 1);
});

test('toleranceMultiplier ignores shots older than the window', () => {
  const cfg = tmpConfig();
  const old = [{ at: T0 - 8 * 24 * HOUR, delta: 0.3 }];
  assert.equal(toleranceMultiplier(old, cfg, T0), 1);
});

const hangoverState = (peakBac, peakAt, now) => ({
  bac: 0.1, updated_at: now, last_shot_at: peakAt,
  peak: { bac: peakBac, at: peakAt }, shots: [], sobered_at: null,
});

test('hangxiety fires after a real bender, hours later, when nearly sober', () => {
  const cfg = tmpConfig();
  const now = T0 + 9 * HOUR;
  assert.equal(computeFlags(hangoverState(1.5, T0, now), cfg, now).hangxiety, true);
});

test('hangxiety does not fire on a small peak or too soon', () => {
  const cfg = tmpConfig();
  const now = T0 + 9 * HOUR;
  assert.equal(computeFlags(hangoverState(0.9, T0, now), cfg, now).hangxiety, false);
  const soon = T0 + 2 * HOUR;
  assert.equal(computeFlags(hangoverState(1.5, T0, soon), cfg, soon).hangxiety, false);
});

test('computeFlags carries branch and tolerance_mult', () => {
  const cfg = tmpConfig();
  const s = { ...hangoverState(1.5, T0, T0), last_shot_at: T0, shots: [{ at: T0 - 25 * HOUR, delta: 0.3 }] };
  const flags = computeFlags(s, cfg, T0 + 10 * 60_000);
  assert.equal(flags.branch, 'rising');
  assert.equal(flags.tolerance_mult, 1.05);
});

test('hangxiety expires after max_age_hours', () => {
  const cfg = tmpConfig();
  const now = T0 + 30 * 24 * HOUR;
  assert.equal(computeFlags(hangoverState(1.5, T0, now), cfg, now).hangxiety, false);
});
