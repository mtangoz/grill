// Competitor notes stay in the public register. Growth notes (the roadmap, the ICP,
// the persona sim, the brand-surface audit, research notes and the strategy report)
// stay out of this repo. The kill threshold still has to match the outside readout.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BACKSTOP_DAY,
  COHORT_SIZE,
  DONE_DAYS,
  KEEP_FROM,
  KILL_BELOW,
  LAST_EMAIL_DAY,
  MIN_PEOPLE,
  NOT_TESTED,
  THRESHOLD_SET_DAY,
} from "./outsideLoopCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROCESS = "A weekly scan updates docs/COMPETITORS.md. A scan adds a date and what changed here.";
const REMOVED = [
  "docs/ICP.md",
  "docs/ROADMAP.md",
  "docs/persona-sim-icp-2026-11-28.md",
  "docs/brand-surface-audit-plan.md",
  "research_notes",
  "reports",
];
const PRIVATE_LINK =
  /\[[^\]]*\]\([^)]*(?:ICP\.md|ROADMAP\.md|persona-sim-icp-2026-11-28\.md|brand-surface-audit-plan\.md|research_notes\/|reports\/)/;

function trackedText(dir, out = []) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    if (name.name === "node_modules" || name.name === "_site" || name.name === ".git") continue;
    const path = join(dir, name.name);
    if (name.isDirectory()) {
      if (REMOVED.includes(relative(ROOT, path))) continue;
      trackedText(path, out);
    } else if (/\.(md|mjs|html|yml|txt)$/.test(name.name)) out.push(path);
  }
  return out;
}

describe("later ideas and competitor notes", () => {
  const competitors = readFileSync(join(ROOT, "docs/COMPETITORS.md"), "utf8");

  it("keeps the private growth notes out of this repo", () => {
    for (const rel of REMOVED) assert.equal(existsSync(join(ROOT, rel)), false, rel);
  });

  it("does not link the removed private notes", () => {
    const hits = [];
    for (const path of trackedText(ROOT)) {
      const rel = relative(ROOT, path);
      if (rel === "MERGE-LOG.md" || rel === "scripts/roadmap.test.mjs") continue;
      const text = readFileSync(path, "utf8");
      if (PRIVATE_LINK.test(text)) hits.push(rel);
      if (rel.endsWith(".mjs") && /docs\/ICP\.md|docs\/ROADMAP\.md|persona-sim-icp-2026-11-28|brand-surface-audit-plan/.test(text)) {
        hits.push(rel);
      }
    }
    assert.deepEqual(hits, []);
  });

  it("says a weekly scan updates the competitor notes", () => {
    assert.ok(competitors.includes(PROCESS), "COMPETITORS.md");
    assert.doesNotMatch(competitors, /docs\/ROADMAP\.md|\[ROADMAP\.md\]/);
  });

  it("records the real-user count in the strategy", () => {
    const strategy = readFileSync(join(ROOT, "docs/STRATEGY.md"), "utf8");
    assert.match(strategy, /As of 2026-11-09 the count is 1 real user and 0 evidenced look-backs\. Updated monthly\./);
    assert.match(
      strategy,
      /A real user is a person outside the maintainers and their agents or test accounts who ran at least one successful grill \(\[PRINCIPLES\.md\]\(PRINCIPLES\.md#north-star\)\)\./,
    );
    assert.doesNotMatch(strategy, /\[ROADMAP\.md\]|reports\//);
  });

  it("states the kill threshold the way the outside readout codes it, with the grill of the rewrite", () => {
    const strategy = readFileSync(join(ROOT, "docs/STRATEGY.md"), "utf8");
    const section = strategy.split(/^## /m).find((part) => part.startsWith("Kill threshold for the record bet"));
    assert.ok(section, "STRATEGY.md has a Kill threshold for the record bet section");
    assert.ok(section.includes(`Set ${THRESHOLD_SET_DAY} with this strategy`));
    assert.ok(section.includes(`the first ${COHORT_SIZE} by due day, taking the whole day on which the ${COHORT_SIZE}th falls`));
    assert.ok(section.includes(`${DONE_DAYS} days after the cohort's last due day, or ${BACKSTOP_DAY}, whichever is first`));
    assert.ok(section.includes(`With a cohort under ${COHORT_SIZE}, the read day is ${BACKSTOP_DAY}.`));
    assert.ok(section.includes(`fewer than ${MIN_PEOPLE} people: record "${NOT_TESTED}". This is never a kill.`));
    assert.ok(section.includes(`kill if fewer than ${KILL_BELOW} of the cohort were done within ${DONE_DAYS} days`));
    assert.ok(section.includes(`keep going if ${KEEP_FROM} or more were done within ${DONE_DAYS} days`));
    assert.ok(section.includes(`The next ${COHORT_SIZE} are the first ${COHORT_SIZE} that fall due after the read day`));
    assert.ok(section.includes(`If the second read has ${KILL_BELOW} to ${KEEP_FROM - 1} done within ${DONE_DAYS} days, rules 2 and 3 do not decide it: it goes to the owner.`));
    assert.ok(section.includes("Only look-back dates set after the counters went live are counted"));
    assert.ok(section.includes(`after the last Monday email (${LAST_EMAIL_DAY})`));
    assert.ok(section.includes("Where to read it: `node scripts/outside-loop.mjs`."));
    assert.match(strategy, /\*\*Grill of the rewrite\.\*\* Run on 2026-11-13 .*Verdict: \*\*Shaky\*\*\./);
  });

  it("keeps the merged wording list free of an approval claim and a removed-file link", () => {
    const wording = readFileSync(join(ROOT, "docs/PROPOSED-WORDING.md"), "utf8");
    const merged =
      "The owner merged this wording in [PR #204](https://github.com/mtangoz/grill/pull/204) on 2026-11-13.";
    assert.ok(wording.includes(merged), "PROPOSED-WORDING says the owner merged the wording");
    assert.doesNotMatch(wording, /\[ROADMAP\.md\]/);
    assert.doesNotMatch(wording, /Tony approved|owner decided/i);
    assert.doesNotMatch(wording, /None has the owner's yes|None of it has the owner's yes|needs the owner's yes/i);
    assert.doesNotMatch(wording, /[\u2013\u2014]/);
  });

  it("records what we learned from Cruxes, and a threat level", () => {
    assert.match(competitors, /cruxes\.io/);
    assert.match(competitors, /finds the one question that would change a decision/);
    assert.match(competitors, /quotes the user's text/);
    assert.match(competitors, /team and agent harnesses with a decision owner/);
    assert.match(competitors, /Claude Code, Claude and Google Docs/);
    assert.match(competitors, /15 free, then \$29 a month/);
    assert.match(competitors, /What we learned/);
    assert.match(competitors, /Threat level: medium/);
    assert.doesNotMatch(competitors, /worse than|inferior|beats Grill|behind Grill/i);
  });
});
