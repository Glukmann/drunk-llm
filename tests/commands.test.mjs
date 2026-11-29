import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMMANDS = join(dirname(fileURLToPath(import.meta.url)), '..', 'adapters', 'kimi-code', 'commands');
const NAMES = ['shot', 'sober', 'bac', 'bar', 'council'];
const read = (n) => readFileSync(join(COMMANDS, `${n}.md`), 'utf8');

test('all five command files exist', () => {
  for (const n of NAMES) assert.ok(existsSync(join(COMMANDS, `${n}.md`)), n);
});

test('every command has a frontmatter description and references the engine', () => {
  for (const n of NAMES) {
    const text = read(n);
    const fm = text.match(/^---\n([\s\S]*?)\n---/);
    assert.ok(fm, `${n}: frontmatter block`);
    assert.match(fm[1], /^description:\s*\S+/m, `${n}: description`);
    assert.ok(text.includes('core/engine/drink.mjs'), `${n}: engine reference`);
  }
});

test('shot passes arguments through to the engine', () => {
  assert.ok(read('shot').includes('$ARGUMENTS'));
});

test('council pins the three-phase Greek workflow', () => {
  const text = read('council');
  assert.ok(text.includes('council $ARGUMENTS'), 'delegates to the engine council command');
  assert.match(text, /three states|every hearing/i);
  assert.match(text, /verbatim/);
  assert.match(text, /synthesis table/);
  assert.match(text, /stands every council/);
});
