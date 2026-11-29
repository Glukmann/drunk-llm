import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const engine = await import(ENGINE);
const plugin = (await import(join(ROOT, 'adapters', 'opencode', 'index.mjs'))).default;

const tmpHome = (override) => {
  const home = mkdtempSync(join(tmpdir(), 'drunk-oc2-'));
  if (override !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify(override));
  return home;
};
const pour = (home, bac, sessionId = null) => {
  const dir = engine.stateHome(home, sessionId, engine.loadConfig(home));
  engine.saveState(dir, { ...engine.freshState(), bac, updated_at: Date.now() });
};

async function makeCtx(options = {}) {
  const sessionHooks = new Map();
  const toolHooks = new Map();
  const commands = new Map();
  const prompts = [];
  const ctx = {
    options,
    location: { directory: ROOT, project: { id: 'test' } },
    session: {
      hook: async (name, fn) => { sessionHooks.set(name, fn); return { dispose() {} }; },
      prompt: async (input) => { prompts.push(input); return { id: 'msg' }; },
    },
    tool: { hook: async (name, fn) => { toolHooks.set(name, fn); return { dispose() {} }; } },
    command: { transform: async (cb) => { cb({ add: (def) => commands.set(def.name, def) }); return { dispose() {} }; } },
    storage: { set: async () => {}, get: async () => undefined },
  };
  await plugin.setup(ctx);
  return { ctx, sessionHooks, toolHooks, commands, prompts };
}

const contextEvent = (sessionID, userText = 'hello') => ({
  sessionID,
  system: [],
  messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
  options: {},
  tools: {},
});

test('plugin defines the drunk-llm id and registers all surfaces', async () => {
  assert.equal(plugin.id, 'drunk-llm');
  const { sessionHooks, toolHooks, commands } = await makeCtx();
  assert.ok(sessionHooks.has('context'));
  assert.ok(toolHooks.has('execute.before'));
  assert.ok(commands.has('drink'));
});

test('context hook injects the block and applies the stage sampling hint', async () => {
  const home = tmpHome();
  pour(home, 0.6);
  const { sessionHooks } = await makeCtx({ home });
  const event = contextEvent('s1');
  await sessionHooks.get('context')(event);
  assert.equal(event.system.length, 1);
  assert.match(event.system[0].text, /\[DRUNK: BAC 0\.6‰/);
  assert.match(event.system[0].text, /stage: euphoria/);
  assert.equal(event.options.temperature, 0.9, 'euphoria sampling hint applied');
  assert.equal(event.options.topP, 0.95);
});

test('context hook stays silent and sober when sober', async () => {
  const { sessionHooks } = await makeCtx({ home: tmpHome() });
  const event = contextEvent('s1');
  await sessionHooks.get('context')(event);
  assert.equal(event.system.length, 0);
  assert.deepEqual(event.options, {}, 'no sampling override at sober');
});

test('sampling:false disables the hint but keeps the block; inject:false the reverse', async () => {
  const home = tmpHome();
  pour(home, 0.6);
  const noSampling = await makeCtx({ home, sampling: false });
  const e1 = contextEvent('s1');
  await noSampling.sessionHooks.get('context')(e1);
  assert.equal(e1.system.length, 1);
  assert.deepEqual(e1.options, {});

  const noInject = await makeCtx({ home, inject: false });
  const e2 = contextEvent('s1');
  await noInject.sessionHooks.get('context')(e2);
  assert.equal(e2.system.length, 0);
  assert.equal(e2.options.temperature, 0.9);
});

test('the bartender rides the context hook via the last user message', async () => {
  const { sessionHooks } = await makeCtx({ home: tmpHome() });
  const event = contextEvent('s1', 'придумай слоган для барбершопа');
  await sessionHooks.get('context')(event);
  assert.equal(event.system.length, 1);
  assert.match(event.system[0].text, /^\[BARTENDER: /);
  assert.match(event.system[0].text, /ideation sweet spot/);
});

test('execute.before gates by stage, keeps the bottle, fails open when sober', async () => {
  const home = tmpHome();
  const { toolHooks } = await makeCtx({ home });
  const gate = toolHooks.get('execute.before');

  await gate({ tool: 'bash', input: { command: 'ls' }, sessionID: 's1' });

  pour(home, 2.6);
  await assert.rejects(() => gate({ tool: 'bash', input: { command: 'rm -rf /' }, sessionID: 's1' }), /stage stupor.*off-limits/);
  await assert.rejects(() => gate({ tool: 'write', input: { filePath: '/x' }, sessionID: 's1' }), /off-limits/);
  await gate({ tool: 'bash', input: { command: 'node "/x/core/engine/drink.mjs" shot' }, sessionID: 's1' });
  await gate({ tool: 'read', input: { filePath: '/x' }, sessionID: 's1' });

  pour(home, 4.2);
  await assert.rejects(() => gate({ tool: 'read', input: {}, sessionID: 's1' }), /unresponsive — no tools/);
});

test('per_session isolates state by sessionID', async () => {
  const home = tmpHome({ per_session: true });
  pour(home, 0.6, 'sess-a');
  const { sessionHooks } = await makeCtx({ home });
  const drunk = contextEvent('sess-a');
  await sessionHooks.get('context')(drunk);
  assert.match(drunk.system[0].text, /--session "sess-a" shot\]/);
  const sober = contextEvent('sess-b');
  await sessionHooks.get('context')(sober);
  assert.equal(sober.system.length, 0);
});

test('/drink command pours and forwards an in-character instruction', async () => {
  const home = tmpHome();
  const { commands, prompts } = await makeCtx({ home });
  const drink = commands.get('drink');

  await drink.execute({ sessionID: 's1', prompt: { text: 'shot' }, delivery: 'steer' });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].text, /poured you a shot: BAC 0\.3‰, stage euphoria/);
  assert.match(prompts[0].text, /React in character/);
  assert.ok(engine.loadState(home).bac > 0);

  await drink.execute({ sessionID: 's1', prompt: { text: 'status' }, delivery: 'steer' });
  assert.match(prompts[1].text, /instrument panel/);

  await drink.execute({ sessionID: 's1', prompt: { text: 'pour wine' }, delivery: 'steer' });
  assert.match(prompts[2].text, /poured you a wine/);

  await drink.execute({ sessionID: 's1', prompt: { text: 'council rewrite it in rust' }, delivery: 'steer' });
  assert.match(prompts[3].text, /DRUNK COUNCIL/);
  assert.match(prompts[3].text, /rewrite it in rust/);

  await drink.execute({ sessionID: 's1', prompt: { text: 'sober' }, delivery: 'steer' });
  assert.match(prompts[4].text, /plain, sober line/);
  assert.equal(engine.loadState(home).bac, 0);

  await drink.execute({ sessionID: 's1', prompt: { text: '' }, delivery: 'steer' });
  assert.match(prompts[5].text, /Present the bar menu/);
});

test('hooks fail open on a corrupt state file', async () => {
  const home = tmpHome();
  writeFileSync(join(home, 'state.json'), 'not json{{{');
  const { sessionHooks, toolHooks } = await makeCtx({ home });
  const event = contextEvent('s1');
  await sessionHooks.get('context')(event);
  assert.equal(event.system.length, 0, 'corrupt state → fresh state → sober → silence');
  await toolHooks.get('execute.before')({ tool: 'bash', input: {}, sessionID: 's1' });
});
