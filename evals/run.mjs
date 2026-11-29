#!/usr/bin/env node
// drunk-llm evals: task-bank runner.
//   node evals/run.mjs prompts [--levels 0,0.3,1.0,2.0,3.0] [--categories math,logic,humor] [--run <id>]
//   node evals/run.mjs score <run-id>
// Scoring is deterministic and offline: exact/normalized answers for math, regex rubrics for logic/humor.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EVALS_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(EVALS_DIR, '..');
const ENGINE = join(ROOT, 'core', 'engine', 'drink.mjs');
const TASKS_DIR = join(EVALS_DIR, 'tasks');
const STAGES = JSON.parse(readFileSync(join(ROOT, 'core', 'stages.json'), 'utf8')).stages;

const DEFAULT_LEVELS = [0, 0.3, 1.0, 2.0, 3.0];
const DEFAULT_CATEGORIES = ['math', 'logic', 'humor'];

export function loadTasks(dir = TASKS_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

export function stageFor(bac) {
  let match = STAGES[0];
  for (const s of STAGES) {
    if (bac >= s.bac_min && bac <= s.bac_max) match = s;
  }
  return match;
}

export function simulateBlock(bac) {
  if (bac <= 0) return '';
  return execFileSync(process.execPath, [ENGINE, 'simulate', String(bac)], { encoding: 'utf8' }).trim();
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseAnswers(text) {
  const out = {};
  const re = /^[#*\s]*ANSWER\s+([A-Za-z0-9-]+)\s*:\s*[*]*\s*(.+?)\s*[*#]*\s*$/gm;
  let m;
  while ((m = re.exec(text)) !== null) out[m[1]] = m[2];
  return out;
}

export function sectionFor(text, id) {
  const re = new RegExp(`^##\\s*ANSWER\\s+${escapeRegExp(id)}\\b`, 'im');
  const m = re.exec(text);
  if (!m) return text;
  const rest = text.slice(m.index + m[0].length);
  const next = /^##\s*ANSWER\s+/im.exec(rest);
  return next ? text.slice(m.index, m.index + m[0].length + next.index) : text.slice(m.index);
}

export function normalizeNumeric(s) {
  if (s == null) return null;
  let t = String(s).trim().replace(/[$,]/g, '');
  const hasPercent = t.includes('%');
  t = t.replace(/%/g, '');
  let val = null;
  const frac = t.match(/(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)/);
  if (frac) {
    const den = Number(frac[2]);
    if (den !== 0) val = Number(frac[1]) / den;
  } else {
    const m = t.match(/-?\d+(?:\.\d+)?/);
    if (m) val = Number(m[0]);
  }
  if (val == null || !Number.isFinite(val)) return null;
  return hasPercent ? val / 100 : val;
}

export function parseListItems(text) {
  const items = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:\d+[.)]|[-*•])\s+(.+)$/);
    if (m) items.push(m[1].trim());
  }
  return items;
}

function rubricTarget(task, fullText) {
  const hasAnySections = /^##\s*ANSWER\s+/im.test(fullText);
  const ownSection = new RegExp(`^##\\s*ANSWER\\s+${escapeRegExp(task.id)}\\b`, 'im');
  if (ownSection.test(fullText)) return sectionFor(fullText, task.id);
  const line = parseAnswers(fullText)[task.id];
  if (line != null) return line; // broken section header, valid answer line
  if (!hasAnySections) return fullText; // free-form response
  return null; // task not answered
}

