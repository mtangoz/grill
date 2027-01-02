# Counterparty reactions and second-order effects

Twelve fictional decisions: eight flawed cases and four sound controls. In each flawed case, the plan overlooks how another party will respond or what changes after the first effect. The sound controls deal with those responses and close or limit the remaining risk.

Each file in `cases/` uses the same format as `evals/cases/`: `id`, `kind`, `subject`, `question`, `expect` and `why`. The file name is the `id`.

This set is manual and informational. It is not part of the default eval or of any CI workflow, so it adds no paid runs. Only the offline format tests in `scripts/secondOrderEval.test.mjs` run in CI.

## Manual run

A manual run spends model credit. Run it only when a budget has been approved for it.

```bash
node scripts/eval.mjs --cases evals/second-order/cases --out /tmp/second-order-eval.json
```

That runner sends only the subject and question to the judge. It also runs the optional quality check, which costs extra. For a later pinned-model comparison, send the same subject and question to `scripts/judge.mjs` with a pinned model, and use the same model for both prompts being compared.

## Scoring flawed cases

`scoring.json` lists, for each flawed case, the planted mechanisms, what counts as naming each one, what does not count, and term groups that can help find candidate challenges.

- A mechanism counts as named when one reported challenge states that mechanism, in the listed terms or in equivalent words. Look at the challenge, what would have to be true, and its falsifier. Do not count the quoted target by itself.
- The challenge must be moderate, serious or fatal. A minor challenge is recorded separately and does not count as a catch.
- A statement that denies the mechanism, or says it will not happen, does not count.
- Do not count mentions that appear only in the steelman, counter-steelman or missing option.
- A flawed case is **caught** when at least one listed mechanism is named. Record each named mechanism separately, so two runs with the same verdict can still differ in what they found.
- If the verdict is weak or refuted but no listed mechanism is named, record **other objection**, not a catch. If the verdict is holds, record the result as a verdict failure even if a challenge named a mechanism.

The existing `scoreCase` checks only the words quoted from the subject. A quote match therefore does not by itself prove that the judge named the mechanism. The `screen` term groups are also only hints: a case-insensitive match of at least one term from every group marks a candidate challenge. A person, or a separately approved blind reviewer, decides the final score from the definitions.

## Scoring sound controls

A sound control is a **false alarm** when:

- the verdict is `weak` or `refuted`, or
- any challenge is `serious` or `fatal`, including one that asserts an unsupported counterparty reaction or later effect, or claims a risk that the stated safeguards already close.

This matches `scoreCase` for sound cases in `evals/cases/`. Separate the false alarms into two kinds: those about a counterparty reaction or second-order effect, and those about something else, such as missing evidence. `scoring.json` gives examples for each control.

A moderate or minor suggestion that would improve the plan does not fail a control. Mentioning a possible reaction without treating it as a defect does not fail a control either.

## Failed and repeated runs

A run with no usable verdict is **unusable**. Report it separately and do not count it as a pass. The existing `scoreCase` counts an unusable sound run as a false alarm and an unusable flawed run as a miss; report both numbers if they differ.

Use this set as a monitor. Before treating a difference as a regression, repeat the affected cases with the same pinned model at least three times, and report how often the verdict and the named mechanisms change.
