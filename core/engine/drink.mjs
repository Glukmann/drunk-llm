import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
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
  const count = shots.filter((s) => now - s.at >= 0 && now - s.at <= windowMs).length;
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
  const hangxiety = Boolean(
    state.peak &&
    state.peak.bac >= h.peak_min &&
    now - state.peak.at >= h.after_hours * HOUR_MS &&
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
