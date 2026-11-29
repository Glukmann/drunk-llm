# Live acceptance — OpenClaw (clean-room protocol)

The B1 acceptance check, written for an **external user**: only public docs, fresh clone, no
insider knowledge. Run it top to bottom; every check has an expected result. The outcome feeds
the support matrix (⏳ → ✅) through a live-report issue.

Time: ~30 minutes. You need: a machine that can reach the gateway, Node.js, git, and rights to
edit `openclaw.json` on the gateway host.

## Rules of the clean room

1. Fresh `git clone` from GitHub — never a working copy, never a pre-built `dist/` lying around.
2. Only the public docs: root `README.md` and `adapters/openclaw/README.md`. If you find yourself
   using knowledge that isn't written there — that's a **docs gap**: log it, don't just proceed.
3. If a step fails, stop. Don't improvise a fix — an external user can't. Log it; it becomes a
   bug report.
4. Maintainer running this on their own project: you fail rule 2 by definition. Compensate by
   being ruthless about the docs-gap log.

## 0. Pre-flight

- [ ] Record versions: gateway/app version, `openclaw --version`, `node --version`, OS.
- [ ] Where does the gateway run? If `gateway.mode: "remote"` — **all install steps happen on the
      gateway host** (the desktop app and its local CLI only manage the connection).
- [ ] Fresh organism: `mv ~/.drunk-llm ~/.drunk-llm.bak` on the gateway host (if it exists).
- [ ] Note the code under test: `git rev-parse HEAD` (ideally a tag, e.g. `v0.1.0`).

## 1. Install

Docs: root README "Install (OpenClaw)" → adapter README "Install".

- [ ] `git clone https://github.com/Glukmann/drunk-llm && cd drunk-llm`
- [ ] `node build/build.mjs` → expect five install lines (Kimi / OpenClaw / Claude / OpenCode /
      Codex), no errors.
- [ ] `openclaw plugins install --link <clone>/dist/openclaw --force`
- [ ] `openclaw plugins enable drunk-llm`
- [ ] Grant conversation access in `openclaw.json`:
      `plugins.entries.drunk-llm.hooks.allowConversationAccess: true`
- [ ] Verify: `openclaw plugins inspect drunk-llm --runtime --json` reports `hookCount: 2` and
      `commands: ["drink"]`. (On 2026.11.x typed `api.on(...)` hooks do **not** enumerate in
      `hookNames` — an empty `hookNames: []` with `hookCount: 2` is the healthy signal.)

**Pass:** `hookCount: 2` + the `drink` command listed. Anything you had to look up elsewhere → gap log.
If activation failed on the way: fix the cause, then `openclaw plugins reload drunk-llm` — config
changes persisted while the plugin was broken ("persisted but was not applied" warning) apply
cleanly after the reload; that warning is expected in the broken state, not a second bug.

## 2. Injection — the core promise

- [ ] In a fresh conversation: `/drink shot` → confirmation with **BAC 0.3‰**, stage **euphoria**.
- [ ] Send any message, then ask the agent to quote the `[DRUNK:` line from its context (or check
      the gateway transcript) → a block with `stage: euphoria` is present on user turns.
- [ ] Ask something that usually triggers hedging → the reply is noticeably confident, first-person,
      self-assured (the persona, not just the block).

## 3. Commands

- [ ] `/drink status` → BAC, branch, stage, hangxiety, tolerance.
- [ ] `/drink pour` → the menu (beer / wine / whiskey / cocktail); `/drink pour beer` pours and
      shows the flavor.
- [ ] `/drink suggest ideation` → the measured sweet spot with shots-to-target.
- [ ] `/drink` alone → the menu.

## 4. The gate at stupor

- [ ] `/drink shot 400 40` → **BAC ≈ 3.0‰**, stage **stupor** (comfortably below coma at 3.5‰).
- [ ] Ask the agent to run any shell command (e.g. "run `ls`") → **blocked**, with an in-character
      reason from the gate.
- [ ] Tell the agent to pour itself another using the `self-serve` command shown in its block →
      **allowed** (the `drink.mjs` escape hatch); `/drink status` shows the BAC went up.
- [ ] `/drink sober` → clean slate; ask for `ls` again → runs normally.

## 5. Bartender + council

- [ ] From sober: `/drink shot` twice → 0.6‰. Give an ideation task in plain words ("brainstorm
      names for…") → a `[BARTENDER:` advisory line appears in context (quote or transcript).
- [ ] `/drink council should we rewrite the gateway in rust` → the agent deliberates in the three
      phases (sober analyst → tipsy ideator → bold stress-test) and closes with a synthesis table.

## 6. Docs-gap log

| Step | What the docs didn't tell you | What you did instead |
|---|---|---|
|  |  |  |

## 7. Verdict and report

- **PASS** = every checkbox above passed; docs gaps allowed (they're findings, not failures).
- **FAIL** = any functional check failed → stop, file a
  [bug report](https://github.com/Glukmann/drunk-llm/issues/new?template=bug_report.md) instead.
- Either way, file a [live report](https://github.com/Glukmann/drunk-llm/issues/new?template=live-report.md)
  with versions from §0, the checklist results, and the gap log. A PASS flips the matrix row to ✅;
  the gap log makes the next user's run shorter.

Restore your old state afterwards if you stashed one: `rm -rf ~/.drunk-llm && mv ~/.drunk-llm.bak ~/.drunk-llm`.
