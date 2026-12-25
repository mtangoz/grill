// The reusable pull request review: auth, risk class, one comment, and a check that does not fail.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { commentPlan, loadConfig } from "./automergeCore.mjs";
import {
  HOSTED_ACCOUNT_KEY_SUPPORTED,
  NO_KEY_FILE,
  REVIEW_ENDPOINT,
  advisoryResult,
  blockedComment,
  classifyForAction,
  commentForReviewResponse,
  decideReview,
  judgeArgv,
  judgeChildEnv,
  limitComment,
  missingKeyComment,
  rejectedKeyComment,
  resolveAuth,
  reviewRequest,
} from "./grillActionCore.mjs";
import {
  GRILL_MARKER,
  GRILL_QUESTION,
  companyCheck,
  judgePlan,
  reviewOutcome,
} from "./grillPrCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const LONG_DASH = /[\u2013\u2014]/;
const SHA = "0123456789abcdef0123456789abcdef01234567";
const config = loadConfig(JSON.parse(read(".github/automerge.json")));

function file(path, additions = 1, deletions = 0, status = "modified") {
  return { path, previousPath: null, status, additions, deletions };
}

function review(overrides = {}) {
  const classified = overrides.classified ?? classifyForAction({
    draft: false,
    labels: [],
    files: [file("package.json")],
  }, config);
  return decideReview({
    draft: false,
    headRepo: "octo/example",
    repo: "octo/example",
    classified,
    comments: [],
    sha: SHA,
    botLogin: "github-actions[bot]",
    authMode: "openrouter",
    skipChangedLines: config.grillSkipChangedLines,
    ...overrides,
  });
}

const GRILL_KEY = `grill_${"a".repeat(43)}`;

describe("auth from a CI runner", () => {
  it("uses a Grill key by default, and an OpenRouter key only when that is empty", () => {
    assert.equal(HOSTED_ACCOUNT_KEY_SUPPORTED, true);
    const grill = resolveAuth({ GRILL_KEY });
    assert.equal(grill.mode, "grill-key");
    assert.equal(grill.key, GRILL_KEY);
    assert.equal(grill.ignoredOpenRouter, false);

    const alias = resolveAuth({ GRILL_ACCOUNT_KEY: GRILL_KEY });
    assert.equal(alias.mode, "grill-key");
    assert.equal(alias.key, GRILL_KEY);

    const both = resolveAuth({ GRILL_KEY, OPENROUTER_API_KEY: "router-key-for-test" });
    assert.equal(both.mode, "grill-key");
    assert.equal(both.key, GRILL_KEY);
    assert.equal(both.ignoredOpenRouter, true);

    const openrouter = resolveAuth({ OPENROUTER_API_KEY: "router-key-for-test" });
    assert.equal(openrouter.mode, "openrouter");
    assert.equal(openrouter.key, "router-key-for-test");
    assert.equal(openrouter.ignoredAccountKey, false);

    const routerAlias = resolveAuth({ GRILL_API_KEY: "router-key-for-test" });
    assert.equal(routerAlias.mode, "openrouter");
    assert.equal(routerAlias.key, "router-key-for-test");

    const badGrill = resolveAuth({ GRILL_KEY: "not-a-grill-key", OPENROUTER_API_KEY: "router-key-for-test" });
    assert.equal(badGrill.mode, "openrouter");
    assert.equal(badGrill.ignoredAccountKey, true);

    const grillAsRouter = resolveAuth({ OPENROUTER_API_KEY: GRILL_KEY });
    assert.equal(grillAsRouter.mode, "missing");

    assert.equal(resolveAuth({ OPENROUTER_API_KEY: "${OPENROUTER_API_KEY}" }).mode, "missing");
    assert.equal(resolveAuth({ GRILL_KEY: "has a space" }).mode, "missing");
    assert.equal(resolveAuth({}).mode, "missing");
  });

  it("builds a review call that keeps the key out of the URL and the body", () => {
    const call = reviewRequest({
      key: GRILL_KEY,
      subject: "Ship it.",
      question: GRILL_QUESTION,
      author: "openai",
    });
    assert.equal(call.url, REVIEW_ENDPOINT);
    assert.equal(call.url.includes(GRILL_KEY), false);
    assert.equal(call.init.headers.Authorization, `Bearer ${GRILL_KEY}`);
    const body = JSON.parse(call.init.body);
    assert.equal(body.subject, "Ship it.");
    assert.equal(body.author, "openai");
    assert.equal(call.init.body.includes(GRILL_KEY), false);
    assert.throws(() => reviewRequest({ key: "nope", subject: "x" }), /grill key is missing/);
    assert.throws(() => reviewRequest({ key: GRILL_KEY, endpoint: "https://evil.example/api/review" }), /not Grill/);
  });

  it("posts a local comment for a missing key, a rejected key, or a limit, and includes no secret", () => {
    const missing = missingKeyComment();
    assert.ok(missing.startsWith(GRILL_MARKER));
    assert.match(missing, /grill-key/);
    assert.match(missing, /openrouter-key/);
    assert.ok(missing.indexOf("grill-key") < missing.indexOf("openrouter-key"));
    assert.match(missing, /does not block a merge/);
    assert.doesNotMatch(missing, /grill-ci-sha/);
    assert.equal(missing.includes(GRILL_KEY), false);

    const rejected = rejectedKeyComment();
    assert.match(rejected, /not accepted/);
    assert.match(rejected, /Nothing was sent to the judge/);
    assert.doesNotMatch(rejected, /grill-ci-sha/);
    assert.equal(commentForReviewResponse({ status: 401, body: { error: GRILL_KEY } }).includes(GRILL_KEY), false);

    const limited = limitComment("This account is over its limit. Nothing was sent.");
    assert.match(limited, /over its limit/);
    assert.doesNotMatch(limited, /grill-ci-sha/);
    assert.equal(commentForReviewResponse({ status: 429, body: { error: "This account is over its limit. Nothing was sent." } }), limited);
    assert.equal(commentForReviewResponse({ status: 200, body: { verdict: "weak" } }), null);
    assert.match(commentForReviewResponse({ status: 500, body: {} }), /could not finish/);

    const secrets = blockedComment("secrets");
    assert.match(secrets, /nothing was sent to the judge/i);
    assert.doesNotMatch(secrets, /grill-ci-sha/);
    const failed = blockedComment("error");
    assert.match(failed, /could not finish/);
    assert.match(failed, /does not block a merge/);
    assert.doesNotMatch(failed, /grill-ci-sha/);
  });
});

