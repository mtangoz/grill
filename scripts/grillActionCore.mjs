// Policy for the reusable pull request review. Pure: no network, no git, no token.
// The runner in pr-review/review.mjs fetches the pull request and posts one comment.
// The write-up, the risk classes, the judge plan, and the comment body come from
// the existing Grill CI modules. This file only decides whether to skip, comment, or judge.

import { accountKeyShape } from "./accountKeyCore.mjs";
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
  "GRILL_KEY",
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

/** A Grill account key can call POST /api/review. It is not an MCP sign-in token. */
export const HOSTED_ACCOUNT_KEY_SUPPORTED = true;

/** The machine route. The key goes in the Authorization header, never in this URL. */
export const REVIEW_ENDPOINT = "https://grillyour.ai/api/review";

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
 * A Grill account key is the default. An OpenRouter key is the fallback when no Grill key is set.
 * A Grill key is never sent to OpenRouter, and an OpenRouter key is never sent as a Grill key.
 */
export function resolveAuth(env = {}) {
  const grill = usable(env.GRILL_KEY) || usable(env.GRILL_ACCOUNT_KEY);
  const openrouterRaw = usable(env.OPENROUTER_API_KEY) || usable(env.GRILL_API_KEY);
  const openrouter = accountKeyShape(openrouterRaw) ? "" : openrouterRaw;
  if (accountKeyShape(grill)) {
    return { mode: "grill-key", key: grill, ignoredOpenRouter: Boolean(openrouter), ignoredAccountKey: false };
  }
  if (openrouter) return { mode: "openrouter", key: openrouter, ignoredOpenRouter: false, ignoredAccountKey: Boolean(grill) };
  return { mode: "missing", ignoredOpenRouter: false, ignoredAccountKey: false };
}

/** The POST the action sends. The key is only in the Authorization header. */
export function reviewRequest({ key, subject, question, author, endpoint = REVIEW_ENDPOINT } = {}) {
  if (!accountKeyShape(key)) throw new Error("grill key is missing");
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://grillyour.ai/")) throw new Error("review endpoint is not Grill");
  return {
    url: endpoint,
    init: {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        subject: typeof subject === "string" ? subject : "",
        question: typeof question === "string" ? question : "",
        author: typeof author === "string" ? author : "",
      }),
    },
  };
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

/** Arguments for scripts/judge.mjs. One author exclusion, the planned question, JSON out. No --check. */
export function judgeArgv(subjectPath, plan, question = GRILL_QUESTION) {
  if (!plan?.ok) throw new Error("judge plan is not ok");
  if (plan.judgeModel !== GRILL_CI_JUDGE_MODEL) throw new Error("judge model must stay openrouter/auto");
  if (!Array.isArray(plan.authorArgs) || plan.authorArgs.length !== 2 || plan.authorArgs[0] !== "--author") {
    throw new Error("author args are not the one exclusion");
  }
  if (plan.authorArgs.some((arg) => arg === "--check" || arg === "--model")) throw new Error("judge args must not pin a model or send a second call");
  if (typeof subjectPath !== "string" || !subjectPath) throw new Error("subject path is missing");
  return ["--file", subjectPath, "--question", question, "--json", ...plan.authorArgs];
}

function localComment(lines) {
  return stripSecrets(lines.join("\n\n")).text;
}

/** No key. No head SHA, so a later push reviews the pull request once a key is present. */
export function missingKeyComment() {
  return localComment([
    GRILL_MARKER,
    "**Grill review is not configured.**",
    "No Grill key was passed in `grill-key`, so the judge did not run. Add that secret and the next push will review this pull request. An OpenRouter key in `openrouter-key` also works, when `grill-key` is empty. This check stays green and does not block a merge.",
  ]);
}

/** The Grill key was not accepted. No head SHA, so a later push tries again. */
export function rejectedKeyComment() {
  return localComment([
    GRILL_MARKER,
    "**Grill review did not accept the key.**",
    "The Grill key was not accepted, so the judge did not run. Check the key on the account page. Nothing was sent to the judge. This check stays green and does not block a merge.",
  ]);
}

/** The account is over a limit. The message is the server's sentence, already plain. */
export function limitComment(message) {
  const text = stripSecrets(typeof message === "string" ? message : "").text.replace(/\s+/g, " ").trim();
  const line = text && text.length < 300 ? text : "This account is over its limit. Nothing was sent.";
  return localComment([
    GRILL_MARKER,
    "**Grill review did not run.**",
    `${line} This check stays green and does not block a merge.`,
  ]);
}

/** Null when the body is a verdict. Otherwise the comment to post, with no key in it. */
export function commentForReviewResponse({ status = 0, body = null } = {}) {
  if (status === 200 && body && typeof body.verdict === "string" && body.verdict) return null;
  if (status === 401) return rejectedKeyComment();
  if (status === 429 || status === 402) return limitComment(body?.error);
  return blockedComment("error");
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
  if (authMode !== "openrouter" && authMode !== "grill-key") return comment(missingKeyComment(), "unconfigured");
  return { action: "judge", reason: "review", failJob: false, comment: null, tier: classified.tier, reasons };
}
