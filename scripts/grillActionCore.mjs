// Policy for the reusable pull request review. Pure: no network, no git, no token.
// The runner in pr-review/review.mjs fetches the pull request and posts one comment.
// The write-up, the risk classes, the judge plan, and the comment body come from
// the existing Grill CI modules. This file only decides whether to skip, comment, or judge.

import { classify } from "./automergeCore.mjs";
import {
  GRILL_CI_JUDGE_MODEL,
  GRILL_MARKER,
  GRILL_QUESTION,
  alreadyGrilled,
  formatGrillComment,
} from "./grillPrCore.mjs";
import { stripSecrets } from "./judgeCore.mjs";

/** Child environment keys the judge must not inherit. A pin, a fixture, a commit-rule opt-in, or a second key would change the review or send it somewhere else. */
export const JUDGE_ENV_REMOVED = Object.freeze([
  "JUDGE_FIXTURE",
  "JUDGE_OPENROUTER_URL",
  "JUDGE_DECISIONS_URL",
  "JUDGE_CHECK",
  "JUDGE_MODEL",
  "GRILL_API_KEY",
  "GRILL_ACCOUNT_KEY",
  "GRILL_CI_OPENROUTER_KEY",
  "GRILL_JUDGE_COMMIT",
  "GRILL_JUDGE_PRIOR_CHALLENGES",
  "GRILL_USAGE_STATS",
  "GRILL_CHECK",
  "GH_TOKEN",
  "GITHUB_TOKEN",
]);

/** A path that is not a key file, so the judge cannot fall through to a key on the runner. */
export const NO_KEY_FILE = "/grill-action-does-not-read-a-key-file";

/**
 * Hosted grillyour.ai does not accept a stored account key.
 * POST /mcp returns 401 unless the bearer token is a short-lived Clerk OAuth token.
 * POST /judge with no browser session redirects to sign-in.
 * There is no machine route that runs a grill and counts it on an account.
 * The account page holds the model-router key on the server and does not show it.
 */
export const HOSTED_ACCOUNT_KEY_SUPPORTED = false;

function usable(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value || value.startsWith("${") || /\s/.test(value)) return "";
  return value;
}

function comment(body, reason) {
  return { action: "comment", reason, failJob: false, comment: body };
}

function skip(reason) {
  return { action: "skip", reason, failJob: false, comment: null };
}

/**
 * Which credential can run the judge from CI.
 * An OpenRouter key is the only mode that works. A Grill account key is recognized
 * so it is not sent anywhere, and it is not treated as an OpenRouter key.
 */
export function resolveAuth(env = {}) {
  const openrouter = usable(env.OPENROUTER_API_KEY) || usable(env.GRILL_API_KEY);
  const account = usable(env.GRILL_ACCOUNT_KEY);
  if (openrouter) return { mode: "openrouter", key: openrouter, ignoredAccountKey: Boolean(account) };
  if (account) return { mode: "account-key-unsupported", ignoredAccountKey: false };
  return { mode: "missing", ignoredAccountKey: false };
}

/** Drafts and forks are not reviewed. The caller chooses which base branches trigger the workflow. */
export function reviewGate({ draft, headRepo, repo } = {}) {
  if (draft !== false) return { proceed: false, reason: "draft" };
  if (!repo || headRepo !== repo) return { proceed: false, reason: "fork" };
  return { proceed: true, reason: "same-repo" };
}

/**
 * Risk class for another repository. The author allowlist in automerge.json is this
 * repo's auto-merge login list, so it is not applied here. Paths, size, labels, and
 * draft state still use that file's rules. The real author is only used later, to
 * exclude their model company.
 */
export function classifyForAction(pr, config) {
  const standIn = config.authors[0];
  return classify(
    {
      draft: pr?.draft === true,
      author: standIn,
      labels: Array.isArray(pr?.labels) ? pr.labels : [],
      files: Array.isArray(pr?.files) ? pr.files : [],
    },
    config,
  );
}

export function tierReasons(classified) {
  if (!classified) return [];
  return classified.tier === "high" ? classified.highReasons ?? [] : classified.failures ?? [];
}

/** The judge process. The model is the Auto Router from the plan. No quality check, no commit-rule opt-in, no usage ping. */
export function judgeChildEnv(baseEnv, plan, key) {
  if (!plan?.ok) throw new Error("judge plan is not ok");
  if (plan.judgeModel !== GRILL_CI_JUDGE_MODEL) throw new Error("judge model must stay openrouter/auto");
  if (!usable(key)) throw new Error("openrouter key is missing");
  const env = { ...baseEnv };
  for (const name of JUDGE_ENV_REMOVED) delete env[name];
  env.JUDGE_MODEL = plan.judgeModel;
  env.OPENROUTER_API_KEY = key;
  env.GRILL_KEY_FILE = NO_KEY_FILE;
  env.JUDGE_TIMEOUT_MS = "480000";
  return env;
}

