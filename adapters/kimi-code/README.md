# Kimi Code adapter

Plugin for Kimi Code: markdown slash commands plus two shell hooks declared in `kimi.plugin.json`. The hooks pipe each event's JSON payload to the shared engine (`core/engine/drink.mjs`), which prints the `[DRUNK:]` block on `UserPromptSubmit` and gates tools on `PreToolUse`.

**Research basis:** built on the data and methods of Shetty, Joshi & Kanhere, *"In Vino Veritas and Vulnerabilities: Examining LLM Safety via Drunk Language Inducement"* ([arXiv:2601.22169](https://arxiv.org/abs/2601.22169), INLG 2026).

**Testing status:** ✅ live-tested in real Kimi Code sessions (the reference adapter).

## Install

```bash
node build/build.mjs
# then, inside Kimi Code:
/plugins install <repo>/dist/kimi-code
/reload
```

## What lands where

| Piece | Mechanism |
|---|---|
| State injection | `UserPromptSubmit` hook → `drink.mjs hook inject` (block + bartender line) |
| Tool gating | `PreToolUse` hook → `drink.mjs hook gate` (exit 2 blocks at heavy stages) |
| Commands | `commands/*.md` → `/drink:shot`, `/drink:pour`, `/drink:preset`, `/drink:bac`, `/drink:bar`, `/drink:sober`, `/drink:council` |
| System prompt | `system.md` (the state rule + the safety line) |
| Skill | `skills/drunk/SKILL.md` — full stage table and house rules |

Commands run the engine via `$KIMI_PLUGIN_ROOT`; when the block's self-serve command carries a `--session "<id>"` flag (per-session mode), the same flag is passed through.

State: `~/.drunk-llm/` shared with the CLI and the other adapters (`DRUNK_LLM_HOME` overrides; `per_session: true` splits state per session id).
