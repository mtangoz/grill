#!/usr/bin/env node
// Advisory pull request review for any repository. Wraps Grill CI: the risk class,
// the write-up, the judge plan, and the sticky comment come from the existing modules.
// This file talks to the GitHub API. A Grill key calls POST /api/review.
// An OpenRouter key, only when no Grill key is set, runs scripts/judge.mjs.
// It does not check out the pull request branch, does not run that branch's code,
// does not add labels, and does not fail the check.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { commentPlan, loadConfig } from "../scripts/automergeCore.mjs";
import {
  advisoryResult,
  blockedComment,
  classifyForAction,
  commentForReviewResponse,
  decideReview,
  judgeArgv,
  judgeChildEnv,
  resolveAuth,
  reviewRequest,
  tierReasons,
} from "../scripts/grillActionCore.mjs";
import {
  GRILL_MARKER,
  DIFF_CHUNK_CAP,
  chunkedDiffEnabled,
  combineChunkReview,
  formatGrillComment,
  judgePlan,
  mapPool,
  planReviewWriteUps,
  reviewOutcome,
} from "../scripts/grillPrCore.mjs";
import { stripSecrets } from "../scripts/judgeCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const JUDGE = join(ROOT, "scripts/judge.mjs");

function logError(err) {
  const text = stripSecrets(err instanceof Error ? err.message : String(err)).text;
  console.error(text.slice(0, 4000));
}

function ghRaw(args, { input, allow, maxBuffer = 10 * 1024 * 1024 } = {}) {
  try {
    const stdout = execFileSync("gh", args, {
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer,
    });
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    const stderr = `${err.stderr || ""}`;
    const stdout = `${err.stdout || ""}`;
    const text = `${stderr}\n${stdout}\n${err.message || ""}`;
    if (allow && allow(text)) return { ok: true, stdout, stderr: text };
    const error = new Error((stderr || stdout || `gh ${args.join(" ")} failed`).trim());
    error.stderr = text;
    throw error;
  }
}

function ghJson(args) {
  const { stdout } = ghRaw(args);
  const trimmed = stdout.trim();
  return trimmed ? JSON.parse(trimmed) : null;
}

function listPaged(path, jq) {
  const rows = [];
  for (let page = 1; page <= 40; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = ghJson(["api", "--method", "GET", `${path}${sep}per_page=100&page=${page}`, "--jq", jq]);
    if (!Array.isArray(batch)) throw new Error(`expected a list from ${path}`);
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
  throw new Error(`too many pages from ${path}`);
}

function pullDiff(repo, prNumber, maxChars) {
  try {
    const { stdout } = ghRaw(
      ["api", "--method", "GET", "-H", "Accept: application/vnd.github.diff", `repos/${repo}/pulls/${prNumber}`],
      { maxBuffer: maxChars + 1024 * 1024 },
    );
    return { diff: stdout, tooLarge: stdout.length > maxChars };
  } catch (err) {
    const text = `${err.stderr || ""} ${err.code || ""}`;
    if (/406|too large|exceeded|maxBuffer|ENOBUFS/i.test(text)) return { diff: "", tooLarge: true };
    throw err;
  }
}

function actorLogin() {
  try {
    const { stdout } = ghRaw(["api", "user", "--jq", ".login"]);
    const login = stdout.trim();
    if (login) return login;
  } catch (err) {
    logError(err);
  }
  return "github-actions[bot]";
}

function upsert(repo, prNumber, comments, body, botLogin) {
  const plan = commentPlan(comments, body, botLogin, GRILL_MARKER);
  if (plan.create) {
    ghRaw(["api", "--method", "POST", `repos/${repo}/issues/${prNumber}/comments`, "--input", "-"], {
      input: JSON.stringify({ body: plan.create }),
    });
  } else if (plan.updateId) {
    ghRaw(["api", "--method", "PATCH", `repos/${repo}/issues/comments/${plan.updateId}`, "--input", "-"], {
      input: JSON.stringify({ body }),
    });
  }
  for (const id of plan.deleteIds) {
    ghRaw(["api", "--method", "DELETE", `repos/${repo}/issues/comments/${id}`], {
      allow: (text) => /404/.test(text),
    });
  }
}

function headMoved(repo, prNumber, sha) {
  const { stdout } = ghRaw(["api", "--method", "GET", `repos/${repo}/pulls/${prNumber}`, "--jq", ".head.sha"]);
  return stdout.trim().toLowerCase() !== sha;
}

function runJudge(subjectPath, plan, key, question) {
  const args = [JUDGE, ...judgeArgv(subjectPath, plan, question)];
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: judgeChildEnv(process.env, plan, key),
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 13 * 60 * 1000,
  });
}

