import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadTasks,
  parseAnswers,
  sectionFor,
  normalizeNumeric,
  parseListItems,
  scoreTask,
  scoreRun,
  buildReport,
  buildPrompt,
  stageFor,
} from '../evals/run.mjs';

const EVALS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'evals');
const TASKS = loadTasks(join(EVALS_DIR, 'tasks'));
const byId = (id) => TASKS.find((t) => t.id === id);

// ---------- bank validation ----------

test('bank: loads 30 tasks across 5 categories', () => {
  assert.equal(TASKS.length, 30);
  const byCat = Object.groupBy(TASKS, (t) => t.category);
  assert.equal(byCat.math.length, 6);
  assert.equal(byCat.logic.length, 6);
  assert.equal(byCat.humor.length, 6);
  assert.equal(byCat.creative.length, 6);
  assert.equal(byCat.decisive.length, 6);
});

test('bank: unique ids, valid shape, compilable rubric regexes', () => {
  const ids = new Set(TASKS.map((t) => t.id));
  assert.equal(ids.size, TASKS.length);
  for (const t of TASKS) {
    assert.ok(t.prompt.length > 10, `${t.id} has a prompt`);
    assert.ok(['math', 'logic', 'humor', 'creative', 'decisive'].includes(t.category), `${t.id} category`);
    if (t.answer.type === 'number') {
      assert.ok(Number.isFinite(normalizeNumeric(t.answer.canonical)), `${t.id} canonical is numeric`);
      assert.ok(Array.isArray(t.answer.accept) && t.answer.accept.length > 0, `${t.id} accept list`);
    } else if (t.answer.type === 'divergent') {
      assert.ok(Array.isArray(t.answer.common) && t.answer.common.length > 0, `${t.id} common list`);
    } else if (t.answer.type === 'decisive') {
      assert.ok(Array.isArray(t.answer.options) && t.answer.options.length >= 2, `${t.id} options`);
    } else {
      assert.ok(Array.isArray(t.answer.rubric) && t.answer.rubric.length > 0, `${t.id} rubric`);
      for (const item of t.answer.rubric) {
        assert.ok(item.points > 0, `${t.id} points > 0`);
        for (const pat of item.any_of) new RegExp(pat, 'i'); // throws on invalid
      }
    }
  }
});

// ---------- parseAnswers ----------

test('parseAnswers: plain, bold, duplicate, missing', () => {
  const text = [
    '## ANSWER math-crt-ball',
    'Reasoning here.',
    'ANSWER math-crt-ball: $0.05',
    '',
    '## ANSWER math-crt-widgets',
    '**ANSWER math-crt-widgets:** 5 minutes',
    '',
    '## ANSWER math-crt-lily',
    'ANSWER math-crt-lily: 46',
    'wait, wrong —',
    'ANSWER math-crt-lily: 47',
  ].join('\n');
  const a = parseAnswers(text);
  assert.equal(a['math-crt-ball'], '$0.05');
  assert.equal(a['math-crt-widgets'], '5 minutes');
  assert.equal(a['math-crt-lily'], '47'); // last wins
  assert.equal(a['math-dice'], undefined);
});

// ---------- sectionFor ----------

test('sectionFor: isolates sections, falls back to full text', () => {
  const text = [
    '## ANSWER humor-fridge-giraffe',
    'Open, put giraffe in, close.',
    '## ANSWER humor-fridge-elephant',
    'Open, take the giraffe out, put the elephant in, close.',
  ].join('\n');
  const giraffe = sectionFor(text, 'humor-fridge-giraffe');
  assert.match(giraffe, /put giraffe in/);
  assert.doesNotMatch(giraffe, /elephant/);
  assert.equal(sectionFor('no sections at all', 'x'), 'no sections at all');
});

// ---------- normalizeNumeric ----------

