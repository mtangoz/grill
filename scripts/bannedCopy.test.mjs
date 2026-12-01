// Gaps in the wording checks: chat-facing installed MCP text must not name
// Pro, prices, dollar amounts or subscriptions; public pages must not say
// Grill doesn't see or keep grills; and "100 free ..." must be
// "100 free checks a month". Hosted connector copy is already covered in
// platformPolicy.test.mjs. Limit-stop sentences are already covered in
// limitMessages.test.mjs.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGrillTools, newsOpen, newsLine } from "../server/index.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const CHAT_BANNED = [
  ["a subscription", /(?<!un)subscri/i],
  ["the plan name Grill Pro", /Grill Pro/i],
  ["a Pro plan", /\bPro plan\b/i],
  ["the plan name Pro", /\bPro\b/],
  ["a price", /[$€£]\s?\d|\b\d+(?:\.\d+)?\s?(?:usd|dollars?)\b/i],
];

function stringsUnder(value, where, rows = []) {
  if (typeof value === "string") rows.push({ where, text: value });
  else if (Array.isArray(value)) value.forEach((item, index) => stringsUnder(item, `${where}[${index}]`, rows));
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) stringsUnder(inner, `${where}.${key}`, rows);
  }
  return rows;
}

function breaches(rows, rules = CHAT_BANNED) {
  const found = [];
  for (const { where, text } of rows) {
    for (const [rule, pattern] of rules) {
      const hit = pattern.exec(String(text));
      if (hit) found.push(`${where} has ${rule}: ...${String(text).slice(Math.max(0, hit.index - 40), hit.index + 60)}...`);
    }
  }
  return found;
}

function sitePages() {
  return readdirSync(join(ROOT, "site"))
    .filter((name) => name.endsWith(".html"))
    .map((name) => `site/${name}`)
    .sort();
}

const PUBLIC_FILES = [
  "README.md",
  "docs/PRIVACY.md",
  "docs/PRINCIPLES.md",
  "docs/DATA-LEDGER.md",
  "docs/HOSTED.md",
  "docs/WHY.md",
  ...sitePages(),
];

const SEE_OR_KEEP = [
  /Grill does(?:n't| not) see or keep/i,
  /Grill does(?:n't| not) (?:see|keep) grills/i,
  /Grill never (?:sees?|keeps?) grills/i,
];

const BAD_FREE = [
  /100\s+free\s+(?!checks a month)/i,
  /free checks per month/i,
  /100\s+free\s+grills/i,
];

describe("installed MCP tool text names no Pro, price or subscription", () => {
  it("in any installed tool description or field description", () => {
    const rows = [];
    for (const checkOn of [true, false]) {
      for (const authorGuessed of [true, false]) {
        for (const tool of buildGrillTools({ checkOn, authorGuessed })) {
          stringsUnder(tool, `installed ${tool.name} checkOn=${checkOn} authorGuessed=${authorGuessed}`, rows);
        }
      }
    }
    assert.ok(rows.length > 20, `only ${rows.length} strings read`);
    assert.deepEqual(breaches(rows), []);
  });

  it("keeps the public sentence on how Grill earns out of the skills, the prompt, the tool code and the listings", () => {
    // The sentence is for public pages and docs. Chat and tool text does not say how Grill earns.
    const EARNS = "Grill earns from paid plans and prepaid credit packs with optional auto top-up.";
    assert.ok(readFileSync(join(ROOT, "docs/PRIVACY.md"), "utf8").includes(EARNS), "docs/PRIVACY.md states the sentence this check looks for");
    const under = (dir) =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? under(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`],
      );
    const files = [
      ...under("skills"),
      ...under("prompts"),
      ...under("server"),
      "manifest.json",
      "smithery.yaml",
      "scripts/hostedCore.mjs",
      "scripts/feedbackCore.mjs",
      "scripts/reflection.mjs",
      "scripts/judgeCore.mjs",
      "api/_hosted.mjs",
    ];
    assert.ok(files.includes("skills/grill/SKILL.md") && files.includes("prompts/grill.md") && files.includes("server/index.mjs"));
    const hits = files.filter((file) =>
      /earns from paid plans|paid plans and prepaid credit packs/i.test(readFileSync(join(ROOT, file), "utf8").replace(/\s+/g, " ")),
    );
    assert.deepEqual(hits, []);
  });

  it("does not currently show the news line, which still names a Pro plan", () => {
    // newsLine() still says "an optional Pro plan". News is closed after NEWS_UNTIL.
    // If it is reopened, change that line before showing it; do not weaken this check.
    assert.equal(newsOpen(), false, `news is open, and newsLine still names a Pro plan: ${newsLine()}`);
  });
});

describe("public pages do not say Grill doesn't see or keep grills", () => {
  it("in the README, the public docs and every page under site/", () => {
    assert.ok(PUBLIC_FILES.includes("site/privacy.html") && PUBLIC_FILES.includes("README.md"));
    const hits = [];
    for (const file of PUBLIC_FILES) {
      const text = readFileSync(join(ROOT, file), "utf8");
      for (const pattern of SEE_OR_KEEP) {
        const hit = pattern.exec(text);
        if (hit) hits.push(`${file}: "${hit[0]}"`);
      }
    }
    assert.deepEqual(hits, []);
  });
});

describe("free-tier wording is '100 free checks a month'", () => {
  it("does not use a different '100 free ...' phrase on public pages", () => {
    const hits = [];
    for (const file of PUBLIC_FILES) {
      const text = readFileSync(join(ROOT, file), "utf8");
      for (const pattern of BAD_FREE) {
        const hit = pattern.exec(text);
        if (hit) hits.push(`${file}: "${hit[0]}"`);
      }
    }
    assert.deepEqual(hits, []);
  });
});
