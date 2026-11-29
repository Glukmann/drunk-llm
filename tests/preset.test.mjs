import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const engine = await import(ENGINE);

const CONFIG = {
  shot_default_ml: 40,
  shot_default_abv: 40,
  shot_default_delta: 0.3,
  metabolism_per_hour: 0.12,
  sweet_spots: { ideation: 0.6, discussion: 0.6, coding: 0.3, precision: 0.1 },
};

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = (override) => {
  const home = mkdtempSync(join(tmpdir(), 'drunk-preset-'));
  if (override !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify(override));
  return home;
};
const bacOf = (home) => engine.computeBac(engine.loadState(home), engine.loadConfig(home), Date.now()).bac;

test('presetPlan holds inside the zone, pours from below, resets from above', () => {
  assert.deepEqual(engine.presetPlan(0.6, 0.58, CONFIG), { action: 'hold', shots: 0 });
  assert.deepEqual(engine.presetPlan(0.6, 0, CONFIG), { action: 'pour', shots: 2 });
  assert.deepEqual(engine.presetPlan(0.6, 0.2, CONFIG), { action: 'pour', shots: 1 });
  assert.deepEqual(engine.presetPlan(0.3, 1.5, CONFIG), { action: 'reset', shots: 1 });
  assert.deepEqual(engine.presetPlan(0.1, 0.9, CONFIG), { action: 'reset', shots: 0 }, 'precision: just the cold shower');
});

test('applyPreset lands within one shot step of the target from anywhere', () => {
  for (const from of [0, 0.3, 0.9, 1.7, 3.2]) {
    for (const target of [0.1, 0.3, 0.6]) {
      const state = { ...engine.freshState(), bac: from, updated_at: Date.now() };
      const plan = engine.presetPlan(target, from, CONFIG);
      const next = engine.applyPreset(state, CONFIG, plan, Date.now());
      const bac = engine.computeBac(next, CONFIG, Date.now()).bac;
      assert.ok(Math.abs(bac - target) <= 0.3 + 1e-9, `from ${from} to ${target}: got ${bac}`);
    }
  }
});

test('applyPreset keeps shot history for tolerance (cold shower stays honest)', () => {
  const now = Date.now();
  let state = engine.recordShot(engine.freshState(), CONFIG, {}, now - 48 * 3600_000);
  state = engine.applyPreset(state, CONFIG, { action: 'reset', shots: 2 }, now);
  assert.equal(state.shots.length, 3, 'old shot survives the cold shower');
  assert.equal(Number(state.bac.toFixed(2)), 0.6);
});

test('CLI preset pours to the target and prints the evidence line', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const out = run(['preset', 'ideation'], { env });
  assert.equal(out.status, 0);
  assert.match(out.stdout, /ideation preset: 0\.6‰ — \+40% idea fluency, \+54% originality/);
  assert.match(out.stdout, /poured 2 → BAC 0\.6‰ \| stage: euphoria/);
  assert.ok(Math.abs(bacOf(home) - 0.6) < 0.01);
});

test('CLI preset cold-showers down and holds when already in the zone', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['preset', 'ideation'], { env });
  const hold = run(['preset', 'discussion'], { env });
  assert.match(hold.stdout, /already in the zone/);

  const down = run(['preset', 'coding'], { env });
  assert.match(down.stdout, /cold shower, then poured 1 → BAC 0\.3‰ \| stage: euphoria/);

  const precision = run(['preset', 'precision'], { env });
  assert.match(precision.stdout, /cold shower → BAC 0‰ \| stage: sober/);
});

test('CLI preset lists presets, rejects unknown, respects disabled spots', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const list = run(['preset'], { env });
  assert.match(list.stdout, /Presets \(happy hour\):/);
  assert.match(list.stdout, /- ideation: 0\.6‰ — /);

  const unknown = run(['preset', 'banana'], { env });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown preset: banana\. Available: ideation, discussion, coding, precision/);

  const off = tmpHome({ sweet_spots: null });
  const disabled = run(['preset', 'ideation'], { env: { ...process.env, DRUNK_LLM_HOME: off } });
  assert.match(disabled.stdout, /no sweet spots configured/);
});

test('openclaw adapter serves /drink preset', async () => {
  const plugin = (await import(join(ROOT, 'adapters', 'openclaw', 'index.mjs'))).default;
  const home = tmpHome();
  const commands = new Map();
  plugin.register({
    pluginConfig: { home },
    logger: { debug() {} },
    on() {},
    registerCommand: (cmd) => commands.set(cmd.name, cmd),
    enqueueNextTurnInjection: async () => ({ enqueued: true }),
  });
  const drink = commands.get('drink');

  const menu = await drink.handler({ args: 'preset' });
  assert.match(menu.text, /Presets \(happy hour\):/);

  const applied = await drink.handler({ args: 'preset ideation' });
  assert.match(applied.text, /ideation preset: 0\.6‰/);
  assert.match(applied.text, /poured 2 → BAC 0\.6‰/);
  assert.ok(Math.abs(bacOf(home) - 0.6) < 0.01);
});