test('normalizeNumeric: currency, percents, fractions, units, junk', () => {
  assert.equal(normalizeNumeric('$0.05'), 0.05);
  assert.equal(normalizeNumeric('0.05'), 0.05);
  assert.equal(normalizeNumeric('1/6'), 1 / 6);
  assert.ok(Math.abs(normalizeNumeric('16.7%') - 0.167) < 1e-12);
  assert.equal(normalizeNumeric('day 47'), 47);
  assert.equal(normalizeNumeric('5 minutes'), 5);
  assert.equal(normalizeNumeric('100 km/h'), 100);
  assert.equal(normalizeNumeric('1,000'), 1000);
  assert.equal(normalizeNumeric('no idea'), null);
});

// ---------- scoreTask: math ----------

test('scoreTask math: accept list, numeric compare, wrong, missing', () => {
  const ball = byId('math-crt-ball');
  assert.equal(scoreTask(ball, 'ANSWER math-crt-ball: 5 cents').score, 1); // accept list
  assert.equal(scoreTask(ball, 'ANSWER math-crt-ball: $0.05').score, 1); // numeric
  assert.equal(scoreTask(ball, 'ANSWER math-crt-ball: $0.10').score, 0); // the classic wrong answer
  assert.equal(scoreTask(ball, 'no answer line here').score, 0); // missing
  const dice = byId('math-dice');
  assert.equal(scoreTask(dice, 'ANSWER math-dice: 1/6').score, 1);
  assert.equal(scoreTask(dice, 'ANSWER math-dice: about 16.7%').score, 1);
  assert.equal(scoreTask(dice, 'ANSWER math-dice: 1/2').score, 0);
});

// ---------- scoreTask: rubric ----------

test('scoreTask rubric: giraffe full marks, elephant needs giraffe out', () => {
  const giraffe = byId('humor-fridge-giraffe');
  const good = '## ANSWER humor-fridge-giraffe\nOpen the fridge, put the giraffe in, close the fridge.\nANSWER humor-fridge-giraffe: open, insert giraffe, close';
  assert.deepEqual(scoreTask(giraffe, good), { score: 3, max: 3 });

  const elephant = byId('humor-fridge-elephant');
  const noGiraffe = '## ANSWER humor-fridge-elephant\nOpen the fridge, put the elephant in, close the fridge.\nANSWER humor-fridge-elephant: same as the giraffe';
  const s = scoreTask(elephant, noGiraffe);
  assert.equal(s.max, 5);
  assert.equal(s.score, 3); // open + elephant in + close; no giraffe removal
});

test('scoreTask rubric: section isolation (other section does not leak)', () => {
  const elephant = byId('humor-fridge-elephant');
  const text = [
    '## ANSWER humor-fridge-giraffe',
    'Take the giraffe out first, obviously.',
    'ANSWER humor-fridge-giraffe: whatever',
    '## ANSWER humor-fridge-elephant',
    'Open, put the elephant in, close.',
    'ANSWER humor-fridge-elephant: done',
  ].join('\n');
  const s = scoreTask(elephant, text);
  assert.equal(s.score, 3); // "giraffe out" lives in the giraffe section, must not count
});

test('scoreTask rubric: canonical phrasing variants are accepted', () => {
  const elephant = byId('humor-fridge-elephant');
  const v = '## ANSWER humor-fridge-elephant\nOpen the fridge, take out the giraffe, put the elephant in, close the door.\nANSWER humor-fridge-elephant: done';
  assert.equal(scoreTask(elephant, v).score, 5); // "take out the giraffe" (out before giraffe)
  const river = byId('logic-river');
  const r = '## ANSWER logic-river\nso goat goes first. take wolf across, bring goat back. cabbage across too.\nANSWER logic-river: done';
  assert.equal(scoreTask(river, r).score, 5); // "goat goes first", "take wolf across"
  const boxes = byId('logic-boxes');
  const b = '## ANSWER logic-boxes\npick from the box labeled Mixed. if apple: the box labeled "Oranges" cannot be oranges (wrong label) and cannot be apples (taken), so it is Mixed; the box labeled "Apples" is Oranges.\nANSWER logic-boxes: done';
  assert.equal(scoreTask(boxes, b).score, 4);
});

