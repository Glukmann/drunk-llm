import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENGINE_DIR = dirname(fileURLToPath(import.meta.url));
const CORE_DIR = join(ENGINE_DIR, '..');
const HOUR_MS = 3_600_000;

export const VERSION = '0.2.1';
export const REPO_URL = 'https://github.com/Glukmann/drunk-llm';
const USAGE = 'usage: drink.mjs shot [ml] [abv] | pour [name] | status [--json] | sober | suggest [task] | preset [task] | council <idea> | pack | simulate <bac> | hook inject|gate|session';

export function defaultHome() {
  return process.env.DRUNK_LLM_HOME || join(homedir(), '.drunk-llm');
}

export function loadConfig(home = defaultHome()) {
  const defaults = JSON.parse(readFileSync(join(CORE_DIR, 'config.json'), 'utf8'));
  try {
    const override = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
    return {
      ...defaults,
      ...override,
      tolerance: { ...defaults.tolerance, ...override.tolerance },
      hangxiety: { ...defaults.hangxiety, ...override.hangxiety },
      sweet_spots: Object.hasOwn(override, 'sweet_spots')
        ? (override.sweet_spots === null ? null : { ...defaults.sweet_spots, ...override.sweet_spots })
        : defaults.sweet_spots,
      drinks: Object.hasOwn(override, 'drinks')
        ? (override.drinks === null ? null : { ...defaults.drinks, ...override.drinks })
        : defaults.drinks,
    };
  } catch {
    return defaults;
  }
}

export function freshState() {
  return { bac: 0, updated_at: null, last_shot_at: null, peak: null, shots: [], sobered_at: null, last_drink: null };
}

export function loadState(home = defaultHome()) {
  try {
    const raw = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8'));
    return { ...freshState(), ...raw };
  } catch {
    return freshState();
  }
}

