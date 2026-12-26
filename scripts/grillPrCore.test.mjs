// Grill CI: tier write-up, author exclusion args, and the one sticky comment.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { COMMENT_MARKER, commentPlan, loadConfig } from "./automergeCore.mjs";
import { RUN_PRIVACY_LINE, redactSensitive } from "./judgeCore.mjs";
import {
  CHUNKED_DIFF_ENV,
  DIFF_CHUNK_CAP,
  GRILL_MARKER,
  GRILL_PART_QUESTION,
  GRILL_QUESTION,
  actionableDegraded,
  alreadyGrilled,
  buildWriteUp,
  chunkedDiffEnabled,
  combineChunkReview,
  companyCheck,
  formatGrillComment,
  grillLabels,
  judgePlan,
  labelsAfterCoverage,
  mergeJudgements,
  planReviewWriteUps,
  reviewOutcome,
  writtenByModel,
} from "./grillPrCore.mjs";
import { MAX_QUESTION_CHARS } from "./hostedCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "sk-or-v1-0123456789abcdef0123456789abcdef";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const config = loadConfig(JSON.parse(readFileSync(join(ROOT, ".github/automerge.json"), "utf8")));

describe("the write-up", () => {
  it("asks the merge question through the judge, and caps a long diff", () => {
    assert.equal(
      GRILL_QUESTION,
      "Should this PR be merged as is? What could break, what's untested, and what's the cheapest check before merging?",
    );
    const tail = "UNIQUE_TAIL_SHOULD_BE_GONE";
    const writeUp = buildWriteUp({
      title: "Add a refund path",
      body: "Refunds go through the existing charge helper.",
      tier: "high",
      reasons: [{ message: "api/_pro.mjs is high risk because it matches api/**." }],
      files: [{ path: "api/_pro.mjs", status: "modified", additions: 12, deletions: 2 }],
      diff: `${"changed line\n".repeat(200)}${tail}`,
      diffCharBudget: 400,
    });
    assert.match(writeUp.text, /Add a refund path/);
    assert.match(writeUp.text, /## Risk tier\nhigh/);
    assert.match(writeUp.text, /api\/_pro\.mjs/);
    assert.match(writeUp.text, /The diff is truncated/);
    assert.equal(writeUp.truncated, true);
    assert.equal(writeUp.text.includes(tail), false);
  });

  it("strips secrets and contact details before the text can be sent", () => {
    const writeUp = buildWriteUp({
      title: "Rotate credentials",
      body: `Send mail to sam@example.com and the key ${SECRET}.`,
      tier: "medium",
      reasons: ["package.json is not on the safe path list."],
      files: ["package.json"],
      diff: `+const token = "${SECRET}";\n+ghp_${"a".repeat(36)}\n`,
      diffCharBudget: 8000,
    });
    assert.equal(writeUp.text.includes(SECRET), false);
    assert.equal(writeUp.text.includes("0123456789abcdef"), false);
    assert.equal(writeUp.text.includes("ghp_"), false);
    assert.equal(writeUp.text.includes("sam@example.com"), false);
    assert.match(writeUp.text, /\[redacted\]/);
    assert.match(writeUp.text, /\[email\]/);
    assert.deepEqual(redactSensitive(writeUp.text).secrets, []);
  });
});

function gitFile(path, marker, hunks = 1) {
  const lines = [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
  ];
  for (let i = 0; i < hunks; i++) {
    lines.push(`@@ -1 +1 @@`, `+${marker}${i}`);
  }
  return `${lines.join("\n")}\n`;
}

function diffOf(text) {
  return text.split("## Diff").slice(1).join("## Diff");
}

const SHARED = {
  title: "Add a refund path",
  body: "Refunds go through the existing charge helper.",
  tier: "high",
  reasons: ["api/pay.mjs is high risk because it matches api/**."],
};

describe("chunked diffs", () => {
  it("leaves a diff that fits as one write-up, the same text as today", () => {
    const diff = gitFile("src/app.mjs", "SMALL");
    const files = [{ path: "src/app.mjs", status: "modified", additions: 1, deletions: 0 }];
    const today = buildWriteUp({ ...SHARED, files, diff, diffCharBudget: 24000 });
    const planned = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget: 24000, chunked: true });
    assert.equal(planned.partCount, 1);
    assert.deepEqual(planned.unreviewedFiles, []);
    assert.equal(planned.texts[0], today.text);
    assert.equal(planned.texts[0].includes("This is part"), false);
    assert.equal(planned.texts[0].includes("The diff is truncated"), false);
  });

  it("asks about the part, not the whole pull request, only when the diff is split", () => {
    const files = [{ path: "api/a.mjs", status: "modified" }, { path: "src/b.mjs", status: "modified" }];
    const diff = gitFile("api/a.mjs", "AAAA", 200) + gitFile("src/b.mjs", "BBBB", 200);
    const split = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget: Math.ceil(diff.length * 0.6) });
    assert.equal(split.partCount, 2);
    assert.equal(split.question, GRILL_PART_QUESTION);
    assert.doesNotMatch(GRILL_PART_QUESTION, /merged as is/);
    assert.ok(GRILL_PART_QUESTION.length <= MAX_QUESTION_CHARS);
    split.texts.forEach((text, index) => {
      assert.ok(text.includes(`This is part ${index + 1} of 2 of the diff.`));
      assert.match(text, /Code or tests that may live in another part, or CI test output that is not pasted into the diff, are not problems on their own/);
      assert.match(text, /If that changed-file list shows no test files at all, and tests would normally be expected for the change in this part, missing tests are still a real finding you may raise/);
      assert.doesNotMatch(text, /a test or test output is not shown in this part is not a problem on its own/);
      assert.match(text, /Rate a real defect in this part as severely/);
      assert.match(text, /The other parts are reviewed separately\./);
    });

    const whole = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget: diff.length + 1 });
    assert.equal(whole.partCount, 1);
    assert.equal(whole.question, GRILL_QUESTION);
    assert.equal(whole.texts[0].includes("reviewed separately"), false);
    assert.equal(whole.texts[0].includes("missing tests are still a real finding"), false);
  });

  it("keeps missing tests flaggable on a split review with no test files in the pull request", () => {
    const files = [{ path: "api/charge.mjs", status: "modified" }, { path: "src/session.mjs", status: "modified" }];
    const diff = gitFile("api/charge.mjs", "CHRG", 200) + gitFile("src/session.mjs", "SESS", 200);
    const split = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget: Math.ceil(diff.length * 0.6) });
    assert.equal(split.partCount, 2);
    for (const text of split.texts) {
      const list = text.split("## Changed files")[1].split("## Diff")[0];
      assert.match(list, /api\/charge\.mjs/);
      assert.match(list, /src\/session\.mjs/);
      assert.doesNotMatch(list, /\.test\.|\.spec\.|\/tests?\//);
      assert.match(text, /may live in another part/);
      assert.match(text, /changed-file list shows no test files at all/);
      assert.match(text, /missing tests are still a real finding you may raise/);
    }
  });

  it("still excuses a listed test file that is only in another part", () => {
    const files = [
      { path: "api/pay.mjs", status: "modified" },
      { path: "scripts/pay.test.mjs", status: "modified" },
    ];
    const diff = gitFile("api/pay.mjs", "CODE", 200) + gitFile("scripts/pay.test.mjs", "TEST", 200);
    const split = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget: Math.ceil(diff.length * 0.6) });
    assert.ok(split.partCount >= 2);
    const codePart = split.texts.find((text) => diffOf(text).includes("diff --git a/api/pay.mjs"));
    assert.ok(codePart);
    assert.equal(diffOf(codePart).includes("diff --git a/scripts/pay.test.mjs"), false);
    assert.match(codePart.split("## Changed files")[1], /scripts\/pay\.test\.mjs/);
    assert.match(codePart, /Code or tests that may live in another part/);
    assert.match(codePart, /missing tests are still a real finding you may raise/);
  });

  it("does not claim the rest is reviewed when it is not", () => {
    const names = ["api/a.mjs", "src/b.mjs", "src/c.mjs"];
    const files = names.map((path) => ({ path, status: "modified" }));
    const diff = names.map((path) => gitFile(path, "LINE", 200)).join("");
    const diffCharBudget = Math.ceil(diff.length * 0.4);
    const only = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget, maxChunks: 1 });
    assert.equal(only.partCount, 1);
    assert.equal(only.unreviewedFiles.length, 2);
    assert.equal(only.question, GRILL_QUESTION);
    assert.match(only.texts[0], /This is the only part of the diff sent for review\./);
    assert.equal(only.texts[0].includes("reviewed separately"), false);
    assert.equal(only.texts[0].includes("missing tests are still a real finding"), false);
    assert.equal(only.texts[0].includes("may live in another part"), false);

    const dropped = planReviewWriteUps({ ...SHARED, files, diff, diffCharBudget, maxChunks: 2 });
    assert.equal(dropped.partCount, 2);
    assert.equal(dropped.unreviewedFiles.length, 1);
    for (const text of dropped.texts) assert.match(text, /any file left out of every part is named to the reader/);
  });

  it("splits a large diff on file boundaries, code before docs and tests, and merges the reviews", () => {
    const code = gitFile("api/pay.mjs", "CODE");
    const other = gitFile("src/app.mjs", "APPP");
    const test = gitFile("scripts/pay.test.mjs", "TEST");
    const doc = gitFile("docs/guide.md", "DOCS");
    const diff = doc + test + other + code;
    const files = [doc, test, other, code].map((_, index) => {
      const path = ["docs/guide.md", "scripts/pay.test.mjs", "src/app.mjs", "api/pay.mjs"][index];
      return { path, status: "modified", additions: 1, deletions: 0 };
    });
    const budget = Math.max(code.length, other.length, test.length, doc.length);
    const planned = planReviewWriteUps({
      ...SHARED,
      files,
      diff,
      diffCharBudget: budget,
      chunked: true,
      maxChunks: DIFF_CHUNK_CAP,
    });
    assert.ok(planned.partCount >= 2);
    assert.ok(planned.partCount <= 4);
    assert.deepEqual(planned.unreviewedFiles, []);
    assert.match(diffOf(planned.texts[0]), /diff --git a\/api\/pay\.mjs/);
    assert.equal(diffOf(planned.texts[0]).includes("diff --git a/docs/guide.md"), false);
    assert.equal(diffOf(planned.texts[0]).includes("diff --git a/scripts/pay.test.mjs"), false);
    for (const text of planned.texts) {
      assert.match(text, /Title: Add a refund path/);
      assert.match(text, /Refunds go through the existing charge helper/);
      const list = text.split("## Changed files")[1].split("## Diff")[0];
      assert.match(list, /api\/pay\.mjs/);
      assert.match(list, /src\/app\.mjs/);
      assert.match(list, /scripts\/pay\.test\.mjs/);
      assert.match(list, /docs\/guide\.md/);
      assert.equal(text.includes("The diff is truncated"), false);
    }
    const codeAt = planned.texts.findIndex((text) => diffOf(text).includes("diff --git a/api/pay.mjs"));
    const docAt = planned.texts.findIndex((text) => diffOf(text).includes("diff --git a/docs/guide.md"));
    const testAt = planned.texts.findIndex((text) => diffOf(text).includes("diff --git a/scripts/pay.test.mjs"));
    assert.ok(codeAt >= 0 && codeAt < docAt && codeAt < testAt);

    const merged = mergeJudgements([
      {
        verdict: "holds",
        verdictReason: "The charge helper still commits.",
        challenges: [{ severity: "minor", confidence: "low", challenge: "The name is vague.", falsifier: "Rename the helper." }],
        costUsd: 0.01,
        servedModel: "google/gemini-2.5-pro",
      },
      {
        verdict: "weak",
        verdictReason: "A retry can charge twice.",
        challenges: [{ severity: "serious", confidence: "high", challenge: "The webhook is not idempotent.", falsifier: "Replay the webhook." }],
        costUsd: 0.02,
        servedModel: "google/gemini-2.5-pro",
      },
    ]);
    assert.equal(merged.verdict, "weak");
    assert.equal(merged.challenges[0].severity, "serious");
    assert.equal(merged.costUsd, 0.03);
    assert.equal(merged.servedModel, "google/gemini-2.5-pro");
    assert.match(merged.verdictReason, /Part 1: The charge helper still commits/);
    assert.match(merged.verdictReason, /Part 2: A retry can charge twice/);
    const combined = combineChunkReview([
      { verdict: "holds", verdictReason: "Fine.", challenges: [], servedModel: "google/gemini-2.5-pro", costUsd: 0.01 },
      { verdict: "refuted", verdictReason: "The row is half-written.", challenges: [], servedModel: "google/gemini-2.5-pro", costUsd: 0.01 },
    ], { authorVendor: "anthropic", excludedVendors: ["anthropic"] });
    assert.equal(combined.badge, "doesn't hold up");
    assert.equal(combined.check.decorrelated, true);
    const one = combineChunkReview([
      { verdict: "holds", verdictReason: "Fine as written.", challenges: [{ severity: "minor", challenge: "Naming.", falsifier: "Rename." }], servedModel: "google/gemini-2.5-pro", costUsd: 0.01 },
    ], { authorVendor: "openai", excludedVendors: ["openai"] });
    assert.equal(one.verdictReason, "Fine as written.");
    assert.equal(one.companyLine, "Author model vendor: openai, judge: google (different company ✓)");
  });

  it("stops after the chunk cap and names the files that were not reviewed", () => {
    const codePaths = ["src/a0.mjs", "src/a1.mjs", "src/a2.mjs", "src/a3.mjs", "src/a4.mjs", "src/a5.mjs"];
    const sections = codePaths.map((path, index) => gitFile(path, `CODE${index}`));
    const doc = gitFile("docs/late.md", "DOCLATE");
    const generated = gitFile("dist/bundle.min.js", "GENFILE");
    const budget = sections[0].length;
    const planned = planReviewWriteUps({
      ...SHARED,
      files: [...codePaths, "docs/late.md", "dist/bundle.min.js"].map((path) => ({
        path, status: "modified", additions: 1, deletions: 0,
      })),
      diff: doc + generated + sections.join(""),
      diffCharBudget: budget,
      chunked: true,
      maxChunks: DIFF_CHUNK_CAP,
    });
    assert.equal(planned.partCount, DIFF_CHUNK_CAP);
    assert.equal(DIFF_CHUNK_CAP, 6);
    const dropped = planned.unreviewedFiles.map((file) => file.path);
    assert.ok(dropped.includes("docs/late.md"));
    assert.ok(dropped.includes("dist/bundle.min.js"));
    for (const path of codePaths) assert.equal(dropped.includes(path), false, path);
    for (const text of planned.texts) {
      assert.equal(diffOf(text).includes("DOCLATE"), false);
      assert.equal(diffOf(text).includes("GENFILE"), false);
      assert.match(text.split("## Changed files")[1], /docs\/late\.md/);
    }
    const body = formatGrillComment({
      kind: "result",
      sha: SHA,
      tier: "high",
      badge: "shaky",
      partCount: planned.partCount,
      unreviewedFiles: planned.unreviewedFiles,
      challenges: [],
      servedModel: "google/gemini-2.5-pro",
      costUsd: 0.02,
    });
    assert.match(body, /Reviewed in 6 parts/);
    assert.match(body, /Part of this diff was not reviewed/);
    assert.match(body, /docs\/late\.md/);
    assert.match(body, /dist\/bundle\.min\.js/);
    assert.equal(body.includes("(part of this file)"), false);

    const huge = gitFile("api/pay.mjs", "HUNK", 8).replace(/\+HUNK\d/g, (token, offset) => `+HUNK${token.slice(5)}${"y".repeat(180)}`);
    const partial = planReviewWriteUps({
      ...SHARED,
      files: [{ path: "api/pay.mjs", status: "modified", additions: 8, deletions: 0 }],
      diff: huge,
      diffCharBudget: 420,
      chunked: true,
      maxChunks: 2,
    });
    assert.equal(partial.partCount, 2);
    assert.equal(partial.unreviewedFiles.length, 1);
    assert.equal(partial.unreviewedFiles[0].path, "api/pay.mjs");
    assert.equal(partial.unreviewedFiles[0].partial, true);
    const partialComment = formatGrillComment({
      kind: "result",
      sha: SHA,
      tier: "high",
      badge: "shaky",
      partCount: partial.partCount,
      unreviewedFiles: partial.unreviewedFiles,
      servedModel: "google/gemini-2.5-pro",
      costUsd: 0,
    });
    assert.match(partialComment, /api\/pay\.mjs \(part of this file\)/);
    assert.match(partialComment, /Part of this diff was not reviewed/);
    assert.match(partialComment, /This is not a complete review/);
    assert.match(partialComment, /judged on its own/);
  });

  it("does not call a partial read solid, and one excluded part fails the whole review", () => {
    const held = Array.from({ length: 6 }, () => ({
      verdict: "holds",
      verdictReason: "This part holds.",
      challenges: [],
      servedModel: "google/gemini-2.5-pro",
      costUsd: 0.01,
    }));
    const combined = combineChunkReview(held, { authorVendor: "anthropic", excludedVendors: ["anthropic"] });
    assert.equal(combined.badge, "solid");
    assert.equal(combined.check.decorrelated, true);
    const solid = reviewOutcome({ check: combined.check, badge: combined.badge, degradedNotes: combined.notes });
    assert.deepEqual(solid.labels, { add: ["grill-solid"], remove: ["needs-review"] });
    const partial = labelsAfterCoverage(solid.labels, {
      unreviewedFiles: [{ path: "src/missed.mjs", partial: false }],
    });
    assert.deepEqual(partial, { add: [], remove: ["grill-solid"] });
    const shaky = labelsAfterCoverage(
      { add: ["needs-review"], remove: ["grill-solid"] },
      { unreviewedFiles: [{ path: "src/missed.mjs" }] },
    );
    assert.deepEqual(shaky, { add: ["needs-review"], remove: ["grill-solid"] });
    assert.match(readFileSync(join(ROOT, "scripts/grillPr.mjs"), "utf8"), /labelsAfterCoverage\(outcome\.labels, \{[\s\S]*?partCount: planned\.partCount,/);
    const action = readFileSync(join(ROOT, "pr-review/review.mjs"), "utf8");
    assert.match(action, /advisoryResult\(reviewOutcome/);
    assert.doesNotMatch(action, /--add-label|ensureLabel/);

    const mixed = combineChunkReview([
      { verdict: "holds", verdictReason: "Fine.", challenges: [], servedModel: "google/gemini-2.5-pro", costUsd: 0.01 },
      { verdict: "weak", verdictReason: "A same-company part.", challenges: [], servedModel: "anthropic/claude-opus-4", costUsd: 0.01 },
    ], { authorVendor: "anthropic", excludedVendors: ["anthropic"] });
    assert.equal(mixed.check.decorrelated, false);
    assert.equal(mixed.check.verifiable, true);
    assert.match(mixed.companyLine, /Part 1:.*google/);
    assert.match(mixed.companyLine, /Part 2:.*anthropic \(NOT decorrelated\)/);
    const failed = reviewOutcome({ check: mixed.check, badge: mixed.badge, degradedNotes: mixed.notes });
    assert.equal(failed.failJob, true);
    assert.equal(failed.kind, "not-decorrelated");
    assert.deepEqual(failed.labels, { add: ["needs-review"], remove: ["grill-solid"] });
  });

  it("does not mark a multi-part review solid, and a single part still can", () => {
    const solid = { add: ["grill-solid"], remove: ["needs-review"] };
    const shaky = { add: ["needs-review"], remove: ["grill-solid"] };
    assert.deepEqual(labelsAfterCoverage(solid, { partCount: 1, unreviewedFiles: [] }), solid);
    assert.deepEqual(labelsAfterCoverage(shaky, { partCount: 1 }), shaky);
    assert.deepEqual(labelsAfterCoverage(solid), solid);
    assert.deepEqual(labelsAfterCoverage(solid, { partCount: 2, unreviewedFiles: [] }), { add: [], remove: ["grill-solid"] });
    assert.deepEqual(labelsAfterCoverage(solid, { partCount: 6 }), { add: [], remove: ["grill-solid"] });
    assert.deepEqual(labelsAfterCoverage(shaky, { partCount: 3, unreviewedFiles: [] }), shaky);
    assert.deepEqual(
      labelsAfterCoverage(solid, { partCount: 2, unreviewedFiles: [{ path: "src/a.mjs" }] }),
      { add: [], remove: ["grill-solid"] },
    );
    assert.deepEqual(
      labelsAfterCoverage(
        { add: ["Grill-Solid"], remove: ["Needs-Review"] },
        { partCount: 2 },
      ),
      { add: [], remove: ["grill-solid"] },
    );
    const one = formatGrillComment({ kind: "result", sha: SHA, tier: "medium", badge: "solid", partCount: 1, challenges: [] });
    const many = formatGrillComment({ kind: "result", sha: SHA, tier: "medium", badge: "solid", partCount: 2, unreviewedFiles: [], challenges: [] });
    const unread = formatGrillComment({
      kind: "result",
      sha: SHA,
      tier: "medium",
      badge: "solid",
      partCount: 1,
      unreviewedFiles: [{ path: "src/missed.mjs" }],
      challenges: [],
    });
    assert.match(one, /A solid verdict clears `needs-review`/);
    assert.doesNotMatch(one, /removes `grill-solid`/);
    assert.match(many, /This review removes `grill-solid` and does not clear `needs-review`/);
    assert.match(many, /A shaky result still adds `needs-review`/);
    assert.doesNotMatch(many, /A solid verdict clears `needs-review`/);
    assert.match(unread, /This review removes `grill-solid` and does not clear `needs-review`/);
    assert.doesNotMatch(unread, /A solid verdict clears `needs-review`/);
  });

  it("takes an earlier grill-solid off after a split or partial review", () => {
    // applyLabels adds missing names, then removes names that are already on the pull request.
    const left = (current, plan) => {
      const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
      const next = [...current];
      for (const name of plan.add) {
        if (!next.some((have) => same(have, name))) next.push(name);
      }
      return next.filter((name) => !plan.remove.some((gone) => same(name, gone)));
    };
    const solid = grillLabels("solid");
    const shaky = grillLabels("shaky");

    const splitSolid = labelsAfterCoverage(solid, { partCount: 2, unreviewedFiles: [] });
    assert.deepEqual(splitSolid, { add: [], remove: ["grill-solid"] });
    assert.deepEqual(left(["grill-solid"], splitSolid), []);
    assert.deepEqual(left(["grill-solid", "needs-review"], splitSolid), ["needs-review"]);

    const partialSolid = labelsAfterCoverage(solid, {
      partCount: 1,
      unreviewedFiles: [{ path: "src/missed.mjs", partial: false }],
    });
    assert.deepEqual(partialSolid, { add: [], remove: ["grill-solid"] });
    assert.deepEqual(left(["grill-solid"], partialSolid), []);

    const splitShaky = labelsAfterCoverage(shaky, { partCount: 3, unreviewedFiles: [] });
    assert.deepEqual(splitShaky, { add: ["needs-review"], remove: ["grill-solid"] });
    assert.deepEqual(left(["grill-solid"], splitShaky), ["needs-review"]);
    assert.deepEqual(
      labelsAfterCoverage(grillLabels("doesn't hold up"), { partCount: 2 }),
      { add: ["needs-review"], remove: ["grill-solid"] },
    );
    assert.deepEqual(
      labelsAfterCoverage({ add: ["needs-review"], remove: ["Grill-Solid"] }, { partCount: 2 }),
      { add: ["needs-review"], remove: ["Grill-Solid"] },
    );

    const one = labelsAfterCoverage(solid, { partCount: 1, unreviewedFiles: [] });
    assert.deepEqual(one, solid);
    assert.deepEqual(left(["needs-review"], one), ["grill-solid"]);
    assert.deepEqual(left(["grill-solid"], one), ["grill-solid"]);
    assert.deepEqual(
      labelsAfterCoverage(grillLabels("solid if"), { partCount: 1, unreviewedFiles: [] }),
      grillLabels("solid if"),
    );
  });

  it("turns chunking off from the env var or the config flag and then truncates in one read", () => {
    assert.equal(chunkedDiffEnabled({}, { defaultOn: true }), true);
    assert.equal(chunkedDiffEnabled({}, { defaultOn: false }), false);
    assert.equal(chunkedDiffEnabled({ [CHUNKED_DIFF_ENV]: "0" }, { defaultOn: true }), false);
    assert.equal(chunkedDiffEnabled({ [CHUNKED_DIFF_ENV]: "off" }, { defaultOn: true, configFlag: true }), false);
    assert.equal(chunkedDiffEnabled({ [CHUNKED_DIFF_ENV]: "1" }, { defaultOn: false }), true);
    assert.equal(chunkedDiffEnabled({}, { defaultOn: true, configFlag: false }), false);
    assert.equal(chunkedDiffEnabled({}, { defaultOn: false, configFlag: true }), true);
    const raw = JSON.parse(readFileSync(join(ROOT, ".github/automerge.json"), "utf8"));
    assert.equal(loadConfig(raw).chunkedDiff, undefined);
    assert.equal(loadConfig({ ...raw, chunkedDiff: false }).chunkedDiff, false);
    assert.throws(() => loadConfig({ ...raw, chunkedDiff: "no" }), /chunkedDiff/);

    const tail = "UNIQUE_TAIL_SHOULD_BE_GONE";
    const diff = `${gitFile("api/pay.mjs", "KEEP")}${"changed line\n".repeat(40)}${tail}`;
    const planned = planReviewWriteUps({
      ...SHARED,
      files: [{ path: "api/pay.mjs", status: "modified", additions: 40, deletions: 0 }],
      diff,
      diffCharBudget: 400,
      chunked: false,
    });
    assert.equal(planned.partCount, 1);
    assert.deepEqual(planned.unreviewedFiles, []);
    assert.match(planned.texts[0], /The diff is truncated/);
    assert.equal(planned.texts[0].includes(tail), false);
    const forcedOff = planReviewWriteUps({
      ...SHARED,
      files: [{ path: "api/pay.mjs", status: "modified", additions: 1, deletions: 0 }],
      diff: gitFile("api/pay.mjs", "CODE") + gitFile("docs/guide.md", "DOCS"),
      diffCharBudget: gitFile("api/pay.mjs", "CODE").length,
      chunked: chunkedDiffEnabled({ [CHUNKED_DIFF_ENV]: "0" }, { defaultOn: true }),
    });
    assert.equal(forcedOff.partCount, 1);
    assert.match(forcedOff.texts[0], /The diff is truncated/);
  });
});

describe("who the judge is allowed to be", () => {
  function plan(author, body = "") {
    return judgePlan({ author, body, config });
  }

  it("excludes Anthropic for Claude Code and asks the Auto Router, not a pinned model", () => {
    const claude = plan("claude[bot]", "Written-by-model: openai/gpt-5.6-sol");
    assert.equal(claude.ok, true);
    assert.equal(claude.authorVendor, "anthropic");
    assert.equal(claude.judgeModel, "openrouter/auto");
    assert.deepEqual(claude.authorArgs, ["--author", "anthropic"]);
    assert.deepEqual(claude.excludedVendors, ["anthropic"]);
    assert.equal(plan("Claude[bot]").authorVendor, "anthropic");
  });

  it("excludes OpenAI for Codex and asks the Auto Router", () => {
    const codex = plan("chatgpt-codex-connector[bot]");
    assert.equal(codex.authorVendor, "openai");
    assert.equal(codex.judgeModel, "openrouter/auto");
    assert.deepEqual(codex.authorArgs, ["--author", "openai"]);
    assert.deepEqual(codex.excludedVendors, ["openai"]);
  });

  it("excludes nothing when the author company is unknown, and still uses the Auto Router", () => {
    for (const author of ["mtangoz", "cursor[bot]", "cursoragent", "Cursor[bot]", "octocat", ""]) {
      const row = plan(author, "No model line here.");
      assert.equal(row.authorVendor, "unknown", author);
      assert.equal(row.judgeModel, "openrouter/auto", author);
      assert.deepEqual(row.authorArgs, ["--author", "none"], author);
      assert.deepEqual(row.excludedVendors, [], author);
    }
  });

  it("reads Written-by-model from the body and excludes that vendor", () => {
    const anthropic = plan("mtangoz", "Summary\n\nWritten-by-model: anthropic/claude-opus-4\n");
    assert.equal(anthropic.authorVendor, "anthropic");
    assert.equal(anthropic.declared, "anthropic/claude-opus-4");
    assert.equal(anthropic.judgeModel, "openrouter/auto");
    assert.deepEqual(anthropic.authorArgs, ["--author", "anthropic"]);
    assert.deepEqual(anthropic.excludedVendors, ["anthropic"]);

    const openai = plan("cursoragent", "Written-by-model: OpenAI/gpt-5.6-sol");
    assert.equal(openai.authorVendor, "openai");
    assert.equal(openai.judgeModel, "openrouter/auto");
    assert.deepEqual(openai.authorArgs, ["--author", "openai"]);
    assert.deepEqual(openai.excludedVendors, ["openai"]);

    const google = plan("cursor[bot]", "> Written-by-model: google/gemini-2.5-pro");
    assert.equal(google.authorVendor, "google");
    assert.equal(google.judgeModel, "openrouter/auto");
    assert.deepEqual(google.authorArgs, ["--author", "google"]);
    assert.deepEqual(google.excludedVendors, ["google"]);

    const grok = plan("mtangoz", "Written-by-model: x-ai/grok-4");
    assert.equal(grok.authorVendor, "x-ai");
    assert.equal(grok.judgeModel, "openrouter/auto");
    assert.deepEqual(grok.authorArgs, ["--author", "x-ai"]);
    assert.deepEqual(grok.excludedVendors, ["x-ai"]);

    assert.equal(writtenByModel("see Written-by-model: openai/gpt-5.6-sol inline"), null);
    assert.equal(plan("octocat", "Written-by-model: not a slug").authorVendor, "unknown");
  });
});

describe("the post-run company check", () => {
  it("accepts a judge from a different company and rejects the excluded one", () => {
    const claude = judgePlan({ author: "claude[bot]", body: "", config });
    const ok = companyCheck({
      servedModel: "google/gemini-2.5-pro",
      authorVendor: claude.authorVendor,
      excludedVendors: claude.excludedVendors,
    });
    assert.equal(ok.decorrelated, true);
    assert.equal(ok.line, "Author model vendor: anthropic, judge: google (different company ✓)");
    const outcome = reviewOutcome({ check: ok, badge: "solid", degradedNotes: [] });
    assert.equal(outcome.failJob, false);
    assert.equal(outcome.kind, "result");
    assert.deepEqual(outcome.labels, { add: ["grill-solid"], remove: ["needs-review"] });

    const grok = companyCheck({
      servedModel: "x-ai/grok-4",
      authorVendor: claude.authorVendor,
      excludedVendors: claude.excludedVendors,
    });
    assert.equal(grok.decorrelated, true);
    assert.equal(grok.line, "Author model vendor: anthropic, judge: x-ai (different company ✓)");
    assert.equal(reviewOutcome({ check: grok, badge: "solid" }).failJob, false);

    const same = companyCheck({
      servedModel: "anthropic/claude-opus-4",
      authorVendor: claude.authorVendor,
      excludedVendors: claude.excludedVendors,
    });
    assert.equal(same.decorrelated, false);
    assert.equal(same.verifiable, true);
    assert.equal(same.line, "Author model vendor: anthropic, judge: anthropic (NOT decorrelated)");
    const failed = reviewOutcome({ check: same, badge: "solid" });
    assert.equal(failed.failJob, true);
    assert.equal(failed.kind, "not-decorrelated");
    assert.deepEqual(failed.labels, { add: ["needs-review"], remove: ["grill-solid"] });
  });

  it("does not fail an unknown author, and accepts a Grok judge of a Codex pull request", () => {
    const viaBranch = judgePlan({ author: "mtangoz", body: "", headRef: "claude/grill-response-disclosure-lmaa19", config });
    assert.equal(viaBranch.authorVendor, "anthropic");
    assert.deepEqual(viaBranch.excludedVendors, ["anthropic"]);
    assert.deepEqual(viaBranch.authorArgs, ["--author", "anthropic"]);
    const branchBeatsBody = judgePlan({ author: "mtangoz", body: "Written-by-model: google/gemini-2.5-pro", headRef: "claude/x", config });
    assert.equal(branchBeatsBody.authorVendor, "anthropic", "a body line cannot clear a claude/ branch");
    assert.equal(judgePlan({ author: "mtangoz", body: "", headRef: "codex/y", config }).authorVendor, "openai");
    assert.equal(judgePlan({ author: "mtangoz", body: "", headRef: "feature/claude/z", config }).authorVendor, "unknown");
    const clash = judgePlan({ author: "chatgpt-codex-connector[bot]", body: "", headRef: "claude/x", config });
    assert.equal(clash.ok, false, "two companies cannot both be excluded, so the plan refuses");
    assert.match(clash.reason, /openai.*anthropic/);
    assert.equal(judgePlan({ author: "claude[bot]", body: "", headRef: "claude/x", config }).ok, true, "agreeing signals are fine");
    const unknown = judgePlan({ author: "mtangoz", body: "", config });
    for (const servedModel of ["google/gemini-2.5-pro", "openai/gpt-5.6-sol", "anthropic/claude-opus-4", "x-ai/grok-4"]) {
      const check = companyCheck({
        servedModel,
        authorVendor: unknown.authorVendor,
        excludedVendors: unknown.excludedVendors,
      });
      assert.equal(check.decorrelated, true, servedModel);
      assert.match(check.line, /The author model is unknown, so independence isn't verified/);
      assert.match(check.line, /Written-by-model: <vendor>\/<model>/);
      assert.equal(check.line.includes("different company"), false, servedModel);
      assert.equal(check.line.includes("NOT decorrelated"), false, servedModel);
      assert.equal(reviewOutcome({ check, badge: "shaky" }).failJob, false, servedModel);
    }

    const codex = judgePlan({ author: "chatgpt-codex-connector[bot]", body: "", config });
    const codexGrok = companyCheck({
      servedModel: "x-ai/grok-4",
      authorVendor: codex.authorVendor,
      excludedVendors: codex.excludedVendors,
    });
    assert.equal(codexGrok.decorrelated, true);
    assert.equal(codexGrok.line, "Author model vendor: openai, judge: x-ai (different company ✓)");
    const codexSame = companyCheck({
      servedModel: "openai/gpt-5.6-sol",
      authorVendor: codex.authorVendor,
      excludedVendors: codex.excludedVendors,
    });
    assert.equal(codexSame.decorrelated, false);
    assert.equal(reviewOutcome({ check: codexSame, badge: "solid" }).labels.add[0], "needs-review");

    const writtenGoogle = judgePlan({ author: "cursor[bot]", body: "Written-by-model: google/gemini-2.5-pro", config });
    const otherCompany = companyCheck({
      servedModel: "openai/gpt-5.6-sol",
      authorVendor: writtenGoogle.authorVendor,
      excludedVendors: writtenGoogle.excludedVendors,
    });
    assert.equal(otherCompany.line, "Author model vendor: google, judge: openai (different company ✓)");
    const stillGoogle = companyCheck({
      servedModel: "google/gemini-2.5-pro",
      authorVendor: writtenGoogle.authorVendor,
      excludedVendors: writtenGoogle.excludedVendors,
    });
    assert.equal(stillGoogle.decorrelated, false);
    assert.equal(reviewOutcome({ check: stillGoogle, badge: "solid if" }).failJob, true);
  });

  it("does not treat a missing model as a failed company check, and ignores the intentional pin note", () => {
    const missing = companyCheck({ servedModel: "", authorVendor: "anthropic", excludedVendors: ["anthropic"] });
    assert.equal(missing.verifiable, false);
    assert.equal(missing.decorrelated, false);
    assert.equal(reviewOutcome({ check: missing, badge: "shaky" }).failJob, false);
    assert.equal(reviewOutcome({ check: missing, badge: "shaky" }).kind, "degraded");
    const shadow = "JUDGE_MODEL pins `google/gemini-2.5-pro`, which SHADOWS the default's Auto Router — the per-request model choice is off and this judge is pinned to one vendor";
    assert.deepEqual(actionableDegraded([shadow]), []);
    assert.equal(actionableDegraded([shadow, "the judge returned no tool call"]).length, 1);
    const check = companyCheck({
      servedModel: "google/gemini-2.5-pro",
      authorVendor: "anthropic",
      excludedVendors: ["anthropic"],
    });
    assert.equal(reviewOutcome({ check, badge: "shaky", degradedNotes: actionableDegraded([shadow]) }).kind, "result");
  });
});

describe("the sticky comment", () => {
  it("formats a verdict with the tier, the cheapest checks, the model, and the cost", () => {
    const body = formatGrillComment({
      kind: "result",
      sha: SHA,
      tier: "high",
      reasons: [{ message: "api/_pro.mjs is high risk because it matches api/**." }],
      badge: "shaky",
      verdictReason: "The migration has no rollback.",
      challenges: [{
        severity: "serious",
        challenge: "A failed charge leaves the row half-written.",
        falsifier: "Run the charge test with the provider returning 500.",
      }],
      servedModel: "google/gemini-2.5-pro",
      costUsd: 0.031,
      companyLine: "Author model vendor: openai, judge: google (different company ✓)",
    });
    assert.ok(body.startsWith(GRILL_MARKER));
    assert.match(body, /grill-ci-sha: 0123456789abcdef/);
    assert.match(body, /\*\*Grill CI · high risk · shaky\*\*/);
    assert.match(body, /api\/_pro\.mjs/);
    assert.match(body, /The migration has no rollback/);
    assert.match(body, /Cheapest check: Run the charge test with the provider returning 500/);
    assert.match(body, /google\/gemini-2\.5-pro/);
    assert.match(body, /\$0\.03/);
    assert.match(body, /Author model vendor: openai, judge: google \(different company ✓\)/);
    assert.match(body, /needs-review/);
    assert.equal(body.includes(SECRET), false);
  });

  it("ends with the same run note as a grill in chat, after the verdict: models and time, then privacy", () => {
    const body = formatGrillComment({ kind: "result", sha: SHA, tier: "high", reasons: [], badge: "solid", challenges: [], servedModel: "google/gemini-2.5-pro", costUsd: 0.01, ms: 84_200 });
    const note = `Models: google/gemini-2.5-pro (judge) · took 1m 24s\n${RUN_PRIVACY_LINE}`;
    assert.ok(body.includes(note), body);
    assert.ok(body.indexOf("**Grill CI") < body.indexOf(note));
    assert.ok(body.indexOf("**What could break") < body.indexOf(note));
    assert.ok(body.trimEnd().endsWith(RUN_PRIVACY_LINE), body);
    assert.doesNotMatch(body, /Judge model:/);
    const untimed = formatGrillComment({ kind: "degraded", sha: SHA, tier: "high", degraded: ["x"], costUsd: 0 });
    assert.match(untimed, /Models: judge model not reported · time not recorded\n/);
    assert.ok(untimed.indexOf("**Grill CI") < untimed.indexOf("Models:"));
    assert.ok(untimed.trimEnd().endsWith(RUN_PRIVACY_LINE), untimed);
  });

  it("redacts a secret the judge copied into a challenge", () => {
    const body = formatGrillComment({
      kind: "result",
      sha: SHA,
      tier: "medium",
      badge: "doesn't hold up",
      challenges: [{ severity: "fatal", challenge: `The diff contains ${SECRET}.`, falsifier: "Search the diff for a key." }],
      servedModel: "google/gemini-2.5-pro",
      costUsd: 0,
      companyLine: "Author model vendor: unknown, judge: google (different company ✓)",
    });
    assert.equal(body.includes(SECRET), false);
    assert.equal(body.includes("sk-or-v1"), false);
    assert.match(body, /\[redacted\]/);
    assert.match(body, /doesn't hold up/);
    assert.match(body, /\$0/);
    assert.match(body, /Author model vendor: unknown, judge: google \(different company ✓\)/);
  });

  it("leaves the sha off the unconfigured and error comments", () => {
    const missing = formatGrillComment({ kind: "unconfigured" });
    assert.match(missing, /Grill CI is not configured/);
    assert.match(missing, /GRILL_CI_OPENROUTER_KEY/);
    assert.doesNotMatch(missing, /grill-ci-sha/);
    const failed = formatGrillComment({ kind: "error" });
    assert.match(failed, /could not finish/);
    assert.doesNotMatch(failed, /grill-ci-sha/);
  });

  it("stamps a size skip so the same head is not grilled again", () => {
    const body = formatGrillComment({
      kind: "enormous",
      sha: SHA,
      tier: "high",
      changedLines: 4500,
      limit: 4000,
      reasons: [{ message: "It changes 4500 lines, above the 800 line high-risk mark." }],
    });
    assert.match(body, /skipped this push/);
    assert.match(body, /4500 changed lines/);
    assert.match(body, /4000 line budget/);
    assert.match(body, new RegExp(`grill-ci-sha: ${SHA}`));
    const comments = [{ id: 4, body, userLogin: "github-actions[bot]" }];
    assert.equal(alreadyGrilled(comments, SHA), true);
    const failed = formatGrillComment({
      kind: "not-decorrelated",
      sha: SHA,
      tier: "high",
      companyLine: "Author model vendor: anthropic, judge: anthropic (NOT decorrelated)",
      servedModel: "anthropic/claude-opus-4",
    });
    assert.match(failed, /NOT decorrelated/);
    assert.equal(alreadyGrilled([{ id: 9, body: failed, userLogin: "github-actions[bot]" }], SHA), false);
    assert.equal(alreadyGrilled(comments, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), false);
    assert.equal(alreadyGrilled([{ id: 1, body: formatGrillComment({ kind: "unconfigured" }), userLogin: "github-actions[bot]" }], SHA), false);
    assert.equal(alreadyGrilled([{ id: 2, body, userLogin: "mtangoz" }], SHA), false);
  });

  it("updates the grill comment without touching the auto-merge comment", () => {
    const grill = formatGrillComment({ kind: "low", sha: SHA });
    const automerge = `${COMMENT_MARKER}\n\nAuto-merge is on.`;
    const plan = commentPlan([
      { id: 1, body: automerge, userLogin: "github-actions[bot]" },
      { id: 2, body: `${GRILL_MARKER}\n\nold`, userLogin: "github-actions[bot]" },
    ], grill, "github-actions[bot]", GRILL_MARKER);
    assert.equal(plan.create, null);
    assert.equal(plan.updateId, 2);
    assert.deepEqual(plan.deleteIds, []);
    const automergePlan = commentPlan([
      { id: 1, body: automerge, userLogin: "github-actions[bot]" },
      { id: 2, body: grill, userLogin: "github-actions[bot]" },
    ], automerge);
    assert.equal(automergePlan.updateId, null);
  });
});

describe("verdict labels", () => {
  it("adds needs-review when the verdict is shaky, and grill-solid when it holds", () => {
    assert.deepEqual(grillLabels("shaky"), { add: ["needs-review"], remove: ["grill-solid"] });
    assert.deepEqual(grillLabels("doesn't hold up"), { add: ["needs-review"], remove: ["grill-solid"] });
    assert.deepEqual(grillLabels("solid"), { add: ["grill-solid"], remove: ["needs-review"] });
    assert.deepEqual(grillLabels("solid if"), { add: ["grill-solid"], remove: ["needs-review"] });
    assert.deepEqual(grillLabels(null), { add: [], remove: [] });
  });
});

describe("the grill workflow contract", () => {
  const yaml = readFileSync(join(ROOT, ".github/workflows/grill-pr.yml"), "utf8");
  const runner = readFileSync(join(ROOT, "scripts/grillPr.mjs"), "utf8");

  it("listens to same-repo ready pull requests and checks out the base commit only", () => {
    assert.match(yaml, /on:\n {2}pull_request:\n/);
    assert.doesNotMatch(yaml, /pull_request_target/);
    for (const type of ["opened", "synchronize", "ready_for_review", "reopened"]) {
      assert.match(yaml, new RegExp(type));
    }
    assert.doesNotMatch(yaml, /labeled/);
    assert.match(yaml, /branches: \[main\]/);
    assert.match(yaml, /contents: read/);
    assert.match(yaml, /pull-requests: write/);
    assert.doesNotMatch(yaml, /contents: write/);
    assert.doesNotMatch(yaml, /issues: write/);
    assert.match(yaml, /github\.event\.pull_request\.draft == false/);
    assert.match(yaml, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
    assert.match(yaml, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
    assert.doesNotMatch(yaml, /ref: \$\{\{ github\.event\.pull_request\.head/);
    assert.match(yaml, /HEAD_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
    assert.match(yaml, /secrets\.GRILL_CI_OPENROUTER_KEY/);
    assert.match(yaml, /node scripts\/grillPr\.mjs/);
    assert.match(yaml, /persist-credentials: false/);
    assert.match(yaml, /openrouter\/auto/);
    assert.match(yaml, /--author none/);
    assert.doesNotMatch(yaml, /x-ai is excluded/);
  });

  it("runs the judge from the base checkout and never executes the pull request", () => {
    assert.match(runner, /application\/vnd\.github\.diff/);
    assert.match(runner, /--question/);
    assert.equal(runner.match(/planned\.question/g)?.length, 2);
    assert.match(runner, /"--json"/);
    assert.match(runner, /judgePlan/);
    assert.match(runner, /combineChunkReview/);
    assert.match(runner, /labelsAfterCoverage/);
    assert.match(runner, /reviewOutcome/);
    assert.match(runner, /chunkedDiffEnabled\(process\.env, \{ defaultOn: true, configFlag: config\.chunkedDiff \}\)/);
    assert.match(runner, /env\.JUDGE_MODEL = plan\.judgeModel/);
    assert.doesNotMatch(runner, /gemini-2\.5-pro|gpt-5\.6-sol/);
    const core = readFileSync(join(ROOT, "scripts/grillPrCore.mjs"), "utf8");
    assert.match(core, /export function companyCheck/);
    assert.match(core, /openrouter\/auto/);
    assert.doesNotMatch(core, /gemini-2\.5-pro|gpt-5\.6-sol|defaultJudgeModel|alternateJudgeModel/);
    assert.doesNotMatch(yaml, /gemini-2\.5-pro|gpt-5\.6-sol/);
    assert.match(yaml, /openrouter\/auto/);
    assert.match(runner, /OPENROUTER_API_KEY = process\.env\.GRILL_CI_OPENROUTER_KEY/);
    assert.match(runner, /scripts\/judge\.mjs/);
    assert.doesNotMatch(runner, /--check/);
    assert.doesNotMatch(runner, /--text/);
    assert.doesNotMatch(runner, /\bfetch\(/);
    assert.doesNotMatch(runner, /node:https?/);
    assert.doesNotMatch(runner, /\bgit\b/);
    assert.doesNotMatch(runner, /pull_request_target/);
    assert.match(runner, /Grill CI is not configured/);
  });
});
