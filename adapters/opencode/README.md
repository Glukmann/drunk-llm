# OpenCode adapter

Native OpenCode V2 plugin (`index.mjs`, `Plugin.define({ id: "drunk-llm", setup })`). Runs in the OpenCode server process and talks to the shared engine in-process. Built against the OpenCode V2 plugin API (`@opencode/plugin`).

The standout: OpenCode is the first adapter that reaches the **sampling weights** directly — the `context` session hook exposes request options, so each stage's `sampling_hint` (temperature, top-p) is applied to every model call with no proxy. Style *and* weights, in one plugin.

**Testing status:** ⏳ unit-tested against a mocked V2 plugin context (the API contract was verified against the official server docs, including the exact hook event shapes); not yet run inside a live OpenCode server. Live reports welcome.

## Install

```bash
node build/build.mjs
```

Add the bundle to `opencode.json(c)` (global `~/.config/opencode/opencode.jsonc` or per-project):

```jsonc
{
  "plugins": ["/absolute/path/to/dist/opencode"]
}
```

Or copy the bundle directory into `~/.config/opencode/plugins/drunk-llm/`. Options ride the object form:

```jsonc
{
  "plugins": [
    { "package": "/absolute/path/to/dist/opencode", "options": { "sampling": true } }
  ]
}
```

## What lands where

| Piece | Mechanism |
|---|---|
| State injection | `ctx.session.hook("context")` → the `[DRUNK:]` block + `[BARTENDER:]` line pushed into `event.system` |
| **Sampling** | same hook → `event.options.temperature` / `topP` from the stage's `sampling_hint` (disable with `options.sampling: false`) |
| Tool gating | `ctx.tool.hook("execute.before")` → throws at heavy stages (the model sees the in-character reason); the `drink.mjs` self-serve command stays allowed |
| Commands | `ctx.command.transform` → `/drink` with subcommands: `shot`, `pour`, `status`, `sober`, `suggest`, `preset`, `council`, `bar` |

Command executions run the engine in-process, then hand the agent an in-character instruction (pour → "react in character"; status → "dry facts, instrument panel") — same semantics as the other adapters.

## Options

| Key | Default | Meaning |
|---|---|---|
| `home` | `~/.drunk-llm` | State directory (shared with the CLI and other adapters) |
| `inject` | `true` | Push the block into the system context |
| `sampling` | `true` | Apply per-stage temperature/top-p |
| `gateTools` | `true` | Gate tools at heavy stages |

Per-session mode (`per_session: true` in the engine config) routes by the hook's `sessionID` automatically; the block's self-serve command carries `--session "<id>"`.