export function saveState(home, state) {
  mkdirSync(home, { recursive: true });
  const tmp = join(home, `.state.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, join(home, 'state.json'));
}

function decayedBac(state, config, now) {
  if (state.updated_at == null) return state.bac;
  const dt = Math.max(0, now - state.updated_at);
  return Math.max(0, state.bac - config.metabolism_per_hour * (dt / HOUR_MS));
}

export function recordShot(state, config, { ml, abv, drink } = {}, now = Date.now()) {
  const mlv = ml ?? config.shot_default_ml;
  const abvv = abv ?? config.shot_default_abv;
  const delta = config.shot_default_delta * (mlv / config.shot_default_ml) * (abvv / config.shot_default_abv);
  const bac = decayedBac(state, config, now) + delta;
  const peak = state.peak && state.peak.bac >= bac ? state.peak : { bac, at: now };
  const windowMs = (config.tolerance?.window_days ?? 7) * 24 * HOUR_MS;
  return {
    ...state,
    bac,
    updated_at: now,
    last_shot_at: now,
    peak,
    shots: [...state.shots, { at: now, delta }].filter((s) => now - s.at <= windowMs),
    last_drink: drink ? { name: drink.name, flavor: drink.flavor ?? null, at: now } : null,
  };
}

export function computeBac(state, config, now = Date.now()) {
  const bac = decayedBac(state, config, now);
  const hours_since_shot = state.last_shot_at == null ? null : Math.max(0, now - state.last_shot_at) / HOUR_MS;
  const branch = state.last_shot_at != null && now - state.last_shot_at <= config.absorption_window_min * 60_000
    ? 'rising'
    : 'falling';
  return { bac, branch, hours_since_shot };
}

export function soberState(state, now = Date.now()) {
  return { ...state, bac: 0, updated_at: now, sobered_at: now };
}

// Per-session mode: state lives in <home>/sessions/s_<hash> while the config
// stays shared in <home>. Off by default — one shared organism.
export function stateHome(home, sessionId, config) {
  if (!config?.per_session || !sessionId) return home;
  const id = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 16);
  return join(home, 'sessions', `s_${id}`);
}

export function loadStages(path = join(CORE_DIR, 'stages.json')) {
  return JSON.parse(readFileSync(path, 'utf8')).stages;
}

export function toleranceMultiplier(shots, config, now = Date.now()) {
  const t = config.tolerance;
  if (!t?.enabled) return 1;
  const windowMs = t.window_days * 24 * HOUR_MS;
  const minAgeMs = (t.min_age_hours ?? 0) * HOUR_MS;
  const count = shots.filter((s) => {
    const age = now - s.at;
    return age >= minAgeMs && age <= windowMs;
  }).length;
  return Math.min(t.cap, 1 + t.step * count);
}

export function resolveStage(bac, stages, mult = 1) {
  let match = stages[0];
  for (const s of stages) {
    if (bac >= s.bac_min * mult && bac <= s.bac_max * mult) match = s;
  }
  return match;
}

export function computeFlags(state, config, now = Date.now()) {
  const { bac, branch } = computeBac(state, config, now);
  const h = config.hangxiety;
  const peakAgeMs = state.peak ? now - state.peak.at : null;
  const hangxiety = Boolean(
    state.peak &&
    state.peak.bac >= h.peak_min &&
    peakAgeMs >= h.after_hours * HOUR_MS &&
    peakAgeMs <= (h.max_age_hours ?? Infinity) * HOUR_MS &&
    bac < h.bac_below
  );
  return { branch, hangxiety, tolerance_mult: toleranceMultiplier(state.shots, config, now) };
}

// Task keywords for the smart bartender. ASCII keywords match on word
// boundaries; Cyrillic entries are intentional stems matched as substrings.
export const TASK_KEYWORDS = {
  precision: [
    'exact', 'exactly', 'precise', 'precision', 'calculate', 'calculation', 'compute',
    'math', 'maths', 'arithmetic', 'bug', 'debug', 'fix', 'broken', 'error', 'exception',
    'failing', 'regression', 'test', 'tests', 'regex', 'parse', 'parser', 'sql', 'query',
    'migrate', 'migration', 'deploy', 'security', 'vulnerability', 'password', 'token', 'auth',
    'точно', 'посчитай', 'рассчитай', 'матем', 'баг', 'ошибк', 'почини', 'исправ',
    'тест', 'регресс', 'парсер', 'миграц', 'безопасност', 'уязвимост', 'корректн',
  ],
  coding: [
    'implement', 'implementation', 'code', 'coding', 'function', 'method', 'class',
    'component', 'endpoint', 'api', 'refactor', 'rewrite', 'feature', 'module', 'script',
    'compile', 'interface',
    'имплемен', 'реализуй', 'реализац', 'код', 'функци', 'класс', 'компонент',
    'эндпоинт', 'апи', 'рефактор', 'перепиши', 'фича', 'модуль', 'скрипт',
  ],
  discussion: [
    'discuss', 'discussion', 'debate', 'argue', 'argument', 'opinion', 'weigh',
    'pros and cons', 'tradeoff', 'trade-off', 'trade off', 'versus', 'vs',
    'should we', 'worth it', 'compare', 'comparison', 'evaluate', 'decision',
    'обсуди', 'обсужден', 'дебат', 'поспор', 'мнение', 'что думаешь',
    'плюсы и минусы', 'трейдоф', 'сравни', 'сравнен', 'оцени', 'стоит ли',
  ],
  ideation: [
    'brainstorm', 'idea', 'ideas', 'ideate', 'creative', 'creativity', 'invent',
    'imagine', 'dream up', 'come up with', 'naming', 'tagline', 'slogan', 'headline',
    'story', 'poem', 'joke', 'pun', 'metaphor', 'what if', 'alternatives',
    'идея', 'идеи', 'придумай', 'придумать', 'креатив', 'брейншторм', 'нейминг',
    'слоган', 'шутк', 'сказк', 'стих', 'фантаз', 'что если',
  ],
};

const TASK_PRIORITY = ['precision', 'coding', 'discussion', 'ideation'];

function keywordMatcher(keyword) {
  if (/^[\x20-\x7e]+$/.test(keyword)) {
    return new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  }
  return { test: (text) => text.toLowerCase().includes(keyword) };
}

export function classifyTask(prompt, keywords = TASK_KEYWORDS) {
  if (typeof prompt !== 'string' || !prompt.trim()) return null;
  let best = null;
  for (const task of TASK_PRIORITY) {
    const hits = (keywords[task] ?? []).filter((kw) => keywordMatcher(kw).test(prompt)).length;
    if (hits > 0 && (best === null || hits > best.hits)) best = { task, hits };
  }
  return best;
}

export function shotsToTarget(target, bac, config) {
  const delta = config.shot_default_delta > 0 ? config.shot_default_delta : 0.3;
  return Math.max(0, Math.ceil((target - bac) / delta - 1e-9));
}

const SWEET_ZONE = 0.15;

export function sweetSpotAdvice(prompt, bac, config) {
  const spots = config.sweet_spots;
  if (!spots || typeof spots !== 'object') return null;
  const cls = classifyTask(prompt);
  if (!cls) return null;
  const target = spots[cls.task];
  if (!Number.isFinite(target)) return null;
  const at = Number(bac.toFixed(2));
  if (bac < target - SWEET_ZONE) {
    const shots = shotsToTarget(target, bac, config);
    return `bartender: ${cls.task} sweet spot is ${target}‰ — you're at ${at}‰; ${shots} shot${shots === 1 ? '' : 's'} to target`;
  }
  if (bac > target + SWEET_ZONE) {
    if (cls.task === 'precision' && config.designated_driver) {
      return `bartender (designated driver): precision work at ${at}‰ — consider sobering up first; your call, always`;
    }
    return `bartender: past the ${cls.task} sweet spot (${target}‰) — fluency holds, choices get bolder`;
  }
  return null;
}

