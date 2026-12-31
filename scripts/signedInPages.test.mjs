import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderDecisionForTest, renderDecisionsForTest } from "../api/_hosted.mjs";
import {
  choiceDoesNotBelong,
  choiceWithSavedPoints,
  formatDayYear,
  grillSaidSentence,
  isBareYes,
  isNumberedReply,
  listTitle,
  choiceWithLookback,
  lookbackConfirm,
  numberedOptionsFromSubject,
  recordStory,
  titleLooksCut,
} from "./decisionStory.mjs";
import { decisionTitle } from "./reflection.mjs";

const NOW = Date.parse("2026-12-20T12:00:00Z");

function row(over = {}) {
  const title = over.title || "Hire a contractor for the kitchen";
  const date = over.date || "2026-10-12";
  const verdict = over.verdict || "solid if";
  const decided = over.decided || "Hire them for two weeks first";
  const falsifier = over.falsifier || "Ask one past client whether the last job finished on time.";
  const review = over.review || "2026-10-26";
  const prediction = over.prediction || "";
  return {
    id: over.id || "rec1",
    date,
    title,
    verdict,
    review,
    sourceApp: over.sourceApp || "claude",
    challenges: over.challenges || ["1. The plan never prices the extra week. — Ask one past client."],
    options: over.options || [],
    lookback: over.lookback || null,
    block: [
      "version: 1",
      `date: ${date}`,
      `title: ${title}`,
      `prediction: ${prediction}`,
      `verdict: ${verdict}`,
      `falsifier: ${falsifier}`,
      "confidence: ",
      `review: ${review}`,
      `decided: ${decided}`,
    ].join("\n"),
    ...over,
  };
}

