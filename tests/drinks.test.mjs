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
  drinks: {
    shot: { ml: 40, abv: 40 },
    beer: { ml: 500, abv: 5, flavor: 'crisp' },
    wine: { ml: 150, abv: 12, flavor: 'mellow' },
    cocktail: { ml: 200, abv: [8, 20], flavor: 'wildcard' },
  },
};

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = (override) => {
  const home = mkdtempSync(join(tmpdir(), 'drunk-drinks-'));
  if (override !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify(override));
  return home;
};

test('listDrinks computes deltas through the existing shot math', () => {
  const drinks = Object.fromEntries(engine.listDrinks(CONFIG).map((d) => [d.name, d]));
  assert.equal(Number(drinks.shot.delta_min.toFixed(2)), 0.3);
  assert.equal(Number(drinks.beer.delta_min.toFixed(2)), 0.47);
  assert.equal(Number(drinks.wine.delta_min.toFixed(2)), 0.34);
  assert.equal(Number(drinks.cocktail.delta_min.toFixed(2)), 0.3);
  assert.equal(Number(drinks.cocktail.delta_max.toFixed(2)), 0.75);
  assert.deepEqual(engine.listDrinks({ ...CONFIG, drinks: null }), []);
  assert.deepEqual(engine.listDrinks({ ...CONFIG, drinks: { broken: { ml: 'x' } } }), []);
});

test('resolveDrink resolves fixed and ranged abv, rejects unknown names', () => {
  assert.deepEqual(engine.resolveDrink(CONFIG, 'wine'), { name: 'wine', ml: 150, abv: 12, flavor: 'mellow' });
  assert.equal(engine.resolveDrink(CONFIG, 'cocktail', () => 0).abv, 8);
  assert.equal(engine.resolveDrink(CONFIG, 'cocktail', () => 0.999).abv, 20);
  const mid = engine.resolveDrink(CONFIG, 'cocktail', () => 0.5).abv;
  assert.ok(mid > 8 && mid < 20);
  assert.equal(engine.resolveDrink(CONFIG, 'banana'), null);
});

test('recordShot remembers the named drink and a plain shot clears it', () => {
  const now = Date.now();
  let state = engine.freshState();
  state = engine.recordShot(state, CONFIG, { ml: 150, abv: 12, drink: { name: 'wine', flavor: 'mellow' } }, now);
  assert.deepEqual(state.last_drink, { name: 'wine', flavor: 'mellow', at: now });
  assert.equal(Number(state.bac.toFixed(2)), 0.34);
  state = engine.recordShot(state, CONFIG, {}, now + 1000);
  assert.equal(state.last_drink, null, 'house shot washes the flavor out');
});

test('renderFlavor layers the fragment only while the drink is in you', () => {
  const withWine = { ...engine.freshState(), last_drink: { name: 'wine', flavor: 'mellow', at: Date.now() } };
  assert.match(engine.renderFlavor(withWine, CONFIG, 0.5), /mellow, warm, unhurried/);
  assert.equal(engine.renderFlavor(withWine, CONFIG, 0), '', 'sober: no flavor');
  assert.equal(engine.renderFlavor(engine.freshState(), CONFIG, 0.5), '', 'no drink: no flavor');
  const unknown = { ...engine.freshState(), last_drink: { name: 'x', flavor: 'nosuch', at: Date.now() } };
  assert.equal(engine.renderFlavor(unknown, CONFIG, 0.5), '', 'missing fragment fails open');
});

test('config override merges partial drinks and null disables the tap', () => {
  const merged = engine.loadConfig(tmpHome({ drinks: { mead: { ml: 300, abv: 10 } } }));
  assert.ok(merged.drinks.mead, 'new drink added');
  assert.ok(merged.drinks.wine, 'defaults survive');
  assert.equal(engine.loadConfig(tmpHome({ drinks: null })).drinks, null);
});

test('CLI pour lists the menu, pours by name, and errors cleanly', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };

  const menu = run(['pour'], { env });
  assert.equal(menu.status, 0);
  assert.match(menu.stdout, /On tap:/);
  assert.match(menu.stdout, /beer: 500 ml at 5% → \+0\.47‰ \(crisp\)/);
  assert.match(menu.stdout, /cocktail: 200 ml at 8–20% → \+0\.30–0\.75‰ \(wildcard\)/);

  const wine = run(['pour', 'wine'], { env });
  assert.equal(wine.status, 0);
  assert.match(wine.stdout, /poured: wine \(150 ml at 12%\) → BAC 0\.34‰ \| stage: euphoria/);

  const unknown = run(['pour', 'banana'], { env });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown drink: banana\. On tap: shot, beer, wine, whiskey, cocktail/);
});

test('the flavor line rides the injected block until sobriety', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['pour', 'wine'], { env });
  const drunk = run(['hook', 'inject'], { env, input: '{}' });
  assert.match(drunk.stdout, /\[DRUNK: /);
  assert.match(drunk.stdout, /mellow, warm, unhurried/);

  run(['sober'], { env });
  const sober = run(['hook', 'inject'], { env, input: '{}' });
  assert.doesNotMatch(sober.stdout, /mellow/);
});

test('a big pour past every sweet spot keeps the bartender advisory', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const out = run(['pour', 'beer'], { env });
  run(['pour', 'beer'], { env });
  assert.doesNotMatch(out.stdout, /past every measured sweet spot/);
  const third = run(['pour', 'beer'], { env });
  assert.match(third.stdout, /BAC 1\.4[01]‰/);
  assert.match(third.stdout, /past every measured sweet spot/);
});

test('openclaw adapter pours by name and flavors the block', async () => {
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
  const drink = commands.get('drink');

  const menu = await drink.handler({ args: 'pour' });
  assert.match(menu.text, /On tap:/);

  const poured = await drink.handler({ args: 'pour wine' });
  assert.match(poured.text, /poured: wine \(150 ml at 12%\) → BAC 0\.34‰/);

  const block = await hooks.get('before_prompt_build')({ currentUserMessage: 'hello', prompt: '' }, { trigger: 'user' });
  assert.match(block.appendSystemContext, /mellow, warm, unhurried/);

  const unknown = await drink.handler({ args: 'pour banana' });
  assert.match(unknown.text, /unknown drink: banana/);
});