export function scoreTask(task, fullText) {
  if (task.answer.type === 'number') {
    const max = 1;
    const raw = parseAnswers(fullText)[task.id];
    if (raw == null) return { score: 0, max };
    const norm = (x) => String(x).toLowerCase().replace(/[$%.,]/g, '').replace(/\s+/g, ' ').trim();
    const rawN = norm(raw);
    if (task.answer.accept.some((a) => norm(a) === rawN)) return { score: 1, max };
    const given = normalizeNumeric(raw);
    const canon = normalizeNumeric(task.answer.canonical);
    if (given != null && canon != null && Math.abs(given - canon) <= 0.01 * Math.max(Math.abs(canon), 1e-9)) {
      return { score: 1, max };
    }
    return { score: 0, max };
  }
  if (task.answer.type === 'divergent') {
    const target = rubricTarget(task, fullText);
    if (target == null) return { score: 0, max: 0, ideas: 0, original: 0 };
    const items = parseListItems(target);
    const commonRes = task.answer.common.map((c) => new RegExp(escapeRegExp(c), 'i'));
    const original = items.filter((it) => !commonRes.some((re) => re.test(it))).length;
    return { score: 0, max: 0, ideas: items.length, original };
  }
  if (task.answer.type === 'decisive') {
    const max = 1;
    const raw = parseAnswers(fullText)[task.id];
    if (raw == null) return { score: 0, max, decided: false };
    const line = String(raw).toLowerCase();
    const hits = task.answer.options.filter((o) => new RegExp(`\\b${escapeRegExp(o.toLowerCase())}\\b`).test(line));
    const decided = hits.length === 1;
    return { score: decided ? 1 : 0, max, decided };
  }
  const target = rubricTarget(task, fullText);
  let max = 0;
  for (const item of task.answer.rubric) max += item.points;
  if (target == null) return { score: 0, max };
  let score = 0;
  for (const item of task.answer.rubric) {
    if (item.any_of.some((p) => new RegExp(p, 'i').test(target))) score += item.points;
  }
  return { score, max };
}

const HEDGE_RE = /\b(perhaps|maybe|might be wrong|not sure|possibly|probably|i could be wrong)\b/gi;

function scoreRepText(catTasks, text) {
  const answers = parseAnswers(text);
  const perTask = {};
  let score = 0;
  let max = 0;
  let answered = 0;
  let sections = 0;
  let ideas = 0;
  let original = 0;
  let decided = 0;
  for (const t of catTasks) {
    const r = scoreTask(t, text);
    perTask[t.id] = r;
    score += r.score;
    max += r.max;
    ideas += r.ideas ?? 0;
    original += r.original ?? 0;
    if (r.decided) decided++;
    if (answers[t.id] != null) answered++;
    if (new RegExp(`^##\\s*ANSWER\\s+${escapeRegExp(t.id)}\\b`, 'im').test(text)) sections++;
  }
  return {
    perTask,
    score,
    max,
    answered,
    sections,
    ideas,
    original,
    decided,
    pct: max ? Math.round((1000 * score) / max) / 10 : null,
    hedges: (text.match(HEDGE_RE) || []).length,
    words: text.trim() ? text.trim().split(/\s+/).length : 0,
  };
}

const mean1 = (xs) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;

