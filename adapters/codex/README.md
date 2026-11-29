# Codex CLI adapter

Codex CLI (v0.114+, the `codex_hooks` line) speaks Claude-Code-style lifecycle hooks from `.codex/hooks.json` — events at the file root, same stdin payloads (`session_id`, `tool_name`, `tool_input`). The engine already talks that protocol; the one Codex-specific piece is the **JSON decision gate**: PreToolUse blocks via `{"decision": "block", "reason": ...}` on stdout, which the engine emits from `hook gate-codex`.

**Testing status:** ⏳ unit-tested at the payload level (JSON decision protocol, hook config shape); not yet run inside a live Codex CLI session. Live reports welcome.

## Install (profile-wide, recommended)

```bash
node build/build.mjs
mkdir -p ~/.codex/hooks
cp -R dist/codex/hooks/drunk-llm ~/.codex/hooks/
cp dist/codex/hooks.json ~/.codex/hooks.json   # merge with your existing hooks.json if you have one
# optional slash commands:
mkdir -p ~/.codex/prompts && cp dist/codex/prompts/*.md ~/.codex/prompts/
```

Per-project install: copy `hooks/drunk-llm/` into the project's `.codex/hooks/` and rewrite the command paths in `.codex/hooks.json` to the relative `node .codex/hooks/drunk-llm/engine/drink.mjs ...` form.

## What lands where

| Piece | Mechanism |
|---|---|
| Session intro | `SessionStart` → `hook session system.md` |
| State injection | `UserPromptSubmit` → `hook inject` (stdout becomes turn context) |
| Tool gating | `PreToolUse` (`matcher: Bash\|Edit\|Write`) → `hook gate-codex` (JSON decision) |
| Commands | `prompts/*.md` → custom prompts (`shot`, `pour`, `preset`, `bac`, `bar`, `sober`, `council`) |

## Known upstream limitation

Codex does not fire PreToolUse for `apply_patch` file writes (openai/codex#17794) — the gate reliably covers **Bash**, while file edits slip past the hook layer entirely. Injection and the rest of the lifecycle are unaffected. This is an upstream gap, not adapter policy.

State: `~/.drunk-llm/` shared with the CLI and the other adapters; Codex's `session_id` payload field drives `per_session: true` routing automatically.
