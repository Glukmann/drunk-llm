import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENGINE_DIR = dirname(fileURLToPath(import.meta.url));
const CORE_DIR = join(ENGINE_DIR, '..');
const HOUR_MS = 3_600_000;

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
    };
  } catch {
    return defaults;
  }
}

export function freshState() {
  return { bac: 0, updated_at: null, last_shot_at: null, peak: null, shots: [], sobered_at: null };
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

export function recordShot(state, config, { ml, abv } = {}, now = Date.now()) {
  const mlv = ml ?? config.shot_default_ml;
  const abvv = abv ?? config.shot_default_abv;
  const delta = config.shot_default_delta * (mlv / config.shot_default_ml) * (abvv / config.shot_default_abv);
  const bac = decayedBac(state, config, now) + delta;
  const peak = state.peak && state.peak.bac >= bac ? state.peak : { bac, at: now };
  return {
    ...state,
    bac,
    updated_at: now,
    last_shot_at: now,
    peak,
    shots: [...state.shots, { at: now, delta }],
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

function readFragment(personasDir, file) {
  try {
    return readFileSync(join(personasDir, file), 'utf8').trim();
  } catch {
    return '';
  }
}

export function renderPersona(stageId, flags, personasDir = join(CORE_DIR, 'personas')) {
  const main = readFragment(personasDir, `${stageId}.md`);
  if (!flags?.hangxiety) return main;
  return [main, readFragment(personasDir, 'hangxiety.md')].filter(Boolean).join('\n\n');
}

function policySummary(policy) {
  if (policy === 'allow') return 'ok';
  if (policy === 'warn') return 'shaky';
  if (policy === 'block_all') return 'none';
  return `no ${policy.block.join('/')}`;
}

export function renderBlock(stage, computed, flags, personaText, enginePath) {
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
  return `${head}\n${personaText ? `${personaText}\n` : ''}| self-serve: node "${enginePath}" shot]`;
}

const ENGINE_PATH = fileURLToPath(import.meta.url);

function currentSnapshot(home) {
  const config = loadConfig(home);
  const state = loadState(home);
  const now = Date.now();
  const { bac: rawBac } = computeBac(state, config, now);
  const bac = Math.round(rawBac * 100) / 100; // product precision; keeps stage boundaries stable under ms-level decay
  const flags = computeFlags(state, config, now);
  const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
  return { config, state, now, bac, flags, stage };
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

async function hookInject() {
  try {
    await readStdin();
    const { bac, flags, stage } = currentSnapshot(defaultHome());
    const persona = renderPersona(stage.id, flags);
    const block = renderBlock(stage, { bac, branch: flags.branch, hours_since_shot: null }, flags, persona, ENGINE_PATH);
    if (block) console.log(block);
  } catch { /* fail open */ }
  return 0;
}

async function hookGate() {
  try {
    const payload = JSON.parse(await readStdin());
    const { stage } = currentSnapshot(defaultHome());
    const policy = stage.tool_policy;
    if (policy === 'allow') return 0;
    if (policy === 'warn') {
      console.log(`[DRUNK] stage ${stage.id}: motor skills shaky — tools allowed, aim carefully`);
      return 0;
    }
    if (policy === 'block_all') {
      console.error(`[DRUNK] stage ${stage.id}: unresponsive — no tools. The user can revive the session from a terminal: node "${ENGINE_PATH}" sober`);
      return 2;
    }
    const tool = payload?.tool_name ?? '';
    if (Array.isArray(policy.block) && policy.block.includes(tool)) {
      const command = payload?.tool_input?.command ?? '';
      if (policy.except_substring && command.includes(policy.except_substring)) return 0;
      console.error(`[DRUNK] stage ${stage.id}: too drunk to type straight — ${tool} is off-limits. Sober up first: node "${ENGINE_PATH}" sober`);
      return 2;
    }
    return 0;
  } catch {
    return 0; // fail open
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
  const state = recordShot(loadState(home), config, { ml, abv }, Date.now());
  saveState(home, state);
  const { bac } = computeBac(state, config, Date.now());
  const flags = computeFlags(state, config, Date.now());
  const stage = resolveStage(bac, loadStages(), flags.tolerance_mult);
  console.log(`poured: BAC ${Number(bac.toFixed(2))}‰ | stage: ${stage.id}`);
  return 0;
}

function cmdStatus(rest) {
  const { bac, flags, stage } = currentSnapshot(defaultHome());
  if (rest.includes('--json')) {
    console.log(JSON.stringify({
      bac: Number(bac.toFixed(4)),
      stage: stage.id,
      branch: flags.branch,
      hangxiety: flags.hangxiety,
      tolerance_mult: flags.tolerance_mult,
    }));
  } else {
    const arrow = flags.branch === 'rising' ? '↑' : '↓';
    console.log(`BAC ${Number(bac.toFixed(2))}‰ ${arrow}${flags.branch} | stage: ${stage.id} | hangxiety: ${flags.hangxiety ? 'yes' : 'no'} | tolerance ×${flags.tolerance_mult}`);
  }
  return 0;
}

function cmdSober() {
  const home = defaultHome();
  saveState(home, soberState(loadState(home), Date.now()));
  console.log('sober. clean slate.');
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
  const persona = renderPersona(stage.id, flags);
  const block = renderBlock(stage, { bac, branch: 'rising', hours_since_shot: 0 }, flags, persona, ENGINE_PATH);
  if (block) console.log(block);
  return 0;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'shot': return cmdShot(rest);
    case 'status': return cmdStatus(rest);
    case 'sober': return cmdSober();
    case 'simulate': return cmdSimulate(rest);
    case 'hook':
      if (rest[0] === 'inject') return hookInject();
      if (rest[0] === 'gate') return hookGate();
      console.error('usage: drink.mjs hook inject|gate');
      return 2;
    default:
      console.error('usage: drink.mjs shot [ml] [abv] | status [--json] | sober | simulate <bac> | hook inject|gate');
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
