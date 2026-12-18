// /pr-review/ is the public page for the reusable pull request review Action.
// The workflow on it is pr-review/example.yml. The claims are the sentences in
// pr-review/README.md. It does not say a different company catches more, and it
// does not invent a count of how often the judge is right.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeRef } from "../api/_start.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "site/pr-review.html");
const CANONICAL = "https://grillyour.ai/pr-review/";
const TITLE = "Grill pull request review | Grill";
const H1 = "Grill pull request review";
const LEDE = "An independent judge that isn't grading its own work posts one advisory comment on risky pull requests.";
const DESCRIPTION =
  "An independent judge that isn't grading its own work posts one advisory comment on risky pull requests. The check stays green and does not block a merge.";
const BLURB =
  "Posts one advisory comment on a risky pull request. It adds no labels, the check stays green, and it does not block a merge.";
const CHATGPT_LINE =
  "Grill is an independent judge that isn't grading its own work. [Add Grill to ChatGPT](https://chatgpt.com/plugins/plugin_asdk_app_6aef6b791f688191b96b9f4c2c0b1cf5) · [Add Grill to Claude](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Grill&connectorUrl=https%3A%2F%2Fgrillyour.ai%2Fmcp) · [Try the demo](https://grillyour.ai/demo/) · [Connect](#set-up)";
const POINTER =
  "**Pull request review:** [Grill on a GitHub pull request](https://grillyour.ai/pr-review/). Setup and inputs: [pr-review/README.md](pr-review/README.md).";

// Sentences already in pr-review/README.md, or the action's own "check stays green" line.
// A paraphrase that adds a result Grill has not measured fails this list by omission or by the bans below.
const SAYS = [
  "Save this as .github/workflows/grill.yml.",
  "Pin a full commit SHA in place of <sha>.",
  "Do not use @main.",
  "This action posts the judge's review as one comment on a pull request. A later push updates the same comment.",
  "The comment uses the marker <!-- grill-ci -->.",
  "The action does not add labels, and the check does not fail, so it does not block a merge.",
  "The check stays green.",
  "A small diff on a safe path is low risk and is not sent to the judge.",
  "A diff that fits in one read is one judge call. A larger diff is reviewed in up to 6 parts.",
  "A diff that is too large is skipped.",
  "Strings that look like secrets are removed first.",
  "The pull request branch is not checked out, and its code is not run.",
  "Fork pull requests are skipped, so the key is not handed to a fork. Draft pull requests are skipped.",
  "If the pull request names the company that wrote it, that company is left out.",
  "The login claude[bot] means Anthropic.",
  "The login chatgpt-codex-connector[bot] means OpenAI.",
  "A head branch that starts with claude/ or codex/ is read the same way.",
  "Written-by-model: vendor/model",
  "If no company is named, nobody is excluded, and the comment says independence isn't verified.",
  "The default is a Grill account key.",
  "Create one on your account page, store it as the GitHub secret GRILL_KEY, and pass it as grill-key.",
  "The action calls Grill. Grill runs the judge and counts the review on that account.",
  "The pull request text is sent to Grill for that call. It is not stored.",
  "An OpenRouter key is the fallback.",
  "Pass openrouter-key only when grill-key is empty.",
  "Then the pull request text goes to the judge on that key, and Grill's server does not see it.",
];

const BANNED = [
  "a different company catches more",
  "blind spot",
  "measurably better",
  "catches what",
  "guarantee",
  "nothing is kept",
  "auto-merge",
];