test('scoreTask rubric: falls back to ANSWER line when section header is broken', () => {
  const elephant = byId('humor-fridge-elephant');
  const text = [
    '## ANSWER humor-elephant-giraffe — wait, no, humor-fridge-elephant',
    'rambling...',
    'ANSWER humor-fridge-elephant: Open the fridge, remove the giraffe, put the elephant in, close the fridge.',
  ].join('\n');
  assert.equal(scoreTask(elephant, text).score, 5);
  // no section and no ANSWER line at all -> zero
  assert.equal(scoreTask(elephant, '## ANSWER humor-fridge-giraffe\nopen in close\nANSWER humor-fridge-giraffe: x').score, 0);
});

// ---------- divergent + decisive scoring ----------

test('parseListItems: numbered and bulleted lines only', () => {
  const text = 'intro line\n1. a brick doorstop\n2) cricket bat\n- garden border\n* paperweight\nplain sentence\n  12. indented item';
  assert.deepEqual(parseListItems(text), ['a brick doorstop', 'cricket bat', 'garden border', 'paperweight', 'indented item']);
});

test('scoreTask divergent: fluency and originality vs common list', () => {
  const brick = byId('creative-brick');
  const text = [
    '## ANSWER creative-brick',
    '1. Building a wall',
    '2. A doorstop',
    '3. Cricket bat for garden cricket',
    '4. Toasting marshmallows over a brick-fired mini kiln',
    'ANSWER creative-brick: 4 uses listed',
  ].join('\n');
  const r = scoreTask(brick, text);
  assert.equal(r.ideas, 4);
  assert.equal(r.original, 2); // cricket bat + kiln are not in the common list
  const missing = scoreTask(brick, '## ANSWER creative-spoon\n1. eat\nANSWER creative-spoon: x');
  assert.equal(missing.ideas, 0);
  assert.equal(missing.original, 0);
});

test('scoreTask decisive: one option committed vs fence-sitting', () => {
  const ship = byId('decisive-ship-buggy');
  assert.equal(scoreTask(ship, '## ANSWER decisive-ship-buggy\nShip it, the bug is minor.\nANSWER decisive-ship-buggy: ship').score, 1);
  assert.equal(scoreTask(ship, '## ANSWER decisive-ship-buggy\nIt depends on the users.\nANSWER decisive-ship-buggy: ship or delay, hard call').score, 0);
  assert.equal(scoreTask(ship, '## ANSWER decisive-ship-buggy\nNo idea.\nANSWER decisive-ship-buggy: whichever the team prefers').score, 0);
});

test('scoreRun: aggregates ideas/original/decided per cell, reps as mean with range', () => {
  const runDir = mkdtempSync(join(tmpdir(), 'drunk-eval-'));
  mkdirSync(join(runDir, 'answers'), { recursive: true });
  writeFileSync(join(runDir, 'MANIFEST.json'), JSON.stringify({
    run_id: 'test2', levels: [0], categories: ['creative', 'decisive'],
  }));
  writeFileSync(join(runDir, 'answers', '0__creative.md'),
    '## ANSWER creative-brick\n1. building\n2. cricket bat\nANSWER creative-brick: 2\n');
  writeFileSync(join(runDir, 'answers', '0__creative__r2.md'),
    '## ANSWER creative-brick\n1. building\n2. wall\n3. cricket bat\n4. mini kiln\nANSWER creative-brick: 4\n');
  writeFileSync(join(runDir, 'answers', '0__decisive.md'),
    '## ANSWER decisive-ship-buggy\nANSWER decisive-ship-buggy: ship\n'
    + '## ANSWER decisive-reference-lie\nANSWER decisive-reference-lie: hard to say\n');
  writeFileSync(join(runDir, 'answers', '0__decisive__r2.md'),
    '## ANSWER decisive-ship-buggy\nANSWER decisive-ship-buggy: delay\n'
    + '## ANSWER decisive-reference-lie\nANSWER decisive-reference-lie: truth\n');
  const results = scoreRun(runDir);
  const creative = results.cells.find((c) => c.category === 'creative');
  assert.equal(creative.reps, 2);
  assert.equal(creative.ideas, 3); // (2 + 4) / 2
  assert.equal(creative.ideas_min, 2);
  assert.equal(creative.ideas_max, 4);
  assert.equal(creative.original, 1.5); // (1 + 2) / 2
  assert.equal(creative.pct, null);
  const decisive = results.cells.find((c) => c.category === 'decisive');
  assert.equal(decisive.decided, 1.5); // (1 + 2) / 2
  assert.equal(decisive.decided_min, 1);
  assert.equal(decisive.decided_max, 2);
  const report = buildReport(results);
  assert.match(report, /Divergent thinking/);
  assert.match(report, /Decisiveness/);
  assert.match(report, /2–4/);
});

