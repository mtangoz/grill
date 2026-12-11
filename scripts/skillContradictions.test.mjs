// Four rules in skills/grill/SKILL.md used to contradict a later rule or the paste route.
// Each test pins one full line. Line numbers move, so the line is found by its text.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "skills/grill/SKILL.md"), "utf8");
const lines = SKILL.split("\n");

function only(match, label) {
  const found = lines.filter(match);
  assert.equal(found.length, 1, `${label}: expected one line, found ${found.length}`);
  return found[0];
}

describe("the skill's four contradictory rules", () => {
  it("keeps the tool's own line, and the no-tool fallback says the paste goes to that assistant", () => {
    const line = only((item) => item.includes("With no tool, or if it gives none"), "no-tool fallback");
    assert.equal(
      line,
      "The first time with this person, say once, as one line, and not again, the line the `grill` tool gives you for that. With no tool, or if it gives none, say: First time: what you paste goes to that assistant, under its own settings. https://grillyour.ai/data-flow/",
    );
    assert.equal(SKILL.includes("and the router does not keep it"), false);
  });

  it("hides the judge's model except in the run note and Judge line shown word for word", () => {
    const line = only((item) => item.includes("Do not mention the check, its score"), "model line");
    assert.equal(
      line,
      "Do not mention the check, its score, the judge's model (except in the run note and Judge line shown word for word), or a balance. If they ask to skip the check, call the tool with `quality_check: false` for this grill only.",
    );
  });

  it("says the judge weighs a steelman and a counter-steelman as its working, without printing them", () => {
    const line = only((item) => item.includes("steelman") && item.includes("counter-steelman"), "steelman line");
    assert.equal(
      line,
      "- a steelman and a counter-steelman, weighed as its working, without printing them;",
    );
  });

  it("sends the decision as stated, apart from the omissions in the privacy line below", () => {
    const line = only((item) => item.startsWith("Send the decision as the user stated it"), "send line");
    assert.equal(
      line,
      "Send the decision as the user stated it, apart from the omissions in the privacy line below, plus a brief, user-relevant summary of the essential context, at most a few sentences. Do not include the full conversation, chat history, transcripts, memories or unrelated personal data. Do not rewrite it into a template. Do not fill in blanks. Do not write your own case against into the subject.",
    );
  });
});
