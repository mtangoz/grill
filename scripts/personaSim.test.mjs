import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  PERSONA_SIM_LINE,
  PERSONA_SIM_PROMPT,
  isPersonaDetail,
  personaSimEnabled,
  personaSimLine,
  restsOnPeopleForecast,
  withPersonaSimLine,
} from "./hostedCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function corpus() {
  const rows = [];
  for (const f of readdirSync(join(ROOT, "evals/cases"))) {
    const j = JSON.parse(readFileSync(join(ROOT, "evals/cases", f), "utf8"));
    rows.push({ id: `cases/${f}`, text: `${j.subject || j.decision || ""} ${j.context || ""}` });
  }
  for (const f of ["evals/verdict-quality/cases.jsonl", "evals/prior-challenges/cases.jsonl"]) {
    for (const line of readFileSync(join(ROOT, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      const j = JSON.parse(line);
      rows.push({ id: `${f}:${j.id}`, text: `${j.subject || ""} ${j.context || ""}` });
    }
  }
  return rows;
}

describe("persona sim recommendation", () => {
  it("flags forecast decisions about how customers or users will react", () => {
    for (const text of [
      "Should we raise the price for new customers from $12 to $15? We will watch trial-to-paid conversion.",
      "We plan to end the free tier. Will users convert or churn?",
      "Launch the new pricing page next week, or test it first? The net effect on conversion is unclear for visitors.",
    ]) {
      assert.equal(restsOnPeopleForecast(text), true, text);
    }
  });

  it("does not flag decisions that are not about how people react", () => {
    for (const text of [
      "Should we switch our error tracking vendor to save $900 a month?",
      "Hire one senior backend engineer or two juniors?",
      "Move the database to a managed service in one weekend cutover or in batches.",
      "The ops lead forecasts that three hires in January still leave 8 months of cash.",
      "Should I sign a 5-year office lease at a discount?",
      "Review this pull request for bugs.",
    ]) {
      assert.equal(restsOnPeopleForecast(text), false, text);
    }
  });

  it("keeps false positives low on the public eval decisions", () => {
    const rows = corpus();
    assert.ok(rows.length >= 70, `corpus ${rows.length}`);
    const hits = rows.filter((r) => restsOnPeopleForecast(r.text));
    // Labelled by hand on 2026-12-15: every flagged text is a price, plan, fee, launch,
    // support-hours or email change whose outcome depends on how customers or users react.
    assert.ok(hits.length >= 5, `hits ${hits.length}`);
    assert.ok(hits.length / rows.length <= 0.15, `flag rate ${hits.length}/${rows.length}`);
    for (const h of hits) {
      assert.doesNotMatch(h.text, /\b(lease|payroll|restore drill)\b/i, h.id);
    }
  });

  it("adds one short optional line, and none for thin grills or when switched off", () => {
    const subject = "Raise the Team plan price for new customers and watch conversion.";
    assert.equal(personaSimLine(subject, { env: {} }), PERSONA_SIM_LINE);
    assert.equal(personaSimLine(subject, { thin: true, env: {} }), "");
    assert.equal(personaSimLine(subject, { env: { GRILL_PERSONA_SIM: "off" } }), "");
    assert.equal(personaSimEnabled({ GRILL_PERSONA_SIM: "0" }), false);
    assert.equal(personaSimEnabled({}), true);
    const out = withPersonaSimLine("Verdict.\n\nModels: x\nPrivate: y\n", subject, { env: {} });
    assert.equal(out, `Verdict.\n\nModels: x\nPrivate: y\n\n${PERSONA_SIM_LINE}\n`);
    assert.equal(withPersonaSimLine(out, subject, { env: {} }), out, "never twice");
    assert.ok(PERSONA_SIM_LINE.split(/\s+/).length <= 25);
  });

  it("recognises a request for the persona sim prompt", () => {
    for (const v of ["persona", "Persona sim", "personas", " persona "]) assert.equal(isPersonaDetail(v), true, v);
    for (const v of ["more", "full", "", undefined]) assert.equal(isPersonaDetail(v), false, String(v));
  });

  it("the line and prompt follow the copy rules and point to the person's own AI", () => {
    for (const text of [PERSONA_SIM_LINE, PERSONA_SIM_PROMPT]) {
      assert.doesNotMatch(text, /\u2014/, "no em dash");
      assert.doesNotMatch(text, /(?<!un)subscri|\bPro\b|[$€£]\s?\d|per month|limit/i);
    }
    assert.match(PERSONA_SIM_LINE, /your own AI/);
    assert.match(PERSONA_SIM_PROMPT, /your own AI/);
    assert.match(PERSONA_SIM_PROMPT, /Do not ask for a score/);
    assert.match(PERSONA_SIM_PROMPT, /directional, not a substitute for real people/);
  });

  it("asks for themes without counting personas as votes", () => {
    assert.match(
      PERSONA_SIM_PROMPT,
      /^Persona sim prompt\. Paste the text below into your own AI, then add your decision under it\./,
    );
    assert.match(PERSONA_SIM_PROMPT, /\nDecision:$/);
    assert.doesNotMatch(PERSONA_SIM_PROMPT, /how many personas/i);
    assert.match(PERSONA_SIM_PROMPT, /name which kinds of persona raised it/);
    assert.match(PERSONA_SIM_PROMPT, /not as a vote count/);
    assert.match(PERSONA_SIM_PROMPT, /2 or 3 real people/);
  });
});
