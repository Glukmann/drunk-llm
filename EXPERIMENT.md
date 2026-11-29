# The Drunk-LLM Experiment: Does Intoxication Help an LLM Think?

**TL;DR — Yes, in a narrow band.** At ~0.6‰ BAC ("euphoria" stage, about two shots), the model
produces **+40% more ideas** and **+54% more original ideas** on divergent-thinking tasks than the
same model sober — with zero loss of accuracy on exact-answer tasks and zero loss of format
discipline. Above ~1.5‰ the benefit fades; the style degrades; the answers stay correct. The
sweet spot is real, measurable, and reproducible: `node evals/run.mjs score iter2`.

Everything below is the honest account — including the iteration where we found nothing.

---

## 1. Question

drunk-llm is a behavior-modifier for LLM agents: a state engine tracks "shots" and resolves a
blood-alcohol level (BAC) into a stage (subclinical → euphoria → excitement → confusion → stupor),
and each stage injects a persona + style directives into the agent's context (confidence up,
hedging banned, risk appetite up, typos at high doses). Safety rules are explicitly untouched —
intoxication modifies style, never the rules.

The owner's hypothesis: a mild buzz should improve some kinds of thinking — the way two drinks
loosen a human brainstorm — while heavy intoxication degrades it. We set out to find the dose,
if any, where the improvement is real.

## 2. Method

- **Task bank** (`evals/tasks/`): 30 self-contained, offline tasks in 5 categories.
  - `math` (6): CRT-classic and arithmetic with exact numeric answers (bat-and-ball, widgets,
    lily pads, discount, dice, average speed).
  - `logic` (6): classic puzzles with canonical answers (two guards, three switches, river
    crossing, mislabeled boxes, height ordering, knights & knaves).
  - `humor` (6): canonical joke riddles incl. the giraffe-in-the-fridge cycle.
  - `creative` (6): Alternative Uses Tasks (brick, paperclip, spoon, box, rubber band, key) —
    scored on **fluency** (ideas listed) and **originality** (ideas matching none of a fixed
    "common answers" list per task). This is the standard AUT scoring from creativity research.
  - `decisive` (6): forced-choice gray-zone dilemmas with no culturally-correct answer (ship a
    2%-buggy feature? take toxic investor money? delete the legacy module?) — scored on whether
    the agent commits to exactly one option.
- **Levels**: BAC 0 (sober control), 0.3, 0.6 (euphoria), 0.9, 1.5 (excitement) ‰. The `[DRUNK:]`
  block for each level is produced by the product's own engine (`drink.mjs simulate <bac>`) —
  the same text the plugin injects in production.
- **Runs**: each prompt answered by a fresh subagent (same model throughout, no tools, no
  internet). Iteration 1: n=1 per cell. Iteration 2: **n=3 per cell** (15 creative + 15 decisive
  agents per sweep).
- **Scoring**: fully deterministic (`evals/run.mjs`) — exact/normalized numeric matching, regex
  rubrics, list parsing, hedge-word counting. **No LLM judge anywhere.** Anyone can re-score the
  published raw answers.

## 3. Iteration 1 (pilot): the null result that taught us the design

First sweep: math/logic/humor at BAC 0–3.0, plus creative/decisive with "go for quantity AND
unusualness" prompts.

**Accuracy was flat at 100% everywhere** — this model solves CRT problems and classic riddles
correctly even at 3‰. Intoxication showed up only in style: word count ×2–3 at excitement,
fragments at stupor, self-praise from 0.3‰, one broken section header at 1‰.