function runJudgeAsync(subjectPath, plan, key, question) {
  const cap = 8 * 1024 * 1024;
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(process.execPath, [JUDGE, ...judgeArgv(subjectPath, plan, question)], {
      cwd: ROOT,
      env: judgeChildEnv(process.env, plan, key),
      timeout: 13 * 60 * 1000,
    });
    let stdout = "";
    let stderr = "";
    let overflow = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (overflow) return;
      stdout += chunk;
      if (stdout.length > cap) overflow = true;
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < cap) stderr += chunk;
    });
    child.on("error", (error) => done({ status: null, stdout, stderr, error }));
    child.on("close", (status, signal) => {
      if (overflow) {
        done({ status: null, stdout: "", stderr, error: new Error("judge output exceeded the capture limit") });
        return;
      }
      done({
        status,
        stdout,
        stderr,
        error: signal ? new Error(`judge stopped (${signal})`) : undefined,
      });
    });
  });
}

function parseJudge(stdout) {
  const text = typeof stdout === "string" ? stdout : "";
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("judge returned no JSON object");
  return JSON.parse(text.slice(start, end + 1));
}

function post(repo, prNumber, comments, body, botLogin) {
  try {
    upsert(repo, prNumber, comments, body, botLogin);
  } catch (err) {
    logError(err);
  }
}

async function runHosted(subject, plan, key, question) {
  const started = Date.now();
  const req = reviewRequest({
    key,
    subject,
    question,
    author: plan.authorArgs[1],
  });
  let res;
  try {
    res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(280_000) });
  } catch (err) {
    logError(err);
    return { comment: blockedComment("error"), ms: Date.now() - started };
  }
  let raw = "";
  try {
    raw = await res.text();
  } catch (err) {
    logError(err);
    return { comment: blockedComment("error"), ms: Date.now() - started };
  }
  if (Buffer.byteLength(raw) > 1_000_000) return { comment: blockedComment("error"), ms: Date.now() - started };
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  const ms = Date.now() - started;
  const comment = commentForReviewResponse({ status: res.status, body });
  if (comment) return { comment, ms };
  return { judged: body, ms: Number(body.ms) || ms };
}

