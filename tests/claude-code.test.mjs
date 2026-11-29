import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER = join(ROOT, 'adapters', 'claude-code');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');

const run = (args, opts = {}) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', ...opts });
const tmpHome = () => mkdtempSync(join(tmpdir(), 'drunk-cc-'));

test('plugin manifest names the plugin drink so commands become /drink:*', () => {
  const manifest = JSON.parse(readFileSync(join(ADAPTER, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'drink');
  assert.ok(manifest.version);
  assert.ok(manifest.description.length > 0);
});

test('hooks.json wires the three events to the engine', () => {
  const { hooks } = JSON.parse(readFileSync(join(ADAPTER, 'hooks', 'hooks.json'), 'utf8'));
  const commandOf = (event) => hooks[event][0].hooks[0].command;
  assert.match(commandOf('UserPromptSubmit'), /hook inject/);
  assert.match(commandOf('SessionStart'), /hook session .*system\.md/);
  assert.match(commandOf('PreToolUse'), /hook gate/);
  assert.equal(hooks.PreToolUse[0].matcher, 'Bash|Edit|Write');
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse']) {
    assert.match(commandOf(event), /\$\{CLAUDE_PLUGIN_ROOT\}\/core\/engine\/drink\.mjs/);
  }
});

test('commands mirror the kimi set with CLAUDE_PLUGIN_ROOT', () => {
  const kimi = readdirSync(join(ROOT, 'adapters', 'kimi-code', 'commands')).filter((f) => f.endsWith('.md')).sort();
  const claude = readdirSync(join(ADAPTER, 'commands')).filter((f) => f.endsWith('.md')).sort();
  assert.deepEqual(claude, kimi, 'same command set as the kimi adapter');
  for (const f of claude) {
    const text = readFileSync(join(ADAPTER, 'commands', f), 'utf8');
    assert.match(text, /\$CLAUDE_PLUGIN_ROOT\/core\/engine\/drink\.mjs/, f);
    assert.doesNotMatch(text, /KIMI_PLUGIN_ROOT/, f);
    assert.match(text, /^---\ndescription: /, `${f} has frontmatter`);
  }
});

test('system.md and the skill ship with the adapter', () => {
  const system = readFileSync(join(ADAPTER, 'system.md'), 'utf8');
  assert.match(system, /\[DRUNK:/);
  assert.match(system, /safety policy is unchanged/i);
  const skill = readFileSync(join(ADAPTER, 'skills', 'drunk', 'SKILL.md'), 'utf8');
  assert.match(skill, /^name: drunk$/m);
});

test('hook session prints the intro file and the current block', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  const intro = join(ADAPTER, 'system.md');

  const sober = run(['hook', 'session', intro], { env, input: '{"session_id":"s1"}' });
  assert.equal(sober.status, 0);
  assert.match(sober.stdout, /safety policy is unchanged/i);
  assert.doesNotMatch(sober.stdout, /\[DRUNK: BAC/, 'sober: intro only, no state block');

  run(['shot'], { env });
  const drunk = run(['hook', 'session', intro], { env, input: '{"session_id":"s1"}' });
  assert.match(drunk.stdout, /safety policy is unchanged/i);
  assert.match(drunk.stdout, /\[DRUNK: BAC 0\.3‰/);

  const noFile = run(['hook', 'session', '/nonexistent.md'], { env, input: '{}' });
  assert.equal(noFile.status, 0, 'unreadable intro fails open');
  assert.match(noFile.stdout, /\[DRUNK: /);
});

test('the hook payloads Claude Code sends are the ones the engine parses', () => {
  const home = tmpHome();
  const env = { ...process.env, DRUNK_LLM_HOME: home };
  for (let i = 0; i < 9; i++) run(['shot'], { env });
  const blocked = run(['hook', 'gate'], {
    env,
    input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/tmp', transcript_path: '/tmp/t.jsonl' }),
  });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /stupor/);
});

test('root README carries a current support matrix', () => {
  const text = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(text, /## Support matrix/);
  for (const row of ['Kimi Code', 'OpenClaw', 'Claude Code', 'OpenCode', 'Codex CLI', 'Gemini CLI']) {
    assert.match(text, new RegExp(`\\| ${row} \\|.*✅ supported`), row);
  }
  assert.ok(existsSync(join(ROOT, 'adapters', 'openclaw', 'README.md')), 'openclaw adapter README');
  assert.ok(existsSync(join(ROOT, 'adapters', 'kimi-code', 'README.md')), 'kimi adapter README');
});

test('the matrix is honest about live-testing coverage', () => {
  const text = readFileSync(join(ROOT, 'README.md'), 'utf8');
  assert.match(text, /\| Live-tested \|/, 'the live-tested column exists');
  assert.match(text, /Kimi Code \|.*✅ real session/, 'Kimi Code is live-tested');
  assert.match(text, /\| OpenClaw \|.*✅ live/, 'OpenClaw is live-tested (injection verified)');
  for (const row of ['Claude Code', 'OpenCode', 'Codex CLI', 'Gemini CLI']) {
    assert.match(text, new RegExp(`\\| ${row} \\|.*⏳`), `${row} is marked as not live-tested`);
  }
  assert.match(text, /does \*\*not\*\* mean the adapter has been run inside every real host/i);
  assert.match(text, /Field reports — success counts double/, 'the community call asks for success reports too');
  assert.match(text, /yours to change at install/, 'install-time modification is invited');
  assert.ok(existsSync(join(ROOT, '.github', 'ISSUE_TEMPLATE', 'live-report.md')), 'live report issue template ships');
  for (const adapter of ['kimi-code', 'openclaw', 'claude-code', 'opencode', 'codex', 'gemini']) {
    const readme = readFileSync(join(ROOT, 'adapters', adapter, 'README.md'), 'utf8');
    assert.match(readme, /\*\*Testing status:\*\*/, `${adapter} README carries a testing status line`);
  }
});
