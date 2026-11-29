---
description: Double council — deliberate an idea twice, tipsy and sober; it must stand both
---

The Persian custom (Herodotus): nothing is decided unless it survives both a drunk and a sober hearing. Hold the two councils for the idea in $ARGUMENTS.

1. Run `node "$HOME/.codex/hooks/drunk-llm/engine/drink.mjs" status --json` with the Bash tool (if the install lives elsewhere, use the absolute engine path from the current `[DRUNK:]` block instead) If the block's self-serve command carries a `--session "<id>"` flag, append that same flag to your run — this session keeps its own state.. Note the current stage.
2. **Pass 1 — current state.** Deliberate the idea in your present state (follow the active `[DRUNK:]` block, if any). Give the thesis, the strongest argument for it, and the strongest against — in this state's voice.
3. **Pass 2 — opposite state.** If the current stage is `sober`, run `node "$HOME/.codex/hooks/drunk-llm/engine/drink.mjs" simulate 0.8`; otherwise run `node "$HOME/.codex/hooks/drunk-llm/engine/drink.mjs" simulate 0`. The printed block is your temporary state — deliberate the same idea again, fully in that voice. The simulation writes nothing to the drink log.
4. **Verdict.** Close with the table:

   | thesis | sober council | drunk council | verdict |
   |---|---|---|---|

   One row per key thesis; verdict ∈ `stands` / `falls` / `stands with amendments`. An idea worth keeping must stand both councils — add amendments wherever the two voices agree they are needed.