export function maxSweetSpot(config) {
  const spots = config.sweet_spots;
  if (!spots || typeof spots !== 'object') return null;
  const values = Object.values(spots).filter((v) => Number.isFinite(v));
  return values.length ? Math.max(...values) : null;
}

export function pastSweetSpotAdvisory(config, bac) {
  const ceiling = maxSweetSpot(config);
  return ceiling !== null && bac > ceiling + SWEET_ZONE
    ? 'bartender: past every measured sweet spot — fluency holds, choices get bolder'
    : null;
}

function drinkDelta(config, ml, abv) {
  return config.shot_default_delta * (ml / config.shot_default_ml) * (abv / config.shot_default_abv);
}

export function listDrinks(config) {
  const drinks = config.drinks;
  if (!drinks || typeof drinks !== 'object') return [];
  const valid = [];
  for (const [name, d] of Object.entries(drinks)) {
    if (!d || !Number.isFinite(d.ml)) continue;
    const range = Array.isArray(d.abv) ? d.abv : [d.abv, d.abv];
    if (range.length !== 2 || !range.every((v) => Number.isFinite(v))) continue;
    valid.push({
      name,
      ml: d.ml,
      abv: d.abv,
      flavor: d.flavor ?? null,
      delta_min: drinkDelta(config, d.ml, range[0]),
      delta_max: drinkDelta(config, d.ml, range[1]),
    });
  }
  return valid;
}

export function resolveDrink(config, name, rng = Math.random) {
  const found = listDrinks(config).find((d) => d.name === name);
  if (!found) return null;
  const abv = Array.isArray(found.abv)
    ? Math.round((found.abv[0] + rng() * (found.abv[1] - found.abv[0])) * 10) / 10
    : found.abv;
  return { name: found.name, ml: found.ml, abv, flavor: found.flavor };
}

export function renderFlavor(state, config, bac, dirs = join(CORE_DIR, 'personas')) {
  const flavor = state?.last_drink?.flavor;
  if (!flavor || !(bac > 0)) return '';
  return readFirst(dirs, join('flavors', `${flavor}.md`));
}

export const PRESET_EVIDENCE = {
  ideation: '+40% idea fluency, +54% originality vs sober (published experiment)',
  discussion: 'the double-council zone — bolder theses, same accuracy',
  coding: 'one shot in — looser style, precision intact',
  precision: 'nearly sober — full accuracy for exact work',
};

export function presetPlan(target, bac, config) {
  const delta = config.shot_default_delta > 0 ? config.shot_default_delta : 0.3;
  if (Math.abs(bac - target) <= SWEET_ZONE) return { action: 'hold', shots: 0 };
  if (bac > target) return { action: 'reset', shots: Math.max(0, Math.round(target / delta - 1e-9)) };
  return { action: 'pour', shots: Math.max(1, Math.round((target - bac) / delta - 1e-9)) };
}

export function applyPreset(state, config, plan, now = Date.now()) {
  let next = plan.action === 'reset' ? soberState(state, now) : state;
  for (let i = 0; i < plan.shots; i++) next = recordShot(next, config, {}, now);
  return next;
}

