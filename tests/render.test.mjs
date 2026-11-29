import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStages, renderPersona, renderBlock } from '../core/engine/drink.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERSONAS = join(ROOT, 'core', 'personas');
const stages = loadStages();
const byId = Object.fromEntries(stages.map((s) => [s.id, s]));
const computed = { bac: 0.9, branch: 'rising', hours_since_shot: 0.2 };
const flags = { branch: 'rising', hangxiety: false, tolerance_mult: 1 };
const ENGINE = '/x/core/engine/drink.mjs';

test('block carries bac, branch, stage, directives and engine path', () => {
  const block = renderBlock(byId.euphoria, computed, flags, 'PERSONA TEXT', ENGINE);
  assert.match(block, /^\[DRUNK: /);
  assert.match(block, /BAC 0\.9‰/);
  assert.match(block, /↑rising/);
  assert.match(block, /stage: euphoria/);
  assert.match(block, /hedging banned/);
  assert.match(block, /confidence 0\.9/);
  assert.match(block, /risk 0\.8/);
  assert.match(block, /self-praise on/);
  assert.match(block, /PERSONA TEXT/);
  assert.ok(block.includes(ENGINE));
  assert.match(block, /shot\]$/);
});

test('sober stage renders nothing', () => {
  const block = renderBlock(byId.sober, { bac: 0, branch: 'falling', hours_since_shot: null }, flags, '', ENGINE);
  assert.equal(block, '');
});

test('missing persona text still renders a directives-only block', () => {
  const block = renderBlock(byId.euphoria, computed, flags, '', ENGINE);
  assert.match(block, /stage: euphoria/);
  assert.match(block, /self-serve/);
});

test('falling branch renders the down arrow', () => {
  const block = renderBlock(byId.euphoria, { ...computed, branch: 'falling' }, flags, '', ENGINE);
  assert.match(block, /↓falling/);
});

test('stupor block summarizes its block-list tool policy', () => {
  const block = renderBlock(byId.stupor, { ...computed, bac: 3.0 }, flags, '', ENGINE);
  assert.match(block, /tools: no Bash\/Edit\/Write/);
});

test('renderPersona reads the fragment and appends hangxiety when flagged', () => {
  const text = renderPersona('euphoria', { hangxiety: false }, PERSONAS);
  assert.ok(text.length > 0, 'euphoria fragment exists');
  const hung = renderPersona('euphoria', { hangxiety: true }, PERSONAS);
  assert.ok(hung.length > text.length, 'hangxiety appended');
});

test('renderPersona returns empty string for a missing fragment', () => {
  const empty = mkdtempSync(join(tmpdir(), 'drunk-personas-'));
  assert.equal(renderPersona('euphoria', { hangxiety: false }, empty), '');
  assert.equal(renderPersona('euphoria', { hangxiety: true }, empty), '');
});