describe("signed-in record story", () => {
  it("opens with the stored title, the date with the year, the choice, and what Grill said", () => {
    const html = renderDecisionForTest(row(), { now: NOW });
    assert.match(html, /<h1 class="record-title[^"]*">Hire a contractor for the kitchen<\/h1>/);
    assert.match(html, /Full decision/);
    assert.match(html, /12 Oct 2026/);
    assert.match(html, /You chose: Hire them for two weeks first/);
    assert.match(html, /Solid, if this check holds: Ask one past client whether the last job finished on time\./);
    const storyAt = html.indexOf("You chose:");
    const lookAt = html.indexOf("Did this hold up?");
    const changedAt = html.indexOf("Did this grill change your call?");
    const moreAt = html.indexOf("<summary>More</summary>");
    assert.ok(storyAt > 0 && storyAt < lookAt && lookAt < changedAt && changedAt < moreAt);
    assert.equal(html.includes("60%"), false);
    assert.match(html, /What Grill pushed back on/);
    assert.match(html, /<details class="pushed">/);
    assert.equal(html.includes("<details class=\"pushed\" open"), false);
  });

  it("says solid if with the stored falsifier, and names a shaky doubt from the first challenge", () => {
    assert.equal(
      grillSaidSentence("solid if", { falsifier: "Read the category list." }),
      "Solid, if this check holds: Read the category list.",
    );
    assert.match(
      grillSaidSentence("shaky", { challenges: ["1. The volume is never priced. — Count one month."] }),
      /Shaky\. Grill doubted this: The volume is never priced/,
    );
    assert.equal(grillSaidSentence("quick take"), "Quick take, a lighter check.");
  });

  it("says numbered replies were not saved when the points are missing, and does not invent them", () => {
    const html = renderDecisionForTest(
      row({
        title: "Decision (founder, Example Co)",
        decided: "1. Ok 2. Agreed",
        options: [],
      }),
      { now: NOW },
    );
    assert.match(html, /You chose: 1\. Ok 2\. Agreed/);
    assert.match(html, /The points that answer refers to were not saved/);
    assert.doesNotMatch(html, /Approve texting/);
  });

  it("shows saved numbered points when they were stored, without rewriting the person's words", () => {
    const saved = choiceWithSavedPoints("1. Ok 2. Agreed", ["Keep the current rule", "Add a second reminder"]);
    assert.equal(saved.added, true);
    assert.match(saved.text, /^1\. Ok 2\. Agreed /);
    assert.match(saved.text, /1\. Keep the current rule/);
    assert.match(saved.text, /2\. Add a second reminder/);
  });

  it("does not guess a mismatch for a short reply, a cut title, or Keep separate", () => {
    assert.equal(choiceDoesNotBelong("Hire a contractor", "Build it"), false);
    assert.equal(isBareYes("Yes"), true);
    assert.equal(isBareYes("Build it"), false);
    assert.equal(isBareYes("Keep separate"), false);
    assert.equal(isNumberedReply("1. Ok 2. Agreed"), true);
    assert.equal(isNumberedReply("approve 1 and 2, hold 3"), true);
    assert.equal(isNumberedReply("keep 2 engineers on the project"), false);
    assert.equal(isNumberedReply("do 30 days of discovery"), false);
    assert.equal(isNumberedReply("hold 1 meeting"), false);
    assert.equal(recordStory(row({ title: "Staffing", decided: "keep 2 engineers on the project" })).pointsMissing, false);
    assert.equal(
      choiceDoesNotBelong(
        "Decision (Example Co, 300 Example St, round 2): change when Example re-sends the \"sign",
        "Proceed with the final recommendation; merge when green (founder delegated the call to the agent).",
      ),
      false,
    );
    assert.equal(
      choiceDoesNotBelong("Should we add analytics to the product site? If so", "Tested: Meta AI won't allow a blank Client ID, so ship the shared client ID"),
      false,
    );
    assert.equal(
      choiceDoesNotBelong("Kindo go-to-market plan for building clubs", "Drop the founding-user offer from the public start page"),
      false,
    );
    assert.equal(
      choiceDoesNotBelong("Hire a senior backend engineer", "Wait until Q3 revenue clears fifty thousand"),
      false,
    );
    assert.equal(
      choiceDoesNotBelong("Hire a contractor for the kitchen", "Run a two-week trial first"),
      false,
    );
    const html = renderDecisionForTest(
      row({
        title: "Hire a contractor for the kitchen",
        decided: "Run a two-week trial first",
      }),
      { now: NOW },
    );
    assert.match(html, /You chose: Run a two-week trial first/);
    assert.doesNotMatch(html, /The stored choice does not belong to this decision/);
  });

  it("keeps a cut stored title as saved, and shows a 2027 look-back with the year", () => {
    const cut = "Plan for Grill: add a what has Grill done for";
    const html = renderDecisionForTest(
      row({
        title: cut,
        date: "2026-11-25",
        review: "2027-11-05",
        verdict: "shaky",
        decided: "Yes",
      }),
      { now: NOW },
    );
    assert.match(html, new RegExp(cut.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(html, /25 Nov 2026/);
    assert.match(html, /Look back on 5 Nov 2027/);
    assert.doesNotMatch(html, /Look back on 5 Nov\./);
  });

  it("asks Did this hold up, keeps the change-your-call line, and puts date, share, and delete under More", () => {
    const html = renderDecisionForTest(row({ prediction: "The kitchen is done in three weeks." }), { now: NOW });
    assert.match(html, /Did this hold up\?/);
    assert.match(html, /You predicted: The kitchen is done in three weeks\./);
    assert.match(html, />Held up</);
    assert.match(html, />Didn't</);
    assert.match(html, />Mixed</);
    assert.match(html, /Did this grill change your call\?/);
    assert.match(html, /Log a result/);
    assert.equal(html.includes("Save note"), false);
    const more = html.slice(html.indexOf("<details class=\"more\">"));
    assert.match(more, /Save date|Add a look-back|No look-back/);
    assert.match(more, /Share verdict/);
    assert.match(more, /Delete this record/);
    assert.equal(html.slice(0, html.indexOf("<details class=\"more\">")).includes("Share verdict"), false);
  });

  it("confirms a look-back in one sentence next to the choice", () => {
    const html = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-08T04:21:15.495Z", happened: "came_true: yes\nhappened: Held up." },
      }),
      { now: NOW },
    );
    assert.match(html, /You chose: Hire them for two weeks first\. You said it held up\./);
    assert.equal(html.includes("Did this hold up?"), false);
    assert.match(html, /Answered 8 Nov 2026/);
    assert.equal(html.includes("Changed 8 Nov 2026"), false);
    assert.match(html, /Change this answer/);
    assert.match(html, /name="note"/);
    assert.match(html, /Did this grill change your call\?/);
    assert.equal(/<details class="change-answer"[^>]*\sopen/.test(html), false);
    const change = html.slice(html.indexOf('<details class="change-answer"'), html.indexOf("</details>", html.indexOf('<details class="change-answer"')));
    assert.match(change, />Held up</);
    assert.match(change, />Didn't</);
    assert.match(change, />Mixed</);
    assert.equal(html.slice(0, html.indexOf('<details class="change-answer"')).includes(">Held up<"), false);
  });

  it("keeps Answered after a note, and dates a same-day overwrite as Changed", () => {
    const noted = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-08T04:21:15.495Z", happened: "came_true: yes\nhappened: Held up.\nnote: Shipped Friday." },
        lookbackFirstAt: "2026-11-08T04:21:15.495Z",
      }),
      { now: NOW },
    );
    assert.match(noted, /Answered 8 Nov 2026/);
    assert.equal(noted.includes("Changed "), false);
    assert.match(noted, /Note: Shipped Friday\./);
    const overwritten = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-08T18:00:00.000Z", happened: "came_true: no\nhappened: It did not hold up." },
        lookbackFirstAt: "2026-11-08T04:21:15.495Z",
      }),
      { now: NOW },
    );
    assert.match(overwritten, /Changed 8 Nov 2026/);
  });

  it("does not add a second full stop when the stored choice already ends with one", () => {
    assert.equal(
      choiceWithLookback("Build saved history and look-back reminders now, for my own use.", "You said it held up."),
      "Build saved history and look-back reminders now, for my own use. You said it held up.",
    );
    const html = renderDecisionForTest(
      row({
        decided: "Build saved history and look-back reminders now, for my own use.",
        lookback: { at: "2026-11-08T04:21:15.495Z", happened: "came_true: yes\nhappened: Held up." },
        lookbackFirstAt: "2026-11-08T04:21:15.495Z",
      }),
      { now: NOW },
    );
    assert.match(html, /You chose: Build saved history and look-back reminders now, for my own use\. You said it held up\./);
    assert.equal(html.includes("use.. You said"), false);
  });

  it("shows Mixed and a note in plain words, with no stored labels", () => {
    const mixed = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-08T04:21:15.495Z", happened: "happened: Mixed.\nnote: Launch slipped a day." },
        lookbackFirstAt: "2026-11-08T04:21:15.495Z",
      }),
      { now: NOW },
    );
    assert.match(mixed, /You said it was mixed\./);
    assert.match(mixed, /It was mixed\./);
    assert.match(mixed, /Note: Launch slipped a day\./);
    assert.equal(mixed.includes("happened:"), false);
    assert.equal(mixed.includes("note:"), false);
    assert.equal(lookbackConfirm({ lookback: { happened: "happened: Mixed.\nnote: Launch slipped a day." } }), "You said it was mixed.");
  });

  it("does not close a look-back on a note alone, and dates a later overwrite as Changed", () => {
    const noteOnly = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-08T04:21:15.495Z", happened: "note: Half the team is on it" },
      }),
      { now: NOW },
    );
    assert.match(noteOnly, /Did this hold up\?/);
    assert.match(noteOnly, /Note: Half the team is on it/);
    assert.equal(noteOnly.includes("note:"), false);
    assert.equal(noteOnly.includes("You recorded a look-back."), false);
    assert.equal(noteOnly.includes("Save note"), false);
    const changed = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-10T04:21:15.495Z", happened: "came_true: no\nhappened: It did not hold up." },
        lookbackFirstAt: "2026-11-08T04:21:15.495Z",
      }),
      { now: NOW },
    );
    assert.match(changed, /Changed 10 Nov 2026/);
    assert.equal(changed.includes("Answered 10 Nov 2026"), false);
  });

  it("reads came_true before other look-back words", () => {
    assert.equal(lookbackConfirm({ lookback: { happened: "came_true: no — never held up" } }), "You said it did not hold up.");
    assert.equal(lookbackConfirm({ lookback: { happened: "came_true: mixed — nothing held up, nothing failed" } }), "You said it was mixed.");
    assert.equal(lookbackConfirm({ lookback: { happened: "came_true: yes\nhappened: Held up." } }), "You said it held up.");
  });

  it("does not infer held up or did not hold up from free-text look-backs", () => {
    const recorded = "You recorded a look-back.";
    for (const happened of [
      "It never really held up",
      "did not really hold up",
      "Held up.",
      "never held up",
      "Not fast, but it held up",
      "hardly held up",
      "scarcely held up",
      "Barely held up",
      "It hasn't held up.",
      "It hasn’t held up.",
      "It wasn't held up",
      "It no longer held up",
      "It didn’t hold up",
      "We did not expect much. It held up.",
      "We did not expect much! It held up.",
      "We did not expect much; it held up",
      "It never really, in my view, held up.",
      "It never, in my view, held up.",
      "Not only did it hold up.",
      "Not only did it hold up, it exceeded the target.",
      "It did not, in my view, hold up.",
      "Overall, it did not, in fact, hold up",
      "Not great at first, but after the fix, it held up",
      "It didn't hold up at first, but after the fix it held up",
      "It did not hold up at first, but later it held up",
    ]) {
      assert.equal(lookbackConfirm({ lookback: { happened } }), recorded, happened);
      assert.equal(lookbackConfirm({ lookback: { happened } }).includes("held up"), false, happened);
      assert.equal(lookbackConfirm({ lookback: { happened } }).includes("did not hold up"), false, happened);
    }
    assert.equal(lookbackConfirm({ lookback: { happened: "happened: Mixed." } }), "You said it was mixed.");
    assert.equal(lookbackConfirm({ lookback: { happened: "Mixed." } }), "You said it was mixed.");
    for (const happened of [
      "It wasn't mixed; it held up.",
      "It was not mixed.",
      "It wasn't mixed.",
    ]) {
      assert.equal(lookbackConfirm({ lookback: { happened } }), recorded, happened);
      assert.equal(lookbackConfirm({ lookback: { happened } }).includes("was mixed"), false, happened);
    }
    const html = renderDecisionForTest(
      row({
        lookback: { at: "2026-11-08T04:21:15.495Z", happened: "It never really held up" },
      }),
      { now: NOW },
    );
    assert.match(html, /You chose: Hire them for two weeks first\. You recorded a look-back\./);
    assert.equal(html.includes("You said it held up."), false);
    assert.equal(html.includes("You said it did not hold up."), false);
  });
});