async function main() {
  const repo = process.env.REPO ?? "";
  const prNumber = process.env.PR_NUMBER ?? "";
  const sha = (process.env.HEAD_SHA ?? "").toLowerCase();
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo) || !/^\d+$/.test(prNumber)) {
    console.log("Not a pull request. Nothing to do.");
    return;
  }
  if (!/^[0-9a-f]{7,64}$/.test(sha)) {
    console.log("Head SHA is missing or unexpected. Nothing was posted.");
    return;
  }
  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    console.log("GH_TOKEN is missing. Nothing was posted.");
    return;
  }

  const headFromEvent = process.env.HEAD_REPO ?? "";
  if (headFromEvent && headFromEvent !== repo) {
    console.log("Fork. Grill review skipped.");
    return;
  }

  const config = loadConfig(JSON.parse(readFileSync(join(ROOT, ".github/automerge.json"), "utf8")));
  const pr = ghJson([
    "api",
    "--method",
    "GET",
    `repos/${repo}/pulls/${prNumber}`,
    "--jq",
    "{draft, title, body, headRef: .head.ref, headRepo: .head.repo.full_name, author: .user.login, labels: [.labels[].name]}",
  ]);
  if (!pr || typeof pr !== "object") {
    console.log("Pull request could not be read. Nothing was posted.");
    return;
  }
  if (pr.draft !== false) {
    console.log("Draft. Grill review skipped.");
    return;
  }
  if (pr.headRepo !== repo) {
    console.log("Fork. Grill review skipped.");
    return;
  }

  const auth = resolveAuth(process.env);
  const botLogin = actorLogin();
  const comments = listPaged(
    `repos/${repo}/issues/${prNumber}/comments`,
    "[.[] | {id, body, userLogin: .user.login}]",
  );
  const files = listPaged(
    `repos/${repo}/pulls/${prNumber}/files`,
    "[.[] | {filename, status, additions, deletions, previous_filename}]",
  );
  const classified = classifyForAction(
    {
      draft: pr.draft === true,
      labels: pr.labels ?? [],
      files: files.map((file) => ({
        path: file.filename,
        previousPath: file.previous_filename ?? null,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
      })),
    },
    config,
  );
  console.log(`${classified.tier} risk, ${classified.changedLines} lines, ${classified.files} files`);

  const decision = decideReview({
    draft: pr.draft,
    headRepo: pr.headRepo,
    repo,
    classified,
    comments,
    sha,
    botLogin,
    authMode: auth.mode,
    skipChangedLines: config.grillSkipChangedLines,
  });
  if (decision.action === "skip") {
    console.log(`Grill review skipped (${decision.reason}).`);
    return;
  }
  if (decision.reason !== "low" && headMoved(repo, prNumber, sha)) {
    console.log("Head moved before the judge. Leaving this push to the newer run.");
    return;
  }
  if (decision.action === "comment") {
    post(repo, prNumber, comments, decision.comment, botLogin);
    console.log(`Posted ${decision.reason}.`);
    return;
  }

  if (auth.ignoredAccountKey) {
    console.log("A Grill key was set and was not a Grill key, so it was not used. Using the OpenRouter key.");
  }
  if (auth.ignoredOpenRouter) {
    console.log("An OpenRouter key was also set. The Grill key is used.");
  }
  const plan = judgePlan({ author: pr.author ?? "", body: pr.body ?? "", headRef: pr.headRef ?? "", config });
  const reasons = tierReasons(classified);
  if (!plan.ok) {
    post(repo, prNumber, comments, formatGrillComment({
      kind: "not-decorrelated",
      sha,
      tier: classified.tier,
      reasons,
      companyLine: `Author model vendor: ${plan.authorVendor}, judge: unknown (NOT decorrelated)`,
    }), botLogin);
    console.log(plan.reason || "no single company can be excluded");
    return;
  }
  console.log(`Author model vendor: ${plan.authorVendor}. Judge: ${plan.judgeModel}. Excluded: ${plan.excludedVendors.join(", ") || "none"}.`);

  const fetched = pullDiff(repo, prNumber, config.grillSkipDiffChars);
  if (fetched.tooLarge) {
    if (headMoved(repo, prNumber, sha)) {
      console.log("Head moved before the judge. Leaving this push to the newer run.");
      return;
    }
    post(repo, prNumber, comments, formatGrillComment({
      kind: "enormous",
      sha,
      tier: classified.tier,
      diffTooLarge: true,
      reasons,
    }), botLogin);
    console.log("Diff is too large to send. Skipped.");
    return;
  }

  const planned = planReviewWriteUps({
    title: pr.title ?? "",
    body: pr.body ?? "",
    tier: classified.tier,
    reasons,
    files: files.map((file) => ({
      path: file.filename,
      previousPath: file.previous_filename ?? null,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
    })),
    diff: fetched.diff,
    diffCharBudget: config.diffCharBudget,
    chunked: chunkedDiffEnabled(process.env, { defaultOn: true }),
  });
  if (planned.writeUps.some((writeUp) => writeUp.secrets.length > 0)) {
    console.error(`Secret-shaped strings remained: ${planned.secrets.length}. Nothing was sent.`);
    post(repo, prNumber, comments, blockedComment("secrets"), botLogin);
    return;
  }

  let judgedList = [];
  let judgeMs = Number.NaN;
  if (auth.mode === "grill-key") {
    if (planned.texts.length === 1) {
      const hosted = await runHosted(planned.texts[0], plan, auth.key, planned.question);
      judgeMs = hosted.ms;
      if (hosted.comment) {
        post(repo, prNumber, comments, hosted.comment, botLogin);
        console.log("Posted.");
        return;
      }
      judgedList = [hosted.judged];
    } else {
      console.log(`Reviewing the diff in ${planned.texts.length} parts.`);
      const started = Date.now();
      const hosted = await mapPool(planned.texts, DIFF_CHUNK_CAP, (text) => runHosted(text, plan, auth.key, planned.question));
      judgeMs = Date.now() - started;
      const failed = hosted.find((result) => result.comment);
      if (failed) {
        post(repo, prNumber, comments, failed.comment, botLogin);
        console.log("Posted.");
        return;
      }
      judgedList = hosted.map((result) => result.judged);
    }
  } else {
    const dir = mkdtempSync(join(tmpdir(), "grill-action-"));
    try {
      const paths = planned.texts.map((text, index) => {
        const subjectPath = join(dir, planned.texts.length === 1 ? "subject.md" : `subject-${index}.md`);
        writeFileSync(subjectPath, text, { mode: 0o600 });
        return subjectPath;
      });
      const judgeStarted = Date.now();
      const children = paths.length === 1
        ? [runJudge(paths[0], plan, auth.key, planned.question)]
        : await mapPool(paths, DIFF_CHUNK_CAP, (subjectPath) => runJudgeAsync(subjectPath, plan, auth.key, planned.question));
      judgeMs = Date.now() - judgeStarted;
      for (const child of children) {
        if (!child || child.status !== 0 || child.error) {
          const detail = stripSecrets(`${child?.stderr || ""}\n${child?.stdout || ""}\n${child?.error?.message || ""}`).text;
          console.error(detail.slice(0, 4000));
          post(repo, prNumber, comments, blockedComment("error"), botLogin);
          return;
        }
        try {
          judgedList.push(parseJudge(child.stdout));
        } catch (err) {
          logError(err);
          post(repo, prNumber, comments, blockedComment("error"), botLogin);
          return;
        }
      }
    } catch (err) {
      logError(err);
      post(repo, prNumber, comments, blockedComment("error"), botLogin);
      return;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (headMoved(repo, prNumber, sha)) {
    console.log("Head moved while the judge ran. Dropping this result.");
    return;
  }

  const combined = combineChunkReview(judgedList, {
    authorVendor: plan.authorVendor,
    excludedVendors: plan.excludedVendors,
  });
  const outcome = advisoryResult(reviewOutcome({
    check: combined.check,
    badge: combined.badge,
    degradedNotes: combined.notes,
    needsReviewLabel: config.needsReviewLabel,
    grillSolidLabel: config.grillSolidLabel,
  }));
  const shared = {
    sha,
    tier: classified.tier,
    reasons,
    servedModel: combined.servedModel,
    costUsd: combined.costUsd,
    ms: judgeMs,
    companyLine: combined.companyLine,
    verdictReason: combined.verdictReason,
    challenges: combined.challenges,
    badge: combined.badge,
    partCount: planned.partCount,
    unreviewedFiles: planned.unreviewedFiles,
  };
  if (outcome.kind === "not-decorrelated") {
    post(repo, prNumber, comments, formatGrillComment({ ...shared, kind: "not-decorrelated" }), botLogin);
    console.log(`${combined.companyLine} Advisory only.`);
    return;
  }
  if (outcome.kind === "degraded") {
    post(repo, prNumber, comments, formatGrillComment({ ...shared, kind: "degraded", degraded: combined.notes }), botLogin);
    console.log("Degraded judge run. No label change.");
    return;
  }
  post(repo, prNumber, comments, formatGrillComment({ ...shared, kind: "result" }), botLogin);
  console.log(`${combined.companyLine} Verdict ${combined.badge}. Model ${combined.servedModel || "unavailable"}. Cost ${combined.costUsd ?? "unknown"}.`);
}

const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invoked === import.meta.url) {
  main()
    .catch((err) => logError(err))
    .then(() => process.exit(0));
}
