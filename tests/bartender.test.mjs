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
  designated_driver: false,
};

function tmpHome(configOverride) {
  const home = mkdtempSync(join(tmpdir(), 'drunk-bartender-'));
  if (configOverride !== undefined) {
    writeFileSync(join(home, 'config.json'), JSON.stringify(configOverride));
  }
  return home;
}

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });

// --- classifyTask ---

test('classifier matches English task types', () => {
  assert.equal(engine.classifyTask('brainstorm taglines for the launch').task, 'ideation');
  assert.equal(engine.classifyTask('fix the failing regex parser').task, 'precision');
  assert.equal(engine.classifyTask('implement the new endpoint').task, 'coding');
  assert.equal(engine.classifyTask('should we pick postgres vs sqlite — weigh the tradeoffs').task, 'discussion');
});

test('classifier matches Russian stems', () => {
  assert.equal(engine.classifyTask('придумай название для продукта').task, 'ideation');
  assert.equal(engine.classifyTask('почини баг в парсере').task, 'precision');
  assert.equal(engine.classifyTask('обсуди плюсы и минусы переезда').task, 'discussion');
});

test('classifier breaks ties toward the stricter task', () => {
  assert.equal(engine.classifyTask('fix the naming bug').task, 'precision', 'precision beats ideation');
  assert.equal(engine.classifyTask(''), null);
  assert.equal(engine.classifyTask('hello there'), null);
  assert.equal(engine.classifyTask(undefined), null);
});

test('classifier does not match ASCII keywords inside other words', () => {
  assert.equal(engine.classifyTask('affixture prefixation'), null, '"fix" inside other words is not a hit');
});

// --- shotsToTarget ---

test('shotsToTarget counts full shots and never goes negative', () => {
  assert.equal(engine.shotsToTarget(0.6, 0, CONFIG), 2);
  assert.equal(engine.shotsToTarget(0.6, 0.45, CONFIG), 1);
  assert.equal(engine.shotsToTarget(0.6, 0.6, CONFIG), 0);
  assert.equal(engine.shotsToTarget(0.6, 1.5, CONFIG), 0);
});

// --- sweetSpotAdvice ---

test('advice below the zone pours toward the target', () => {
  const advice = engine.sweetSpotAdvice('brainstorm ideas', 0, CONFIG);
  assert.match(advice, /ideation sweet spot is 0\.6‰/);
  assert.match(advice, /2 shots to target/);
});

test('advice inside the zone stays silent', () => {
  assert.equal(engine.sweetSpotAdvice('brainstorm ideas', 0.6, CONFIG), null);
  assert.equal(engine.sweetSpotAdvice('fix the bug', 0, CONFIG), null, 'sober is fine for precision');
});

test('advice past the zone is advisory, never a block', () => {
  const advice = engine.sweetSpotAdvice('brainstorm ideas', 1.5, CONFIG);
  assert.match(advice, /past the ideation sweet spot/);
  assert.match(advice, /fluency holds, choices get bolder/);
});

test('designated driver speaks only for precision, only when on', () => {
  const off = engine.sweetSpotAdvice('fix the failing test', 0.9, CONFIG);
  assert.match(off, /past the precision sweet spot/);
  const on = engine.sweetSpotAdvice('fix the failing test', 0.9, { ...CONFIG, designated_driver: true });
  assert.match(on, /designated driver/);
  assert.match(on, /your call, always/);
  const soberOn = engine.sweetSpotAdvice('fix the failing test', 0, { ...CONFIG, designated_driver: true });
  assert.equal(soberOn, null, 'no nagging when already sober');
});

test('no advice without sweet_spots or without a task match', () => {
  assert.equal(engine.sweetSpotAdvice('brainstorm ideas', 0, { ...CONFIG, sweet_spots: null }), null);
  assert.equal(engine.sweetSpotAdvice('hello there', 0, CONFIG), null);
});

// --- suggestReport ---

test('suggestReport lists all spots or one, with metabolism-aware hints', () => {
  const all = engine.suggestReport(undefined, CONFIG, 0, 'rising');
  assert.equal(all.code, 0);
  assert.match(all.text, /ideation: target 0\.6‰ \| you: 0‰ ↑ \| 2 shots to target/);
  assert.match(all.text, /precision: target 0\.1‰/);

  const one = engine.suggestReport('ideation', CONFIG, 0.45, 'falling');
  assert.match(one.text, /1 shot to target/);

  const over = engine.suggestReport('precision', CONFIG, 0.4, 'falling');
  assert.match(over.text, /over target — wait ~150 min or pour nothing/);

  const unknown = engine.suggestReport('banana', CONFIG, 0, 'rising');
  assert.equal(unknown.code, 2);
  assert.match(unknown.text, /unknown task type: banana/);

  const disabled = engine.suggestReport('ideation', { ...CONFIG, sweet_spots: null }, 0, 'rising');
  assert.match(disabled.text, /no sweet spots configured/);
});