export function councilBrief(idea, config, snap) {
  const phases = Array.isArray(config.council_phases) && config.council_phases.length
    ? config.council_phases
    : [{ bac: 0, name: 'sober council', lens: 'risk analysis — feasibility, what breaks, what it costs' }];
  const steps = phases.map((p, i) => {
    const bac = Number(p.bac);
    const name = p.name ?? `council ${i + 1} (${bac}‰)`;
    return `${i + 1}. **${name}** — run \`node "${ENGINE_PATH}" simulate ${bac}\`; the printed block is your state for this hearing — adopt it fully, in its voice. Deliberate through this lens: ${p.lens ?? 'general judgment'}. Keep this phase's reasoning verbatim for the report.`;
  });
  return [
    `[DRUNK COUNCIL] The Greek custom, upgraded by measurement: the idea below must survive ${phases.length} hearings — each in a different state — before it is believed. The simulations touch nothing: the drink log and the session's real state stay exactly as they are.`,
    '',
    `The idea: ${idea}`,
    `Current state: stage ${snap.stage.id} at ${Number(snap.bac.toFixed(2))}‰ (context only — every hearing below is simulated).`,
    '',
    'Hearings:',
    ...steps,
    '',
    `Verdict — synthesize, do not average. Close with a table: | thesis | ${phases.map((p, i) => p.name ?? `council ${i + 1}`).join(' | ')} | verdict | — one row per key thesis; verdict ∈ stands / falls / stands with amendments.`,
    '- Where every council agrees — settled; say it once and move on.',
    '- Where they disagree — name the disagreement and what evidence would resolve it; the disagreement IS the finding.',
    '- An idea worth keeping stands every council. Amendments go where the councils converge on them.',
  ].join('\n');
}

export function runPreset(task, home = defaultHome(), now = Date.now(), sessionId = null) {
  const config = loadConfig(home);
  const spots = config.sweet_spots;
  if (!spots || typeof spots !== 'object' || Object.keys(spots).length === 0) {
    return { code: 0, text: 'no sweet spots configured (config.json: sweet_spots)' };
  }
  const t = (task ?? '').toLowerCase();
  if (!t) {
    const lines = Object.entries(spots).map(([name, v]) =>
      `- ${name}: ${v}‰ — ${PRESET_EVIDENCE[name] ?? 'target from your sweet_spots config'}`);
    return { code: 0, text: ['Presets (happy hour):', ...lines].join('\n') };
  }
  if (!Number.isFinite(spots[t])) {
    return { code: 2, text: `unknown preset: ${t}. Available: ${Object.keys(spots).join(', ')}` };
  }
  const target = spots[t];
  const evidence = PRESET_EVIDENCE[t] ?? 'target from your sweet_spots config';
  const head = `${t} preset: ${target}‰ — ${evidence}`;
  const snap = currentSnapshot(home, sessionId);
  const plan = presetPlan(target, snap.bac, config);
  if (plan.action === 'hold') {
    return { code: 0, text: `${head}\nalready in the zone (BAC ${Number(snap.bac.toFixed(2))}‰)` };
  }
  const state = applyPreset(snap.state, config, plan, now);
  saveState(snap.dir, state);
  const { bac } = computeBac(state, config, now);
  const flags = computeFlags(state, config, now);
  const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
  const how = plan.action === 'reset'
    ? (plan.shots > 0 ? `cold shower, then poured ${plan.shots}` : 'cold shower')
    : `poured ${plan.shots}`;
  return { code: 0, text: `${head}\n${how} → BAC ${Number(bac.toFixed(2))}‰ | stage: ${stage.id}` };
}

function readFragment(personasDir, file) {
  try {
    return readFileSync(join(personasDir, file), 'utf8').trim();
  } catch {
    return '';
  }
}

// Persona packs: "default" is core/personas itself; a named pack lives in
// <home>/personas/<pack> (user packs) or core/personas/<pack> (bundled), with
// per-fragment fallback to the default so partial packs work.
export function personasDirs(config, home = defaultHome()) {
  const pack = config?.persona_pack;
  const dirs = [];
  if (pack && pack !== 'default') {
    dirs.push(join(home, 'personas', pack));
    dirs.push(join(CORE_DIR, 'personas', pack));
  }
  dirs.push(join(CORE_DIR, 'personas'));
  return dirs;
}

function asDirs(dirs) {
  return Array.isArray(dirs) ? dirs : [dirs];
}

function readFirst(dirs, file) {
  for (const dir of asDirs(dirs)) {
    const text = readFragment(dir, file);
    if (text) return text;
  }
  return '';
}

export function renderPersona(stageId, flags, dirs = join(CORE_DIR, 'personas')) {
  const main = readFirst(dirs, `${stageId}.md`);
  if (!flags?.hangxiety) return main;
  return [main, readFirst(dirs, 'hangxiety.md')].filter(Boolean).join('\n\n');
}

function policySummary(policy) {
  if (policy === 'allow') return 'ok';
  if (policy === 'warn') return 'shaky';
  if (policy === 'block_all') return 'none';
  return `no ${policy.block.join('/')}`;
}