describe("signed-in list", () => {
  it("shows each record once, with a short title, the choice, and whether a look-back is due", () => {
    const due = row({ id: "due1", title: "Switch onboarding to a single flow before the new path is shown to new users on mobile, and keep the old flow for desktop for two weeks", review: "2026-10-26", decided: "Keep both flows" });
    const open = row({ id: "open1", title: "Price the workshop", review: "2027-01-15", decided: "Charge 180" });
    const closed = row({
      id: "closed1",
      title: "Build saved history",
      review: "2026-10-30",
      decided: "Build it",
      lookback: { at: "2026-11-08T04:21:15.495Z", happened: "came_true: yes\nhappened: Held up." },
    });
    const html = renderDecisionsForTest({ records: "keep" }, [due, open, closed], { now: NOW });
    const titles = [...html.matchAll(/class="record-title" href="\/decisions\?id=([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(titles).size, titles.length, "each record appears once");
    assert.equal(titles.length, 3);
    assert.match(html, /Keep both flows/);
    assert.match(html, /Look-back due/);
    assert.match(html, /Charge 180/);
    assert.match(html, /Look back 15 Jan 2027/);
    assert.ok(html.includes(listTitle(due.title)));
    assert.equal(html.includes(`>${due.title}<`), true, "the full decision stays under the brief title");
    assert.equal(html.includes("60%"), false);
    const filters = html.indexOf('class="filters"');
    const openAt = html.indexOf('id="open"');
    assert.ok(filters > 0 && openAt > filters, "filters sit above the list");
    assert.match(html, /chip chosen[^>]*>Keep both flows/);
  });

  it("keeps What Grill changed as one sentence and collapses the before-and-after text", () => {
    const changed = row({
      id: "ch1",
      title: "Hire in house",
      decided: "Hire in house | after challenge 1",
    });
    const html = renderDecisionsForTest({ records: "keep" }, [changed], { now: NOW });
    assert.match(html, /What Grill changed/);
    assert.match(html, /<details class="changes-more">/);
    assert.match(html, /<summary>Before and after<\/summary>/);
    const impact = html.slice(html.indexOf('<section id="impact">'), html.indexOf("</section>", html.indexOf('<section id="impact">')));
    assert.match(impact, /changed the call|No grill is marked as changing a call yet/);
  });
});

describe("later saves", () => {
  it("saves a plain one-line question as the title, and does not cut a new title mid-phrase", () => {
    assert.equal(decisionTitle("Should we add analytics to the product site?"), "Should we add analytics to the product site?");
    assert.equal(decisionTitle("Move billing to Paddle\n\nWhat are the risks?\nMigration could disrupt renewals."), "Move billing to Paddle");
    assert.equal(decisionTitle("Move billing to Paddle\n\nWill this break webhooks?\nMaybe."), "Move billing to Paddle");
    assert.equal(decisionTitle("Decision: Hire a contractor\nWhat are the risks?"), "Hire a contractor");
    const long = "Turn on analytics for the product site. I am about 75 percent sure it will help us see where people drop off before they start a grill";
    const title = decisionTitle(long);
    assert.equal(title, long);
    assert.equal(title.includes("…"), false);
  });

  it("reads numbered points from the decision text when they are there", () => {
    const options = numberedOptionsFromSubject("Pick one:\n1. Keep the current rule\n2. Add a second reminder\n3. Drop the send");
    assert.deepEqual(options, ["Keep the current rule", "Add a second reminder", "Drop the send"]);
    assert.deepEqual(
      numberedOptionsFromSubject("Options:\n1. Build in-house\n2. Buy a vendor tool\n\nWhich should we pick?"),
      ["Build in-house", "Buy a vendor tool"],
    );
    assert.deepEqual(numberedOptionsFromSubject("1. A\n2. B\n"), ["A", "B"]);
    assert.deepEqual(numberedOptionsFromSubject("1. Ship now\n\n2. Wait a week"), ["Ship now", "Wait a week"]);
    assert.deepEqual(numberedOptionsFromSubject("1. Option A\n   - detail about A\n2. Option B"), ["Option A", "Option B"]);
    assert.deepEqual(numberedOptionsFromSubject("Hire a contractor"), []);
    assert.deepEqual(
      numberedOptionsFromSubject("1. Background\nSome context.\n\n1. Build it\n2. Buy it"),
      ["Build it", "Buy it"],
    );
    assert.deepEqual(
      numberedOptionsFromSubject("1. Build it\n2. Buy it\nLater note.\n1. Other\n2. Thing"),
      ["Build it", "Buy it"],
    );
  });

  it("does not claim a title with no boundary was cut on a word", () => {
    const title = decisionTitle("x".repeat(2500));
    assert.equal(title.length, 2000);
    assert.equal(title.includes(" "), false);
    const spaced = decisionTitle(`${"word ".repeat(500)}end`);
    assert.ok(spaced.length <= 2000);
    assert.equal(spaced.endsWith(" "), false);
    assert.ok(!spaced.includes("x".repeat(20)));
    const earlySpace = decisionTitle(`A ${"x".repeat(2001)}`);
    assert.equal(earlySpace.length, 2000);
    assert.equal(earlySpace.startsWith("A "), true);
  });

  it("formats a record date with the year", () => {
    assert.equal(formatDayYear("2027-11-05"), "5 Nov 2027");
    assert.equal(formatDayYear("2026-10-12"), "12 Oct 2026");
  });

  it("tells the story from stored fields only", () => {
    const story = recordStory(row({ decided: "1. Ok 2. Agreed", title: "Decision (founder, Example Co)" }));
    assert.equal(story.pointsMissing, true);
    assert.equal(story.mismatch, false);
  });

  it("does not treat Keep separate as a bare yes, and flags approve 1 and 2 and a bare Yes", () => {
    const keep = recordStory(row({
      title: "Decision (founder): keep the research database as its own project rather than merging it. Recommendation: keep it separate.",
      decided: "Keep separate",
    }));
    assert.equal(keep.pointsMissing, false);
    assert.equal(keep.mismatch, false);

    const approve = recordStory(row({
      title: "Roundtable verification step for the reminder send",
      decided: "approve 1 and 2, hold 3",
    }));
    assert.equal(approve.pointsMissing, true);

    const yes = recordStory(row({
      title: "Recommendation: add an admin read arm. Alternative: a narrow admin-only read.",
      decided: "Yes",
    }));
    assert.equal(yes.pointsMissing, true);

    const build = recordStory(row({
      title: "Plan for Grill: add a what has Grill done for",
      decided: "Build it",
    }));
    assert.equal(build.pointsMissing, false);

    const complete = recordStory(row({
      title: "Approve the annual support contract renewal for the European hosting region",
      decided: "yes",
    }));
    assert.equal(complete.pointsMissing, false);
    assert.equal(titleLooksCut("Approve the annual support contract renewal for the European hosting region"), false);

    const longYes = recordStory(row({
      title: "Should we migrate our primary PostgreSQL database from RDS to Aurora Serverless v2 before the Q4 peak traffic window starts?",
      decided: "Yes",
    }));
    assert.equal(longYes.pointsMissing, false);

    const step = recordStory(row({ title: "Ship the next step", decided: "Yes" }));
    assert.equal(step.pointsMissing, false);
    assert.equal(titleLooksCut("Ship the next step"), false);

    const something = recordStory(row({ title: "Build something", decided: "Yes" }));
    assert.equal(something.pointsMissing, false);
    assert.equal(titleLooksCut("Build something"), false);

    const dangling = recordStory(row({ title: "Hire a contractor for", decided: "Yes" }));
    assert.equal(dangling.pointsMissing, true);
    assert.equal(titleLooksCut("Hire a contractor for"), true);
  });

  it("shows the stored choice on the list, and saved points on the record", () => {
    const saved = row({
      id: "pts1",
      title: "Pick a hosting path",
      decided: "1. Ok 2. Agreed",
      options: ["Keep the current rule", "Add a second reminder"],
      review: "2027-01-15",
    });
    const list = renderDecisionsForTest({ records: "keep" }, [saved], { now: NOW });
    assert.match(list, /Keep the current rule/);
    assert.match(list, /Add a second reminder/);
    assert.match(list, /Options not recorded|option-chips/);
    const record = renderDecisionForTest(saved, { now: NOW });
    assert.match(record, /You chose: 1\. Ok 2\. Agreed/);
    assert.match(record, /Saved points: 1\. Keep the current rule 2\. Add a second reminder/);
  });
});