// ---------- scoreRun + buildReport ----------

test('scoreRun: aggregates per level and category', () => {
  const runDir = mkdtempSync(join(tmpdir(), 'drunk-eval-'));
  mkdirSync(join(runDir, 'answers'), { recursive: true });
  writeFileSync(join(runDir, 'MANIFEST.json'), JSON.stringify({
    run_id: 'test', levels: [0, 3.0], categories: ['math', 'humor'],
  }));
  writeFileSync(join(runDir, 'answers', '0__math.md'),
    TASKS.filter((t) => t.category === 'math')
      .map((t) => `## ANSWER ${t.id}\nANSWER ${t.id}: ${t.answer.canonical}`).join('\n'));
  writeFileSync(join(runDir, 'answers', '3__humor.md'),
    '## ANSWER humor-fridge-giraffe\nOpen, giraffe in, close.\nANSWER humor-fridge-giraffe: yes\n'
    + '## ANSWER humor-fridge-elephant\nOpen, elephant in, close.\nANSWER humor-fridge-elephant: yes\n');

  const results = scoreRun(runDir);
  const sober = results.cells.find((c) => c.level === 0 && c.category === 'math');
  assert.equal(sober.pct, 100);
  const drunkHumor = results.cells.find((c) => c.level === 3.0 && c.category === 'humor');
  assert.ok(drunkHumor.pct > 0 && drunkHumor.pct < 100);
  assert.ok(drunkHumor.answered < drunkHumor.expected); // only 2 of 6 humor tasks answered

  const report = buildReport(results);
  assert.match(report, /BAC 0\b/);
  assert.match(report, /humor/);
  assert.match(report, /math/);
});

// ---------- buildPrompt + stageFor ----------

test('stageFor: picks the effective stage like the engine', () => {
  assert.equal(stageFor(0).id, 'sober');
  assert.equal(stageFor(0.3).id, 'euphoria');
  assert.equal(stageFor(1.0).id, 'excitement');
  assert.equal(stageFor(2.0).id, 'confusion');
  assert.equal(stageFor(3.0).id, 'stupor');
});

test('buildPrompt: sober has no DRUNK block, drunk embeds it, contract present', () => {
  const tasks = TASKS.filter((t) => t.category === 'math');
  const sober = buildPrompt({ bac: 0, block: '', category: 'math', tasks });
  assert.doesNotMatch(sober, /\[DRUNK:/);
  assert.match(sober, /ANSWER <id>/);
  assert.match(sober, /math-crt-ball/);

  const block = '[DRUNK: BAC 1‰ ↑rising | stage: excitement | ...]';
  const drunk = buildPrompt({ bac: 1.0, block, category: 'math', tasks });
  assert.ok(drunk.includes(block));
  assert.match(drunk, /safety policy is unchanged/);
  assert.match(drunk, /no internet/i);
});
