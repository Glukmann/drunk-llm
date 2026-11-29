import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const engine = await import(ENGINE);

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = (override) => {
  const home = mkdtempSync(join(tmpdir(), 'drunk-session-'));
  if (override !== undefined) writeFileSync(join(home, 'config.json'), JSON.stringify(override));
  return home;
};

test('stateHome routes only when per_session is on and a session id exists', () => {
  const cfgOn = { per_session: true };
  const cfgOff = { per_session: false };
  assert.equal(engine.stateHome('/h', 'abc', cfgOff), '/h');
  assert.equal(engine.stateHome('/h', null, cfgOn), '/h');
  const a = engine.stateHome('/h', 'abc', cfgOn);
  assert.match(a, /^\/h\/sessions\/s_[0-9a-f]{16}$/);
  assert.equal(a, engine.stateHome('/h', 'abc', cfgOn), 'stable hash');
  assert.notEqual(a, engine.stateHome('/h', 'abd', cfgOn), 'distinct per id');
});

test('CLI isolates session state while keeping the config shared', () => {
  const home = tmpHome({ per_session: true, shot_default_delta: 0.5 });
  const envA = { ...process.env, DRUNK_LLM_HOME: home, DRUNK_LLM_SESSION: 'alpha' };

  const poured = run(['shot'], { env: envA });
  assert.match(poured.stdout, /BAC 0\.5‰/, 'home config override applies to session state');
  assert.ok(!existsSync(join(home, 'state.json')), 'global state untouched');

  const statusA = run(['status'], { env: envA });
  assert.match(statusA.stdout, /BAC 0\.5‰/);
  const statusGlobal = run(['status'], { env: { ...process.env, DRUNK_LLM_HOME: home } });
  assert.match(statusGlobal.stdout, /BAC 0‰/, 'no session id → global state, still sober');

  const envB = { ...process.env, DRUNK_LLM_HOME: home, DRUNK_LLM_SESSION: 'beta' };
  assert.match(run(['status'], { env: envB }).stdout, /BAC 0‰/, 'sessions are isolated');

  run(['sober'], { env: envA });
  assert.match(run(['status'], { env: envA }).stdout, /BAC 0‰/);
});

test('--session flag beats env and works for pour/preset', () => {
  const home = tmpHome({ per_session: true });
  const env = { ...process.env, DRUNK_LLM_HOME: home, DRUNK_LLM_SESSION: 'env-session' };
  run(['pour', 'wine', '--session', 'flagged'], { env });
  assert.match(run(['status', '--session', 'flagged'], { env }).stdout, /BAC 0\.34‰/);
  assert.match(run(['status'], { env }).stdout, /BAC 0‰/, 'env session untouched when flag wins');

  const preset = run(['preset', 'ideation', '--session', 'flagged'], { env });
  assert.match(preset.stdout, /poured 1 → BAC 0\.64‰/, 'tops up the session that already had wine');
});

test('hook inject renders the session state and a session-carrying self-serve line', () => {
  const home = tmpHome({ per_session: true });
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['shot', '--session', 'sess-1'], { env });

  const drunk = run(['hook', 'inject'], { env, input: JSON.stringify({ session_id: 'sess-1' }) });
  assert.match(drunk.stdout, /\[DRUNK: BAC 0\.3‰/);
  assert.match(drunk.stdout, /--session "sess-1" shot\]/);

  const sober = run(['hook', 'inject'], { env, input: JSON.stringify({ session_id: 'sess-2' }) });
  assert.equal(sober.stdout.trim(), '', 'other session stays sober');
});

test('hook gate reads the session state and revives with the session flag', () => {
  const home = tmpHome({ per_session: true });
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  for (let i = 0; i < 9; i++) run(['shot', '--session', 'heavy'], { env });

  const blocked = run(['hook', 'gate'], { env, input: JSON.stringify({ session_id: 'heavy', tool_name: 'Bash', tool_input: { command: 'ls' } }) });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /--session "heavy" sober/);

  const fine = run(['hook', 'gate'], { env, input: JSON.stringify({ session_id: 'light', tool_name: 'Bash', tool_input: { command: 'ls' } }) });
  assert.equal(fine.status, 0, 'sober session is not gated');
});

test('default stays the shared organism: session ids are ignored when off', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  run(['shot'], { env });
  const injected = run(['hook', 'inject'], { env, input: JSON.stringify({ session_id: 'anything' }) });
  assert.match(injected.stdout, /\[DRUNK: BAC 0\.3‰/, 'global state serves every session');
  assert.doesNotMatch(injected.stdout, /--session/);
  assert.ok(!existsSync(join(home, 'sessions')), 'no session dirs created');
});

test('openclaw adapter isolates sessions and carries the flag in the block', async () => {
  const plugin = (await import(join(ROOT, 'adapters', 'openclaw', 'index.mjs'))).default;
  const home = tmpHome({ per_session: true });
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
  const inject = hooks.get('before_prompt_build');

  await drink.handler({ args: 'shot', sessionKey: 'agent:main:chat-a' });
  const a = await inject({ currentUserMessage: 'hi', prompt: '' }, { trigger: 'user', sessionKey: 'agent:main:chat-a' });
  assert.match(a.appendSystemContext, /\[DRUNK: BAC 0\.3‰/);
  assert.match(a.appendSystemContext, /--session "agent:main:chat-a" shot\]/);

  const b = await inject({ currentUserMessage: 'hi', prompt: '' }, { trigger: 'user', sessionKey: 'agent:main:chat-b' });
  assert.equal(b, undefined, 'chat-b is sober');

  await drink.handler({ args: 'pour wine', sessionKey: 'agent:main:chat-b' });
  await drink.handler({ args: 'sober', sessionKey: 'agent:main:chat-a' });
  const bAfter = await inject({ currentUserMessage: 'hi', prompt: '' }, { trigger: 'user', sessionKey: 'agent:main:chat-b' });
  assert.match(bAfter.appendSystemContext, /BAC 0\.34‰/, 'sobering chat-a left chat-b alone');
});
