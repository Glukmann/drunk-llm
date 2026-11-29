import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const ADAPTER = join(ROOT, 'adapters', 'gemini');
const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-gemini-'));
const run = (args, { home, input, env } = {}) =>
  spawnSync(process.execPath, [ENGINE, ...args], {
    env: { ...process.env, DRUNK_LLM_HOME: home, ...env },
    input: typeof input === 'string' ? input : JSON.stringify(input ?? {}),
    encoding: 'utf8',
  });
const setBac = (home, bac) => {
  const now = Date.now();
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    bac, updated_at: now, last_shot_at: now,
    peak: { bac, at: now }, shots: [{ at: now, delta: bac }], sobered_at: null,
  }));
};
const inject = (home, input) => run(['hook', 'inject-gemini'], { home, input });
const gate = (home, input) => run(['hook', 'gate-gemini'], { home, input });
const shell = (command) => ({ tool_name: 'run_shell_command', tool_input: { command } });

test('inject-gemini: sober prints {} and exits 0', () => {
  const home = tmpHome();
  const r = inject(home, { prompt: 'hi', session_id: 's1' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '{}');
});

test('inject-gemini: drunk wraps the block in additionalContext JSON', () => {
  const home = tmpHome();
  setBac(home, 0.6);
  const r = inject(home, { prompt: 'hello', session_id: 's1' });
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'BeforeAgent');
  assert.match(out.hookSpecificOutput.additionalContext, /^\[DRUNK: /);
  assert.match(out.hookSpecificOutput.additionalContext, /stage: euphoria/);
});

test('inject-gemini: bartender advice rides the same JSON', () => {
  const home = tmpHome();
  setBac(home, 0.3);
  const out = JSON.parse(inject(home, { prompt: 'brainstorm names for a coffee brand' }).stdout);
  assert.match(out.hookSpecificOutput.additionalContext, /\[BARTENDER: /);
});

test('inject-gemini: malformed stdin fails open with {}', () => {
  const home = tmpHome();
  const r = inject(home, '{{{');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '{}');
});

test('gate-gemini: sober allows with a clean decision', () => {
  const home = tmpHome();
  const out = JSON.parse(gate(home, shell('ls')).stdout);
  assert.equal(out.decision, 'allow');
  assert.equal(out.systemMessage, undefined);
});

test('gate-gemini: confusion allows but warns via systemMessage', () => {
  const home = tmpHome();
  setBac(home, 2.0);
  const out = JSON.parse(gate(home, shell('ls')).stdout);
  assert.equal(out.decision, 'allow');
  assert.match(out.systemMessage, /motor skills shaky/);
});

test('gate-gemini: stupor denies with the Gemini tool name in the reason', () => {
  const home = tmpHome();
  setBac(home, 3.0);
  const out = JSON.parse(gate(home, shell('ls')).stdout);
  assert.equal(out.decision, 'deny');
  assert.match(out.reason, /run_shell_command is off-limits/);
  assert.ok(out.systemMessage.length > 0);
  for (const tool of ['write_file', 'replace']) {
    const denied = JSON.parse(gate(home, { tool_name: tool, tool_input: {} }).stdout);
    assert.equal(denied.decision, 'deny', tool);
  }
});

test('gate-gemini: ungated tools pass at stupor', () => {
  const home = tmpHome();
  setBac(home, 3.0);
  const out = JSON.parse(gate(home, { tool_name: 'read_file', tool_input: {} }).stdout);
  assert.equal(out.decision, 'allow');
});

test('gate-gemini: the bottle stays reachable at stupor, blocked in coma', () => {
  const home = tmpHome();
  setBac(home, 3.0);
  const bottle = JSON.parse(gate(home, shell('node /x/core/engine/drink.mjs shot')).stdout);
  assert.equal(bottle.decision, 'allow');
  setBac(home, 4.0);
  const coma = JSON.parse(gate(home, shell('node /x/core/engine/drink.mjs shot')).stdout);
  assert.equal(coma.decision, 'deny');
});

test('gate-gemini: malformed stdin fails open with {}', () => {
  const home = tmpHome();
  setBac(home, 4.0);
  const r = gate(home, 'not json');
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '{}');
});

test('per_session: the payload session_id routes the gate to session state', () => {
  const home = tmpHome();
  writeFileSync(join(home, 'config.json'), JSON.stringify({ per_session: true }));
  const env = { DRUNK_LLM_SESSION: 'gem-session-1' };
  for (let i = 0; i < 10; i += 1) run(['shot'], { home, env });
  const denied = JSON.parse(gate(home, { ...shell('ls'), session_id: 'gem-session-1' }).stdout);
  assert.equal(denied.decision, 'deny', 'session state is stupor');
  const globalOut = JSON.parse(gate(home, shell('ls')).stdout);
  assert.equal(globalOut.decision, 'allow', 'global state stays sober');
});

test('extension manifest: name, version and context file', () => {
  const manifest = JSON.parse(readFileSync(join(ADAPTER, 'gemini-extension.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'drunk-llm');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.contextFileName, 'GEMINI.md');
  assert.ok(existsSync(join(ADAPTER, 'GEMINI.md')));
});

test('extension hooks.json: wrapped schema, both events, extensionPath commands', () => {
  const file = JSON.parse(readFileSync(join(ADAPTER, 'hooks', 'hooks.json'), 'utf8'));
  assert.ok(file.description.length > 0, 'description is required at the root');
  const events = file.hooks;
  assert.ok(Array.isArray(events.BeforeAgent) && events.BeforeAgent.length > 0);
  assert.ok(Array.isArray(events.BeforeTool) && events.BeforeTool.length > 0);
  assert.equal(events.BeforeTool[0].matcher, 'run_shell_command|write_file|replace');
  const serialized = JSON.stringify(events);
  assert.ok(serialized.includes('hook inject-gemini'));
  assert.ok(serialized.includes('hook gate-gemini'));
  assert.ok(serialized.includes('${extensionPath}/core/engine/drink.mjs'));
});

test('seven drink commands as TOML with engine paths', () => {
  const dir = join(ADAPTER, 'commands', 'drink');
  const tomls = readdirSync(dir).filter((f) => f.endsWith('.toml')).sort();
  assert.deepEqual(tomls, ['bac.toml', 'bar.toml', 'council.toml', 'pour.toml', 'preset.toml', 'shot.toml', 'sober.toml']);
  for (const f of tomls) {
    const text = readFileSync(join(dir, f), 'utf8');
    assert.match(text, /description = "/, f);
    assert.match(text, /prompt = """/, f);
    assert.ok(text.includes('.gemini/extensions/drunk-llm/core/engine/drink.mjs'), f);
    assert.ok(text.includes('run_shell_command'), f);
  }
});
