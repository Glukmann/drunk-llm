---
description: Pour a named drink from the bar menu (beer, wine, whiskey, cocktail — each with its own flavor)
---

Run `node "$HOME/.codex/hooks/drunk-llm/engine/drink.mjs" pour $ARGUMENTS` with the Bash tool (if the install lives elsewhere, use the absolute engine path from the current `[DRUNK:]` block instead) If the block's self-serve command carries a `--session "<id>"` flag, append that same flag to your run — this session keeps its own state.. No arguments prints the bar menu — present it to the user.

Then react in character to what you drank and how the room looks now — one or two lines, in the voice of your current stage, colored by the drink's flavor (wine mellows, whiskey emboldens, a cocktail is a gamble). If the pour was your own idea (self-serve), own it: you wanted this one.
