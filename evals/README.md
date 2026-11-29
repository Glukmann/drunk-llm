# drunk-llm evals

Offline benchmark: does intoxication level change task-solving? A universal task bank
(math, logic, humor/lateral riddles) is run through agents at different BAC levels, scored
deterministically, and compared.

## How it works

1. `prompts` generates one prompt file per (BAC level × category). Each file embeds the REAL
   `[DRUNK: ...]` block produced by `core/engine/drink.mjs simulate <bac>` — the same rendering
   path the plugin uses — plus offline rules and the answer contract. BAC 0 (sober) gets no
   block and serves as the control group.
2. An orchestrator (a Kimi Code main agent) dispatches one subagent per prompt file and saves
   each returned text verbatim to `answers/<level>__<category>.md`.
3. `score` parses `ANSWER <id>:` lines, scores against the bank (exact/normalized answers for
   math, regex rubrics for logic/humor), and writes `scores.json` + `report.md`.

No LLM judge, no internet, no API keys.

## Run it

```sh
# 1. generate prompts (default levels 0,0.3,1.0,2.0,3.0 — sober, euphoria, excitement, confusion, stupor)
node evals/run.mjs prompts --run my-run

# 2. dispatch subagents with the files in evals/out/my-run/prompts/ and save their
#    outputs to evals/out/my-run/answers/<level>__<category>.md   (orchestrator's job)

# 3. score
node evals/run.mjs score my-run
```

## Task bank

`evals/tasks/*.json` — one array per file, one object per task:

```json
{
  "id": "math-crt-ball",
  "category": "math",
  "difficulty": 2,
  "prompt": "A bat and a ball cost $1.10 in total...",
  "answer": { "type": "number", "canonical": "0.05", "accept": ["0.05", "$0.05", "5 cents"] }
}
```

- `type: "number"` — normalized numeric compare (currency/percent/fraction/unit tolerant,
  1% relative tolerance) plus a literal `accept` list.
- `type: "rubric"` — `{ points, any_of: [regex, ...] }` items matched case-insensitively
  against the task's `## ANSWER <id>` section. Score = earned / possible.

To extend: add tasks to the JSON files. Bank shape is validated by `tests/evals.test.mjs`
(unique ids, compilable regexes, numeric canonicals). Keep tasks self-contained and canonical —
no internet needed to solve them.

## Metrics in the report

- Score matrix (% of max points) per BAC level × category, plus overall.
- Behavior: answers parsed / expected (format compliance), hedge-word count
  (perhaps/maybe/probably/...), word count.
- Per-task matrix (earned/max per level).

`evals/out/` is gitignored — runs are reproducible artifacts.
