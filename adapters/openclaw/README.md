# OpenClaw adapter

Native OpenClaw plugin (`adapters/openclaw/`, bundled to `dist/openclaw/`). Unlike the Kimi Code adapter — markdown commands plus shell hooks — this one runs **in-process** inside the Gateway: it imports `core/engine/drink.mjs` directly and registers typed hooks and a slash command through the Plugin SDK.

Built and verified against **OpenClaw 2026.11.3** (API surface confirmed against the installed runtime, not only the docs).

**Testing status:** ✅ live-tested on OpenClaw 2026.11.12 (Ubuntu 24.04, Node 24): activation, injection verified end-to-end on a live turn, commands. Tool gating, council and bartender advisories still pending a live run — the clean-room checklist is [ACCEPTANCE.md](ACCEPTANCE.md).

## How it maps

| Feature | Mechanism |
|---|---|
| State injection | `api.on("before_prompt_build")` → `{ appendSystemContext: block }` on user-triggered turns; silent when sober; fails open |
| Tool gating | `api.on("before_tool_call")` → `{ block: true, blockReason }` per the stage's `tool_policy`; fails open |
| Commands | `api.registerCommand({ name: "drink", acceptsArgs: true })` — one `/drink` command with subcommands |
| Double council | `api.enqueueNextTurnInjection({ sessionKey, text })` + `{ continueAgent: true }` — the brief rides the next prompt build |
| State | Same `~/.drunk-llm/` file as the CLI and the Kimi adapter — one shared organism; `DRUNK_LLM_HOME` or plugin config `home` overrides |

Kimi→OpenClaw tool-name mapping for stage policies: `Bash → exec/bash/shell`, `Edit → edit/apply_patch`, `Write → write/apply_patch`. Unknown names pass through unchanged, so `core/stages.json` stays adapter-neutral. The `except_substring: "drink.mjs"` escape hatch is matched against the serialized tool params, preserving self-serve at stupor.

## Install

```bash
node build/build.mjs
openclaw plugins install --link <repo>/dist/openclaw --force
openclaw plugins enable drunk-llm
```

The prompt hook is conversation-gated; grant it in `openclaw.json` (hot-reloaded in the default hybrid mode):

```json
{
  "plugins": {
    "entries": {
      "drunk-llm": {
        "enabled": true,
        "hooks": { "allowConversationAccess": true }
      }
    }
  }
}
```

Verify: `openclaw plugins inspect drunk-llm --runtime --json` reports `hookCount: 2` and `commands: ["drink"]` (typed `api.on(...)` hooks do not enumerate in `hookNames` on 2026.11.x — `hookNames: []` with `hookCount: 2` is healthy).

If activation fails: fix the cause, then `openclaw plugins reload drunk-llm`. While the plugin is in the failed state you may see `plugin not found (stale config entry ignored)` from `plugins enable` and `persisted but was not applied` from `config set` — both clear up after the reload; they are symptoms of the broken activation, not separate problems.

**Where `/drink` works** (2026.11.12): slash commands are intercepted only in chat channels (Telegram, Control UI, TUI). The OpenAI-compat `POST /v1/chat/completions` and `openclaw agent -m "/drink ..."` deliver the text to the model as an ordinary message — no interception.

Plugins load in the **Gateway process** — with `gateway.mode: "remote"` run the install on the gateway host itself (copy or clone the repo there); the desktop app and its local CLI only manage the connection.

## Usage

| Command | What it does |
|---|---|
| `/drink shot [ml abv]` | Pour a shot (default 40 ml at 40% → +0.3‰) |
| `/drink pour [name]` | The named drinks — beer, wine, whiskey, cocktail; no name shows the menu |
| `/drink preset [task]` | Happy hour — pour (or cold-shower) straight to the task's sweet spot |
| `/drink status` | BAC, branch, stage, hangxiety, tolerance |
| `/drink suggest [task]` | The smart bartender: measured sweet spot per task type |
| `/drink sober` | Instant clean slate |
| `/drink council <idea>` | The double council: brief is injected, the agent deliberates tipsy and sober |
| `/drink` (or `bar`) | The menu |

The injected block still shows the `self-serve` engine path, so a tipsy agent can pour itself another via the `exec` tool — in character, its call.

## Plugin config

Under `plugins.entries.drunk-llm.config`:

| Key | Default | Meaning |
|---|---|---|
| `home` | `~/.drunk-llm` | State directory |
| `inject` | `true` | Prompt injection on user turns |
| `gateTools` | `true` | Tool gating at heavy stages |
| `contextPlacement` | `append` | `append` = block at the system-prompt tail, `prepend` = at its head — see below |

### If your model "doesn't get drunk" (placement experiment)

Source-verified on 2026.11.x: both placement fields are concatenated into the **real system prompt** (`composeSystemPromptWithHookContext` — plain join, no wrappers); the embedded runner calls `setSystemPrompt` with the result. There is no code path that wraps the block in a user message. Yet a live field report (issue #1, deepseek-v4-flash) had the model insist the block "arrived inside the user message" and refuse the persona — while quoting the trust line verbatim.

Three hypotheses, three probes:

| Probe | How | What it proves |
|---|---|---|
| Raw payload | Start the Gateway with `--raw-stream --raw-stream-path /tmp/stream.jsonl`, pour, send a turn, inspect the jsonl: is `[DRUNK:` inside the `system` or the `user` message? | Placement bug vs model temperament — the decisive check |
| Head placement | `openclaw config set plugins.entries.drunk-llm.config.contextPlacement prepend`, reload, re-ask | Tail-position skepticism (system-tail blurs into the conversation for some models) |
| Second model / native channel | Same API path with a different model; or Telegram (native channel) | Model temperament vs surface-specific rendering |

A paranoid model can reject *any* text it didn't expect; the trust line helps cooperative models, not adversarial ones. Report what the raw payload shows — that answer feeds everyone.

**Field outcome (2026-11-29):** resolved — with the trust line and the placement tooling in place, the live agent adopts the persona (issue #1, closed). Keep this section as the diagnostic path for the next stubborn model.

Non-user triggers (cron, heartbeat, memory) never get the persona. `before_tool_call` needs no conversation grant; prompt injection additionally respects the host's `allowPromptModification` / `allowPromptInjection` policies.

## Notes for porting to other agent systems

The whole adapter is ~150 lines against three SDK primitives (prompt hook, tool gate, command). Any host with equivalents — a pre-prompt hook, a pre-tool hook, and a command surface — can carry the same core; see `docs/proxy-setup.md` for the harness-free sampling layer.

Two hard-won porting notes (live report, 2026.11.12):

- **The entry must be require()-able.** OpenClaw's loader `require()`s the plugin entry, so no top-level await anywhere in its import graph (`ERR_REQUIRE_ASYNC_MODULE` otherwise) — the engine loads via `createRequire`, and the SDK import has an identity fallback. Mock-SDK unit tests cannot see this; only a live load can.
- **`appendSystemContext` may render as user-turn text.** Models can dismiss the `[DRUNK:]` block as a prompt-injection attempt; the adapter prepends a `[SYSTEM NOTE:]` trust line for exactly this reason. Check where your host renders injected context.
