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

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = (override) => {
  const home = mkdtempSync(join(tmpdir(), 'drunk-council-'));
  if (override !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify(override));
  return home;
};

test('councilBrief holds the three measured hearings with lenses and synthesis rules', () => {
  const home = tmpHome();
  const config = engine.loadConfig(home);
  const snap = { stage: { id: 'sober' }, bac: 0 };
  const brief = engine.councilBrief('ship the beta on friday', config, snap);

  assert.match(brief, /\[DRUNK COUNCIL\]/);
  assert.match(brief, /The idea: ship the beta on friday/);
  assert.match(brief, /1\. \*\*sober council\*\*.*simulate 0`/s);
  assert.match(brief, /2\. \*\*euphoria council\*\*.*simulate 0\.6`/s);
  assert.match(brief, /3\. \*\*excitement council\*\*.*simulate 1\.5`/s);
  assert.match(brief, /measured creative peak/, 'the euphoria lens cites the measurement');
  assert.match(brief, /boldness stress-test/);
  assert.match(brief, /reasoning verbatim/);
  assert.match(brief, /\| thesis \| sober council \| euphoria council \| excitement council \| verdict \|/);
  assert.match(brief, /the disagreement IS the finding/);
  assert.match(brief, /stands every council/);
  assert.match(brief, /stage sober at 0‰/, 'works from a sober session');
  assert.match(brief, /drink log and the session's real state stay exactly as they are/);
});

test('councilBrief follows a custom council_phases config', () => {
  const home = tmpHome({ council_phases: [{ bac: 0.3, name: 'light council', lens: 'first impressions' }] });
  const config = engine.loadConfig(home);
  const brief = engine.councilBrief('one hearing is enough', config, { stage: { id: 'sober' }, bac: 0 });
  assert.match(brief, /survive 1 hearings/);
  assert.match(brief, /light council.*simulate 0\.3`/s);
  assert.doesNotMatch(brief, /excitement council/);
});

test('CLI council prints the brief and demands an idea', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };

  const brief = run(['council', 'rewrite', 'the', 'parser'], { env });
  assert.equal(brief.status, 0);
  assert.match(brief.stdout, /The idea: rewrite the parser/);
  assert.match(brief.stdout, /euphoria council/);

  const missing = run(['council'], { env });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /usage: drink\.mjs council <idea>/);
});

test('the council writes nothing to the drink log', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['council', 'a perfectly fine idea'], { env });
  assert.equal(engine.loadState(home).bac, 0);
  assert.equal(engine.loadState(home).shots.length, 0);
});
