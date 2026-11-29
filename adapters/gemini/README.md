# Gemini CLI adapter

Gemini CLI extension (`adapters/gemini/`, bundled to `dist/gemini/`): one `gemini-extension.json` manifest carrying hooks, slash commands and always-on context. The hooks speak Gemini's JSON-only protocol — the engine grew two dialects for it: `hook inject-gemini` (BeforeAgent → `hookSpecificOutput.additionalContext`) and `hook gate-gemini` (BeforeTool → `{"decision": "deny", "reason"}` on exit 0, per the docs' "exit 2 is for emergencies" rule).

Built against the [hooks reference](https://geminicli.com/docs/hooks/reference/) and the [extension manifest spec](https://geminicli.com/docs/extensions/reference/).

**Testing status:** ⏳ unit-tested at the payload level (JSON inject/gate contracts, tool-name mapping, extension layout); not yet run inside a live Gemini CLI session. Live reports welcome.

## How it maps

| Feature | Mechanism |
|---|---|
| State injection | `BeforeAgent` hook → `hookSpecificOutput.additionalContext` (the `[DRUNK:]` block + bartender advice, per turn) |
| Tool gating | `BeforeTool` hook on `run_shell_command\|write_file\|replace` → `{"decision": "deny"}` at stupor; tool names translate to the canonical `Bash`/`Write`/`Edit` policies, messages keep the Gemini names |
| Commands | `commands/drink/*.toml` → `/drink:shot`, `/drink:pour`, `/drink:preset`, `/drink:bac`, `/drink:bar`, `/drink:sober`, `/drink:council` |
| Intro | `GEMINI.md` (extension context file, always loaded) |
| State | Same `~/.drunk-llm/` as every adapter; the hook payload's `session_id` drives `per_session: true` routing automatically |

## Install

```bash
node build/build.mjs
gemini extensions install <repo>/dist/gemini
```

For development, `gemini extensions link <repo>/dist/gemini` symlinks instead of copying. Installed extensions live in `~/.gemini/extensions/drunk-llm/` — the commands reference that path and fall back to the engine path shown in the `[DRUNK:]` block. Manage hooks with `/hooks panel`; the extension's hooks appear after a CLI restart.

## Notes

- **JSON-only stdout is mandatory** in Gemini hooks: a single stray `echo` breaks parsing and the CLI degrades to allow-with-systemMessage. Both engine hooks print `{}` on no-op and fail open with `{}` on errors.
- Self-serve survives the gate: the `drink.mjs` escape hatch matches against `run_shell_command`'s `command` argument, so a stupor-stage agent can still pour or sober itself.
- **Qwen Code** is a Gemini CLI fork with the same extension/hook surface — this bundle should install there unchanged (untested; reports welcome).
- **Antigravity CLI** replaced Gemini CLI for unpaid/Google One tiers in June 2026 and keeps a hooks system of its own — porting this adapter there is a backlog research item.
