// Small text fixes from the 2026-12-04 presentation review. Each pins one sentence.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RECORDS_NOTE } from "./hostedCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

describe("presentation fixes", () => {
  it("the records paragraph says the Friday email covers saved choices, due look-backs and waiting grills", () => {
    assert.match(RECORDS_NOTE, /may email you on a Friday about choices you saved, look-backs that are due, and grills waiting for your call, unless you turn that off\./);
    assert.doesNotMatch(RECORDS_NOTE, /when a look-back is due/);
  });

  it("the README's first paragraph has no lines written for an assistant", () => {
    const readme = read("README.md");
    const opening = readme.split("\n").find((line) => line.startsWith("Tell the assistant you think with"));
    assert.ok(opening, "the opening paragraph is there");
    assert.ok(readme.indexOf(opening) > readme.indexOf("## What Grill promises"), "the word-count and record caveats sit below the promises");
    assert.doesNotMatch(opening, /Never drop the run note|Never put it before the verdict/);
    assert.match(opening, /Grill does not store the record on the installed tool\./);
  });

  it("the privacy line links to the privacy page, not the terms", () => {
    for (const page of ["site/page.html", "site/start.html"]) {
      const html = read(page);
      const line = html.split("\n").find((l) => l.includes('class="privacy"'));
      assert.ok(line, page);
      assert.match(line, /<a href="\/privacy\/">Grill only uses your decisions/, page);
    }
  });
});