describe("the same risk classes, without this repo's author allowlist", () => {
  it("classifies paths and size the way Grill CI does, for any author", () => {
    const readme = classifyForAction({
      draft: false,
      labels: [],
      files: [file("README.md", 10, 2)],
    }, config);
    assert.equal(readme.tier, "low");
    assert.equal(readme.failures.some((row) => row.rule === "author"), false);

    const outsider = classifyForAction({
      draft: false,
      author: "octocat",
      labels: [],
      files: [file("docs/guide.md")],
    }, config);
    assert.equal(outsider.tier, "low");

    assert.equal(classifyForAction({
      draft: false,
      labels: [],
      files: [file("package.json")],
    }, config).tier, "medium");
    assert.equal(classifyForAction({
      draft: false,
      labels: [],
      files: [file("api/hosted.js")],
    }, config).tier, "high");
    assert.equal(classifyForAction({
      draft: false,
      labels: [],
      files: [file("docs/author-guide.md")],
    }, config).tier, "high");
    assert.equal(classifyForAction({
      draft: false,
      labels: [],
      files: [file("src/auth/login.ts")],
    }, config).tier, "high");
    assert.equal(classifyForAction({
      draft: false,
      labels: ["needs-review"],
      files: [file("README.md")],
    }, config).tier, "medium");
    assert.equal(classifyForAction({
      draft: false,
      labels: [],
      files: [file("README.md", 301, 0)],
    }, config).tier, "medium");
    assert.equal(classifyForAction({
      draft: false,
      labels: [],
      files: [file("README.md", 801, 0)],
    }, config).tier, "high");
    const enormous = classifyForAction({
      draft: false,
      labels: [],
      files: [file("README.md", 4001, 0)],
    }, config);
    assert.equal(enormous.tier, "high");
    assert.equal(enormous.enormous, true);
  });
});