export function renderBlock(stage, computed, flags, personaText, enginePath, sessionId = null) {
  if (stage.id === 'sober') return '';
  const d = stage.directives;
  const arrow = computed.branch === 'rising' ? '↑' : '↓';
  const bacText = Number(computed.bac.toFixed(2));
  const parts = [`BAC ${bacText}‰ ${arrow}${computed.branch}`, `stage: ${stage.id}`];
  if (d.hedging_ban) parts.push('hedging banned');
  parts.push(`confidence ${d.confidence}`);
  parts.push(`risk ${d.risk_appetite}`);
  parts.push(`self-praise ${d.self_praise >= 0.5 ? 'on' : 'off'}`);
  if (d.typo_rate > 0) parts.push(`typos ${d.typo_rate}`);
  parts.push(`tools: ${policySummary(stage.tool_policy)}`);
  const head = `[DRUNK: ${parts.join(' | ')}`;
  const session = sessionId ? ` --session "${sessionId}"` : '';
  return `${head}\n${personaText ? `${personaText}\n` : ''}| self-serve: node "${enginePath}"${session} shot]`;
}

const ENGINE_PATH = fileURLToPath(import.meta.url);

function currentSnapshot(home, sessionId = null) {
  const config = loadConfig(home);
  const dir = stateHome(home, sessionId, config);
  const state = loadState(dir);
  const now = Date.now();
  const { bac: rawBac } = computeBac(state, config, now);
  const bac = Math.round(rawBac * 100) / 100; // product precision; keeps stage boundaries stable under ms-level decay
  const flags = computeFlags(state, config, now);
  const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
  return { config, state, now, bac, flags, stage, dir };
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve('');
    let data = '';
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

async function injectionText(raw) {
  let prompt = '';
  let payloadSession = null;
  try {
    const payload = JSON.parse(raw);
    prompt = payload?.prompt ?? payload?.user_prompt ?? payload?.message ?? '';
    payloadSession = payload?.session_id ?? null;
  } catch { /* no payload — no task advice */ }
  const session = payloadSession ?? cliSession;
  const { config, state, bac, flags, stage } = currentSnapshot(defaultHome(), session);
  const dirs = personasDirs(config);
  const persona = [renderPersona(stage.id, flags, dirs), renderFlavor(state, config, bac, dirs)].filter(Boolean).join('\n');
  const block = renderBlock(stage, { bac, branch: flags.branch, hours_since_shot: null }, flags, persona, ENGINE_PATH, config.per_session ? session : null);
  const advice = sweetSpotAdvice(prompt, bac, config);
  return [block, advice ? `[BARTENDER: ${advice}]` : ''].filter(Boolean).join('\n');
}

async function hookInject() {
  try {
    const out = await injectionText(await readStdin());
    if (out) console.log(out);
  } catch { /* fail open */ }
  return 0;
}

// Gemini BeforeAgent demands JSON-only stdout ("silence is mandatory"):
// the block rides hookSpecificOutput.additionalContext, no-op is {}.
async function hookInjectGemini() {
  try {
    const out = await injectionText(await readStdin());
    console.log(out
      ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'BeforeAgent', additionalContext: out } })
      : '{}');
  } catch {
    console.log('{}'); // fail open
  }
  return 0;
}

async function hookSession(rest) {
  try {
    await readStdin();
    const parts = [];
    if (rest[0]) {
      try {
        parts.push(readFileSync(rest[0], 'utf8').trim());
      } catch { /* optional intro file */ }
    }
    const { config, state, bac, flags, stage } = currentSnapshot(defaultHome(), cliSession);
    const dirs = personasDirs(config);
    const persona = [renderPersona(stage.id, flags, dirs), renderFlavor(state, config, bac, dirs)].filter(Boolean).join('\n');
    const block = renderBlock(stage, { bac, branch: flags.branch, hours_since_shot: null }, flags, persona, ENGINE_PATH, config.per_session ? cliSession : null);
    if (block) parts.push(block);
    const out = parts.filter(Boolean).join('\n\n');
    if (out) console.log(out);
  } catch { /* fail open */ }
  return 0;
}

