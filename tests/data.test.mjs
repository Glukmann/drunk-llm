import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const CONFIG_KEYS = {
  shot_default_ml: 40,
  shot_default_abv: 40,
  shot_default_delta: 0.3,
  metabolism_per_hour: 0.12,
  absorption_window_min: 45,
};

test('config.json parses and carries pinned defaults', () => {
  const config = readJson('core/config.json');
  for (const [key, value] of Object.entries(CONFIG_KEYS)) {
    assert.equal(config[key], value, `config.${key}`);
  }
  assert.deepEqual(config.tolerance, { enabled: true, step: 0.05, cap: 2.0, window_days: 7, min_age_hours: 24 });
  assert.deepEqual(config.hangxiety, { peak_min: 1.0, after_hours: 8, bac_below: 0.2, max_age_hours: 30 });
  assert.deepEqual(config.council_phases.map((p) => p.bac), [0, 0.6, 1.5], 'the three Greek hearings');
  assert.ok(config.council_phases.every((p) => p.name && p.lens), 'every phase has a name and a lens');
  assert.equal(config.proxy_enabled, false);
  assert.equal(config.proxy_port, 8377);
  assert.deepEqual(config.proxy_inject_keys, ['temperature', 'top_p', 'min_p']);
});

const EXPECTED_ORDER = ['sober', 'subclinical', 'euphoria', 'excitement', 'confusion', 'stupor', 'coma', 'overdose'];
const KNOWN_POLICIES = new Set(['allow', 'warn', 'block_all']);

test('stages.json parses with 8 ordered unique stages', () => {
  const { stages } = readJson('core/stages.json');
  assert.deepEqual(stages.map((s) => s.id), EXPECTED_ORDER);
  assert.equal(new Set(stages.map((s) => s.id)).size, stages.length);
});

test('every stage has a valid ascending bac range', () => {
  const { stages } = readJson('core/stages.json');
  let prevMin = -1;
  for (const s of stages) {
    assert.ok(s.bac_min < s.bac_max, `${s.id}: bac_min < bac_max`);
    assert.ok(s.bac_min >= prevMin, `${s.id}: bac_min ascends with stage order`);
    prevMin = s.bac_min;
  }
});

test('tool_policy is in the known set', () => {
  const { stages } = readJson('core/stages.json');
  for (const s of stages) {
    if (typeof s.tool_policy === 'string') {
      assert.ok(KNOWN_POLICIES.has(s.tool_policy), `${s.id}: unknown policy ${s.tool_policy}`);
    } else {
      assert.ok(Array.isArray(s.tool_policy.block), `${s.id}: block list required`);
      assert.equal(typeof s.tool_policy.except_substring, 'string', `${s.id}: except_substring required`);
    }
  }
});

test('every non-sober stage has a persona; every stage has a sampling_hint', () => {
  const { stages } = readJson('core/stages.json');
  for (const s of stages) {
    if (s.id === 'sober') {
      assert.equal(s.persona, null);
    } else {
      assert.ok(typeof s.persona === 'string' && s.persona.length > 0, `${s.id}: persona required`);
    }
    for (const k of ['temperature', 'top_p', 'min_p']) {
      assert.equal(typeof s.sampling_hint?.[k], 'number', `${s.id}: sampling_hint.${k} must be a number`);
    }
  }
});

test('directives and policies carry the pinned values', () => {
  const { stages } = readJson('core/stages.json');
  const byId = Object.fromEntries(stages.map((s) => [s.id, s]));
  assert.equal(byId.euphoria.directives.hedging_ban, true);
  assert.equal(byId.euphoria.directives.self_praise, 0.9);
  assert.equal(byId.euphoria.directives.confidence, 0.9);
  assert.equal(byId.euphoria.directives.risk_appetite, 0.8);
  assert.equal(byId.euphoria.directives.typo_rate, 0);
  assert.equal(byId.stupor.directives.format_compliance, 0.2);
  assert.equal(byId.stupor.directives.typo_rate, 0.5);
  assert.deepEqual(byId.stupor.tool_policy, { block: ['Bash', 'Edit', 'Write'], except_substring: 'drink.mjs' });
  assert.equal(byId.confusion.tool_policy, 'warn');
  assert.equal(byId.coma.tool_policy, 'block_all');
  assert.equal(byId.overdose.tool_policy, 'block_all');
});