function decode(text) {
  return String(text)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/** Visible words: entities decoded, tags removed, the comment marker and <sha> kept as text. */
function plain(html) {
  return decode(html)
    .replace(/<!-- grill-ci -->/g, "GRILL_CI_MARKER")
    .replace(/<sha>/g, "SHA_PLACEHOLDER")
    .replace(/<[^>]+>/g, "")
    .replace(/GRILL_CI_MARKER/g, "<!-- grill-ci -->")
    .replace(/SHA_PLACEHOLDER/g, "<sha>")
    .replace(/\s+/g, " ")
    .trim();
}

function nav(html) {
  return html.match(/<nav aria-label="Sections">[\s\S]*?<\/nav>/)?.[0] ?? "";
}

function footer(html) {
  return html.match(/<div class="footer">[\s\S]*?<\/div>/)?.[0] ?? "";
}

describe("the /pr-review page", () => {
  it("matches the ChatGPT page chrome and tags every /start/ link with ?ref=pr-review", () => {
    assert.ok(existsSync(SOURCE), "site/pr-review.html exists");
    const source = readFileSync(SOURCE, "utf8");
    const chatgpt = readFileSync(join(ROOT, "site/chatgpt.html"), "utf8");
    assert.match(source, new RegExp(`^<title>${TITLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</title>`));
    assert.equal((source.match(/<h1>/g) ?? []).length, 1);
    assert.ok(source.includes(`<h1>${H1}</h1>`));
    assert.ok(source.includes(LEDE));
    assert.doesNotMatch(source, /<!doctype|<html[\s>]|<head[\s>]|<style[\s>]|<script/i);
    assert.ok(!source.includes("\u2014") && !source.includes("\u2013"), "no em dash or en dash");
    assert.equal(nav(source).replaceAll("pr-review", "chatgpt-page"), nav(chatgpt));
    assert.equal(footer(source), footer(chatgpt));
    assert.equal((source.match(/<a class="button"/g) ?? []).length, 1, "one primary button");
    assert.ok(source.includes('<a class="button" href="/start/?ref=pr-review">Get a Grill account key</a>'));
    const github = source.match(/<a href="https:\/\/github\.com\/mtangoz\/grill\/tree\/main\/pr-review">([^<]*)<\/a>/);
    assert.ok(github, "the secondary link is the action folder on GitHub");
    assert.equal(decode(github[1]), "Full setup & inputs on GitHub");
    const startLinks = [...source.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((href) => {
        const url = new URL(href, "https://grillyour.ai");
        return url.hostname === "grillyour.ai" && (url.pathname === "/start" || url.pathname === "/start/");
      });
    assert.equal(startLinks.length, 2, "the nav link and the button, both tagged");
    for (const href of startLinks) {
      assert.equal(new URL(href, "https://grillyour.ai").searchParams.get("ref"), "pr-review", href);
    }
    assert.equal(normalizeRef("pr-review"), "pr-review");
  });

  it("pastes example.yml and says only what the action does", () => {
    const source = readFileSync(SOURCE, "utf8");
    const example = readFileSync(join(ROOT, "pr-review/example.yml"), "utf8").trimEnd();
    const pres = [...source.matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)];
    assert.equal(pres.length, 1, "one copy-paste workflow");
    const inner = pres[0][1].replace(/^\s*<code>/, "").replace(/<\/code>\s*$/, "");
    const yaml = decode(inner).trimEnd();
    assert.equal(yaml, example);
    assert.match(yaml, /uses: mtangoz\/grill\/pr-review@<sha>/);
    assert.match(yaml, /grill-key: "\$\{\{ secrets\.GRILL_KEY \}\}"/);
    assert.doesNotMatch(yaml, /@main/);
    const text = plain(source);
    for (const sentence of SAYS) assert.ok(text.includes(sentence), sentence);
    assert.equal((text.match(/@main/g) ?? []).length, 1, "the only @main is the warning not to use it");
    assert.deepEqual([...(text.match(/\d+/g) ?? [])].filter((n, i, all) => all.indexOf(n) === i), ["6"]);
    const privacy = readFileSync(join(ROOT, "site/chatgpt.html"), "utf8").match(/<p class="privacy">[\s\S]*?<\/p>/)?.[0];
    assert.ok(privacy?.includes('href="/privacy/"'), "chatgpt.html still has the approved privacy line");
    assert.ok(source.includes(privacy), "the privacy line is that sentence, linking to /privacy/");
    assert.match(source, /href="\/data-flow\/"/);
    const lowered = text.toLowerCase();
    const hits = BANNED.filter((phrase) => lowered.includes(phrase));
    assert.deepEqual(hits, []);
    assert.doesNotMatch(source, /\$\d/);
    const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
    assert.equal(JSON.stringify(config).includes("pr-review"), false, "the routes that already exist serve the page");
  });

  it("is built, listed in the sitemap and llms.txt, and has a Markdown twin", () => {
    const log = execFileSync(process.execPath, [join(ROOT, "scripts/build-site.mjs")], { encoding: "utf8" });
    assert.match(log, /pr-review/);
    const builtPath = join(ROOT, "_site/pr-review/index.html");
    const mdPath = join(ROOT, "_site/pr-review/index.md");
    assert.ok(existsSync(builtPath), "_site/pr-review/index.html exists");
    assert.ok(existsSync(mdPath), "the markdown twin exists");
    const built = readFileSync(builtPath, "utf8");
    const md = readFileSync(mdPath, "utf8");
    const sitemap = readFileSync(join(ROOT, "_site/sitemap.xml"), "utf8");
    const llms = readFileSync(join(ROOT, "_site/llms.txt"), "utf8");
    const build = readFileSync(join(ROOT, "scripts/build-site.mjs"), "utf8");
    assert.match(built, new RegExp(`<title>${TITLE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</title>`));
    assert.match(built, new RegExp(`<link rel="canonical" href="${CANONICAL}">`));
    const description = built.match(/<meta name="description" content="([^"]*)">/)?.[1];
    assert.equal(description, DESCRIPTION);
    assert.ok(description.length < 160, `meta description is ${description.length} characters`);
    assert.ok(sitemap.includes(`<loc>${CANONICAL}</loc>`));
    assert.match(llms, new RegExp(`\\[Grill pull request review\\]\\(${CANONICAL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\): ${BLURB.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(build, /writePage\("pr-review\.html"/);
    assert.ok(build.includes(`url: \`\${SITE_URL}pr-review/\``));
    assert.ok(build.includes('outDir: "pr-review"'));
    assert.ok(build.includes(`description: "${DESCRIPTION}"`));
    assert.ok(build.includes(`blurb: "${BLURB}"`));
    const example = readFileSync(join(ROOT, "pr-review/example.yml"), "utf8").trimEnd();
    assert.ok(md.includes(H1));
    assert.ok(md.includes(LEDE));
    assert.ok(md.includes(example), "the markdown twin keeps the workflow");
    assert.ok(md.includes("https://grillyour.ai/start/?ref=pr-review"));
    assert.equal((md.match(/\?ref=pr-review/g) ?? []).length, 1, "the nav is not copied into the twin");
    assert.ok(md.includes("https://grillyour.ai/data-flow/"));
    assert.ok(md.includes("https://grillyour.ai/privacy/"));
    assert.ok(md.includes("Do not use `@main`") || md.includes("Do not use @main"));
    const fence = md.match(/```[\s\S]*?```/)?.[0] ?? "";
    assert.match(fence, /pr-review@<sha>/);
    assert.doesNotMatch(fence, /@main/);
  });

  it("points at the page from the README without moving the ChatGPT-first line", () => {
    const lines = readFileSync(join(ROOT, "README.md"), "utf8").split("\n");
    assert.equal(lines[3], CHATGPT_LINE);
    assert.equal(lines.slice(0, 4).some((line) => line.includes("pr-review")), false);
    const pointers = lines.filter((line) => line.includes("https://grillyour.ai/pr-review/") || line.includes("pr-review/README.md"));
    assert.deepEqual(pointers, [POINTER]);
  });
});
