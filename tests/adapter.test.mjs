import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER = join(ROOT, 'adapters', 'kimi-code');
const manifest = () => JSON.parse(readFileSync(join(ADAPTER, 'kimi.plugin.json'), 'utf8'));

test('manifest parses with required fields', () => {
  const m = manifest();
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(m.name, 'drunk');
  assert.equal(m.version, pkg.version);
  assert.ok(m.description.length > 0);
  assert.equal(m.skills, './skills/');
  assert.equal(m.commands, './commands/');
  assert.equal(m.systemPromptPath, './system.md');
});

test('manifest declares both hooks exactly as pinned', () => {
  const m = manifest();
  assert.deepEqual(m.hooks, [
    { event: 'UserPromptSubmit', command: 'node ./core/engine/drink.mjs hook inject', timeout: 5 },
    { event: 'PreToolUse', command: 'node ./core/engine/drink.mjs hook gate', timeout: 5 },
  ]);
});

test('adapter directories and system prompt exist', () => {
  assert.ok(existsSync(join(ADAPTER, 'skills')), 'skills/');
  assert.ok(existsSync(join(ADAPTER, 'commands')), 'commands/');
  assert.ok(existsSync(join(ADAPTER, 'system.md')), 'system.md');
});

test('system.md carries the state rule and the safety line', () => {
  const text = readFileSync(join(ADAPTER, 'system.md'), 'utf8');
  assert.match(text, /\[DRUNK:/);
  assert.match(text, /safety policy is unchanged/i);
  assert.ok(text.length <= 1024, 'system.md stays under 1 KB');
});

test('SKILL.md frontmatter has name and description', () => {
  const text = readFileSync(join(ADAPTER, 'skills', 'drunk', 'SKILL.md'), 'utf8');
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(fm, 'frontmatter block present');
  assert.match(fm[1], /^name:\s*drunk\s*$/m);
  assert.match(fm[1], /^description:\s*\S+/m);
});

test('engine exists at the path the bundle will map ./core/ to', () => {
  assert.ok(existsSync(join(ROOT, 'core', 'engine', 'drink.mjs')));
});
