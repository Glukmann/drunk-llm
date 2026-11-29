# drunk-llm Backlog

Living roadmap. Ordered by priority. Each item: why (evidence), scope, acceptance criteria.
Owner directive 2026-11-29: **OpenClaw adapter first** (test on the owner's own assistant),
then the remaining agent systems.

## B1 — OpenClaw adapter (NEXT)

**Why:** owner's primary assistant runs on OpenClaw; the plugin model was designed portable
(core + thin adapter), this is the first proof of portability.
**Scope:**
- Spike: research OpenClaw's extension points (hook/event API, system-prompt injection, custom
  commands, tool-permission model). Document findings in `docs/adapters/openclaw.md`.
- Build `adapters/openclaw/` mirroring `adapters/kimi-code/`: state injection on every user
  message, tool gating at heavy stages, `/drink:*` command equivalents, same `core/` engine and
  personas (no fork — shared core is the whole point).
- Bundle via `build/build.mjs` (add openclaw target alongside kimi-code).
**Acceptance:** plugin installs in OpenClaw; `[DRUNK:]` block visible in context after
`/drink:shot`; tool gate blocks Bash at stupor; evals matrix reruns green.

## B2 — Smart bartender (task-aware dosing)

**Why:** the experiment measured the optimum — productize it. Nobody else has a measured dose.
**Scope:**
- `config.json` += `sweet_spots`: `{ ideation: 0.6, discussion: 0.6, coding: 0.3, precision: 0.1 }`.
- `drink.mjs suggest <task-type>` → target BAC + shots remaining to target (metabolism-aware).
- Self-serve past the sweet spot: never blocked (no ceilings — owner rule), but the engine prints
  an advisory line ("past the ideation sweet spot — fluency holds, choices get bolder").
- Hook recommender: classify the incoming prompt heuristically (ideation vs precision keywords),
  append one recommendation line to the `[DRUNK:]` block.
**Acceptance:** unit tests for suggest/classifier; advisory text present in hook output; no
behavior change when `sweet_spots` absent from config.

## B3 — Council v2: three-phase Greek council

**Why:** the Herodotus workflow, now data-backed: sober = risk analysis, 0.6‰ = ideation,
1.5‰ = boldness stress-test.
**Scope:** `/drink:council` runs the idea through three virtual states via `simulate` (no real
intoxication needed), collects three verdicts, synthesizes agreement/disagreement; report keeps
each phase's reasoning verbatim.
**Acceptance:** council output shows all three phases + synthesis; works from a sober session;
documented in README with the experiment citation.

## B4 — Stage re-basing to the measured peak + evals regression gate

**Why:** stages were set from the literature table; we now have our own measurement (peak 0.6‰).
**Scope:** euphoria 0.3–0.9, excitement 0.9–1.8, confusion 1.8–2.8; lock `sampling_hint` for the
euphoria peak; add an evals regression rule: any persona/stage change must rerun the matrix and
keep the 0.6‰ peak (documented in CONTRIBUTING or evals/README).
**Acceptance:** updated stages.json + tests; rerun matrix shows peak at euphoria; note in
EXPERIMENT.md if numbers shift.

## B5 — Remaining adapters (after OpenClaw proves the model)

Order by owner interest; each starts with an extension-point spike like B1:
- Claude Code (hooks: UserPromptSubmit/PreToolUse — closest analog to Kimi Code)
- Codex CLI
- Gemini CLI
- OpenHands / Aider (research first — extension models differ)
**Acceptance per adapter:** same as B1 (injection visible, gate works, shared core untouched).

## B6 — Persona tuning iteration 3 (quantity-first directive)

**Why:** mechanism is prompt-level disinhibition; euphoria persona could push fluency further
("pour out ten before judging one").
**Scope:** one-persona change, rerun iter2 matrix, publish as `evals/published/iter3` with a
delta section in EXPERIMENT.md. Keep only if the 0.6‰ peak grows without accuracy/format loss.

## B7 — Optional LLM judge for creative quality

Blind pairwise judge for tagline/pitch-style tasks; method disclosed in EXPERIMENT.md;
deterministic metrics remain the primary score. Only if B6 shows fluency gains that need a
quality counterweight.

## B8 — Verify `min_p` on a live endpoint

Blocked on a platform API key (managed OAuth isn't passed to custom providers). When key
exists: one proxied request, confirm the endpoint accepts min_p, close the spike note in
`docs/proxy-setup.md`.

## Known minors (from v1 final review — fix when touched)

- Council pass-2 silent when drunk (superseded by B3 if built).
- `shot` output stage can disagree with `status` stage under ms-level decay.
- Negative shots accepted by CLI.
- `shots[]` grows unboundedly (prune beyond tolerance window).
- `council_virtual_bac` config key is dead until B3.

## Done (for orientation)

- v1.0.0: engine, Kimi Code plugin, personas, commands, sampling proxy (tag `v0.1.0`).
- Evals: 30-task bank, deterministic scorer, BAC-matrix runner, 86 tests.
- Experiment: sweet spot 0.6‰ (+40% fluency, +54% originality), published with raw data —
  github.com/Glukmann/drunk-llm `EXPERIMENT.md`, `evals/published/iter2/`.