// Shared gate decision for all PreToolUse-style hooks. Returns
// { allow: true, note? } or { allow: false, reason }.
function gateVerdict(payload, stage, sessionArg) {
  const policy = stage.tool_policy;
  if (policy === 'allow') return { allow: true };
  if (policy === 'warn') {
    return { allow: true, note: `[DRUNK] stage ${stage.id}: motor skills shaky — tools allowed, aim carefully` };
  }
  if (policy === 'block_all') {
    return { allow: false, reason: `[DRUNK] stage ${stage.id}: unresponsive — no tools. The user can revive the session from a terminal: node "${ENGINE_PATH}"${sessionArg} sober` };
  }
  const tool = payload?.tool_name ?? '';
  if (Array.isArray(policy.block) && policy.block.includes(tool)) {
    const command = payload?.tool_input?.command ?? '';
    if (policy.except_substring && command.includes(policy.except_substring)) return { allow: true };
    const display = payload?.tool_display ?? tool;
    return { allow: false, reason: `[DRUNK] stage ${stage.id}: too drunk to type straight — ${display} is off-limits. Sober up first: node "${ENGINE_PATH}"${sessionArg} sober` };
  }
  return { allow: true };
}

async function hookGate() {
  try {
    const payload = JSON.parse(await readStdin());
    const session = payload?.session_id ?? cliSession;
    const { config, stage } = currentSnapshot(defaultHome(), session);
    const sessionArg = config.per_session && session ? ` --session "${session}"` : '';
    const verdict = gateVerdict(payload, stage, sessionArg);
    if (verdict.note) console.log(verdict.note);
    if (!verdict.allow) {
      console.error(verdict.reason);
      return 2;
    }
    return 0;
  } catch {
    return 0; // fail open
  }
}

// Codex PreToolUse speaks the JSON decision protocol on stdout instead of
// exit codes: { "decision": "block", "reason": "..." }.
async function hookGateCodex() {
  try {
    const payload = JSON.parse(await readStdin());
    const session = payload?.session_id ?? cliSession;
    const { config, stage } = currentSnapshot(defaultHome(), session);
    const sessionArg = config.per_session && session ? ` --session "${session}"` : '';
    const verdict = gateVerdict(payload, stage, sessionArg);
    if (!verdict.allow) console.log(JSON.stringify({ decision: 'block', reason: verdict.reason }));
    return 0;
  } catch {
    return 0; // fail open
  }
}

// Gemini built-in tool names → the canonical names stages.json policies use.
const GEMINI_TOOL_NAMES = { run_shell_command: 'Bash', write_file: 'Write', replace: 'Edit' };

// Gemini BeforeTool: JSON-only stdout, intentional blocks exit 0 with
// { "decision": "deny", "reason" } (exit 2 is reserved for emergencies).
async function hookGateGemini() {
  try {
    const payload = JSON.parse(await readStdin());
    const session = payload?.session_id ?? cliSession;
    const { config, stage } = currentSnapshot(defaultHome(), session);
    const sessionArg = config.per_session && session ? ` --session "${session}"` : '';
    const tool = payload?.tool_name ?? '';
    const verdict = gateVerdict({ ...payload, tool_name: GEMINI_TOOL_NAMES[tool] ?? tool, tool_display: tool }, stage, sessionArg);
    if (!verdict.allow) {
      console.log(JSON.stringify({ decision: 'deny', reason: verdict.reason, systemMessage: verdict.reason }));
    } else if (verdict.note) {
      console.log(JSON.stringify({ decision: 'allow', systemMessage: verdict.note }));
    } else {
      console.log(JSON.stringify({ decision: 'allow' }));
    }
    return 0;
  } catch {
    console.log('{}'); // fail open
    return 0;
  }
}

function cmdShot(rest) {
  const home = defaultHome();
  const config = loadConfig(home);
  const ml = rest[0] !== undefined ? Number(rest[0]) : undefined;
  const abv = rest[1] !== undefined ? Number(rest[1]) : undefined;
  if ((ml !== undefined && !Number.isFinite(ml)) || (abv !== undefined && !Number.isFinite(abv))) {
    console.error('usage: drink.mjs shot [ml] [abv]');
    return 2;
  }
  const dir = stateHome(home, cliSession, config);
  const state = recordShot(loadState(dir), config, { ml, abv }, Date.now());
  saveState(dir, state);
  const { bac } = computeBac(state, config, Date.now());
  const flags = computeFlags(state, config, Date.now());
  const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
  console.log(`poured: BAC ${Number(bac.toFixed(2))}‰ | stage: ${stage.id}`);
  const advisory = pastSweetSpotAdvisory(config, bac);
  if (advisory) console.log(advisory);
  return 0;
}

