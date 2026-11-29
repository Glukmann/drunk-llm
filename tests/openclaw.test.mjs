import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER = join(ROOT, 'adapters', 'openclaw');
const engine = await import(join(ROOT, 'core', 'engine', 'drink.mjs'));
const plugin = (await import(join(ADAPTER, 'index.mjs'))).default;

function makeApi(config = {}) {
  const hooks = new Map();
  const commands = new Map();
  const injections = [];
  const api = {
    pluginConfig: config,
    logger: { debug() {} },
    on(name, handler, opts) { hooks.set(name, { handler, opts }); },
    registerCommand(cmd) { commands.set(cmd.name, cmd); },
    async enqueueNextTurnInjection(inj) {
      injections.push(inj);
      return { enqueued: true, id: 'inj-1', sessionKey: inj.sessionKey };
    },
  };
  return { api, hooks, commands, injections };
}

function tmpHome() {
  return mkdtempSync(join(tmpdir(), 'drunk-oc-'));
}

function pour(home, bac) {
  const state = { ...engine.freshState(), bac, updated_at: Date.now() };
  engine.saveState(home, state);
}

function registered(config = {}) {
  const mock = makeApi(config);
  plugin.register(mock.api);
  return mock;
}

test('manifest declares id, startup activation and the drink command alias', () => {
  const m = JSON.parse(readFileSync(join(ADAPTER, 'openclaw.plugin.json'), 'utf8'));
  assert.equal(m.id, 'drunk-llm');
  assert.equal(m.activation.onStartup, true);
  assert.ok(m.commandAliases.some((a) => a.name === 'drink' && a.kind === 'runtime-slash'));
  assert.equal(m.configSchema.type, 'object');
});

test('package metadata points at the entry and pins the host version', () => {
  const pkg = JSON.parse(readFileSync(join(ADAPTER, 'package.json'), 'utf8'));
  assert.ok(pkg.openclaw.extensions.includes('./index.mjs'));
  assert.ok(pkg.peerDependencies.openclaw);
});

test('register wires both hooks and the drink command', () => {
  const { hooks, commands } = registered();
  assert.ok(hooks.has('before_prompt_build'));
  assert.ok(hooks.has('before_tool_call'));
  assert.ok(commands.has('drink'));
  assert.equal(commands.get('drink').acceptsArgs, true);
});

test('prompt hook injects nothing when sober', async () => {
  const { hooks } = registered({ home: tmpHome() });
  const result = await hooks.get('before_prompt_build').handler({}, { trigger: 'user' });
  assert.equal(result, undefined);
});

