#!/usr/bin/env node
// Grills a medium or high risk pull request with the judge on the base commit.
// The workflow checks out that base commit and runs this file from there.
// Title, body, files, and diff come from the API. The pull request branch is
// not checked out and its code is not run.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { classify, commentPlan, loadConfig } from "./automergeCore.mjs";
import {
  GRILL_MARKER,
  alreadyGrilled,
  DIFF_CHUNK_CAP,
  chunkedDiffEnabled,
  combineChunkReview,
  formatGrillComment,
  labelsAfterCoverage,
  judgePlan,
  mapPool,
  planReviewWriteUps,
  reviewOutcome,
} from "./grillPrCore.mjs";
import { stripSecrets } from "./judgeCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BOT_LOGIN = "github-actions[bot]";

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
    error.code = err.code;
    throw error;
  }
}

function ghJson(args) {
  const { stdout } = ghRaw(args);
  const trimmed = stdout.trim();
  return trimmed ? JSON.parse(trimmed) : null;
}

function requiredEnv(name, pattern) {
  const value = process.env[name] ?? "";
  if (!pattern.test(value)) throw new Error(`${name} is missing or unexpected`);
  return value;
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

function upsert(repo, prNumber, comments, body) {
  const plan = commentPlan(comments, body, BOT_LOGIN, GRILL_MARKER);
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

function hasLabel(labels, name) {
  return (labels ?? []).some((label) => String(label).toLowerCase() === name.toLowerCase());
}

function ensureLabel(repo, name, color, description) {
  ghRaw(
    ["label", "create", name, "--repo", repo, "--color", color, "--description", description],
    { allow: (text) => /already exists|422/i.test(text) },
  );
}

function applyLabels(repo, prNumber, labels, plan) {
  const colors = {
    "needs-review": ["D93F0B", "Grill CI found this pull request shaky, or a person asked for a review"],
    "grill-solid": ["1D76DB", "Grill CI found this pull request solid"],
  };
  for (const name of plan.add) {
    if (hasLabel(labels, name)) continue;
    const [color, description] = colors[name] ?? ["5319E7", "Set by Grill CI"];
    ensureLabel(repo, name, color, description);
    ghRaw(["pr", "edit", prNumber, "--repo", repo, "--add-label", name]);
  }
  for (const name of plan.remove) {
    if (!hasLabel(labels, name)) continue;
    ghRaw(["pr", "edit", prNumber, "--repo", repo, "--remove-label", name], {
      allow: (text) => /not found|404/i.test(text),
    });
  }
}

function headMoved(repo, prNumber, sha) {
  // `--jq` prints a string bare, without JSON quotes, so this is text, not JSON.
  const { stdout } = ghRaw(["api", "--method", "GET", `repos/${repo}/pulls/${prNumber}`, "--jq", ".head.sha"]);
  return stdout.trim().toLowerCase() !== sha;
}

function judgeArgs(subjectPath, plan, question) {
  return [
    join(ROOT, "scripts/judge.mjs"),
    "--file",
    subjectPath,
    "--question",
    question,
    "--json",
    ...plan.authorArgs,
  ];
}

function judgeEnv(plan) {
  const env = { ...process.env };
  for (const key of ["JUDGE_FIXTURE", "JUDGE_OPENROUTER_URL", "JUDGE_DECISIONS_URL", "JUDGE_CHECK", "JUDGE_MODEL"]) {
    delete env[key];
  }
  env.JUDGE_MODEL = plan.judgeModel;
  env.OPENROUTER_API_KEY = process.env.GRILL_CI_OPENROUTER_KEY;
  env.JUDGE_TIMEOUT_MS = "480000";
  return env;
}

function runJudge(subjectPath, plan, question) {
  return spawnSync(process.execPath, judgeArgs(subjectPath, plan, question), {
    cwd: ROOT,
    env: judgeEnv(plan),
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 13 * 60 * 1000,
  });
}

function runJudgeAsync(subjectPath, plan, question) {
  const cap = 8 * 1024 * 1024;
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(process.execPath, judgeArgs(subjectPath, plan, question), {
      cwd: ROOT,
      env: judgeEnv(plan),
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

async function main() {
  const repo = requiredEnv("REPO", /^[^/\s]+\/[^/\s]+$/);
  const prNumber = requiredEnv("PR_NUMBER", /^\d+$/);
  const sha = requiredEnv("HEAD_SHA", /^[0-9a-fA-F]{7,64}$/).toLowerCase();
  if (!process.env.GH_TOKEN) throw new Error("GH_TOKEN is missing");

  const config = loadConfig(JSON.parse(readFileSync(join(ROOT, ".github/automerge.json"), "utf8")));
  const pr = ghJson([
    "api",
    "--method",
    "GET",
    `repos/${repo}/pulls/${prNumber}`,
    "--jq",
    "{draft, title, body, base: .base.ref, headRef: .head.ref, headRepo: .head.repo.full_name, author: .user.login, labels: [.labels[].name]}",
  ]);
  if (pr.base !== "main") {
    console.log(`Base branch is ${pr.base}. Nothing to do.`);
    return;
  }
  if (pr.draft !== false) {
    console.log("Draft. Grill CI skipped.");
    return;
  }
  if (pr.headRepo !== repo) {
    console.log("Fork. Grill CI skipped.");
    return;
  }
  const allowlisted = config.authors.some((author) => author.toLowerCase() === String(pr.author || "").toLowerCase());
  if (!allowlisted) {
    console.log(`Author ${pr.author || "(missing)"} is not allowlisted. Grill CI skipped.`);
    return;
  }

  const files = listPaged(
    `repos/${repo}/pulls/${prNumber}/files`,
    "[.[] | {filename, status, additions, deletions, previous_filename}]",
  );
  const result = classify(
    {
      draft: pr.draft,
      author: pr.author ?? "",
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
  const reasons = result.tier === "high" ? result.highReasons : result.failures;
  console.log(`${result.tier} risk, ${result.changedLines} lines, ${result.files} files`);

  const comments = listPaged(
    `repos/${repo}/issues/${prNumber}/comments`,
    "[.[] | {id, body, userLogin: .user.login}]",
  );

  if (result.tier === "low") {
    const existing = comments.some((comment) => comment.userLogin === BOT_LOGIN && comment.body?.includes(GRILL_MARKER));
    if (existing) upsert(repo, prNumber, comments, formatGrillComment({ kind: "low", sha }));
    else console.log("Low risk. Grill CI skipped.");
    return;
  }
  if (alreadyGrilled(comments, sha)) {
    console.log(`Head ${sha} was already grilled.`);
    return;
  }
  if (headMoved(repo, prNumber, sha)) {
    console.log("Head moved before the judge. Leaving this push to the newer run.");
    return;
  }
  if (result.enormous) {
    upsert(repo, prNumber, comments, formatGrillComment({
      kind: "enormous",
      sha,
      tier: result.tier,
      changedLines: result.changedLines,
      limit: config.grillSkipChangedLines,
      reasons,
    }));
    console.log("Diff is over the grill budget. Skipped.");
    return;
  }
  if (!process.env.GRILL_CI_OPENROUTER_KEY) {
    upsert(repo, prNumber, comments, formatGrillComment({ kind: "unconfigured" }));
    console.log("Grill CI is not configured.");
    return;
  }

  const fetched = pullDiff(repo, prNumber, config.grillSkipDiffChars);
  if (fetched.tooLarge) {
    upsert(repo, prNumber, comments, formatGrillComment({
      kind: "enormous",
      sha,
      tier: result.tier,
      diffTooLarge: true,
      reasons,
    }));
    console.log("Diff is too large to send. Skipped.");
    return;
  }

  const plan = judgePlan({ author: pr.author ?? "", body: pr.body ?? "", headRef: pr.headRef ?? "", config });
  if (!plan.ok) {
    upsert(repo, prNumber, comments, formatGrillComment({
      kind: "not-decorrelated",
      sha,
      tier: result.tier,
      reasons,
      companyLine: `Author model vendor: ${plan.authorVendor}, judge: unknown (NOT decorrelated)`,
    }));
    throw new Error(plan.reason || "no judge model is from a different company");
  }
  console.log(`Author model vendor: ${plan.authorVendor}. Judge: ${plan.judgeModel}. Excluded: ${plan.excludedVendors.join(", ")}.`);

  const planned = planReviewWriteUps({
    title: pr.title ?? "",
    body: pr.body ?? "",
    tier: result.tier,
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
    chunked: chunkedDiffEnabled(process.env, { defaultOn: true, configFlag: config.chunkedDiff }),
  });
  if (planned.secrets.length > 0) {
    throw new Error("The write-up still contains a secret-shaped string. Nothing was sent.");
  }

  const dir = mkdtempSync(join(tmpdir(), "grill-ci-"));
  let children = [];
  let judgeMs = Number.NaN;
  try {
    const paths = planned.texts.map((text, index) => {
      const subjectPath = join(dir, planned.texts.length === 1 ? "subject.md" : `subject-${index}.md`);
      writeFileSync(subjectPath, text, { mode: 0o600 });
      return subjectPath;
    });
    const judgeStarted = Date.now();
    if (paths.length === 1) {
      children = [runJudge(paths[0], plan, planned.question)];
    } else {
      console.log(`Reviewing the diff in ${paths.length} parts.`);
      children = await mapPool(paths, DIFF_CHUNK_CAP, (subjectPath) => runJudgeAsync(subjectPath, plan, planned.question));
    }
    judgeMs = Date.now() - judgeStarted;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  for (const child of children) {
    if (!child || child.status !== 0 || child.error) {
      const detail = stripSecrets(`${child?.stderr || ""}\n${child?.stdout || ""}\n${child?.error?.message || ""}`).text;
      console.error(detail.slice(0, 4000));
      upsert(repo, prNumber, comments, formatGrillComment({ kind: "error" }));
      throw new Error("judge failed");
    }
  }

  if (headMoved(repo, prNumber, sha)) {
    console.log("Head moved while the judge ran. Dropping this result.");
    return;
  }

  const judgedList = [];
  for (const child of children) {
    try {
      judgedList.push(parseJudge(child.stdout));
    } catch (err) {
      console.error(stripSecrets(err instanceof Error ? err.message : String(err)).text);
      upsert(repo, prNumber, comments, formatGrillComment({ kind: "error" }));
      throw err;
    }
  }

  const combined = combineChunkReview(judgedList, {
    authorVendor: plan.authorVendor,
    excludedVendors: plan.excludedVendors,
  });
  const outcome = reviewOutcome({
    check: combined.check,
    badge: combined.badge,
    degradedNotes: combined.notes,
    needsReviewLabel: config.needsReviewLabel,
    grillSolidLabel: config.grillSolidLabel,
  });
  const labelPlan = labelsAfterCoverage(outcome.labels, {
    unreviewedFiles: planned.unreviewedFiles,
    partCount: planned.partCount,
    needsReviewLabel: config.needsReviewLabel,
    grillSolidLabel: config.grillSolidLabel,
  });
  const shared = {
    sha,
    tier: result.tier,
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
  if (outcome.failJob) {
    upsert(repo, prNumber, comments, formatGrillComment({ ...shared, kind: "not-decorrelated" }));
    applyLabels(repo, prNumber, pr.labels, labelPlan);
    throw new Error(`${combined.companyLine} The job fails.`);
  }
  if (outcome.kind === "degraded") {
    upsert(repo, prNumber, comments, formatGrillComment({ ...shared, kind: "degraded", degraded: combined.notes }));
    console.log("Degraded judge run. No label change.");
    return;
  }

  applyLabels(repo, prNumber, pr.labels, labelPlan);
  upsert(repo, prNumber, comments, formatGrillComment({ ...shared, kind: "result" }));
  console.log(`${combined.companyLine} Verdict ${combined.badge}. Model ${combined.servedModel || "unavailable"}. Cost ${combined.costUsd ?? "unknown"}.`);
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