function formatDrinkLine(d) {
  const abv = Array.isArray(d.abv) ? `${d.abv[0]}–${d.abv[1]}%` : `${d.abv}%`;
  const delta = d.delta_min === d.delta_max
    ? `+${d.delta_min.toFixed(2)}‰`
    : `+${d.delta_min.toFixed(2)}–${d.delta_max.toFixed(2)}‰`;
  return `- ${d.name}: ${d.ml} ml at ${abv} → ${delta}${d.flavor ? ` (${d.flavor})` : ''}`;
}

function cmdPour(rest) {
  const home = defaultHome();
  const config = loadConfig(home);
  const drinks = listDrinks(config);
  const name = (rest[0] ?? '').toLowerCase();
  if (!name) {
    if (!drinks.length) {
      console.log('nothing on tap (config.json: drinks)');
      return 0;
    }
    console.log(['On tap:', ...drinks.map(formatDrinkLine)].join('\n'));
    return 0;
  }
  const drink = resolveDrink(config, name);
  if (!drink) {
    console.error(`unknown drink: ${name}. On tap: ${drinks.map((d) => d.name).join(', ') || '(nothing)'}`);
    return 2;
  }
  const dir = stateHome(home, cliSession, config);
  const state = recordShot(loadState(dir), config, { ml: drink.ml, abv: drink.abv, drink }, Date.now());
  saveState(dir, state);
  const { bac } = computeBac(state, config, Date.now());
  const flags = computeFlags(state, config, Date.now());
  const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
  console.log(`poured: ${drink.name} (${drink.ml} ml at ${drink.abv}%) → BAC ${Number(bac.toFixed(2))}‰ | stage: ${stage.id}`);
  const advisory = pastSweetSpotAdvisory(config, bac);
  if (advisory) console.log(advisory);
  return 0;
}

function cmdStatus(rest) {
  const { bac, flags, stage } = currentSnapshot(defaultHome(), cliSession);
  if (rest.includes('--json')) {
    console.log(JSON.stringify({
      version: VERSION,
      bac: Number(bac.toFixed(4)),
      stage: stage.id,
      branch: flags.branch,
      hangxiety: flags.hangxiety,
      tolerance_mult: flags.tolerance_mult,
    }));
  } else {
    const arrow = flags.branch === 'rising' ? '↑' : '↓';
    console.log(`BAC ${Number(bac.toFixed(2))}‰ ${arrow}${flags.branch} | stage: ${stage.id} | hangxiety: ${flags.hangxiety ? 'yes' : 'no'} | tolerance ×${flags.tolerance_mult}`);
    console.log(`drunk-llm v${VERSION} — bugs & live reports: ${REPO_URL}/issues`);
  }
  return 0;
}

function cmdSober() {
  const home = defaultHome();
  const dir = stateHome(home, cliSession, loadConfig(home));
  saveState(dir, soberState(loadState(dir), Date.now()));
  console.log('sober. clean slate.');
  return 0;
}

export function suggestReport(task, config, bac, branch) {
  const spots = config.sweet_spots;
  if (!spots || typeof spots !== 'object' || Object.keys(spots).length === 0) {
    return { code: 0, text: 'no sweet spots configured (config.json: sweet_spots)' };
  }
  const t = (task ?? '').toLowerCase();
  if (t && !(t in spots)) {
    return { code: 2, text: `unknown task type: ${t}. Known: ${Object.keys(spots).join(', ')}` };
  }
  const arrow = branch === 'rising' ? '↑' : '↓';
  const lines = (t ? [t] : Object.keys(spots)).map((name) => {
    const target = spots[name];
    if (!Number.isFinite(target)) return `${name}: no target set`;
    const shots = shotsToTarget(target, bac, config);
    let hint = shots > 0
      ? `${shots} shot${shots === 1 ? '' : 's'} to target`
      : 'in the zone or above';
    if (shots === 0 && bac > target + SWEET_ZONE && config.metabolism_per_hour > 0) {
      const waitMin = Math.ceil(((bac - target) / config.metabolism_per_hour) * 60 - 1e-9);
      hint = `over target — wait ~${waitMin} min or pour nothing`;
    }
    return `${name}: target ${target}‰ | you: ${Number(bac.toFixed(2))}‰ ${arrow} | ${hint}`;
  });
  return { code: 0, text: lines.join('\n') };
}

function cmdSuggest(rest) {
  const home = defaultHome();
  const config = loadConfig(home);
  const snap = currentSnapshot(home, cliSession);
  const report = suggestReport(rest[0], config, snap.bac, snap.flags.branch);
  const out = report.code === 0 ? console.log : console.error;
  out(report.text);
  return report.code;
}

