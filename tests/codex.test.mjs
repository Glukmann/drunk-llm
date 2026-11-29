import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER = join(ROOT, 'adapters', 'codex');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-codex-'));

test('hooks.json puts the events at the root, Claude-style, without a wrapper', () => {
  const hooks = JSON.parse(readFileSync(join(ADAPTER, 'hooks.json'), 'utf8'));
  assert.ok(!('hooks' in hooks), 'no top-level "hooks" key — that is the Codex difference');
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse']) {
    assert.ok(Array.isArray(hooks[event]) && hooks[event].length > 0, event);
  }
  assert.match(hooks.PreToolUse[0].matcher, /Bash/);
  assert.match(hooks.PreToolUse[0].hooks[0].command, /hook gate-codex/);
  assert.match(hooks.UserPromptSubmit[0].hooks[0].command, /hook inject/);
  assert.match(hooks.SessionStart[0].hooks[0].command, /hook session .*system\.md/);
  for (const event of Object.keys(hooks)) {
    assert.match(hooks[event][0].hooks[0].command, /\$HOME\/\.codex\/hooks\/drunk-llm\/engine\/drink\.mjs/);
  }
});

test('prompts mirror the claude command set with the codex install path', () => {
  const claude = readdirSync(join(ROOT, 'adapters', 'claude-code', 'commands')).filter((f) => f.endsWith('.md')).sort();
  const codex = readdirSync(join(ADAPTER, 'prompts')).filter((f) => f.endsWith('.md')).sort();
  assert.deepEqual(codex, claude);
  for (const f of codex) {
    const text = readFileSync(join(ADAPTER, 'prompts', f), 'utf8');
    assert.match(text, /\$HOME\/\.codex\/hooks\/drunk-llm\/engine\/drink\.mjs/, f);
    assert.doesNotMatch(text, /CLAUDE_PLUGIN_ROOT/, f);
  }
});

test('gate-codex speaks the JSON decision protocol', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  for (let i = 0; i < 9; i++) run(['shot'], { env });

  const blocked = run(['hook', 'gate-codex'], {
    env,
    input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'rm -rf /tmp/x' } }),
  });
  assert.equal(blocked.status, 0, 'codex blocks via JSON, not exit codes');
  const decision = JSON.parse(blocked.stdout);
  assert.equal(decision.decision, 'block');
  assert.match(decision.reason, /stupor/);
  assert.match(decision.reason, /off-limits/);

  const selfServe = run(['hook', 'gate-codex'], {
    env,
    input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'node "/x/core/engine/drink.mjs" shot' } }),
  });
  assert.equal(selfServe.status, 0);
  assert.equal(selfServe.stdout.trim(), '', 'the bottle stays allowed');

  const junk = run(['hook', 'gate-codex'], { env, input: 'not json' });
  assert.equal(junk.status, 0);
  assert.equal(junk.stdout.trim(), '', 'malformed stdin fails open');
});

test('gate-codex stays silent when sober and at warn stages', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const sober = run(['hook', 'gate-codex'], { env, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }) });
  assert.equal(sober.stdout.trim(), '');

  for (let i = 0; i < 7; i++) run(['shot'], { env }); // 2.1‰ → confusion (warn)
  const warn = run(['hook', 'gate-codex'], { env, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }) });
  assert.equal(warn.status, 0);
  assert.equal(warn.stdout.trim(), '', 'warn allows silently in the JSON protocol');
});

test('gate-codex blocks everything at coma with the revive hint', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  for (let i = 0; i < 14; i++) run(['shot'], { env }); // 4.2‰ → coma
  const blocked = run(['hook', 'gate-codex'], { env, input: JSON.stringify({ tool_name: 'Read', tool_input: {} }) });
  const decision = JSON.parse(blocked.stdout);
  assert.equal(decision.decision, 'block');
  assert.match(decision.reason, /unresponsive — no tools/);
  assert.match(decision.reason, /sober/);
});

test('the exit-2 gate is untouched by the shared verdict refactor', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  for (let i = 0; i < 9; i++) run(['shot'], { env });
  const blocked = run(['hook', 'gate'], {
    env,
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }),
  });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /^\[DRUNK\] stage stupor: too drunk to type straight/);
});