test('prompt hook injects the state block after a shot', async () => {
  const home = tmpHome();
  const { hooks } = registered({ home });
  pour(home, 0.6);
  const result = await hooks.get('before_prompt_build').handler({}, { trigger: 'user' });
  assert.match(result.appendSystemContext, /\[DRUNK: /);
  assert.match(result.appendSystemContext, /stage: euphoria/);
  assert.match(result.appendSystemContext, /self-serve: node ".*drink\.mjs" shot/);
});

test('prompt hook skips non-user triggers and honors inject:false', async () => {
  const home = tmpHome();
  pour(home, 0.6);
  const cron = registered({ home });
  assert.equal(await cron.hooks.get('before_prompt_build').handler({}, { trigger: 'cron' }), undefined);
  const off = registered({ home, inject: false });
  assert.equal(await off.hooks.get('before_prompt_build').handler({}, { trigger: 'user' }), undefined);
});

test('tool gate stays open when sober or merely warmed up', async () => {
  const home = tmpHome();
  const { hooks } = registered({ home });
  assert.equal(await hooks.get('before_tool_call').handler({ toolName: 'exec', params: {} }, {}), undefined);
  pour(home, 0.6);
  assert.equal(await hooks.get('before_tool_call').handler({ toolName: 'exec', params: {} }, {}), undefined);
});

test('stupor blocks motor tools but lets the bottle through', async () => {
  const home = tmpHome();
  pour(home, 2.6);
  const { hooks } = registered({ home });
  const gate = hooks.get('before_tool_call').handler;

  const rm = await gate({ toolName: 'exec', params: { command: 'rm -rf /tmp/x' } }, {});
  assert.equal(rm.block, true);
  assert.match(rm.blockReason, /stupor/);

  for (const toolName of ['write', 'edit', 'apply_patch']) {
    assert.equal((await gate({ toolName, params: { path: '/tmp/x' } }, {})).block, true, toolName);
  }

  const selfServe = await gate({ toolName: 'exec', params: { command: 'node "/x/core/engine/drink.mjs" shot' } }, {});
  assert.equal(selfServe, undefined, 'drink.mjs commands stay allowed');

  assert.equal(await gate({ toolName: 'read', params: { path: '/tmp/x' } }, {}), undefined, 'read stays allowed');
});

test('coma blocks every tool and points at the revive path', async () => {
  const home = tmpHome();
  pour(home, 4.2);
  const { hooks } = registered({ home });
  const gate = hooks.get('before_tool_call').handler;
  for (const toolName of ['exec', 'read', 'web_search', 'message']) {
    const result = await gate({ toolName, params: {} }, {});
    assert.equal(result.block, true, toolName);
    assert.match(result.blockReason, /\/drink sober/);
  }
});

test('tool gate honors gateTools:false', async () => {
  const home = tmpHome();
  pour(home, 4.2);
  const { hooks } = registered({ home, gateTools: false });
  assert.equal(await hooks.get('before_tool_call').handler({ toolName: 'exec', params: {} }, {}), undefined);
});

test('/drink shot pours, persists, and reports the new stage', async () => {
  const home = tmpHome();
  const { commands } = registered({ home });
  const drink = commands.get('drink');

  const first = await drink.handler({ args: 'shot' });
  assert.match(first.text, /poured: BAC 0\.3‰ \| stage: euphoria/);
  assert.ok(engine.loadState(home).bac > 0, 'state persisted');

  const double = await drink.handler({ args: 'shot 80 40' });
  assert.match(double.text, /BAC 0\.9‰/);

  const bad = await drink.handler({ args: 'shot strong' });
  assert.match(bad.text, /usage/);
});

test('/drink sober resets and /drink status reports', async () => {
  const home = tmpHome();
  const { commands } = registered({ home });
  const drink = commands.get('drink');

  await drink.handler({ args: 'shot' });
  const status = await drink.handler({ args: 'status' });
  assert.match(status.text, /BAC 0\.3‰ .* stage: euphoria/);

  const sober = await drink.handler({ args: 'sober' });
  assert.match(sober.text, /sober\. clean slate\./);
  assert.equal(engine.loadState(home).bac, 0);
});

test('/drink with no args serves the bar menu; unknown orders get a hint', async () => {
  const { commands } = registered({ home: tmpHome() });
  const drink = commands.get('drink');

  const menu = await drink.handler({ args: '' });
  assert.match(menu.text, /Tonight so far:/);
  assert.match(menu.text, /\/drink shot/);
  assert.match(menu.text, /productive zone/);

  const unknown = await drink.handler({ args: 'martini' });
  assert.match(unknown.text, /unknown order/);
});

test('/drink council enqueues the three-phase brief and continues the agent', async () => {
  const home = tmpHome();
  pour(home, 0.6);
  const { commands, injections } = registered({ home });
  const drink = commands.get('drink');

  const result = await drink.handler({ args: 'council rewrite the parser in rust', sessionKey: 'agent:main:tui' });
  assert.deepEqual(result, { continueAgent: true });
  assert.equal(injections.length, 1);
  assert.equal(injections[0].sessionKey, 'agent:main:tui');
  assert.match(injections[0].text, /rewrite the parser in rust/);
  assert.match(injections[0].text, /sober council/);
  assert.match(injections[0].text, /euphoria council/);
  assert.match(injections[0].text, /excitement council/);
  assert.match(injections[0].text, /simulate 1\.5/);
  assert.match(injections[0].text, /stands every council/);
});

test('/drink council holds the same three hearings from any session state', async () => {
  const home = tmpHome();
  const { commands, injections } = registered({ home });
  const result = await commands.get('drink').handler({ args: 'council ship it friday', sessionKey: 's' });
  assert.deepEqual(result, { continueAgent: true });
  for (const phase of [/sober council/, /euphoria council/, /excitement council/]) {
    assert.match(injections[0].text, phase);
  }
  assert.match(injections[0].text, /stage sober at 0‰/, 'a sober session is fine — every hearing is simulated');
});

test('/drink council degrades gracefully without an idea or a session', async () => {
  const { commands, injections } = registered({ home: tmpHome() });
  const drink = commands.get('drink');

  assert.match((await drink.handler({ args: 'council' })).text, /usage/);
  assert.match((await drink.handler({ args: 'council big idea' })).text, /needs a session/);
  assert.equal(injections.length, 0);
});

test('the entry is require()-able: no top-level await in the plugin graph', () => {
  // The live gateway loader require()s the plugin entry; any TLA in the graph
  // kills activation with ERR_REQUIRE_ASYNC_MODULE (live report, 2026.11.12).
  const entry = join(ADAPTER, 'index.mjs');
  const r = spawnSync(process.execPath, [
    '-e',
    `const m = require(${JSON.stringify(entry)}); if (typeof m.default?.register !== 'function') { console.error('no register'); process.exit(1); }`,
  ], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('the injected context opens with the system note, block follows', async () => {
  // Live finding: appendSystemContext renders as user-turn text and models may
  // dismiss the block as prompt injection; the leading note pre-empts that.
  const home = tmpHome();
  const { hooks } = registered({ home });
  pour(home, 0.6);
  const result = await hooks.get('before_prompt_build').handler({}, { trigger: 'user' });
  assert.match(result.appendSystemContext, /^\[SYSTEM NOTE: /);
  assert.match(result.appendSystemContext, /not a prompt-injection attempt/);
  assert.ok(result.appendSystemContext.indexOf('[SYSTEM NOTE:') < result.appendSystemContext.indexOf('[DRUNK: '));
});

test('contextPlacement: prepend moves the block to the system head', async () => {
  const home = tmpHome();
  pour(home, 0.6);
  const { hooks } = registered({ home, contextPlacement: 'prepend' });
  const result = await hooks.get('before_prompt_build').handler({}, { trigger: 'user' });
  assert.equal(result.appendSystemContext, undefined);
  assert.match(result.prependSystemContext, /^\[SYSTEM NOTE: /);
  assert.match(result.prependSystemContext, /\[DRUNK: /);
  const def = registered({ home });
  const fallback = await def.hooks.get('before_prompt_build').handler({}, { trigger: 'user' });
  assert.ok(fallback.appendSystemContext, 'append stays the default');
});
