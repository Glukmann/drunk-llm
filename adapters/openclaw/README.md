# OpenClaw adapter

Native OpenClaw plugin (`adapters/openclaw/`, bundled to `dist/openclaw/`). Unlike the Kimi Code adapter — markdown commands plus shell hooks — this one runs **in-process** inside the Gateway: it imports `core/engine/drink.mjs` directly and registers typed hooks and a slash command through the Plugin SDK.

Built and verified against **OpenClaw 2026.11.3** (API surface confirmed against the installed runtime, not only the docs).

**Testing status:** ⏳ unit-tested against a mocked Plugin SDK; the API surface was verified on an installed runtime, but the plugin has not yet run on a live gateway. Live reports welcome — the full clean-room checklist is [ACCEPTANCE.md](ACCEPTANCE.md).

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

Verify: `openclaw plugins inspect drunk-llm --runtime --json` should list both typed hooks and the `drink` command.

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

Non-user triggers (cron, heartbeat, memory) never get the persona. `before_tool_call` needs no conversation grant; prompt injection additionally respects the host's `allowPromptModification` / `allowPromptInjection` policies.

## Notes for porting to other agent systems

The whole adapter is ~150 lines against three SDK primitives (prompt hook, tool gate, command). Any host with equivalents — a pre-prompt hook, a pre-tool hook, and a command surface — can carry the same core; see `docs/proxy-setup.md` for the harness-free sampling layer.