describe("what the runner is allowed to do", () => {
  it("skips drafts and forks, skips a low diff, and judges a medium diff", () => {
    const high = classifyForAction({
      draft: true,
      labels: [],
      files: [file("api/hosted.js")],
    }, config);
    const draft = review({ draft: true, classified: high });
    assert.equal(draft.action, "skip");
    assert.equal(draft.reason, "draft");
    assert.equal(draft.failJob, false);

    const fork = review({ headRepo: "someone/example", classified: high });
    assert.equal(fork.action, "skip");
    assert.equal(fork.reason, "fork");

    const low = review({
      classified: classifyForAction({ draft: false, labels: [], files: [file("README.md")] }, config),
    });
    assert.equal(low.action, "skip");
    assert.equal(low.reason, "low");

    const judged = review();
    assert.equal(judged.action, "judge");
    assert.equal(judged.failJob, false);
    assert.equal(judged.comment, null);
  });

  it("updates one existing comment, and does not call the judge when the key cannot be used", () => {
    const lowClass = classifyForAction({ draft: false, labels: [], files: [file("README.md")] }, config);
    const existing = `${GRILL_MARKER}\n\nold review`;
    const again = review({
      classified: lowClass,
      comments: [{ id: 7, body: existing, userLogin: "github-actions[bot]" }],
    });
    assert.equal(again.action, "comment");
    assert.match(again.comment, /low risk/);
    assert.match(again.comment, new RegExp(`grill-ci-sha: ${SHA}`));
    const plan = commentPlan(
      [
        { id: 7, body: existing, userLogin: "github-actions[bot]" },
        { id: 8, body: `${GRILL_MARKER}\n\ndupe`, userLogin: "github-actions[bot]" },
        { id: 9, body: "a person wrote this", userLogin: "octocat" },
      ],
      again.comment,
      "github-actions[bot]",
      GRILL_MARKER,
    );
    assert.equal(plan.create, null);
    assert.equal(plan.updateId, 7);
    assert.deepEqual(plan.deleteIds, [8]);

    const missing = review({ authMode: "missing" });
    assert.equal(missing.action, "comment");
    assert.equal(missing.reason, "unconfigured");
    assert.equal(missing.comment.includes("package.json"), false);

    const account = review({ authMode: "grill-key" });
    assert.equal(account.action, "judge");
    assert.equal(account.failJob, false);

    const huge = review({
      classified: classifyForAction({
        draft: false,
        labels: [],
        files: [file("README.md", 4001, 0)],
      }, config),
    });
    assert.equal(huge.action, "comment");
    assert.equal(huge.reason, "enormous");
    assert.match(huge.comment, /4001 changed lines/);
    assert.match(huge.comment, /grill-ci-sha/);
  });

  it("asks the Auto Router for one company exclusion, and never fails the check or adds a label", () => {
    const plan = judgePlan({
      author: "octocat",
      body: "Written-by-model: openai/gpt-5\n",
      config,
    });
    const argv = judgeArgv("/tmp/grill-subject.md", plan);
    assert.deepEqual(argv, [
      "--file",
      "/tmp/grill-subject.md",
      "--question",
      GRILL_QUESTION,
      "--json",
      "--author",
      "openai",
    ]);
    const partArgv = judgeArgv("/tmp/grill-subject.md", plan, "About this part?");
    assert.equal(partArgv[partArgv.indexOf("--question") + 1], "About this part?");
    assert.equal(argv.includes("--check"), false);
    assert.equal(plan.judgeModel, "openrouter/auto");

    const clash = judgePlan({
      author: "chatgpt-codex-connector[bot]",
      body: "",
      headRef: "claude/x",
      config,
    });
    assert.equal(clash.ok, false);
    assert.throws(() => judgeArgv("/tmp/grill-subject.md", clash), /judge plan is not ok/);

    const env = judgeChildEnv({
      PATH: "/bin",
      JUDGE_MODEL: "google/gemini-2.5-pro",
      JUDGE_CHECK: "1",
      JUDGE_FIXTURE: "/tmp/fixture.json",
      GRILL_JUDGE_COMMIT: "1",
      GRILL_API_KEY: "other-key",
      GRILL_KEY,
      GRILL_ACCOUNT_KEY: "account-key-for-test",
      GH_TOKEN: "token-for-test",
      OPENROUTER_API_KEY: "should-be-replaced",
    }, plan, "router-key-for-test");
    assert.equal(env.JUDGE_MODEL, "openrouter/auto");
    assert.equal(env.OPENROUTER_API_KEY, "router-key-for-test");
    assert.equal(env.GRILL_KEY_FILE, NO_KEY_FILE);
    assert.equal(env.JUDGE_TIMEOUT_MS, "480000");
    for (const name of ["JUDGE_CHECK", "JUDGE_FIXTURE", "GRILL_JUDGE_COMMIT", "GRILL_API_KEY", "GRILL_KEY", "GRILL_ACCOUNT_KEY", "GH_TOKEN"]) {
      assert.equal(name in env, false, name);
    }

    const same = companyCheck({
      servedModel: "openai/gpt-5",
      authorVendor: plan.authorVendor,
      excludedVendors: plan.excludedVendors,
    });
    const raw = reviewOutcome({ check: same, badge: "shaky" });
    assert.equal(raw.failJob, true);
    const advisory = advisoryResult(raw);
    assert.equal(advisory.failJob, false);
    assert.equal(advisory.kind, "not-decorrelated");
    assert.deepEqual(advisory.labels, { add: [], remove: [] });

    const ok = companyCheck({
      servedModel: "google/gemini-2.5-pro",
      authorVendor: plan.authorVendor,
      excludedVendors: plan.excludedVendors,
    });
    const solid = advisoryResult(reviewOutcome({ check: ok, badge: "solid", degradedNotes: [] }));
    assert.equal(solid.failJob, false);
    assert.equal(solid.kind, "result");
    assert.deepEqual(solid.labels, { add: [], remove: [] });
  });
});