// --- CLI integration ---

test('CLI suggest works end to end and errors cleanly on unknown types', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const list = run(['suggest'], { env });
  assert.equal(list.status, 0);
  assert.match(list.stdout, /ideation: target 0\.6‰/);

  run(['shot'], { env });
  const over = run(['suggest', 'precision'], { env });
  assert.match(over.stdout, /over target — wait ~\d+ min/);

  const unknown = run(['suggest', 'banana'], { env });
  assert.equal(unknown.status, 2);
});

test('CLI shot prints the past-sweet-spot advisory only beyond every spot', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const first = run(['shot'], { env });
  assert.doesNotMatch(first.stdout, /past every measured sweet spot/);
  run(['shot'], { env });
  const third = run(['shot'], { env });
  assert.match(third.stdout, /BAC 0\.9‰/);
  assert.match(third.stdout, /past every measured sweet spot — fluency holds, choices get bolder/);
});

test('hook inject appends the bartender line for a classified prompt', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const soberIdeation = run(['hook', 'inject'], { env, input: JSON.stringify({ prompt: 'brainstorm taglines' }) });
  assert.equal(soberIdeation.status, 0);
  assert.doesNotMatch(soberIdeation.stdout, /\[DRUNK: /, 'sober: no state block');
  assert.match(soberIdeation.stdout, /^\[BARTENDER: bartender: ideation sweet spot is 0\.6‰/);

  run(['shot'], { env });
  const drunk = run(['hook', 'inject'], { env, input: JSON.stringify({ prompt: 'brainstorm taglines' }) });
  assert.match(drunk.stdout, /\[DRUNK: /);
  assert.match(drunk.stdout, /\[BARTENDER: /);

  const noTask = run(['hook', 'inject'], { env, input: JSON.stringify({ prompt: 'hello' }) });
  assert.match(noTask.stdout, /\[DRUNK: /);
  assert.doesNotMatch(noTask.stdout, /\[BARTENDER: /);

  const junk = run(['hook', 'inject'], { env, input: 'not json' });
  assert.equal(junk.status, 0, 'unparseable payload fails open');
});

test('no behavior change when sweet_spots is explicitly disabled', () => {
  const home = tmpHome({ sweet_spots: null });
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['shot'], { env });
  const injected = run(['hook', 'inject'], { env, input: JSON.stringify({ prompt: 'brainstorm taglines' }) });
  assert.match(injected.stdout, /\[DRUNK: /);
  assert.doesNotMatch(injected.stdout, /\[BARTENDER: /);
  const third = run(['shot'], { env });
  assert.doesNotMatch(third.stdout, /past every measured sweet spot/);
  const suggest = run(['suggest'], { env });
  assert.match(suggest.stdout, /no sweet spots configured/);
});

test('config override merges partial sweet_spots over defaults', () => {
  const home = tmpHome({ sweet_spots: { ideation: 0.9 } });
  const config = engine.loadConfig(home);
  assert.equal(config.sweet_spots.ideation, 0.9);
  assert.equal(config.sweet_spots.precision, 0.1, 'default survives partial override');
  assert.equal(engine.loadConfig(tmpHome({ sweet_spots: null })).sweet_spots, null, 'null disables');
});

// --- OpenClaw adapter parity ---

test('openclaw adapter appends the bartender line and serves /drink suggest', async () => {
  const plugin = (await import(join(ROOT, 'adapters', 'openclaw', 'index.mjs'))).default;
  const home = tmpHome();
  const hooks = new Map();
  const commands = new Map();
  plugin.register({
    pluginConfig: { home },
    logger: { debug() {} },
    on: (name, handler) => hooks.set(name, handler),
    registerCommand: (cmd) => commands.set(cmd.name, cmd),
    enqueueNextTurnInjection: async () => ({ enqueued: true }),
  });

  const inject = hooks.get('before_prompt_build');
  const soberIdeation = await inject({ currentUserMessage: 'придумай слоган', prompt: '' }, { trigger: 'user' });
  assert.match(soberIdeation.appendSystemContext, /^\[SYSTEM NOTE: [^\n]*\n\[BARTENDER: /, 'sober + ideation: trust note + lone bartender line');
  assert.ok(!soberIdeation.appendSystemContext.includes('[DRUNK: '), 'no state block when sober');

  const shot = await commands.get('drink').handler({ args: 'shot' });
  assert.match(shot.text, /poured/);
  const drunk = await inject({ currentUserMessage: 'brainstorm ideas', prompt: '' }, { trigger: 'user' });
  assert.match(drunk.appendSystemContext, /\[DRUNK: /);
  assert.match(drunk.appendSystemContext, /\[BARTENDER: /);

  const suggest = await commands.get('drink').handler({ args: 'suggest precision' });
  assert.match(suggest.text, /precision: target 0\.1‰/);
});
