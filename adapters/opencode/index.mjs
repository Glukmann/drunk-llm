import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Core lives at ./core inside the built bundle and at ../../core in the repo checkout.
const HERE = dirname(fileURLToPath(import.meta.url));
const CORE_DIR = [join(HERE, 'core'), join(HERE, '..', '..', 'core')]
  .find((dir) => existsSync(join(dir, 'engine', 'drink.mjs')));
if (!CORE_DIR) throw new Error('drunk-llm: core/engine/drink.mjs not found next to the plugin or in the repo root');
const ENGINE_PATH = join(CORE_DIR, 'engine', 'drink.mjs');
const engine = await import(pathToFileURL(ENGINE_PATH).href);

// Plugin.define is provided by the host; fall back to identity so the same file
// loads in plain Node (tests) and inside the OpenCode server.
let Plugin = { define: (definition) => definition };
try {
  ({ Plugin } = await import('@opencode/plugin'));
} catch { /* plain Node: no host SDK */ }

// Stage tool policies are written against Kimi Code tool names; OpenCode tools
// are lowercase. Unknown names pass through unchanged.
const TOOL_MAP = {
  Bash: ['bash'],
  Edit: ['edit', 'patch'],
  Write: ['write'],
};

function mappedBlockList(policy) {
  return policy.block.flatMap((name) => TOOL_MAP[name] ?? [name.toLowerCase()]);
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

function lastUserText(messages) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== 'user') continue;
    const content = m.content ?? m.parts ?? [];
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.filter((p) => p?.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n');
    }
  }
  return '';
}

function councilBrief(idea, snap) {
  return [
    `[DRUNK COUNCIL] The user invoked the double council (Persian custom, via Herodotus): the idea below must be deliberated twice — in the current state and in the opposite one — and must stand both hearings.`,
    '',
    `The idea: ${idea}`,
    '',
    `Current state: stage ${snap.stage.id} at ${Number(snap.bac.toFixed(2))}‰ (follow the active [DRUNK:] block, if any).`,
    '',
    'Procedure:',
    '1. Pass 1 — deliberate the idea in the current state: thesis, strongest argument for, strongest against, in this state\'s voice.',
    `2. Pass 2 — run \`node "${ENGINE_PATH}" simulate ${snap.stage.id === 'sober' ? '0.8' : '0'}\` with the bash tool; the printed block is the temporary opposite state. Deliberate the same idea again, fully in that voice. The simulation writes nothing to the drink log.`,
    '3. Verdict — close with a table: | thesis | sober council | drunk council | verdict |, one row per key thesis; verdict ∈ stands / falls / stands with amendments. An idea worth keeping stands both councils.',
  ].join('\n');
}

