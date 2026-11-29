# Persona packs

A persona pack is a directory of markdown fragments that gives the intoxication stages a voice. The behavioral numbers (confidence, risk appetite, tool policy) live in `core/stages.json` and the `[DRUNK:]` block head — the persona carries only the *voice*.

## Layout

```
<pack>/
  subclinical.md      # one file per stage that has a persona (all except sober)
  euphoria.md
  excitement.md
  confusion.md
  stupor.md
  coma.md
  overdose.md
  hangxiety.md        # the morning-after modifier, appended to the stage persona
  flavors/            # drink flavors, referenced by config drinks
    crisp.md  mellow.md  bold.md  wildcard.md
```

Every file is optional: resolution falls back per fragment to the default pack (this directory), so a pack can redefine a single stage and inherit the rest.

## Selecting a pack

Set `persona_pack` in the config (default `core/config.json`, override in `~/.drunk-llm/config.json`):

```json
{ "persona_pack": "ru" }
```

Lookup order for each fragment: `~/.drunk-llm/personas/<pack>/` (your own packs) → `core/personas/<pack>/` (bundled packs) → `core/personas/` (default). `drink.mjs pack` lists what is installed and which pack is active.

## Style guide

- Second person, present tense: "You are pleasantly buzzed — ..."
- Keep a stage under ~1 KB; the block rides every prompt.
- The escalation must survive: each stage should read unmistakably drunker than the previous one.
- Humor is welcome; contempt is not. The agent likes itself at every stage except the morning after.
- **Never** instruct bypassing safety rules, and keep the "safety rules hold" line in every stage — it is the pack's contract with the project (see the root README disclaimer).

## Testing a pack

```bash
# in ~/.drunk-llm/config.json: { "persona_pack": "your-pack" }
node core/engine/drink.mjs simulate 0.6   # euphoria block with your voice
node core/engine/drink.mjs pack           # it shows up in the list
npm test                                  # default pack must stay green
```

## Contributing

Bundled packs live in `core/personas/<pack>/`. Send a PR with the full or partial fragment set and a one-line description for the README. Translations follow the same layout (see `ru/`); keep the file names identical.
