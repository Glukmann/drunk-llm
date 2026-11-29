# drunk-llm Backlog

Living roadmap. Ordered by priority. Each item: why (evidence), scope, acceptance criteria.
Owner directive 2026-11-29: **OpenClaw adapter first** (test on the owner's own assistant),
then the remaining agent systems.

## B1 — OpenClaw adapter (DONE 2026-11-29)

**Why:** owner's primary assistant runs on OpenClaw; the plugin model was designed portable
(core + thin adapter), this is the first proof of portability.
**Landed:** `adapters/openclaw/` — native in-process plugin against OpenClaw 2026.11.3
(API surface verified on the installed runtime): `before_prompt_build` → `appendSystemContext`
injection on user turns, `before_tool_call` gating with Kimi→OpenClaw tool-name mapping,
one `/drink` command (shot/status/sober/council/bar), council via `enqueueNextTurnInjection`
+ `continueAgent`. Shared `core/` untouched. Build target `dist/openclaw/`, 16 adapter tests
+ bundle test, spec in `adapters/openclaw/README.md`.
**Live acceptance (2026-11-29):** first live report received — OpenClaw 2026.11.12, Ubuntu,
Node 24. Injection verified end-to-end on a live turn; matrix row moved to ✅ (gate/council/
bartender live checks still open). The report's blocker — the loader `require()`s the entry
and any TLA in the graph kills activation — is fixed in v0.2.1 (`createRequire` entry) with a
require-ability regression test; docs gaps from the same report landed in the adapter README
and ACCEPTANCE.md. Field finding carried to B6: `appendSystemContext` renders as user-turn
text, so the adapter prepends a `[SYSTEM NOTE:]` trust line.
**Item 6 follow-up (same day):** trust line reaches the model but deepseek-v4-flash still
refuses the persona ("signed SYSTEM NOTE, changes nothing"). Runtime source says otherwise
than the model: `composeSystemPromptWithHookContext` is a plain join into the real system
prompt — no user-wrap exists in code. Shipped `contextPlacement: prepend` config (head of
the system prompt) as the experiment knob; decisive probe is the gateway's
`--raw-stream` payload dump (system vs user role), plus Telegram / second-model probes.
Outcome pending in issue #1; core trust-line decision rides iter3 with this data.

## B2 — Smart bartender (DONE 2026-11-29)

**Why:** the experiment measured the optimum — productize it. Nobody else has a measured dose.
**Landed:** `sweet_spots` in config (`ideation 0.6 / discussion 0.6 / coding 0.3 / precision 0.1`,
partial override merges, `null` disables with zero behavior change); EN+RU keyword classifier
(word-boundary ASCII, stemmed Cyrillic, precision-first tiebreak); `[BARTENDER:]` advisory line
in both adapters' prompt hooks (shots-to-target below the zone, "fluency holds, choices get
bolder" past it — advisory only, no ceilings); `designated_driver` toggle suggesting sober for
precision work; `drink.mjs suggest [task]` + `/drink suggest` with metabolism-aware wait hints;
past-every-spot advisory on `shot`. 17 new tests (120 total, green).

## B9 — Bar menu (DONE 2026-11-29)

**Why:** one "shot" is boring; different drinks = different curves and flavors, and the engine
already supports ml/abv per shot.
**Landed:** `drinks` in config (shot / beer / wine / whiskey / cocktail with ranged 8–20% abv;
partial override merges, `null` closes the tap); `listDrinks`/`resolveDrink` on the existing
shot math (rng injectable for tests); `state.last_drink` carries the flavor while the drink is
in you (plain shot washes it out, sober clears the line); flavor fragments in
`core/personas/flavors/` (crisp/mellow/bold/wildcard) layered over the stage persona in both
adapters; `drink.mjs pour [name]` + `/drink:pour` (Kimi) + `/drink pour` (OpenClaw); bartender
advisory shared by shot and pour. 9 new tests (129 total, green).

## B10 — Session presets / "happy hour" (DONE 2026-11-29)

**Why:** the experiment gives task-type optima; a preset applies them in one command.
**Landed:** `presetPlan`/`applyPreset`/`runPreset` in the engine — hold inside the zone, pour
the rounded shot count from below, "cold shower" (instant sober + measured re-pour, shot
history preserved for tolerance) from above; lands within one shot step of the target from any
starting BAC (property-tested); evidence lines from the published experiment per preset.
`drink.mjs preset [task]` + `/drink:preset` (Kimi) + `/drink preset` (OpenClaw); rides the B2
`sweet_spots` config, `null` disables. 7 new tests (136 total, green).

## B11 — Drinking log & stats (TRIMMED 2026-11-29 — prune only)

**Owner call:** in-session stats are useless (`status` covers the now); the cross-session
vitrine for tolerance/hangxiety isn't worth a feature. Stats command dropped.
**Remaining scope (Known minor):** prune `state.shots[]` beyond the tolerance window so the
log stays bounded.
**Also landed here:** `per_session` config option (default off) — per-session state files
under `~/.drunk-llm/sessions/`, session routing in both adapters' hooks, `--session` flag /
`DRUNK_LLM_SESSION` env in the CLI, session-carrying self-serve lines in the block.

## B12 — Persona packs & localization (DONE 2026-11-29)

**Why:** personas are plain markdown — cheap to extend, community-friendly.
**Landed:** pack resolution chain (`~/.drunk-llm/personas/<pack>` → `core/personas/<pack>` →
default) with per-fragment fallback, so partial packs work; `persona_pack` config switch
(default unchanged); bundled packs — full **ru** translation (7 stages + hangxiety + 4
flavors), **jazz-bar** and **pirate-tavern** (7 stages each, flavors/hangxiety inherited);
user packs shadow bundled ones; `drink.mjs pack` lists installed packs and the active one;
contribution guide at `core/personas/README.md`. Both adapters resolve through the chain.
Acceptance check: regenerated iter2 eval prompts are byte-identical to the published data —
the default pack is untouched. 8 new tests (152 total, green).

## B13 — Multi-environment repo layout (DONE 2026-11-29)

**Why:** owner's plan — one public repo, every popular agent system covered.
**Landed:** every adapter carries its own README (`adapters/kimi-code/`, `adapters/openclaw/`
— moved from `docs/adapters/`, `adapters/claude-code/`); root README opens with a support
matrix (system → adapter → install → status) listing the three supported systems and the
planned ones; shared `core/` and `evals/` remain single-source; one build emits every bundle.
Acceptance: matrix current; each listed adapter has its B1-style checks in the test suite
(159 green).

## B3 — Council v2: three-phase Greek council (DONE 2026-11-29)

**Why:** the Herodotus workflow, now data-backed: sober = risk analysis, 0.6‰ = ideation,
1.5‰ = boldness stress-test.
**Landed:** `engine.councilBrief` centralizes the procedure for all five adapters (the openclaw
and opencode local copies deleted; kimi/claude/codex `council.md` now delegate to the new
`drink.mjs council <idea>` CLI); three simulated hearings from `council_phases` config
(replaces the dead `council_virtual_bac`), each with a lens, verbatim phase reasoning, and a
synthesis table where disagreement is the finding; works from any session state and writes
nothing to the drink log. Supersedes two Known minors (council pass-2 silence, dead config
key). 4 new tests + updated council pins (183 total, green).

## B4 — Stage re-basing to the measured peak + evals regression gate (DONE 2026-11-29)

**Why:** stages were set from the literature table; we now have our own measurement (peak 0.6‰).
**Landed:** declared ranges re-based to the measured effective ones — euphoria 0.3–0.9,
excitement 0.9–1.8, confusion 1.8–2.8 (the overlaps already truncated behavior to exactly
these boundaries, so the change is declaration-only: iter2 prompts regenerate byte-identically,
zero numbers shifted). Docs tables (README + both SKILL.md) now show the truthful ranges;
EXPERIMENT.md carries a postscript. The regression gate lives in `tests/regression.test.mjs`:
a lock on the euphoria boundaries + sampling_hint (the measured peak config), a byte-gate
regenerating the iter2 prompts against the published data, and a peak-resolves-to-euphoria
check; the process rule (persona/stage change ⇒ matrix rerun keeping the 0.6‰ peak) is
documented in `evals/README.md`. 4 new tests (179 total, green).

## B5 — Remaining adapters (Claude Code landed; Codex/Gemini next)

Order by owner interest; each starts with an extension-point spike like B1:
- ~~Claude Code~~ — DONE 2026-11-29: `.claude-plugin/plugin.json` (name `drink` → `/drink:*`),
  `hooks/hooks.json` (SessionStart → new `hook session` intro, UserPromptSubmit → inject,
  PreToolUse `Bash|Edit|Write` → gate); payload format is native to the engine (Kimi cloned
  this API), zero translation; command set generated from the kimi adapter with
  `CLAUDE_PLUGIN_ROOT`; install via `claude --plugin-dir dist/claude-code`
- ~~OpenCode~~ — DONE 2026-11-29: V2 plugin (`Plugin.define`, `setup(ctx)`) built against the
  official server API — `ctx.session.hook("context")` pushes the block into `event.system` AND
  applies the stage `sampling_hint` to `event.options.temperature/topP` (**first adapter with
  native weight-level drunkenness, no proxy**); `ctx.tool.hook("execute.before")` gates by
  throwing in-character errors; `ctx.command.transform` registers `/drink` with in-process
  subcommands; per-session via the hook's `sessionID`; install as a directory plugin entry
- ~~Codex CLI~~ — DONE 2026-11-29: Claude-style lifecycle hooks in `.codex/hooks.json`
  (events at the root, no wrapper; v0.114+, `codex_hooks`). Engine gained `hook gate-codex`
  speaking the JSON decision protocol (`{"decision":"block","reason"}` on stdout) off a shared
  `gateVerdict`; SessionStart/UserPromptSubmit reuse `hook session`/`hook inject` unchanged.
  Bundle installs profile-wide into `~/.codex/` (hooks + engine copy + optional prompts).
  Known upstream gap documented: PreToolUse does not fire for apply_patch (openai/codex#17794),
  so the gate covers Bash only
- ~~Gemini CLI~~ — DONE 2026-11-29 (v0.2.0): native extension (`gemini-extension.json` +
  `hooks/hooks.json` + `commands/drink/*.toml` + `GEMINI.md` context); engine grew
  `hook inject-gemini` (BeforeAgent → `hookSpecificOutput.additionalContext`, JSON-only
  stdout per the "silence is mandatory" rule) and `hook gate-gemini` (BeforeTool →
  `{"decision":"deny"}` on exit 0, Gemini→canonical tool-name mapping with Gemini names
  kept in messages); `/drink:*` commands via the `commands/drink/` namespace; install
  `gemini extensions install dist/gemini`. Qwen Code (a fork) should take the bundle
  unchanged — untested
- Cursor (cursor-agent CLI + hooks beta) / Antigravity — research first. Antigravity
  replaced Gemini CLI for unpaid/Google One tiers (June 2026) and kept a hooks system
  (`hooks.json` in its changelog) — the gemini adapter is the likely starting point
- OpenHands / Aider / Goose — poor fit (no per-prompt injection point), keep as research
**Acceptance per adapter:** same as B1 (injection visible, gate works, shared core untouched).

## B6 — Persona tuning iteration 3 (quantity-first directive)

**Why:** mechanism is prompt-level disinhibition; euphoria persona could push fluency further
("pour out ten before judging one").
**Scope:** one-persona change, rerun iter2 matrix, publish as `evals/published/iter3` with a
delta section in EXPERIMENT.md. Keep only if the 0.6‰ peak grows without accuracy/format loss.
**Also in scope:** consider promoting the openclaw adapter's `[SYSTEM NOTE:]` trust line into
the core `renderBlock` (live finding: injected context can render as user-turn text and get
dismissed as prompt injection) — a core block change requires this same matrix rerun, so it
rides iter3.

## B7 — Optional LLM judge for creative quality

Blind pairwise judge for tagline/pitch-style tasks; method disclosed in EXPERIMENT.md;
deterministic metrics remain the primary score. Only if B6 shows fluency gains that need a
quality counterweight.

## B8 — Verify `min_p` on a live endpoint

Blocked on a platform API key (managed OAuth isn't passed to custom providers). When key
exists: one proxied request, confirm the endpoint accepts min_p, close the spike note in
`docs/proxy-setup.md`.

## Known minors (from v1 final review — fix when touched)

- `shot` output stage can disagree with `status` stage under ms-level decay.
- Negative shots accepted by CLI.

## Done (for orientation)

- v1.0.0: engine, Kimi Code plugin, personas, commands, sampling proxy (tag `v0.1.0`).
- Evals: 30-task bank, deterministic scorer, BAC-matrix runner, 86 tests.
- Experiment: sweet spot 0.6‰ (+40% fluency, +54% originality), published with raw data —
  github.com/Glukmann/drunk-llm `EXPERIMENT.md`, `evals/published/iter2/`.
