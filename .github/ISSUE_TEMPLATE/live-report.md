---
name: Live report — works or broken
description: Tell us how drunk-llm behaves on your host. Success reports count double — they turn ⏳ into ✅ in the support matrix.
title: "[live report] <system> <version>: <works | partially | broken>"
labels: live-report
---

**Host + version** (e.g. OpenCode 2.1.3, Codex CLI 0.117.0, Claude Code 2.x, OpenClaw 2026.11.x):

**OS:**

**Install method** (bundle from `dist/`, copied into `~/.codex`, linked plugin, your own packaging):

**Modifications you made at install** — config overrides, persona swaps, rewritten hook paths, patched plugin code. None is a fine answer; a diff or a paste of your changed file is the most valuable report we get.

**Checklist — what worked?**

- [ ] Injection: the `[DRUNK:]` block appears in context after a pour
- [ ] Bartender: `[BARTENDER:]` line shows up for a classified task
- [ ] Gate: tools blocked at stupor, `drink.mjs` self-serve still allowed
- [ ] Commands: shot / pour / status / sober (and council, if you tried it)
- [ ] Per-session mode (only if you enabled `per_session`)

**What happened:** paste the block, the error, the host log line — or just "all green".

**Anything surprising** (behavior, wording, stage transitions):

Thanks — every report, working or not, moves the matrix closer to the truth.