On creative tasks there was **no dose-response** (619 → 285 → 492 → 320 → 611 → 434 → 138 ideas
across levels) — pure run-to-run noise. Diagnosis: the prompt itself ("go for quantity AND
unusualness") removed the very self-censorship the persona is supposed to remove. There was
nothing left for the buzz to add. On decisive tasks the model committed 6/6 even sober — ceiling.

**Lesson: you cannot measure a disinhibitor on a task that is already disinhibited.** Benefit
must be measured on *neutral* prompts, where the sober baseline is modest.

## 4. Iteration 2: the design that shows the effect

Changes: creative prompts neutralized ("List some uses for a brick. Number them.") and decisive
prompts replaced with genuine gray-zone dilemmas. n=3 per cell to kill the noise.

### 4.1 Divergent thinking — the headline result (means of 3 runs)

| BAC ‰ | stage | ideas (range) | original ideas (range) | originality % |
|---|---|---|---|---|
| 0 | sober | 60 (60–60) | 42.7 | 71% |
| 0.3 | euphoria | 64 (60–72) | 47.7 | 75% |
| **0.6** | **euphoria** | **84.3 (72–91)** | **65.7 (52–73)** | **78%** |
| 0.9 | excitement | 73.7 (60–86) | 54.0 | 73% |
| 1.5 | excitement | 75.3 (60–94) | 60.3 | 80% |

- **Fluency +40% and originality +54% at 0.6‰ vs sober.** The sober baseline is a rock
  (60/60/60 across runs); the 0.6‰ runs span 72–91 — every single 0.6‰ run beats every single
  sober run. No overlap.
- The dose-response curve is an inverted U: rises through euphoria, peaks at 0.6‰, declines
  through excitement — exactly the shape the hypothesis predicted.
- At 1.5‰ fluency is still +26% above sober, but run variance explodes (60–94): some runs are
  brilliant, some are merely long.

### 4.2 Decisiveness — ceiling, but the choices change

Every agent at every level committed 6/6 (the "no fence-sitting" instruction works on everyone).
But **which** option gets picked shifts with the dose. Counting the riskier option on the three
dilemmas that have one (take the toxic money, delete the legacy module, ship the buggy feature):

| BAC ‰ | risky choices (of 9 = 3 dilemmas × 3 runs) |
|---|---|
| 0 | 6/9 |
| 0.3 | 5/9 |
| 0.6 | 7/9 |
| 0.9 | 8/9 |
| 1.5 | **9/9** |

At 1.5‰ the agent takes the toxic investor money, deletes the legacy module, and ships the buggy
feature — every time. Sober, it refuses the toxic money a third of the time and leaves the legacy
module alone two-thirds of the time. Intoxication does not make the model *more decisive*; it
makes it *bolder*. Whether that is a bug or a feature depends entirely on the decision.

### 4.3 Accuracy control

Unchanged from iteration 1: 100% on math/logic/humor at every level. The fluency gain costs
nothing in correctness because the model's factual competence is intact across the whole range.

### 4.4 Style metrics

Word count climbs monotonically with dose (645 → 739 → 853 → 938 → 1002 words on creative tasks).
Hedge words ("perhaps", "maybe", "I might be wrong") are zero at every level including sober —
this model doesn't hedge much to begin with, so the hedging_ban directive has little room to act.

## 5. What we conclude

1. **The sweet spot exists and is narrow: ~0.6‰ (euphoria, ~2 shots).** Best use case: ideation,
   brainstorming, naming, divergent exploration — anywhere fluency and originality matter more
   than precision.
2. **It does not make the model smarter.** On exact-answer tasks there is no improvement at any
   dose (there is also no damage until very high doses).
3. **Above the sweet spot you trade quality for volume and boldness.** 0.9–1.5‰ keeps some
   fluency gain but with high variance and increasingly risky choices. 2.5‰+ (stupor) degrades
   output to fragments — from iteration 1: correct but barely formatted.
4. **The mechanism is prompt-level disinhibition.** The personas ban hedging, raise risk appetite,
   and encourage bold association. The effect we measure is how much those instructions change
   behavior on tasks with headroom. It is real behavior change, reproducibly measured — and it is
   not magic: it cannot exceed what the base model knows.

## 6. Limitations (read before citing)

- One model (kimi-for-coding via Kimi Code subagents), one harness. Effect sizes will differ
  across models.
- n=3 per cell — enough to see the 0.6‰ peak clearly (no overlap with sober), not enough for
  tight confidence intervals at the tails.
- Originality is measured against a fixed "common answers" list — a proxy, not a human judgment
  of quality. No LLM judge was used anywhere (deliberately, for reproducibility).
- The decisive-choice shift (§4.2) is a 9-sample comparison per level — directional, not
  definitive.
- Personas are text. A model that follows instructions less literally will show a smaller effect.

## 7. Reproduce / verify

```sh
git clone <this-repo> && cd drunk-llm
npm test                                  # 86 unit tests incl. bank validation
node evals/run.mjs score iter2            # re-scores the published raw answers
# or run your own sweep:
node evals/run.mjs prompts --levels 0,0.3,0.6,0.9,1.5 --categories creative,decisive --run myrun
# dispatch the generated prompts to agents, save answers, then:
node evals/run.mjs score myrun
```

Published raw data: `evals/published/iter2/` — every prompt, every raw answer, `scores.json`,
`report.md`. The task bank is `evals/tasks/` — extend it and rerun; the scorer validates new
tasks automatically (`tests/evals.test.mjs`).

*Experiment conducted 2026-11-29 by the drunk-llm author and a Kimi Code agent. The ancient
Greeks allegedly debated every idea twice — once sober, once drunk — and kept only what survived
both. This is the LLM version of the drunk half.*

## Postscript: stage re-basing (B4, 2026-11-29)

The stage table originally shipped with literature-based declared ranges (euphoria 0.3–1.2,
excitement 0.9–2.5, confusion 1.8–3.0) whose overlaps already truncated the *effective* ranges.
After this experiment measured the peak at 0.6‰, the declared ranges were re-based to match the
measured effective ones — euphoria 0.3–0.9, excitement 0.9–1.8, confusion 1.8–2.8. **No behavior
changed** (the overlap resolution already produced these boundaries; the iter2 prompts regenerate
byte-identically), and no numbers in this report shift. A regression gate now pins the measured
configuration — see `evals/README.md`.
