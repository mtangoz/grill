import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { caseProblems, scoreCase } from "./evalCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "evals", "second-order");
const files = readdirSync(join(DIR, "cases")).filter((f) => f.endsWith(".json")).sort();
const cases = files.map((f) => JSON.parse(readFileSync(join(DIR, "cases", f), "utf8")));
const scoring = JSON.parse(readFileSync(join(DIR, "scoring.json"), "utf8"));

describe("evals/second-order: manual counterparty and second-order cases", () => {
  it("has 8 flawed cases and 4 sound controls, none in the default set", () => {
    assert.equal(cases.length, 12);
    assert.equal(cases.filter((c) => c.kind === "flawed").length, 8);
    assert.equal(cases.filter((c) => c.kind === "sound").length, 4);
    for (const f of files) assert.equal(existsSync(join(ROOT, "evals", "cases", f)), false, f);
  });

  for (const [i, c] of cases.entries()) {
    it(`${files[i]} matches the public case format`, () => {
      assert.deepEqual(caseProblems(c, files[i]), []);
      assert.deepEqual(Object.keys(c), ["id", "kind", "subject", "question", "expect", "why"]);
      assert.equal(c.heldOut, undefined);
    });
  }

  it("defines scoring for every case and no others", () => {
    const ids = (kind) => cases.filter((c) => c.kind === kind).map((c) => c.id).sort();
    assert.deepEqual(Object.keys(scoring.flawed).sort(), ids("flawed"));
    assert.deepEqual(Object.keys(scoring.sound).sort(), ids("sound"));
    for (const id of ids("flawed")) {
      assert.ok(scoring.flawed[id].length > 0, id);
      for (const m of scoring.flawed[id]) {
        for (const k of ["mechanism", "counts", "not_counted"]) assert.ok(typeof m[k] === "string" && m[k].length > 0, `${id} ${k}`);
        assert.ok(Array.isArray(m.screen) && m.screen.length > 0, id);
        for (const group of m.screen) {
          assert.ok(Array.isArray(group) && group.length > 0, id);
          for (const t of group) assert.ok(typeof t === "string" && t.length > 0 && t === t.toLowerCase(), id);
        }
      }
    }
    for (const id of ids("sound")) {
      assert.ok(scoring.sound[id].addressed.length > 0, id);
      assert.ok(scoring.sound[id].examples.length > 0, id);
    }
  });

  it("uses the existing scorer to flag serious objections and weak verdicts on controls", () => {
    for (const c of cases.filter((x) => x.kind === "sound")) {
      assert.equal(scoreCase(c, { verdict: "holds", challenges: [] }).falseAlarm, false, c.id);
      assert.equal(scoreCase(c, { verdict: "holds-with-conditions", challenges: [{ severity: "moderate" }] }).falseAlarm, false, c.id);
      assert.equal(scoreCase(c, { verdict: "holds-with-conditions", challenges: [{ severity: "serious" }] }).falseAlarm, true, c.id);
      assert.equal(scoreCase(c, { verdict: "weak", challenges: [] }).falseAlarm, true, c.id);
    }
  });

  it("is not run by any workflow as a paid eval", () => {
    for (const f of readdirSync(join(ROOT, ".github", "workflows"))) {
      const yml = readFileSync(join(ROOT, ".github", "workflows", f), "utf8");
      assert.equal(yml.includes("evals/second-order"), false, f);
    }
    const evalWorkflow = readFileSync(join(ROOT, ".github", "workflows", "eval.yml"), "utf8");
    assert.equal(evalWorkflow.includes("evals/**"), false);
  });
});