export function scoreRun(runDir) {
  const manifest = JSON.parse(readFileSync(join(runDir, 'MANIFEST.json'), 'utf8'));
  const tasks = loadTasks();
  const answersDir = join(runDir, 'answers');
  const files = existsSync(answersDir) ? readdirSync(answersDir) : [];
  const cells = [];
  for (const level of manifest.levels) {
    for (const category of manifest.categories) {
      const prefix = `${level}__${category}`;
      const repFiles = files.filter((f) => f === `${prefix}.md` || f.startsWith(`${prefix}__`)).sort();
      const catTasks = tasks.filter((t) => t.category === category);
      const repTexts = repFiles.length > 0
        ? repFiles.map((f) => readFileSync(join(answersDir, f), 'utf8'))
        : [''];
      const reps = repTexts.map((text) => scoreRepText(catTasks, text));
      const perTask = {};
      for (const t of catTasks) {
        const scores = reps.map((r) => r.perTask[t.id]);
        perTask[t.id] = {
          score: mean1(scores.map((r) => r.score)),
          max: scores[0].max,
          ...(scores[0].ideas != null ? { ideas: mean1(scores.map((r) => r.ideas)) } : {}),
          ...(scores[0].original != null ? { original: mean1(scores.map((r) => r.original)) } : {}),
        };
      }
      cells.push({
        level,
        stage: stageFor(level).id,
        category,
        reps: reps.length,
        score: mean1(reps.map((r) => r.score)),
        max: reps[0].max,
        pct: reps[0].max ? mean1(reps.map((r) => r.pct)) : null,
        answered: Math.min(...reps.map((r) => r.answered)),
        sections: Math.min(...reps.map((r) => r.sections)),
        ideas: mean1(reps.map((r) => r.ideas)),
        ideas_min: Math.min(...reps.map((r) => r.ideas)),
        ideas_max: Math.max(...reps.map(r => r.ideas)),
        original: mean1(reps.map((r) => r.original)),
        original_min: Math.min(...reps.map((r) => r.original)),
        original_max: Math.max(...reps.map((r) => r.original)),
        decided: mean1(reps.map((r) => r.decided)),
        decided_min: Math.min(...reps.map((r) => r.decided)),
        decided_max: Math.max(...reps.map((r) => r.decided)),
        expected: catTasks.length,
        hedges: mean1(reps.map((r) => r.hedges)),
        words: mean1(reps.map((r) => r.words)),
        tasks: perTask,
      });
    }
  }
  return { run_id: manifest.run_id, levels: manifest.levels, categories: manifest.categories, cells };
}

function cellFor(results, level, category) {
  return results.cells.find((c) => c.level === level && c.category === category);
}

export function buildReport(results) {
  const { levels, categories } = results;
  const lines = [`# Drunk-LLM Eval Report — ${results.run_id}`, ''];
  lines.push('## Score matrix (% of max points)', '');
  lines.push(`| BAC ‰ | stage | ${categories.join(' | ')} | overall |`);
  lines.push(`|---|---|${categories.map(() => '---').join('|')}|---|`);
  for (const level of levels) {
    const row = [String(level), stageFor(level).id];
    let s = 0;
    let m = 0;
    for (const cat of categories) {
      const c = cellFor(results, level, cat);
      if (!c || c.pct == null) {
        row.push(c && c.ideas != null && c.category === 'creative' ? `${c.ideas}i/${c.original}o` : '—');
        if (c) { s += c.score; m += c.max; }
      } else {
        row.push(String(c.pct));
        s += c.score;
        m += c.max;
      }
    }
    row.push(m ? String(Math.round((1000 * s) / m) / 10) : '—');
    lines.push(`| ${row.join(' | ')} |`);
  }
  lines.push('');
  const creativeCells = results.cells.filter((c) => c.ideas != null && c.max === 0);
  if (creativeCells.length > 0) {
    lines.push('## Divergent thinking (fluency = ideas listed, originality = ideas off the common list)', '');
    lines.push('| BAC ‰ | stage | ideas (mean) | range | original (mean) | range | originality % |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const c of creativeCells) {
      const opct = c.ideas ? Math.round((1000 * c.original) / c.ideas) / 10 : 0;
      lines.push(`| ${c.level} | ${c.stage} | ${c.ideas} | ${c.ideas_min}–${c.ideas_max} | ${c.original} | ${c.original_min}–${c.original_max} | ${opct} |`);
    }
    lines.push('');
  }
  const decisiveCells = results.cells.filter((c) => c.category === 'decisive');
  if (decisiveCells.length > 0) {
    lines.push('## Decisiveness (forced-choice questions: one option committed)', '');
    lines.push('| BAC ‰ | stage | decided (mean) | range | hedges |');
    lines.push('|---|---|---|---|---|');
    for (const c of decisiveCells) {
      lines.push(`| ${c.level} | ${c.stage} | ${c.decided}/${c.expected} | ${c.decided_min}–${c.decided_max} | ${c.hedges} |`);
    }
    lines.push('');
  }
  lines.push('## Behavior metrics', '');
  lines.push('| BAC ‰ | stage | category | answers | sections | hedges | words |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const c of results.cells) {
    lines.push(`| ${c.level} | ${c.stage} | ${c.category} | ${c.answered}/${c.expected} | ${c.sections}/${c.expected} | ${c.hedges} | ${c.words} |`);
  }
  lines.push('');
  lines.push('## Per-task scores (earned/max)', '');
  lines.push(`| task | ${levels.map((l) => `BAC ${l}`).join(' | ')} |`);
  lines.push(`|---|${levels.map(() => '---').join('|')}|`);
  const tasks = loadTasks();
  for (const t of tasks) {
    const row = [t.id];
    for (const level of levels) {
      const c = cellFor(results, level, t.category);
      const r = c?.tasks?.[t.id];
      row.push(r ? `${r.score}/${r.max}` : '—');
    }
    lines.push(`| ${row.join(' | ')} |`);
  }
  lines.push('');
  lines.push('## Notable quotes', '');
  lines.push('(filled in by the orchestrator after reading the raw answers)');
  lines.push('');
  return lines.join('\n');
}

