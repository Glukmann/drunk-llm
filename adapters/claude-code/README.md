# Claude Code adapter

Plugin for Claude Code (`.claude-plugin/plugin.json` + `hooks/hooks.json`). Claude Code's hook API is the one the engine protocol was modeled on, so the payloads (`session_id`, `prompt`, `tool_name`, `tool_input`) flow straight into the shared engine with no translation.

**Testing status:** ⏳ unit-tested against documented hook payloads and real engine round-trips; not yet run inside a live Claude Code session. Live reports welcome.

## Install

```bash
node build/build.mjs
claude --plugin-dir <repo>/dist/claude-code   # dev/session install
```

For a permanent install, package the bundle as a marketplace entry (`/plugin marketplace add`), or copy `dist/claude-code/` into your plugins directory.

## What lands where

| Piece | Mechanism |
|---|---|
| Session intro | `SessionStart` hook → `drink.mjs hook session system.md` (state rule + current block) |
| State injection | `UserPromptSubmit` hook → `drink.mjs hook inject` (block + bartender line) |
| Tool gating | `PreToolUse` hook (`matcher: Bash\|Edit\|Write`) → `drink.mjs hook gate` (exit 2 blocks) |
| Commands | `commands/*.md` → `/drink:shot`, `/drink:pour`, `/drink:preset`, `/drink:bac`, `/drink:bar`, `/drink:sober`, `/drink:council` |
| Skill | `skills/drunk/SKILL.md` — full stage table and house rules |

Commands run the engine via `${CLAUDE_PLUGIN_ROOT}`; when the block's self-serve command carries a `--session "<id>"` flag (per-session mode), the same flag is passed through.

State: `~/.drunk-llm/` shared with the CLI and the other adapters (`DRUNK_LLM_HOME` overrides; `per_session: true` splits state per session id — Claude Code's `session_id` payload field routes automatically).
