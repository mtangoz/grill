// Deterministic look-back card extraction, confidence threshold, and fallbacks.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LOOKBACK_LINE_MIN,
  choiceMatchesOption,
  extractLookbackCard,
  fillRate,
  looksLikeTask,
} from "./lookbackCard.mjs";

function row(over = {}) {
  const title = over.title || "Hire a contractor for the kitchen";
  const decided = over.decided || "";
  const falsifier = over.falsifier || "The kitchen is finished and signed off.";
  const prediction = over.prediction || "";
  const goal = over.goal || "";
  const review = over.review || "2026-10-26";
  return {
    id: over.id || "rec1",
    title,
    question: over.question || "",
    decided,
    prediction,
    goal,
    falsifier,
    review,
    options: over.options || [],
    changed: over.changed || "",
    block: [
      "version: 1",
      "date: 2026-10-12",
      `title: ${title}`,
      `prediction: ${prediction}`,
      "verdict: shaky",
      `falsifier: ${falsifier}`,
      "confidence: ",
      `review: ${review}`,
      goal ? `goal: ${goal}` : "",
      decided ? `decided: ${decided}` : "",
      over.changed ? `changed: ${over.changed}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

describe("look-back card extractor", () => {
  it("pins the confidence threshold in code", () => {
    assert.equal(LOOKBACK_LINE_MIN, 0.7);
  });

  it("reads a stored question, numbered options, a because reason, and a prediction", () => {
    const card = extractLookbackCard(
      row({
        title: "Should the team hire a contractor or keep the work in house?\n1. Hire a contractor\n2. Keep the work in house",
        question: "Should the team hire a contractor or keep the work in house?",
        decided: "Hire a contractor, because the trial finished",
        prediction: "The kitchen is usable by 1 December",
        options: ["Hire a contractor", "Keep the work in house"],
      }),
    );
    assert.equal(card.decision, "Should the team hire a contractor or keep the work in house?");
    assert.equal(card.optionsRecorded, true);
    assert.deepEqual(
      card.options.map((chip) => [chip.full, chip.chosen]),
      [
        ["Hire a contractor", true],
        ["Keep the work in house", false],
      ],
    );
    assert.equal(card.why, "the trial finished");
    assert.match(card.success, /The kitchen is usable by 1 December/);
    assert.equal(card.successLabel, "Success looks like");
  });

  it("leaves Decision out when the stored title is too long to show as one line", () => {
    const card = extractLookbackCard(row({ title: `${"word ".repeat(40)}end` }));
    assert.equal(card.decision, "");
    assert.ok(card.decisionConfidence < LOOKBACK_LINE_MIN);
  });

  it("does not treat a quantity in the choice as an option index", () => {
    const card = extractLookbackCard(
      row({
        decided: "keep 2 engineers",
        options: ["Hire a contractor", "Keep the work in house"],
      }),
    );
    assert.equal(card.options.every((chip) => chip.chosen === false), true);
  });

  it("strips a question stem before reading or-options", () => {
    const card = extractLookbackCard(
      row({
        title: "Should the team hire a contractor or keep the work in house?",
        question: "Should the team hire a contractor or keep the work in house?",
        decided: "Hire a contractor",
        options: [],
      }),
    );
    assert.equal(card.optionsRecorded, true);
    assert.equal(card.options[0].full, "hire a contractor");
    assert.equal(card.options[0].chosen, true);
  });

  it("uses the first line of a stored title, not the numbered list under it", () => {
    const card = extractLookbackCard(
      row({
        title: "Pick a hosting path\n1. Keep the current rule\n2. Add a second reminder",
        options: ["Keep the current rule", "Add a second reminder"],
        decided: "2",
      }),
    );
    assert.equal(card.decision, "Pick a hosting path");
    assert.equal(card.options[1].chosen, true);
  });

  it("shows Options not recorded when fewer than two options were stored, and still marks the stored choice", () => {
    const card = extractLookbackCard(row({ decided: "Rename it." }));
    assert.equal(card.optionsRecorded, false);
    assert.equal(card.options.length, 1);
    assert.equal(card.options[0].chosen, true);
    assert.equal(card.options[0].full, "Rename it.");
  });

  it("never highlights a chip unless the stored choice matches it", () => {
    assert.equal(choiceMatchesOption("Keep the work in house", "Keep the work in house", 1), true);
    assert.equal(choiceMatchesOption("2", "Keep the work in house", 1), true);
    assert.equal(choiceMatchesOption("Hire a contractor", "Keep the work in house", 1), false);
    assert.equal(choiceMatchesOption("Going ahead.", "Hire a contractor", 0), false);
    assert.equal(choiceMatchesOption("keep 2 engineers", "Do nothing", 1), false);
    assert.equal(choiceMatchesOption("todo 1", "First option", 0), false);
    assert.equal(choiceMatchesOption("keep 2", "Add a second reminder", 1), true);
    const card = extractLookbackCard(
      row({
        decided: "Going ahead.",
        options: ["Hire a contractor", "Keep the work in house"],
      }),
    );
    assert.equal(card.options.every((chip) => chip.chosen === false), true);
  });

  it("uses Not given when no reason was stored", () => {
    assert.equal(extractLookbackCard(row({ decided: "Rename it." })).why, "Not given");
  });

  it("reads a stored changed line as Why", () => {
    const card = extractLookbackCard(row({ decided: "Hold the price", changed: "evidence — two customers left" }));
    assert.equal(card.why, "evidence — two customers left");
  });

  it("labels a task-like cheap test as Check, and an outcome as Success looks like", () => {
    assert.equal(looksLikeTask("Ask one past client whether the last job finished on time."), true);
    assert.equal(looksLikeTask("The kitchen is finished and signed off."), false);
    const task = extractLookbackCard(row({ falsifier: "Ask one past client whether the last job finished on time." }));
    assert.equal(task.successLabel, "Check");
    const outcome = extractLookbackCard(row({ prediction: "The kitchen is usable by 1 December" }));
    assert.equal(outcome.successLabel, "Success looks like");
  });

  it("omits Success when nothing observable was stored", () => {
    const card = extractLookbackCard(row({ falsifier: "none named", prediction: "", goal: "", review: "" }));
    assert.equal(card.success, "");
  });

  it("counts fill rate from extracted cards", () => {
    const cards = [
      extractLookbackCard(row({ question: "Should we hire?", prediction: "The kitchen is usable by 1 December" })),
      extractLookbackCard(row({ title: `${"word ".repeat(40)}end`, falsifier: "none named", review: "" })),
    ];
    assert.equal(fillRate(cards, "decision"), 0.5);
    assert.equal(fillRate(cards, "why"), 0);
  });
});