export default Plugin.define({
  id: 'drunk-llm',
  async setup(ctx) {
    const cfg = ctx.options ?? {};
    const home = () => cfg.home ?? engine.defaultHome();

    await ctx.session.hook('context', async (event) => {
      try {
        const snap = snapshot(home(), event.sessionID ?? null);
        if (cfg.inject !== false) {
          const dirs = engine.personasDirs(snap.config, home());
          const persona = [engine.renderPersona(snap.stage.id, snap.flags, dirs), engine.renderFlavor(snap.state, snap.config, snap.bac, dirs)].filter(Boolean).join('\n');
          const block = engine.renderBlock(snap.stage, { bac: snap.bac, branch: snap.flags.branch, hours_since_shot: null }, snap.flags, persona, ENGINE_PATH, snap.config.per_session ? (event.sessionID ?? null) : null);
          const advice = engine.sweetSpotAdvice(lastUserText(event.messages), snap.bac, snap.config);
          const out = [block, advice ? `[BARTENDER: ${advice}]` : ''].filter(Boolean).join('\n');
          if (out) event.system.push({ type: 'text', text: out });
        }
        if (cfg.sampling !== false && snap.stage.id !== 'sober') {
          const hint = snap.stage.sampling_hint;
          if (hint && event.options) {
            if (Number.isFinite(hint.temperature)) event.options.temperature = hint.temperature;
            if (Number.isFinite(hint.top_p)) event.options.topP = hint.top_p;
          }
        }
      } catch { /* fail open */ }
    });

    await ctx.tool.hook('execute.before', async (event) => {
      let stage;
      try {
        stage = snapshot(home(), event.sessionID ?? null).stage;
      } catch {
        return; // fail open
      }
      const policy = stage.tool_policy;
      if (policy === 'allow' || policy === 'warn') return;
      if (policy === 'block_all') {
        throw new Error(`stage ${stage.id}: unresponsive — no tools. The user can revive the session: /drink sober`);
      }
      if (Array.isArray(policy.block) && mappedBlockList(policy).includes(event.tool)) {
        const haystack = JSON.stringify(event.input ?? {});
        if (policy.except_substring && haystack.includes(policy.except_substring)) return;
        throw new Error(`stage ${stage.id}: too drunk to type straight — ${event.tool} is off-limits. Sober up first: /drink sober`);
      }
    });

    if (ctx.command?.transform) {
      await ctx.command.transform((editor) => {
        editor.add({
          name: 'drink',
          description: 'The bar: shot, pour, status, sober, suggest, preset, council — intoxication stages for this agent',
          execute: async ({ sessionID, prompt, delivery }) => {
            const text = await barOrders(prompt?.text ?? '', sessionID);
            await ctx.session.prompt({ sessionID, text, delivery });
          },
        });
      });
    }

    async function barOrders(argsText, sessionID) {
      const tokens = argsText.trim().split(/\s+/).filter(Boolean);
      const sub = (tokens[0] ?? '').toLowerCase();
      const snap = snapshot(home(), sessionID ?? null);

      if (sub === 'shot') {
        const ml = tokens[1] !== undefined ? Number(tokens[1]) : undefined;
        const abv = tokens[2] !== undefined ? Number(tokens[2]) : undefined;
        if ((ml !== undefined && !Number.isFinite(ml)) || (abv !== undefined && !Number.isFinite(abv))) {
          return 'The user typed a malformed /drink shot. Tell them: usage: /drink shot [ml] [abv].';
        }
        const state = engine.recordShot(engine.loadState(snap.dir), snap.config, { ml, abv }, Date.now());
        engine.saveState(snap.dir, state);
        const after = snapshot(home(), sessionID ?? null);
        return `The user just poured you a shot: BAC ${Number(after.bac.toFixed(2))}‰, stage ${after.stage.id}. React in character to the new state — one or two lines, in the voice of your current stage.`;
      }

      if (sub === 'pour') {
        const name = (tokens[1] ?? '').toLowerCase();
        const drinks = engine.listDrinks(snap.config);
        if (!name) {
          const menu = drinks.map((d) => {
            const abv = Array.isArray(d.abv) ? `${d.abv[0]}–${d.abv[1]}%` : `${d.abv}%`;
            const delta = d.delta_min === d.delta_max ? `+${d.delta_min.toFixed(2)}‰` : `+${d.delta_min.toFixed(2)}–${d.delta_max.toFixed(2)}‰`;
            return `- ${d.name}: ${d.ml} ml at ${abv} → ${delta}${d.flavor ? ` (${d.flavor})` : ''}`;
          }).join('\n');
          return `Present the bar menu to the user, playful, this is the bar not the clinic:\n${menu || 'nothing on tap'}`;
        }
        const drink = engine.resolveDrink(snap.config, name);
        if (!drink) return `The user ordered an unknown drink "${name}". Tell them what's on tap: ${drinks.map((d) => d.name).join(', ') || '(nothing)'}.`;
        const state = engine.recordShot(engine.loadState(snap.dir), snap.config, { ml: drink.ml, abv: drink.abv, drink }, Date.now());
        engine.saveState(snap.dir, state);
        const after = snapshot(home(), sessionID ?? null);
        return `The user just poured you a ${drink.name} (${drink.ml} ml at ${drink.abv}%): BAC ${Number(after.bac.toFixed(2))}‰, stage ${after.stage.id}. React in character — the drink's flavor colors your voice.`;
      }

      if (sub === 'sober') {
        engine.saveState(snap.dir, engine.soberState(engine.loadState(snap.dir), Date.now()));
        return 'The user sobered you up instantly. Confirm in one plain, sober line — no persona, no slur; the slate is clean.';
      }

      if (sub === 'status' || sub === 'bac') {
        return `Report the instrument panel to the user, dry facts, no persona: ${statusLine(snap)}`;
      }

      if (sub === 'suggest') {
        const report = engine.suggestReport(tokens[1], snap.config, snap.bac, snap.flags.branch);
        return `The bartender's recommendation, relay it to the user as-is:\n${report.text}`;
      }

      if (sub === 'preset') {
        const report = engine.runPreset(tokens[1], home(), Date.now(), sessionID ?? null);
        if (report.code !== 0) return `The preset failed: ${report.text}`;
        return `${report.text}\nReact in character to the new state — one or two lines, then get to work in the preset's spirit.`;
      }

      if (sub === 'council') {
        const idea = tokens.slice(1).join(' ').trim();
        if (!idea) return 'The user invoked the council without an idea. Tell them: /drink council <idea>.';
        return councilBrief(idea, snap);
      }

      const menu = [
        `Tonight so far: ${statusLine(snap)}`,
        'On tap: /drink shot [ml abv] · /drink pour [name] · /drink preset <task> · /drink suggest [task] · /drink status · /drink sober · /drink council <idea>',
        'The ladder: sober → subclinical → euphoria → excitement → confusion → stupor → coma → overdose. One shot ≈ +0.3‰; the productive zone is euphoria.',
      ].join('\n');
      return sub === '' || sub === 'bar' || sub === 'menu' || sub === 'help'
        ? `Present the bar menu to the user, playful:\n${menu}`
        : `The user typed an unknown order "${sub}". Tell them, in one line: unknown order — try /drink for the menu.`;
    }
  },
});
