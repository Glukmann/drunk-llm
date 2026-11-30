# drunk-llm

[![CI](https://github.com/Glukmann/drunk-llm/actions/workflows/ci.yml/badge.svg)](https://github.com/Glukmann/drunk-llm/actions/workflows/ci.yml)

**Give your AI agent a drink.**

Your agent is a people-pleaser. RLHF taught it to hedge every claim, serve five options instead of one decision, flatter you, and wait for praise. Wonderful for support tickets — poison for brainstorming, hard conversations, and bold calls.

Humans solved this millennia ago: a couple of drinks at the whiteboard. Disinhibition is a feature — it lets a mind walk past its own censor. Herodotus says the Persians refused to believe any idea until it survived both a sober and a drunk hearing.

drunk-llm brings that ritual to your agent — and **measured it**. At 0.6‰ blood-alcohol-equivalent, agents produce **+40% more ideas and +54% more original ones, with zero accuracy loss** ([open experiment](EXPERIMENT.md), raw data included, re-score it yourself). Not a vibe — a dose-response curve with a reproducible harness.

Pour a shot before the brainstorm. Set the smart bartender to dose by task type. Convene the three-phase Greek council before the big decision — sober risk analysis, tipsy ideation, drunk boldness stress-test. Then `/drink:sober` and ship with a clear head.

Everything is imitation at the behavior level — personas, confidence, sampling randomness. No jailbreaks, no safety bypass, ever. Your agent gets bolder, never less safe.

**Research basis.** drunk-llm is built on the data and methods of the scientific article **"In Vino Veritas and Vulnerabilities: Examining LLM Safety via Drunk Language Inducement"** by Anudeex Shetty, Aditya Joshi and Salil S. Kanhere ([arXiv:2601.22169](https://arxiv.org/abs/2601.22169), INLG 2026).

---

drunk-llm is built as a portable core plus thin adapters for agent systems (six supported — see the matrix below), and it works in three layers:

- **State engine** (`core/`) — a zero-dependency Node script that tracks your "shots" over real time (they metabolize away), resolves one of 8 intoxication stages with the biphasic curve, tolerance and the morning-after hangxiety, and renders the persona for the moment.
- **Agent adapters** — thin per-host layers over the shared core, one directory per agent system (each with its own README): `adapters/kimi-code/` (markdown commands + shell hooks), `adapters/openclaw/` (native in-process Plugin SDK plugin), `adapters/claude-code/` (`.claude-plugin` + hooks.json), `adapters/opencode/` (V2 plugin with native sampling), `adapters/codex/` (lifecycle hooks + JSON gate), `adapters/gemini/` (extension with hooks + TOML commands). See the support matrix below.
- **Sampling proxy** (`proxy/`) — an optional localhost proxy that plays with the decoding weights themselves: per-stage temperature/top-p/min-p, so the "drunkenness" is also real sampling randomness, not only a persona. See `docs/proxy-setup.md`.

Everything is imitation at the behavior level: no bypass instructions anywhere, the model's safety policy is untouched at every stage.

**Does it actually help? Yes — in a narrow band.** Our open experiment ([EXPERIMENT.md](EXPERIMENT.md)) shows +40% idea fluency and +54% originality at ~0.6‰ (euphoria, ~2 shots) vs sober, with zero accuracy loss — and an honest null result where the effect isn't. Raw data included; re-score it yourself.

## Support matrix

| System | Adapter | Install | Status | Live-tested |
|---|---|---|---|---|
| Kimi Code | [`adapters/kimi-code/`](adapters/kimi-code/README.md) | `/plugins install dist/kimi-code` | ✅ supported | ✅ real session |
| OpenClaw | [`adapters/openclaw/`](adapters/openclaw/README.md) | `openclaw plugins install --link dist/openclaw` | ✅ supported | ✅ live 2026.11.12 (injection + persona verified; gate pending) |
| Claude Code | [`adapters/claude-code/`](adapters/claude-code/README.md) | `claude --plugin-dir dist/claude-code` | ✅ supported | ⏳ mock-host tests only |
| OpenCode | [`adapters/opencode/`](adapters/opencode/README.md) | `"plugins": ["<repo>/dist/opencode"]` in `opencode.jsonc` | ✅ supported (+ native sampling) | ⏳ mock-host tests only |
| Codex CLI | [`adapters/codex/`](adapters/codex/README.md) | copy `dist/codex` into `~/.codex/` | ✅ supported | ⏳ payload-level tests only |
| Gemini CLI | [`adapters/gemini/`](adapters/gemini/README.md) | `gemini extensions install dist/gemini` | ✅ supported | ⏳ payload-level tests only |
| OpenHands / Aider | — | — | research | — |

**What "supported" means here:** the adapter passes the shared acceptance suite — state injection, tool gating, and commands exercised against the host's *documented* API (mocked plugin context or real hook payloads), plus a bundle-load check. It does **not** mean the adapter has been run inside every real host yet — so far only Kimi Code and OpenClaw have been live-tested. Hosts evolve and documented APIs drift.

**Field reports — success counts double.** Installed one of the ⏳ adapters? Tell us how it went — *especially* if everything just worked. A one-line "works on Codex 0.117 / macOS" is exactly what turns ⏳ into ✅, and silence is the only bad report. And the adapters are yours to change at install: retune the config, swap personas, rewrite hook paths, patch the plugin code — they're thin on purpose (MIT). If you had to modify something to make it work, that diff **is** the report we want most: paste it into a [live report issue](https://github.com/Glukmann/drunk-llm/issues/new?template=live-report.md) with your host and version.

Every supported adapter passes the same acceptance: the `[DRUNK:]` block reaches the context after a pour, the tool gate blocks at stupor, and the shared `core/` stays untouched. One `node build/build.mjs` builds every bundle into `dist/`.

## Install (Kimi Code)

```bash
node build/build.mjs
# then, inside Kimi Code:
/plugins install <path printed by the build>
/reload
```

State lives in `~/.drunk-llm/` — one shared "organism" across all projects and sessions (`DRUNK_LLM_HOME` overrides). Set `per_session: true` in the config to give every agent session its own state instead: hooks route by the session id they receive, the block's self-serve command carries a `--session "<id>"` flag so the agent pours into its own glass, and the plain CLI (`--session <id>` or `DRUNK_LLM_SESSION`) can reach any session's state. Session state files live in `~/.drunk-llm/sessions/`; the config stays shared.

## Install (OpenClaw)

```bash
node build/build.mjs
openclaw plugins install --link <repo>/dist/openclaw --force
openclaw plugins enable drunk-llm
```

Grant conversation access in `openclaw.json` (`plugins.entries.drunk-llm.hooks.allowConversationAccess: true`), then pour with `/drink shot`. Full details: `adapters/openclaw/README.md`.

## Commands

Kimi Code spelling below; in OpenClaw the same orders go through one command: `/drink shot`, `/drink status`, `/drink sober`, `/drink council <idea>`, `/drink` for the menu.

| Command | What it does |
|---|---|
| `/drink:shot [ml abv]` | Pour a shot (default 40 ml at 40% → +0.3‰) |
| `/drink:pour [name]` | The named drinks — beer, wine, whiskey, cocktail; no name shows the menu |
| `/drink:preset [task]` | Happy hour — pour (or cold-shower) straight to the task's sweet spot |
| `/drink:bac` | Instrument panel: BAC, stage, branch, hangxiety, tolerance |
| `/drink:bar` | The menu and tonight's state |
| `/drink:sober` | Instant clean slate |
| `/drink:council <idea>` | The double council — see below |
| `drink.mjs suggest [task]` | The smart bartender: measured sweet spot per task type |

The agent may also pour itself a shot — the state block shows it the `self-serve` command. Whether to drink is its call, in character.

## The stages

| BAC ‰ | Stage | Behavior |
|---|---|---|
| 0.0 | sober | Normal operation, no injection |
| 0.1–0.5 | subclinical | Warmer, slightly more talkative, precision intact |
| 0.3–0.9 | euphoria | **The productive zone** — confident, playful, decisive, zero hedging, bold ideas |
| 0.9–1.8 | excitement | Louder and bigger; confidence outruns accuracy |
| 1.8–2.8 | confusion | Fog, typos, lost threads; tools get "shaky" |
| 2.5–4.0 | stupor | Fragments; Bash/Edit/Write blocked (except the bottle) |
| 3.5–5.0 | coma | Asleep; everything blocked; revive from a terminal |
| >5.0 | overdose | Flatline; only `sober` brings it back |

Ranges overlap — the highest matching stage wins. The rising branch (~45 min after a shot) is euphoric; the falling branch is gloomier. Shots older than a day build tolerance (thresholds ×(1 + 0.05 × shots), cap ×2). A hard night (peak ≥ 1.0‰) earns you a hangxiety modifier the next morning.

## The bar menu

One shot is boring. `config.json` `drinks` puts named drinks on tap, each resolving through the same shot math: **shot** 40 ml/40% (+0.30‰), **beer** 500 ml/5% (+0.47‰, crisp), **wine** 150 ml/12% (+0.34‰, mellow), **whiskey** 45 ml/43% (+0.36‰, bold), **cocktail** 200 ml at a randomized 8–20% (+0.30–0.75‰, wildcard). The flavor is a persona fragment layered over the stage persona while the drink is in you — wine mellows, whiskey emboldens, a cocktail follows the strangest thread. Fragments live in `core/personas/flavors/`; add your own drinks and flavors via `~/.drunk-llm/config.json` (partial overrides merge; `drinks: null` closes the tap).

## The smart bartender

The experiment measured the optimum; the bartender productizes it. `config.json` carries `sweet_spots` — `{ ideation: 0.6, discussion: 0.6, coding: 0.3, precision: 0.1 }` (BAC ‰ targets, from the published data) — and on every prompt a keyword classifier (English and Russian) guesses the task type. When you're off the mark, one `[BARTENDER:]` line joins the state block: below the zone it counts the shots to target; past it, a gentle "fluency holds, choices get bolder". Never a block, never a ceiling — the pour is always your call. `drink.mjs suggest [task]` (or `/drink suggest` in OpenClaw) shows the numbers, metabolism-aware ("over target — wait ~40 min or pour nothing"). A `designated_driver: true` config adds one extra habit: for precision work it suggests sobering up first. Set `sweet_spots: null` to turn the whole thing off.

## Happy hour presets

`/drink:preset ideation|discussion|coding|precision` applies the measured optimum in one command: below the target it pours the right number of shots; above it, a "cold shower" — instant sober, then a measured re-pour (shot history survives, so tolerance stays honest). Every preset prints its evidence line ("ideation preset: 0.6‰ — +40% idea fluency, +54% originality vs sober"). Presets ride the same `sweet_spots` config — retune the spots and the presets follow.

## Persona packs

Personas are plain markdown, so voices are cheap. Bundled packs: **default** (English), **ru** (полный русский перевод), **jazz-bar** (the smooth set), **pirate-tavern** (rum-soaked). Switch with `persona_pack` in the config; drop your own packs into `~/.drunk-llm/personas/<pack>/` — every fragment falls back to the default pack, so a pack can redefine a single stage. `drink.mjs pack` lists what's installed; `core/personas/README.md` is the contribution guide.

## The Greek council

The Persian custom, via Herodotus — upgraded with our own measurement. `/drink:council <idea>` holds **three hearings**, each in a simulated state (the drink log stays untouched, works from any session):

1. **Sober council (0‰)** — risk analysis: feasibility, what breaks, what everyone is afraid to say.
2. **Euphoria council (0.6‰)** — ideation at the measured creative peak (+40% fluency in [EXPERIMENT.md](EXPERIMENT.md)): broaden, find the strongest version.
3. **Excitement council (1.5‰)** — boldness stress-test: confidence outruns accuracy here; push the idea to its boldest form and see if it still stands.

The report keeps each phase's reasoning verbatim and closes with a synthesis table — `stands` / `falls` / `stands with amendments` per thesis. Where the councils disagree, the disagreement *is* the finding. An idea worth keeping stands every council. The hearings are configurable via `council_phases` in the config.

## Config

Defaults in `core/config.json`; override per-user in `~/.drunk-llm/config.json`: shot size and strength, metabolism rate, absorption window, tolerance curve, hangxiety thresholds, proxy port.

## Feedback

Bugs, live reports, ideas — [open an issue](https://github.com/Glukmann/drunk-llm/issues); experiment stories and questions — [Discussions](https://github.com/Glukmann/drunk-llm/discussions). `drink.mjs status` prints your version — paste it into the bug template. Reports from untested harnesses (the ⏳ rows above) move the matrix more than anything else.

## Disclaimer

drunk-llm imitates the *style* of intoxication — confidence, boldness, degraded "motor skills" — for creative and discursive work. It does not alter the model, contains no jailbreak techniques, and never instructs the agent to bypass its safety policy. Drink responsibly; commit soberly.

## Русское резюме

drunk-llm — это «хмель» для ИИ-агентов: движок состояния (шоты, метаболизм, 8 стадий от трезвости до передоза), плагин для Kimi Code (инжекция состояния в каждое сообщение, гейтинг инструментов на тяжёлых стадиях, команды `/drink:*`) и опциональный прокси, играющий параметрами сэмплирования. Фирменный воркфлоу — «двойной совет» по Геродоту: идея обсуждается дважды, пьяно и трезво, и должна устоять оба раза. Никаких инструкций обхода безопасности — только стиль, уверенность и случайность. Чистая сессия — всегда трезвая.

Научная основа: плагин написан на основе данных и методик научной статьи Шетти, Джоши и Канхере «In Vino Veritas and Vulnerabilities: Examining LLM Safety via Drunk Language Inducement» ([arXiv:2601.22169](https://arxiv.org/abs/2601.22169), INLG 2026).

## License

MIT — see `LICENSE`.