describe("the action folder", () => {
  const readme = read("pr-review/README.md");
  const action = read("pr-review/action.yml");
  const runner = read("pr-review/review.mjs");
  const example = read("pr-review/example.yml").trimEnd();

  it("ships a 10 line example and describes Grill in one plain sentence", () => {
    assert.equal(example.split("\n").length, 10, example);
    assert.match(example, /uses: mtangoz\/grill\/pr-review@<sha>/);
    assert.doesNotMatch(example, /@main/);
    assert.match(readme, /Do not use `@main`/);
    assert.ok(readme.includes(example), "the README example matches example.yml");
    assert.match(readme, /an independent judge that isn't grading its own work/);
    assert.match(action, /an independent judge that isn't grading its own work/);
    assert.doesNotMatch(readme, LONG_DASH);
    assert.doesNotMatch(readme, /[$€£]\s?\d/);
    assert.doesNotMatch(readme, /\bPro\b/);
    assert.doesNotMatch(readme, /subscri/i);
    assert.doesNotMatch(readme, /\bplan\b/i);
  });

  it("wraps the existing review, posts one comment, and does not fail the check", () => {
    assert.match(action, /using: composite/);
    assert.match(action, /grill-key/);
    assert.match(action, /openrouter-key/);
    assert.ok(action.indexOf("grill-key") < action.indexOf("openrouter-key"));
    assert.match(action, /github\.action_path \}\}\/review\.mjs/);
    assert.match(action, /chunked-diff/);
    assert.match(action, /GRILL_CHUNKED_DIFF: \$\{\{ inputs\.chunked-diff \}\}/);
    assert.match(action, /chunked-diff:[\s\S]*default: "1"/);
    assert.match(action, /Set to 0 for one read/);
    assert.match(readme, /Set `chunked-diff` to `0` for a single read/);
    assert.match(readme, /Defaults to `1`/);
    assert.doesNotMatch(readme, /Set `chunked-diff` to `1`/);
    assert.doesNotMatch(readme, /Empty means one read/);
    assert.doesNotMatch(readme, /Leave `chunked-diff` empty/);
    assert.match(action, /exit 0/);
    assert.doesNotMatch(action, /pull_request_target/);
    assert.doesNotMatch(action, /actions\/checkout/);
    assert.doesNotMatch(action, /JUDGE_MODEL|GRILL_JUDGE_COMMIT|gemini-|gpt-|claude-/);

    assert.match(runner, /application\/vnd\.github\.diff/);
    assert.match(runner, /planReviewWriteUps/);
    assert.equal(runner.match(/planned\.question/g)?.length, 4);
    assert.match(runner, /judgePlan/);
    assert.match(runner, /combineChunkReview/);
    assert.match(runner, /chunkedDiffEnabled\(process\.env, \{ defaultOn: true \}\)/);
    assert.doesNotMatch(runner, /defaultOn: false/);
    assert.match(runner, /advisoryResult\(reviewOutcome/);
    assert.match(runner, /formatGrillComment/);
    assert.match(runner, /decideReview/);
    assert.match(runner, /classifyForAction/);
    assert.match(runner, /scripts\/judge\.mjs/);
    assert.match(runner, /reviewRequest/);
    assert.match(runner, /\bfetch\(/);
    assert.match(runner, /writeUp\.secrets/);
    assert.match(runner, /Nothing was sent/);
    assert.match(runner, /process\.exit\(0\)/);
    assert.doesNotMatch(runner, /process\.exit\(1\)/);
    assert.doesNotMatch(runner, /--add-label|--check|pull_request_target|ensureLabel/);
    assert.doesNotMatch(runner, /node:https?|usageStats|checkCore|check-sign-in/);
    assert.doesNotMatch(runner, /gemini-|gpt-|claude-|grillyour\.ai/);
    assert.equal(read("scripts/grillActionCore.mjs").includes(REVIEW_ENDPOINT), true);
    assert.doesNotMatch(read("scripts/grillActionCore.mjs"), /\bfetch\(|node:https?/);

    for (const name of readdirSync(join(ROOT, ".github/workflows"))) {
      assert.equal(read(join(".github/workflows", name)).includes("pr-review"), false, name);
    }
  });

  it("has no long dash in the action text", () => {
    for (const path of [
      "pr-review/README.md",
      "pr-review/action.yml",
      "pr-review/example.yml",
      "pr-review/review.mjs",
      "scripts/grillActionCore.mjs",
      "scripts/grillAction.test.mjs",
      "scripts/accountKeyCore.mjs",
    ]) {
      assert.doesNotMatch(read(path), LONG_DASH, path);
    }
  });
});