function cmdPreset(rest) {
  const report = runPreset(rest[0], defaultHome(), Date.now(), cliSession);
  const out = report.code === 0 ? console.log : console.error;
  out(report.text);
  return report.code;
}

function cmdCouncil(rest) {
  const idea = rest.join(' ').trim();
  if (!idea) {
    console.error('usage: drink.mjs council <idea>');
    return 2;
  }
  const snap = currentSnapshot(defaultHome(), cliSession);
  console.log(councilBrief(idea, snap.config, snap));
  return 0;
}

function countFragments(dir) {
  let count = 0;
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md') count += 1;
    }
  } catch { /* missing dir */ }
  try {
    count += readdirSync(join(dir, 'flavors')).filter((f) => f.endsWith('.md')).length;
  } catch { /* no flavors */ }
  return count;
}

function cmdPack() {
  const home = defaultHome();
  const config = loadConfig(home);
  const active = config.persona_pack ?? 'default';
  const packs = new Map([['default', join(CORE_DIR, 'personas')]]);
  for (const base of [join(CORE_DIR, 'personas'), join(home, 'personas')]) {
    let entries = [];
    try {
      entries = readdirSync(base, { withFileTypes: true });
    } catch { /* no packs dir */ }
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name !== 'flavors' && !packs.has(entry.name)) {
        packs.set(entry.name, join(base, entry.name));
      }
    }
  }
  const lines = [...packs.entries()].map(([name, dir]) =>
    `- ${name}${name === active ? ' (active)' : ''}: ${countFragments(dir)} fragments`);
  if (!packs.has(active)) lines.push(`- ${active} (active): not found — falling back to default`);
  console.log(['Persona packs (switch via config.json: persona_pack):', ...lines].join('\n'));
  return 0;
}

function cmdSimulate(rest) {
  const bac = Number(rest[0]);
  if (!Number.isFinite(bac) || bac < 0) {
    console.error('usage: drink.mjs simulate <bac>');
    return 2;
  }
  const stage = resolveStage(bac, loadStages(), 1);
  const flags = { branch: 'rising', hangxiety: false, tolerance_mult: 1 };
  const dirs = personasDirs(loadConfig(defaultHome()));
  const persona = renderPersona(stage.id, flags, dirs);
  const block = renderBlock(stage, { bac, branch: 'rising', hours_since_shot: 0 }, flags, persona, ENGINE_PATH);
  if (block) console.log(block);
  return 0;
}

function cmdHelp() {
  console.log([
    `drunk-llm v${VERSION} — intoxication-stage behavior modifier for LLM agents`,
    USAGE,
    `repo: ${REPO_URL}`,
    `bugs & live reports: ${REPO_URL}/issues`,
  ].join('\n'));
  return 0;
}

let cliSession = null;

async function main(argv) {
  const args = [...argv];
  const flagIdx = args.indexOf('--session');
  if (flagIdx !== -1) {
    cliSession = args[flagIdx + 1] ?? null;
    args.splice(flagIdx, args[flagIdx + 1] !== undefined ? 2 : 1);
  }
  if (!cliSession && process.env.DRUNK_LLM_SESSION) cliSession = process.env.DRUNK_LLM_SESSION;
  const [cmd, ...rest] = args;
  switch (cmd) {
    case 'shot': return cmdShot(rest);
    case 'pour': return cmdPour(rest);
    case 'status': return cmdStatus(rest);
    case 'sober': return cmdSober();
    case 'suggest': return cmdSuggest(rest);
    case 'preset': return cmdPreset(rest);
    case 'council': return cmdCouncil(rest);
    case 'pack': return cmdPack();
    case 'simulate': return cmdSimulate(rest);
    case 'help':
    case '--help':
    case '-h':
      return cmdHelp();
    case 'hook':
      if (rest[0] === 'inject') return hookInject();
      if (rest[0] === 'inject-gemini') return hookInjectGemini();
      if (rest[0] === 'gate') return hookGate();
      if (rest[0] === 'gate-codex') return hookGateCodex();
      if (rest[0] === 'gate-gemini') return hookGateGemini();
      if (rest[0] === 'session') return hookSession(rest.slice(1));
      console.error('usage: drink.mjs hook inject|inject-gemini|gate|gate-codex|gate-gemini|session [intro-file]');
      return 2;
    default:
      console.error(USAGE);
      console.error(`drunk-llm v${VERSION} — run 'drink.mjs help' for details`);
      return 2;
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(ENGINE_PATH);
  } catch {
    return false;
  }
})();

if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => { console.error(err?.message ?? err); process.exitCode = 1; },
  );
}
