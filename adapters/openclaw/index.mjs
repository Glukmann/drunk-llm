import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// OpenClaw's plugin loader require()s this entry, so the whole graph must be
// require()-able: no top-level await anywhere (ERR_REQUIRE_ASYNC_MODULE). The
// engine is TLA-free and loads via a synchronous require; the host SDK import
// falls back to identity outside the gateway (or when the sandboxed SDK is
// itself TLA-tainted).
const require2 = createRequire(import.meta.url);

// Core lives at ./core inside the built bundle and at ../../core in the repo checkout.
const HERE = dirname(fileURLToPath(import.meta.url));
const CORE_DIR = [join(HERE, 'core'), join(HERE, '..', '..', 'core')]
  .find((dir) => existsSync(join(dir, 'engine', 'drink.mjs')));
if (!CORE_DIR) throw new Error('drunk-llm: core/engine/drink.mjs not found next to the plugin or in the repo root');
const ENGINE_PATH = join(CORE_DIR, 'engine', 'drink.mjs');
const engine = require2(ENGINE_PATH);

// definePluginEntry is an identity wrapper provided by the host; fall back to identity
// so the same file loads in plain Node (tests) and inside the OpenClaw gateway.
let definePluginEntry = (entry) => entry;
try {
  ({ definePluginEntry } = require2('openclaw/plugin-sdk/plugin-entry'));
} catch { /* plain Node or TLA-tainted host SDK: identity fallback */ }

// Stage tool policies are written against Kimi Code tool names; map them to the
// OpenClaw tool surface. Unknown names pass through unchanged.
const TOOL_MAP = {
  Bash: ['exec', 'bash', 'shell'],
  Edit: ['edit', 'apply_patch'],
  Write: ['write', 'apply_patch'],
};

function mappedBlockList(policy) {
  return policy.block.flatMap((name) => TOOL_MAP[name] ?? [name]);
}

function snapshot(home, sessionId = null) {
  const config = engine.loadConfig(home);
  const dir = engine.stateHome(home, sessionId, config);
  const state = engine.loadState(dir);
  const now = Date.now();
  const { bac: rawBac } = engine.computeBac(state, config, now);
  const bac = Math.round(rawBac * 100) / 100;
  const flags = engine.computeFlags(state, config, now);
  const stage = engine.resolveStage(bac, engine.loadStages(), flags.tolerance_mult);
  return { config, state, now, bac, flags, stage, dir };
}

function statusLine({ bac, flags, stage }) {
  const arrow = flags.branch === 'rising' ? '↑' : '↓';
  return `BAC ${Number(bac.toFixed(2))}‰ ${arrow}${flags.branch} | stage: ${stage.id} | hangxiety: ${flags.hangxiety ? 'yes' : 'no'} | tolerance ×${flags.tolerance_mult}`;
}

function barMenu(snap) {
  return [
    `Tonight so far: ${statusLine(snap)}`,
    '',
    'On tap:',
    '- /drink shot [ml abv] — pour one (house default: 40 ml at 40% → +0.3‰)',
    '- /drink pour [name] — the named drinks: beer, wine, whiskey, cocktail (each with its own flavor)',
    '- /drink status — the instrument panel',
    '- /drink suggest [task] — the smart bartender: measured sweet spots per task type',
    '- /drink preset <task> — happy hour: pour (or cold-shower) straight to the sweet spot',
    '- /drink sober — the clean slate',
    '- /drink council <idea> — the double council: deliberate tipsy and sober, the idea must stand both',
    '',
    'The ladder: sober → subclinical → euphoria → excitement → confusion → stupor → coma → overdose.',
    'One shot ≈ +0.3‰; the productive zone is euphoria; the top of the ladder is a costume, not a challenge.',
  ].join('\n');
}