/** Arguments for scripts/judge.mjs. One author exclusion, the shared question, JSON out. No --check. */
export function judgeArgv(subjectPath, plan) {
  if (!plan?.ok) throw new Error("judge plan is not ok");
  if (plan.judgeModel !== GRILL_CI_JUDGE_MODEL) throw new Error("judge model must stay openrouter/auto");
  if (!Array.isArray(plan.authorArgs) || plan.authorArgs.length !== 2 || plan.authorArgs[0] !== "--author") {
    throw new Error("author args are not the one exclusion");
  }
  if (plan.authorArgs.some((arg) => arg === "--check" || arg === "--model")) throw new Error("judge args must not pin a model or send a second call");
  if (typeof subjectPath !== "string" || !subjectPath) throw new Error("subject path is missing");
  return ["--file", subjectPath, "--question", GRILL_QUESTION, "--json", ...plan.authorArgs];
}

function localComment(lines) {
  return stripSecrets(lines.join("\n\n")).text;
}

/** No key. No head SHA, so a later push reviews the pull request once a key is present. */
export function missingKeyComment() {
  return localComment([
    GRILL_MARKER,
    "**Grill review is not configured.**",
    "No OpenRouter API key was passed in `openrouter-key`, so the judge did not run. Add that input and the next push will review this pull request. This check stays green and does not block a merge.",
  ]);
}

/** An account key was set and no OpenRouter key was. Nothing from the pull request is sent. */
export function accountKeyUnsupportedComment() {
  return localComment([
    GRILL_MARKER,
    "**Grill review cannot use an account key from CI.**",
    "The hosted API does not accept a stored account key. It only accepts a short-lived sign-in token, and there is no machine endpoint that counts a review on an account. Pass `openrouter-key` with your own OpenRouter API key. Nothing from this pull request was sent. This check stays green and does not block a merge.",
  ]);
}

/** The judge failed, or a secret-shaped string survived redaction. No head SHA, so a later run tries again. */
export function blockedComment(kind) {
  if (kind === "secrets") {
    return localComment([
      GRILL_MARKER,
      "**Grill review did not send this pull request.**",
      "The text still contained a secret-shaped string after redaction, so nothing was sent to the judge. This check stays green and does not block a merge.",
    ]);
  }
  return localComment([
    GRILL_MARKER,
    "**Grill review could not finish.**",
    "The judge run failed, so this is not a review. Nothing was labeled. The log has the error. A later push runs it again. This check stays green and does not block a merge.",
  ]);
}

/**
 * Labels are never applied, and the check never fails. The verdict comment is still
 * the Grill CI comment. Sentences in that comment about labels describe Grill's own repository.
 */
export function advisoryResult(outcome) {
  return {
    failJob: false,
    kind: outcome?.kind || "degraded",
    labels: { add: [], remove: [] },
  };
}

/**
 * What the runner should do for this push. `failJob` is always false.
 * `authMode` is the `mode` from resolveAuth, never the key.
 */
export function decideReview({
  draft,
  headRepo,
  repo,
  classified,
  comments,
  sha,
  botLogin = "github-actions[bot]",
  authMode = "missing",
  skipChangedLines,
} = {}) {
  const gate = reviewGate({ draft, headRepo, repo });
  if (!gate.proceed) return skip(gate.reason);
  if (!classified) return skip("unclassified");

  const reasons = tierReasons(classified);
  if (classified.tier === "low") {
    const existing = (comments ?? []).some(
      (row) => row?.userLogin === botLogin && typeof row.body === "string" && row.body.includes(GRILL_MARKER),
    );
    if (!existing) return skip("low");
    return comment(formatGrillComment({ kind: "low", sha }), "low");
  }
  if (alreadyGrilled(comments, sha, botLogin)) return skip("already");
  if (classified.enormous) {
    return comment(
      formatGrillComment({
        kind: "enormous",
        sha,
        tier: classified.tier,
        changedLines: classified.changedLines,
        limit: skipChangedLines,
        reasons,
      }),
      "enormous",
    );
  }
  if (authMode === "account-key-unsupported") return comment(accountKeyUnsupportedComment(), "account-key-unsupported");
  if (authMode !== "openrouter") return comment(missingKeyComment(), "unconfigured");
  return { action: "judge", reason: "review", failJob: false, comment: null, tier: classified.tier, reasons };
}
