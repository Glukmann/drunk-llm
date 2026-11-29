import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const PERSONAS = join(ROOT, 'core', 'personas');
const engine = await import(ENGINE);

const STAGES = ['subclinical', 'euphoria', 'excitement', 'confusion', 'stupor', 'coma', 'overdose'];
const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = (override) => {
  const home = mkdtempSync(join(tmpdir(), 'drunk-packs-'));
  if (override !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify(override));
  return home;
};

test('personasDirs builds the fallback chain', () => {
  const home = tmpHome();
  assert.deepEqual(engine.personasDirs({ persona_pack: 'default' }, home), [PERSONAS]);
  assert.deepEqual(engine.personasDirs({}, home), [PERSONAS]);
  assert.deepEqual(engine.personasDirs({ persona_pack: 'ru' }, home), [
    join(home, 'personas', 'ru'),
    join(PERSONAS, 'ru'),
    PERSONAS,
  ]);
});

test('renderPersona resolves through the chain and falls back per fragment', () => {
  const home = tmpHome();
  const ruDirs = engine.personasDirs({ persona_pack: 'ru' }, home);
  assert.match(engine.renderPersona('euphoria', {}, ruDirs), /Ты приятно подпит/);
  assert.match(engine.renderPersona('euphoria', {}, engine.personasDirs({}, home)), /pleasantly buzzed/);

  const jazzDirs = engine.personasDirs({ persona_pack: 'jazz-bar' }, home);
  assert.match(engine.renderPersona('euphoria', {}, jazzDirs), /in the pocket/);
  assert.match(engine.renderPersona('euphoria', { hangxiety: true }, jazzDirs), /Morning after/, 'hangxiety falls back to the default pack');
  assert.match(engine.renderFlavor({ last_drink: { flavor: 'mellow' } }, {}, 0.5, jazzDirs), /mellow, warm/, 'flavors fall back too');
  assert.match(engine.renderFlavor({ last_drink: { flavor: 'mellow' } }, {}, 0.5, ruDirs), /Вино смягчает/, 'ru flavors are translated');
});

test('user packs in the home dir shadow bundled packs', () => {
  const home = tmpHome({ persona_pack: 'custom' });
  mkdirSync(join(home, 'personas', 'custom'), { recursive: true });
  writeFileSync(join(home, 'personas', 'custom', 'euphoria.md'), 'Custom voice, same buzz.');
  const dirs = engine.personasDirs(engine.loadConfig(home), home);
  assert.equal(engine.renderPersona('euphoria', {}, dirs), 'Custom voice, same buzz.');
  assert.match(engine.renderPersona('coma', {}, dirs), /out cold/, 'missing fragments fall back to default');
});

test('the ru pack is complete: all stages, hangxiety, and flavors', () => {
  for (const stage of STAGES) {
    const text = readFileSync(join(PERSONAS, 'ru', `${stage}.md`), 'utf8');
    assert.match(text, /[А-Яа-яЁё]/, `ru/${stage}.md is Russian`);
  }
  for (const extra of ['hangxiety.md', 'flavors/crisp.md', 'flavors/mellow.md', 'flavors/bold.md', 'flavors/wildcard.md']) {
    assert.ok(existsSync(join(PERSONAS, 'ru', extra)), `ru/${extra}`);
  }
});

test('themed packs cover every stage that has a persona', () => {
  for (const pack of ['jazz-bar', 'pirate-tavern']) {
    for (const stage of STAGES) {
      assert.ok(existsSync(join(PERSONAS, pack, `${stage}.md`)), `${pack}/${stage}.md`);
    }
  }
});

test('hook inject and simulate speak the configured pack', () => {
  const home = tmpHome({ persona_pack: 'ru' });
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['shot'], { env });
  const injected = run(['hook', 'inject'], { env, input: '{}' });
  assert.match(injected.stdout, /Ты приятно подпит/);

  const simulated = run(['simulate', '0.6'], { env });
  assert.match(simulated.stdout, /Ты приятно подпит/);

  const pirateHome = tmpHome({ persona_pack: 'pirate-tavern' });
  const pirate = run(['simulate', '0.6'], { env: { ...process.env, DRUNK_LLM_HOME: pirateHome } });
  assert.match(pirate.stdout, /finest captain/);
});

test('pack command lists installed packs and marks the active one', () => {
  const home = tmpHome({ persona_pack: 'jazz-bar' });
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const out = run(['pack'], { env });
  assert.equal(out.status, 0);
  assert.match(out.stdout, /- default: \d+ fragments/);
  assert.match(out.stdout, /- ru: \d+ fragments/);
  assert.match(out.stdout, /- jazz-bar \(active\): \d+ fragments/);
  assert.match(out.stdout, /- pirate-tavern: \d+ fragments/);

  const missing = run(['pack'], { env: { ...process.env, DRUNK_LLM_HOME: tmpHome({ persona_pack: 'nosuch' }) } });
  assert.match(missing.stdout, /- nosuch \(active\): not found — falling back to default/);
});

test('an unknown pack silently serves the default personas', () => {
  const home = tmpHome({ persona_pack: 'nosuch' });
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['shot'], { env });
  const injected = run(['hook', 'inject'], { env, input: '{}' });
  assert.match(injected.stdout, /pleasantly buzzed/);
});