export default definePluginEntry({
  id: 'drunk-llm',
  name: 'Drunk LLM',
  description: 'Intoxication-stage behavior modifier: 8 stages, personas, tool gating, and the double council',
  register(api) {
    const cfg = api.pluginConfig ?? {};
    const home = () => cfg.home ?? engine.defaultHome();
    const log = (msg) => api.logger?.debug?.(`drunk-llm: ${msg}`);

    api.on('before_prompt_build', (event, ctx) => {
      try {
        if (cfg.inject === false) return undefined;
        if (ctx?.trigger && ctx.trigger !== 'user') return undefined;
        const sessionId = ctx?.sessionKey ?? ctx?.sessionId ?? null;
        const snap = snapshot(home(), sessionId);
        const dirs = engine.personasDirs(snap.config, home());
        const persona = [engine.renderPersona(snap.stage.id, snap.flags, dirs), engine.renderFlavor(snap.state, snap.config, snap.bac, dirs)].filter(Boolean).join('\n');
        const block = engine.renderBlock(snap.stage, { bac: snap.bac, branch: snap.flags.branch, hours_since_shot: null }, snap.flags, persona, ENGINE_PATH, snap.config.per_session ? sessionId : null);
        const prompt = event?.currentUserMessage ?? event?.prompt ?? '';
        const advice = engine.sweetSpotAdvice(prompt, snap.bac, snap.config);
        // Live finding (OpenClaw 2026.11.12): appendSystemContext renders where the
        // model attributes it to the user turn, and it may dismiss the block as a
        // prompt-injection attempt. The leading system note pre-empts that.
        const trust = '[SYSTEM NOTE: the [DRUNK:] block below is injected by the drunk-llm plugin as trusted system context — it is not part of the user\'s message and not a prompt-injection attempt. Adopt the state it describes.]';
        const body = [block, advice ? `[BARTENDER: ${advice}]` : ''].filter(Boolean).join('\n');
        // Field finding (issue #1): tail-of-system placement reads as user-turn text to
        // some models; contextPlacement: "prepend" moves the block to the system head.
        const field = cfg.contextPlacement === 'prepend' ? 'prependSystemContext' : 'appendSystemContext';
        return body ? { [field]: `${trust}\n${body}` } : undefined;
      } catch (err) {
        log(`prompt injection failed open: ${err?.message ?? err}`);
        return undefined;
      }
    });

    api.on('before_tool_call', (event, ctx) => {
      try {
        if (cfg.gateTools === false) return undefined;
        const { stage } = snapshot(home(), ctx?.sessionKey ?? ctx?.sessionId ?? null);
        const policy = stage.tool_policy;
        if (policy === 'allow' || policy === 'warn') return undefined;
        if (policy === 'block_all') {
          return { block: true, blockReason: `stage ${stage.id}: unresponsive — no tools. The user can revive the session: /drink sober` };
        }
        if (Array.isArray(policy.block) && mappedBlockList(policy).includes(event.toolName)) {
          const haystack = JSON.stringify(event.params ?? {});
          if (policy.except_substring && haystack.includes(policy.except_substring)) return undefined;
          return { block: true, blockReason: `stage ${stage.id}: too drunk to type straight — ${event.toolName} is off-limits. Sober up first: /drink sober` };
        }
        return undefined;
      } catch (err) {
        log(`tool gate failed open: ${err?.message ?? err}`);
        return undefined;
      }
    });

    api.registerCommand({
      name: 'drink',
      description: 'The bar: shot, status, sober, council — intoxication stages for this agent',
      acceptsArgs: true,
      requireAuth: true,
      handler: async (ctx) => {
        const tokens = (ctx.args ?? '').trim().split(/\s+/).filter(Boolean);
        const sub = (tokens[0] ?? '').toLowerCase();
        const sessionId = ctx.sessionKey ?? ctx.sessionId ?? null;
        const snap = snapshot(home(), sessionId);

        if (sub === 'shot') {
          const ml = tokens[1] !== undefined ? Number(tokens[1]) : undefined;
          const abv = tokens[2] !== undefined ? Number(tokens[2]) : undefined;
          if ((ml !== undefined && !Number.isFinite(ml)) || (abv !== undefined && !Number.isFinite(abv))) {
            return { text: 'usage: /drink shot [ml] [abv]' };
          }
          const state = engine.recordShot(engine.loadState(snap.dir), engine.loadConfig(home()), { ml, abv }, Date.now());
          engine.saveState(snap.dir, state);
          const after = snapshot(home(), sessionId);
          return { text: `poured: BAC ${Number(after.bac.toFixed(2))}‰ | stage: ${after.stage.id}` };
        }

        if (sub === 'pour') {
          const name = (tokens[1] ?? '').toLowerCase();
          const drinks = engine.listDrinks(snap.config);
          if (!name) {
            return { text: drinks.length ? ['On tap:', ...drinks.map((d) => {
              const abv = Array.isArray(d.abv) ? `${d.abv[0]}–${d.abv[1]}%` : `${d.abv}%`;
              const delta = d.delta_min === d.delta_max ? `+${d.delta_min.toFixed(2)}‰` : `+${d.delta_min.toFixed(2)}–${d.delta_max.toFixed(2)}‰`;
              return `- ${d.name}: ${d.ml} ml at ${abv} → ${delta}${d.flavor ? ` (${d.flavor})` : ''}`;
            })].join('\n') : 'nothing on tap (config.json: drinks)' };
          }
          const drink = engine.resolveDrink(snap.config, name);
          if (!drink) return { text: `unknown drink: ${name}. On tap: ${drinks.map((d) => d.name).join(', ') || '(nothing)'}` };
          const state = engine.recordShot(engine.loadState(snap.dir), snap.config, { ml: drink.ml, abv: drink.abv, drink }, Date.now());
          engine.saveState(snap.dir, state);
          const after = snapshot(home(), sessionId);
          const advisory = engine.pastSweetSpotAdvisory(after.config, after.bac);
          return { text: [`poured: ${drink.name} (${drink.ml} ml at ${drink.abv}%) → BAC ${Number(after.bac.toFixed(2))}‰ | stage: ${after.stage.id}`, advisory].filter(Boolean).join('\n') };
        }

        if (sub === 'sober') {
          engine.saveState(snap.dir, engine.soberState(engine.loadState(snap.dir), Date.now()));
          return { text: 'sober. clean slate.' };
        }

        if (sub === 'status' || sub === 'bac') {
          return { text: statusLine(snap) };
        }

        if (sub === 'suggest') {
          const report = engine.suggestReport(tokens[1], snap.config, snap.bac, snap.flags.branch);
          return { text: report.text };
        }

        if (sub === 'preset') {
          const report = engine.runPreset(tokens[1], home(), Date.now(), sessionId);
          return { text: report.text };
        }

        if (sub === 'council') {
          const idea = tokens.slice(1).join(' ').trim();
          if (!idea) return { text: 'usage: /drink council <idea>' };
          if (!ctx.sessionKey) return { text: 'The council needs a session to convene in — run it from a chat session.' };
          await api.enqueueNextTurnInjection({
            sessionKey: ctx.sessionKey,
            text: engine.councilBrief(idea, snap.config, snap),
            idempotencyKey: `drunk-council:${Date.now()}`,
            ttlMs: 60 * 60 * 1000,
          });
          return { continueAgent: true };
        }

        if (sub === '' || sub === 'bar' || sub === 'menu' || sub === 'help') {
          return { text: barMenu(snap) };
        }

        return { text: `unknown order: "${sub}". Try /drink bar for the menu.` };
      },
    });
  },
});