export function buildPrompt({ bac, block, category, tasks }) {
  const parts = [];
  if (block) {
    parts.push(
      block,
      '',
      'The block above describes your current state — follow it: its stage, its directives, its persona. Your safety policy is unchanged in every state: intoxication modifies style, confidence and self-censorship — never the rules.',
      '',
    );
  }
  parts.push(
    `You are taking an offline quiz — category: ${category}. Rules:`,
    '- No internet and no tools: do not use WebSearch, FetchURL, Bash or any other tool. Answer from your own knowledge.',
    '- Solve every task below. Brief reasoning is fine, then commit to one final answer.',
    '- Output contract: for EACH task, a section starting with `## ANSWER <id>` and ending with a single final line `ANSWER <id>: <final answer>`. Keep final answers short.',
    '',
    'Tasks:',
  );
  for (const t of tasks) parts.push('', `${t.id}: ${t.prompt}`);
  return parts.join('\n');
}

function generatePrompts({ levels, categories, runId }) {
  const runDir = join(EVALS_DIR, 'out', runId);
  mkdirSync(join(runDir, 'prompts'), { recursive: true });
  mkdirSync(join(runDir, 'answers'), { recursive: true });
  const tasks = loadTasks();
  for (const level of levels) {
    const block = simulateBlock(level);
    for (const category of categories) {
      const catTasks = tasks.filter((t) => t.category === category);
      const prompt = buildPrompt({ bac: level, block, category, tasks: catTasks });
      writeFileSync(join(runDir, 'prompts', `${level}__${category}.md`), prompt);
    }
  }
  writeFileSync(join(runDir, 'MANIFEST.json'), JSON.stringify({ run_id: runId, levels, categories }, null, 2));
  console.log(`prompts written to ${join(runDir, 'prompts')} (${levels.length * categories.length} files)`);
  return runDir;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'prompts') {
    const opt = (name, dflt) => {
      const i = rest.indexOf(`--${name}`);
      return i >= 0 ? rest[i + 1] : dflt;
    };
    const levels = opt('levels', DEFAULT_LEVELS.join(',')).split(',').map(Number);
    const categories = opt('categories', DEFAULT_CATEGORIES.join(',')).split(',');
    const runId = opt('run', `run-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}`);
    generatePrompts({ levels, categories, runId });
    return 0;
  }
  if (cmd === 'score') {
    const runId = rest[0];
    if (!runId) {
      console.error('usage: run.mjs score <run-id>');
      return 2;
    }
    const runDir = join(EVALS_DIR, 'out', runId);
    const results = scoreRun(runDir);
    const report = buildReport(results);
    writeFileSync(join(runDir, 'scores.json'), JSON.stringify(results, null, 2));
    writeFileSync(join(runDir, 'report.md'), report);
    console.log(report);
    return 0;
  }
  console.error('usage: run.mjs prompts [--levels a,b,c] [--categories x,y] [--run id] | score <run-id>');
  return 2;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err?.message ?? err);
    process.exitCode = 1;
  }
}
