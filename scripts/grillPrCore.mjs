// Builds the subject Grill CI sends to the judge, and the one sticky pull-request
// comment that comes back. Pure: no network, no git, no token. The runner checks
// out the base commit and passes in text it fetched from the API.

import { authorFamily } from "./automergeCore.mjs";
import { budgetText, challengeScore, NO_AUTHOR_FAMILY, renderRunDisclosure, stripSecrets, SUBJECT_BUDGET, VERDICT_BADGE } from "./judgeCore.mjs";

export const GRILL_MARKER = "<!-- grill-ci -->";
export const GRILL_QUESTION =
  "Should this PR be merged as is? What could break, what's untested, and what's the cheapest check before merging?";
/**
 * Asked when the diff is split. One part can't answer whether the whole pull request
 * should merge, and asking that made "the rest is missing" a serious finding.
 */
export const GRILL_PART_QUESTION =
  "This is one part of a larger PR, and the other parts are reviewed separately. Does anything in this part make the PR unsafe to merge? What in this part could break, which behavior in it looks untested, and what's the cheapest check before merging?";
export const BODY_CHAR_BUDGET = 8000;
/** How many judge reads one pull request may use. Each read is about `diffCharBudget` characters of diff. */
export const DIFF_CHUNK_CAP = 6;
/** Set to 0, false, off, or no to force one read. Set to 1, true, on, or yes to force parts. */
export const CHUNKED_DIFF_ENV = "GRILL_CHUNKED_DIFF";
const JUDGE_SUBJECT_SLACK = 150;
const MIN_SPLIT_BUDGET = 1000;
export const NOT_DECORRELATED = "NOT decorrelated";
const WRITTEN_BY_LINE = /^[ \t>*-]*written-by-model:[ \t]*([a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._:-]*)[ \t]*$/i;

const SHA_MARKER = /<!-- grill-ci-sha: ([0-9a-f]{7,64}) -->/;

export function shaMarker(sha) {
  const clean = String(sha ?? "").toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(clean)) throw new Error("head sha is missing or unexpected");
  return `<!-- grill-ci-sha: ${clean} -->`;
}

/** True when this head was already grilled or intentionally skipped for size. */
export function alreadyGrilled(comments, sha, botLogin = "github-actions[bot]") {
  const want = String(sha ?? "").toLowerCase();
  if (!/^[0-9a-f]{7,64}$/.test(want)) return false;
  for (const comment of comments ?? []) {
    if (!comment || comment.userLogin !== botLogin || typeof comment.body !== "string") continue;
    if (!comment.body.includes(GRILL_MARKER)) continue;
    const found = comment.body.match(SHA_MARKER);
    if (found && found[1] === want && !comment.body.includes(NOT_DECORRELATED)) return true;
  }
  return false;
}

/** The same two-line run note every grill ends with: models and time, then privacy. */
function runNote(state) {
  return renderRunDisclosure({ servedModel: flatten(state.servedModel) }, Number(state.ms));
}

/** Vendor of an OpenRouter slug (`vendor/model` → `vendor`), or "". */
export function vendorOfModel(slug) {
  const text = String(slug ?? "").trim().toLowerCase();
  const slash = text.indexOf("/");
  if (slash <= 0) return "";
  return text.slice(0, slash);
}

/**
 * A `Written-by-model: vendor/model` line in the pull request body, or null.
 * Only a whole line counts. The first match wins.
 */
export function writtenByModel(body) {
  const text = typeof body === "string" ? body : "";
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(WRITTEN_BY_LINE);
    if (!match) continue;
    const vendor = match[1].toLowerCase();
    const model = match[2].toLowerCase();
    return { vendor, model, slug: `${vendor}/${model}` };
  }
  return null;
}

/** The only model Grill CI requests. OpenRouter picks the judge per run. */
export const GRILL_CI_JUDGE_MODEL = "openrouter/auto";

/**
 * Head-branch prefixes that name the company of the agent that opened the pull request. Claude
 * Code opens its pull requests from `claude/…` branches, often through the owner's own login,
 * which names no company. Without this, nothing is excluded and the judge could be Anthropic.
 */
export const BRANCH_FAMILIES = Object.freeze([
  ["claude/", "anthropic"],
  ["codex/", "openai"],
]);

/** The company a head branch names, or "". */
export function branchFamily(headRef) {
  const ref = typeof headRef === "string" ? headRef : "";
  const hit = BRANCH_FAMILIES.find(([prefix]) => ref.startsWith(prefix));
  return hit ? hit[1] : "";
}

/**
 * Who wrote the pull request, and which one company the Auto Router must not use.
 * A known login vendor wins over the body, so a pull request description cannot
 * clear Claude or Codex. A known head-branch prefix (BRANCH_FAMILIES) counts the same way. Every other author, including mtangoz, cursor[bot], and
 * cursoragent, is excluded only when the body has a Written-by-model line.
 * With no company to exclude, `--author none` tells the judge to exclude nothing.
 * That does not fall back to excluding Anthropic, and x-ai is not excluded on its own.
 */
export function judgePlan({ author = "", body = "", headRef = "", config }) {
  const byLogin = authorFamily(author, config);
  const byBranch = branchFamily(headRef);
  // The judge can exclude one company. When the login and the branch name two, no single
  // exclusion makes the review independent of both, so refuse rather than pick one.
  if (byLogin && byBranch && byLogin !== byBranch) {
    return {
      ok: false,
      authorVendor: `${byLogin} or ${byBranch}`,
      declared: "",
      judgeModel: GRILL_CI_JUDGE_MODEL,
      excludedVendors: [byLogin, byBranch],
      authorArgs: [],
      reason: `The login names ${byLogin} and the branch names ${byBranch}. The judge can exclude only one company, so this is not an independent review.`,
    };
  }
  const loginVendor = byLogin || byBranch;
  const declared = loginVendor ? null : writtenByModel(body);
  const authorVendor = loginVendor || declared?.vendor || "unknown";
  const excludedVendors = authorVendor === "unknown" ? [] : [authorVendor];
  return {
    ok: true,
    authorVendor,
    declared: declared?.slug ?? "",
    judgeModel: GRILL_CI_JUDGE_MODEL,
    excludedVendors,
    authorArgs: ["--author", authorVendor === "unknown" ? NO_AUTHOR_FAMILY : authorVendor],
  };
}

/** Drop the intentional model pin. Any other degraded note still means no review. */
export function actionableDegraded(degraded) {
  return (Array.isArray(degraded) ? degraded : []).filter((note) => !/SHADOWS the default's Auto Router/.test(String(note)));
}

const UNKNOWN_AUTHOR_LINE =
  "The author model is unknown, so independence isn't verified. Add a Written-by-model: <vendor>/<model> line to the pull request body.";

/**
 * Did a different company actually answer? `verifiable` is false when the
 * response named no model. The job fails only when the served company's
 * vendor is one that was excluded. An unknown author excludes nothing, so
 * any served company passes, and the comment says independence isn't verified.
 */
export function companyCheck({ servedModel, authorVendor = "unknown", excludedVendors = [] } = {}) {
  const judgeVendor = vendorOfModel(servedModel);
  const shownAuthor = authorVendor || "unknown";
  const shownJudge = judgeVendor || "unknown";
  const verifiable = judgeVendor !== "";
  if (shownAuthor === "unknown") {
    return {
      authorVendor: "unknown",
      judgeVendor: shownJudge,
      verifiable,
      decorrelated: verifiable,
      line: verifiable
        ? `Author model vendor: unknown, judge: ${shownJudge}. ${UNKNOWN_AUTHOR_LINE}`
        : `Author model vendor: unknown, judge: unknown (${NOT_DECORRELATED}). ${UNKNOWN_AUTHOR_LINE}`,
    };
  }
  const excluded = new Set(excludedVendors.map((vendor) => String(vendor).trim().toLowerCase()).filter(Boolean));
  const decorrelated = verifiable && !excluded.has(judgeVendor);
  const mark = decorrelated ? "different company ✓" : NOT_DECORRELATED;
  return {
    authorVendor: shownAuthor,
    judgeVendor: shownJudge,
    verifiable,
    decorrelated,
    line: `Author model vendor: ${shownAuthor}, judge: ${shownJudge} (${mark})`,
  };
}

/** Labels and whether the job fails. A served model from an excluded company fails the job. */
export function reviewOutcome({ check, badge, degradedNotes = [], needsReviewLabel, grillSolidLabel } = {}) {
  const labelsFor = (name) => grillLabels(name, { needsReviewLabel, grillSolidLabel });
  if (check?.verifiable && !check.decorrelated) {
    return { failJob: true, kind: "not-decorrelated", labels: labelsFor("shaky") };
  }
  if (!badge || !check?.decorrelated || degradedNotes.length > 0) {
    return { failJob: false, kind: "degraded", labels: { add: [], remove: [] } };
  }
  return { failJob: false, kind: "result", labels: labelsFor(badge) };
}

function reasonText(reason) {
  if (typeof reason === "string") return reason;
  return typeof reason?.message === "string" ? reason.message : "";
}

function fence(text) {
  const body = typeof text === "string" ? text : "";
  let ticks = "```";
  while (body.includes(ticks)) ticks += "`";
  return `${ticks}diff\n${body}\n${ticks}`;
}

function describeFile(file) {
  if (typeof file === "string") return file;
  const path = typeof file?.path === "string" ? file.path : "(unnamed)";
  const status = typeof file?.status === "string" && file.status ? file.status : "changed";
  const prev = typeof file?.previousPath === "string" && file.previousPath ? ` (from ${file.previousPath})` : "";
  const additions = Number(file?.additions);
  const deletions = Number(file?.deletions);
  const lines = Number.isInteger(additions) && Number.isInteger(deletions) ? `, +${additions} -${deletions}` : "";
  return `${path}${prev} (${status}${lines})`;
}

/**
 * The subject the judge reads. The diff is capped by `diffCharBudget` characters
 * and the cap is named in the text. Secret-shaped strings are replaced before return.
 * `partNote` is empty for a single read, so that write-up stays unchanged.
 */
export function buildWriteUp({
  title = "",
  body = "",
  tier = "medium",
  reasons = [],
  files = [],
  diff = "",
  diffCharBudget = 24000,
  partNote = "",
} = {}) {
  const description = budgetText(stripSecrets(typeof body === "string" ? body : "").text, BODY_CHAR_BUDGET);
  const clippedDiff = budgetText(stripSecrets(typeof diff === "string" ? diff : "").text, diffCharBudget);
  const reasonLines = (Array.isArray(reasons) ? reasons : []).map(reasonText).filter(Boolean);
  const fileLines = (Array.isArray(files) ? files : []).map(describeFile);
  const parts = [
    "# Pull request",
    "",
    "## What it claims to do",
    `Title: ${typeof title === "string" && title.trim() ? title.trim() : "(no title)"}`,
    "",
    description.text.trim() ? description.text : "(no description)",
  ];
  if (description.clipped) parts.push("", "The pull request description is truncated.");
  parts.push(
    "",
    "## Risk tier",
    String(tier),
    "",
    reasonLines.length ? reasonLines.map((line) => `- ${line}`).join("\n") : "- (no extra reasons)",
    "",
    "## Changed files",
    fileLines.length ? fileLines.map((line) => `- ${line}`).join("\n") : "- (none)",
  );
  if (typeof partNote === "string" && partNote.trim()) parts.push("", partNote.trim());
  parts.push(
    "",
    "## Diff",
    clippedDiff.text.trim() ? fence(clippedDiff.text) : "(no diff)",
  );
  if (clippedDiff.clipped) parts.push("", "The diff is truncated.");
  const stripped = stripSecrets(parts.join("\n"));
  return {
    text: stripped.text,
    truncated: clippedDiff.clipped || description.clipped,
    secrets: stripped.secrets,
    stripped: stripped.stripped,
  };
}

const VERDICT_SEVERITY = Object.freeze({
  holds: 0,
  "holds-with-conditions": 1,
  weak: 2,
  refuted: 3,
});

/**
 * On unless this repository's config says otherwise, or the env var forces a side.
 * Callers pass `defaultOn` for when neither the env var nor `chunkedDiff` is set.
 * This repo's CI and the reusable action both default on. Set the env var to 0 to turn it off.
 */
export function chunkedDiffEnabled(env = {}, { defaultOn = false, configFlag } = {}) {
  const raw = String(env?.[CHUNKED_DIFF_ENV] ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off" || raw === "no") return false;
  if (raw === "1" || raw === "true" || raw === "on" || raw === "yes") return true;
  if (typeof configFlag === "boolean") return configFlag;
  return Boolean(defaultOn);
}

function isGeneratedPath(filePath) {
  return /(^|\/)(dist|build|coverage|generated|vendor|node_modules)\//i.test(filePath)
    || /\.generated\.[^/]+$/i.test(filePath)
    || /\.(min\.js|min\.css|map)$/i.test(filePath)
    || /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|bun\.lockb)$/i.test(filePath);
}

function isDocPath(filePath) {
  return /(^|\/)docs\//i.test(filePath)
    || /\.(md|mdx|rst|adoc)$/i.test(filePath)
    || /(^|\/)(README|CHANGELOG|LICENSE|COPYING)(\.[^/]+)?$/i.test(filePath);
}

function isTestPath(filePath) {
  return /(^|\/)(__tests__|tests?|evals)\//i.test(filePath)
    || /\.(test|spec)\.[^/]+$/i.test(filePath);
}

function isHighRiskPath(filePath) {
  if (/(^|\/)api\//i.test(filePath)) return true;
  if (/(^|\/)prompts\//i.test(filePath)) return true;
  if (/(^|\/)scripts\/judge/i.test(filePath)) return true;
  if (/(^|\/)scripts\/checkCore/i.test(filePath)) return true;
  if (/(^|\/)\.github\/workflows\//i.test(filePath)) return true;
  if (/(^|\/)(manifest\.json|server\.json|SECURITY\.md)$/i.test(filePath)) return true;
  const lower = filePath.toLowerCase();
  return ["stripe", "auth", "key", "secret", "payment"].some((needle) => lower.includes(needle));
}

/** Lower comes first. Code before tests, docs, and generated files. High-risk code before other code. */
function reviewRank(filePath) {
  const path = String(filePath || "");
  if (isGeneratedPath(path)) return 4;
  if (isDocPath(path)) return 3;
  if (isTestPath(path)) return 2;
  if (isHighRiskPath(path)) return 0;
  return 1;
}

function readGitToken(input) {
  const text = input.trimStart();
  const skipped = input.length - text.length;
  if (!text) return null;
  if (text.startsWith('"')) {
    let path = "";
    for (let i = 1; i < text.length; i++) {
      const ch = text[i];
      if (ch === "\\") {
        path += text[i + 1] ?? "";
        i += 1;
        continue;
      }
      if (ch === '"') return { path, consumed: skipped + i + 1 };
      path += ch;
    }
    return null;
  }
  const match = text.match(/^\S+/);
  if (!match) return null;
  return { path: match[0], consumed: skipped + match[0].length };
}

function stripGitPrefix(token) {
  if (token.startsWith("a/") || token.startsWith("b/")) return token.slice(2);
  return token;
}

function pathFromSection(section) {
  const rename = section.match(/^rename to (.+)$/m);
  if (rename) {
    const token = readGitToken(rename[1].trim());
    return token ? stripGitPrefix(token.path) : rename[1].trim();
  }
  const first = section.split("\n", 1)[0];
  if (!first.startsWith("diff --git ")) return "";
  const rest = first.slice("diff --git ".length);
  const left = readGitToken(rest);
  if (!left) return "";
  const right = readGitToken(rest.slice(left.consumed));
  return stripGitPrefix((right || left).path);
}

function parseDiffSections(diff) {
  const text = diff.replace(/\r\n/g, "\n");
  if (!text.trim()) return [];
  if (!/^diff --git /m.test(text)) return [{ path: "", text: text.replace(/\n$/, ""), index: 0 }];
  return text.split(/^(?=diff --git )/m).filter((part) => part.length > 0).map((part, index) => ({
    path: pathFromSection(part),
    text: part.replace(/\n$/, ""),
    index,
  })).filter((section) => section.text.length > 0);
}

function sliceByLines(text, budget) {
  if (text.length <= budget) return text.length > 0 ? [text] : [];
  const lines = text.split("\n");
  const pieces = [];
  let buf = "";
  const push = (value) => {
    if (value.length > 0) pieces.push(value);
  };
  for (const line of lines) {
    if (line.length > budget) {
      push(buf);
      buf = "";
      for (let i = 0; i < line.length; i += budget) push(line.slice(i, i + budget));
      continue;
    }
    const next = buf ? `${buf}\n${line}` : line;
    if (next.length <= budget) buf = next;
    else {
      push(buf);
      buf = line;
    }
  }
  push(buf);
  return pieces;
}

function splitHunks(body) {
  const lines = body.split("\n");
  const hunks = [];
  let current = [];
  for (const line of lines) {
    if (line.startsWith("@@") && current.length > 0) {
      hunks.push(current.join("\n"));
      current = [line];
    } else current.push(line);
  }
  if (current.some((line) => line.length > 0)) hunks.push(current.join("\n"));
  return hunks.filter((hunk) => hunk.length > 0);
}

function fileHeader(section) {
  const lines = section.split("\n");
  const hunkAt = lines.findIndex((line) => line.startsWith("@@"));
  if (hunkAt <= 0) return "";
  return lines.slice(0, hunkAt).join("\n");
}

/** Split one file's diff into pieces that each fit in `budget`, repeating the file header. */
function splitFileSection(section, budget) {
  if (section.text.length <= budget) return [section.text];
  const header = fileHeader(section.text);
  const lead = header || (section.path ? `diff --git a/${section.path} b/${section.path}` : "");
  if (!lead || lead.length + 8 > budget) return sliceByLines(section.text, budget);
  const body = header ? section.text.slice(header.length + 1) : section.text;
  const hunks = header ? splitHunks(body) : [body];
  const pieces = [];
  let buf = "";
  const flush = () => {
    if (buf) pieces.push(buf);
    buf = "";
  };
  for (const hunk of hunks) {
    const candidate = buf ? `${buf}\n${hunk}` : `${lead}\n${hunk}`;
    if (candidate.length <= budget) {
      buf = candidate;
      continue;
    }
    flush();
    const alone = `${lead}\n${hunk}`;
    if (alone.length <= budget) {
      buf = alone;
      continue;
    }
    const room = budget - lead.length - 1;
    for (const slice of sliceByLines(hunk, Math.max(1, room))) {
      const piece = `${lead}\n${slice}`;
      if (piece.length <= budget) pieces.push(piece);
      else pieces.push(...sliceByLines(piece, budget));
    }
  }
  flush();
  return pieces.length > 0 ? pieces : sliceByLines(section.text, budget);
}

function packPieces(pieces, budget) {
  const groups = [];
  let current = [];
  let length = 0;
  for (const piece of pieces) {
    const slices = piece.text.length <= budget
      ? [piece]
      : sliceByLines(piece.text, budget).map((text) => ({ ...piece, text }));
    for (const slice of slices) {
      const nextLen = current.length === 0 ? slice.text.length : length + 1 + slice.text.length;
      if (current.length > 0 && nextLen > budget) {
        groups.push(current);
        current = [];
        length = 0;
      }
      current.push(slice);
      length = current.length === 1 ? slice.text.length : length + 1 + slice.text.length;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function pathsIn(groups) {
  const list = [];
  const seen = new Set();
  for (const group of groups) {
    for (const piece of group) {
      const path = piece.path || "(unnamed file)";
      if (seen.has(path)) continue;
      seen.add(path);
      list.push(path);
    }
  }
  return { list, seen };
}

function partNoteFor(index, total, dropped) {
  if (total < 2 && !dropped) return "";
  const list = "Judge this part. The changed-file list above is the whole pull request.";
  // Nobody else reads the rest here, so the judge is not told that somebody does.
  if (total < 2) return `This is the only part of the diff sent for review. ${list}`;
  const others = dropped
    ? "The other parts are reviewed separately, and any file left out of every part is named to the reader."
    : "The other parts are reviewed separately.";
  return [
    `This is part ${index + 1} of ${total} of the diff. ${list} ${others}`,
    "Code or tests that may live in another part, or CI test output that is not pasted into the diff, are not problems on their own, so do not raise those as a challenge or lower the verdict for them.",
    "If that changed-file list shows no test files at all, and tests would normally be expected for the change in this part, missing tests are still a real finding you may raise.",
    "If a line in this part depends on code you can't see, name that line and the file to check, and rate it by what would break.",
    "Rate a real defect in this part as severely as you would in a full review.",
  ].join(" ");
}

/**
 * One write-up when the diff fits or chunking is off. Otherwise one write-up per
 * part, highest-risk code first, at most `maxChunks` parts. Dropped files are named.
 * A diff that fits is the same text `buildWriteUp` returns on its own.
 * `question` is what to ask about every write-up in the result.
 */
export function planReviewWriteUps({
  title = "",
  body = "",
  tier = "medium",
  reasons = [],
  files = [],
  diff = "",
  diffCharBudget = 24000,
  chunked = true,
  maxChunks = DIFF_CHUNK_CAP,
} = {}) {
  const budget = Number.isInteger(diffCharBudget) ? diffCharBudget : 24000;
  const shared = { title, body, tier, reasons, files, diffCharBudget: budget };
  const strippedDiff = stripSecrets(typeof diff === "string" ? diff : "").text;
  const single = () => {
    const writeUp = buildWriteUp({ ...shared, diff });
    return {
      writeUps: [writeUp],
      texts: [writeUp.text],
      secrets: writeUp.secrets,
      unreviewedFiles: [],
      partCount: 1,
      question: GRILL_QUESTION,
    };
  };
  if (!chunked || budget <= 0 || strippedDiff.length <= budget) return single();

  const cap = Number.isInteger(maxChunks) && maxChunks > 0 ? maxChunks : DIFF_CHUNK_CAP;
  const multiNote = partNoteFor(cap - 1, cap, true);
  const onlyNote = partNoteFor(0, 1, true);
  const probe = buildWriteUp({
    ...shared,
    diff: "",
    partNote: multiNote.length >= onlyNote.length ? multiNote : onlyNote,
  });
  const room = SUBJECT_BUDGET - probe.text.length - JUDGE_SUBJECT_SLACK;
  const diffBudget = room >= MIN_SPLIT_BUDGET ? Math.min(budget, room) : budget;
  const ordered = parseDiffSections(strippedDiff)
    .sort((a, b) => reviewRank(a.path) - reviewRank(b.path) || a.index - b.index);
  const pieces = [];
  for (const section of ordered) {
    for (const text of splitFileSection(section, diffBudget)) {
      pieces.push({ path: section.path, text, index: section.index });
    }
  }
  if (pieces.length === 0) return single();
  const groups = packPieces(pieces, diffBudget);
  const kept = groups.slice(0, cap);
  const dropped = groups.slice(cap);
  if (kept.length <= 1 && dropped.length === 0) return single();
  const reviewed = pathsIn(kept);
  const droppedPaths = pathsIn(dropped);
  const unreviewedFiles = droppedPaths.list.map((path) => ({
    path,
    partial: reviewed.seen.has(path),
  }));
  const noteTotal = kept.length;
  const writeUps = kept.map((group, index) => buildWriteUp({
    ...shared,
    diff: group.map((piece) => piece.text).join("\n"),
    diffCharBudget: diffBudget,
    partNote: partNoteFor(index, noteTotal, unreviewedFiles.length > 0),
  }));
  const secrets = [];
  for (const writeUp of writeUps) {
    for (const secret of writeUp.secrets) {
      if (!secrets.includes(secret)) secrets.push(secret);
    }
  }
  return {
    writeUps,
    texts: writeUps.map((writeUp) => writeUp.text),
    secrets,
    unreviewedFiles,
    partCount: writeUps.length,
    question: writeUps.length > 1 ? GRILL_PART_QUESTION : GRILL_QUESTION,
  };
}

function worstVerdict(rows) {
  let worst = null;
  let rank = -1;
  for (const row of rows) {
    const verdict = row?.verdict;
    const value = VERDICT_SEVERITY[verdict];
    if (value === undefined || value <= rank) continue;
    rank = value;
    worst = verdict;
  }
  return worst;
}

/** The most severe verdict, the highest-severity challenges, and the summed cost. */
export function mergeJudgements(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const ranked = [];
  list.forEach((row, part) => {
    const challenges = Array.isArray(row?.challenges) ? row.challenges : [];
    challenges.forEach((challenge, index) => {
      ranked.push({ challenge, part, index, score: challengeScore(challenge) });
    });
  });
  ranked.sort((a, b) => b.score - a.score || a.part - b.part || a.index - b.index);
  const reasons = [];
  list.forEach((row, part) => {
    const text = typeof row?.verdictReason === "string" ? row.verdictReason.trim() : "";
    if (text) reasons.push(`Part ${part + 1}: ${text}`);
  });
  let costUsd = 0;
  let costKnown = list.length > 0;
  const models = [];
  for (const row of list) {
    if (typeof row?.costUsd !== "number" || !Number.isFinite(row.costUsd)) costKnown = false;
    else costUsd += row.costUsd;
    const model = typeof row?.servedModel === "string" ? row.servedModel.trim() : "";
    if (model && !models.includes(model)) models.push(model);
  }
  return {
    verdict: worstVerdict(list),
    verdictReason: reasons.join(" "),
    challenges: ranked.map((item) => item.challenge),
    costUsd: costKnown ? costUsd : undefined,
    servedModel: models.join(", "),
  };
}

/**
 * Fields for one comment. A single judge result is passed through unchanged.
 * Several results use the most severe verdict. One excluded company fails the lot.
 */
export function combineChunkReview(rows, { authorVendor = "unknown", excludedVendors = [] } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const checks = list.map((row) => companyCheck({
    servedModel: row?.servedModel,
    authorVendor,
    excludedVendors,
  }));
  const single = list.length === 1;
  const merged = single ? {
    verdict: list[0]?.verdict,
    verdictReason: list[0]?.verdictReason,
    challenges: list[0]?.challenges,
    servedModel: list[0]?.servedModel,
    costUsd: list[0]?.costUsd,
  } : mergeJudgements(list);
  const bad = checks.find((check) => check.verifiable && !check.decorrelated);
  const check = single ? checks[0] : (bad || {
    verifiable: checks.length > 0 && checks.every((item) => item.verifiable),
    decorrelated: checks.length > 0 && checks.every((item) => item.decorrelated),
  });
  const companyLine = !single && checks.length > 1
    ? checks.map((item, index) => `Part ${index + 1}: ${item.line}`).join("\n")
    : (checks[0]?.line || "");
  return {
    check,
    notes: list.flatMap((row) => actionableDegraded(row?.degraded)),
    badge: verdictBadge(merged.verdict),
    companyLine,
    servedModel: merged.servedModel,
    costUsd: merged.costUsd,
    verdictReason: merged.verdictReason,
    challenges: merged.challenges,
  };
}

/** Run `fn` over `items` with at most `limit` calls in flight. Results keep input order. */
export async function mapPool(items, limit, fn) {
  const list = Array.isArray(items) ? items : [];
  const out = new Array(list.length);
  let cursor = 0;
  const workers = Math.max(1, Math.min(Math.max(1, limit), Math.max(1, list.length)));
  async function worker() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= list.length) return;
      out[index] = await fn(list[index], index);
    }
  }
  if (list.length === 0) return out;
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

function flatten(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

export function formatCost(costUsd) {
  if (typeof costUsd !== "number" || !Number.isFinite(costUsd)) return "unknown";
  if (costUsd === 0) return "$0";
  const digits = Math.abs(costUsd) >= 0.01 ? 2 : 4;
  return `$${costUsd.toFixed(digits)}`;
}

export function verdictBadge(verdict) {
  return Object.prototype.hasOwnProperty.call(VERDICT_BADGE, verdict) ? VERDICT_BADGE[verdict] : null;
}

/**
 * Labels for a finished verdict. Shaky results add needs-review (which blocks
 * auto-merge). Solid results add grill-solid and clear needs-review. Anything
 * else changes no labels.
 */
export function grillLabels(badge, { needsReviewLabel = "needs-review", grillSolidLabel = "grill-solid" } = {}) {
  if (badge === "shaky" || badge === "doesn't hold up") {
    return { add: [needsReviewLabel], remove: [grillSolidLabel] };
  }
  if (badge === "solid" || badge === "solid if") {
    return { add: [grillSolidLabel], remove: [needsReviewLabel] };
  }
  return { add: [], remove: [] };
}

/**
 * A partial read, or a review split into more than one part, must not clear a
 * review hold or leave the solid label on the pull request. An earlier
 * single-part review may already have added that label, so a held-back review
 * puts it on the remove list. applyLabels drops a label in that list when the
 * pull request already has it.
 * Each part was judged on its own, so a problem that shows up only across
 * parts may have been missed. A shaky result still adds needs-review. A single
 * complete part is unchanged.
 */
export function labelsAfterCoverage(labels, {
  unreviewedFiles = [],
  partCount = 1,
  needsReviewLabel = "needs-review",
  grillSolidLabel = "grill-solid",
} = {}) {
  const plan = {
    add: Array.isArray(labels?.add) ? [...labels.add] : [],
    remove: Array.isArray(labels?.remove) ? [...labels.remove] : [],
  };
  const unread = Array.isArray(unreviewedFiles) && unreviewedFiles.length > 0;
  const count = Number(partCount);
  const split = Number.isInteger(count) && count > 1;
  if (!unread && !split) return plan;
  const same = (left, right) => String(left).toLowerCase() === String(right).toLowerCase();
  const remove = plan.remove.filter((name) => !same(name, needsReviewLabel));
  if (!remove.some((name) => same(name, grillSolidLabel))) remove.push(grillSolidLabel);
  return {
    add: plan.add.filter((name) => !same(name, grillSolidLabel)),
    remove,
  };
}

function resultClose(state) {
  const count = Number(state?.partCount);
  const unread = Array.isArray(state?.unreviewedFiles) && state.unreviewedFiles.length > 0;
  const heldBack = (Number.isInteger(count) && count > 1) || unread;
  const solidLine = heldBack
    ? "This review removes `grill-solid` and does not clear `needs-review`. A shaky result still adds `needs-review`."
    : "A solid verdict clears `needs-review`.";
  return `The verdict is advisory. The job fails when the served model is from an excluded company. \`needs-review\` blocks auto-merge. \`grill-solid\` does not make a pull request low risk. ${solidLine} Use \`do-not-merge\` when a later solid grill should still not merge.`;
}

function reasonBlock(reasons) {
  const lines = (Array.isArray(reasons) ? reasons : []).map(reasonText).filter(Boolean).slice(0, 12);
  if (lines.length === 0) return "";
  return lines.map((line) => `- ${line}`).join("\n");
}

function challengeBlock(challenges) {
  const list = Array.isArray(challenges) ? challenges.slice(0, 10) : [];
  if (list.length === 0) return "_None. The judge tried to break it and could not._";
  return list.map((challenge, index) => {
    const severity = flatten(challenge?.severity) || "note";
    const text = flatten(challenge?.challenge) || "(no challenge text)";
    const check = flatten(challenge?.falsifier) || "(none named)";
    return `${index + 1}. **${severity}.** ${text}\n   Cheapest check: ${check}`;
  }).join("\n\n");
}

function finish(parts) {
  return stripSecrets(parts.filter((part) => part !== "").join("\n\n")).text;
}

function coverageBlock(state) {
  const lines = [];
  const count = Number(state.partCount);
  if (Number.isInteger(count) && count > 1) {
    lines.push(`Reviewed in ${count} parts. Each part was judged on its own, with the full changed-file list. A problem that shows up only when two parts of the diff are read together may not have been seen.`);
  }
  const files = Array.isArray(state.unreviewedFiles) ? state.unreviewedFiles : [];
  if (files.length === 0) return lines.join("\n\n");
  const named = files.map((file) => {
    const path = typeof file === "string" ? file : (typeof file?.path === "string" && file.path ? file.path : "(unnamed file)");
    return typeof file === "object" && file?.partial ? `- ${path} (part of this file)` : `- ${path}`;
  });
  lines.push(`**Part of this diff was not reviewed.** This is not a complete review.\n${named.join("\n")}`);
  return lines.join("\n\n");
}

/** One sticky comment. `kind` is unconfigured, low, enormous, degraded, error, or result. */
export function formatGrillComment(state = {}) {
  const tier = state.tier || "medium";
  if (state.kind === "unconfigured") {
    return finish([
      GRILL_MARKER,
      "**Grill CI is not configured.**",
      "This repository has no `GRILL_CI_OPENROUTER_KEY` secret, so the judge did not run. Add that secret and the next push will grill this pull request.",
    ]);
  }
  if (state.kind === "error") {
    return finish([
      GRILL_MARKER,
      "**Grill CI could not finish.**",
      "The judge run failed, so this job fails. Nothing was labeled from this attempt. The log has the error. A later push runs it again.",
    ]);
  }

  const stamp = shaMarker(state.sha);
  if (state.kind === "low") {
    return finish([
      GRILL_MARKER,
      stamp,
      "**Grill CI skipped this push.** It is low risk, so auto-merge handles it and the judge was not called.",
    ]);
  }
  if (state.kind === "enormous") {
    const why = state.diffTooLarge
      ? "The diff is too large to send to the judge."
      : `The diff is ${state.changedLines} changed lines, above the ${state.limit} line budget for a judge run.`;
    return finish([
      GRILL_MARKER,
      stamp,
      `**Grill CI skipped this push.** ${why} Risk tier: **${tier}**. Nothing was sent to the judge.`,
      reasonBlock(state.reasons),
    ]);
  }
  if (state.kind === "degraded") {
    const notes = (Array.isArray(state.degraded) ? state.degraded : []).map(flatten).filter(Boolean).slice(0, 6);
    return finish([
      GRILL_MARKER,
      stamp,
      `**Grill CI · ${tier} risk · no review**`,
      "The judge run was degraded, so this is not a review and no label was changed.",
      notes.length ? notes.map((line) => `- ${line}`).join("\n") : "",
      state.companyLine || "",
      coverageBlock(state),
      `Cost: ${formatCost(state.costUsd)}.`,
      runNote(state),
    ]);
  }
  if (state.kind === "not-decorrelated") {
    return finish([
      GRILL_MARKER,
      stamp,
      `**Grill CI · ${tier} risk · ${NOT_DECORRELATED}**`,
      state.companyLine || `Author model vendor: unknown, judge: unknown (${NOT_DECORRELATED})`,
      "The model that answered is not from a different company than the model that wrote this pull request. This is not an independent review. The job fails, and `needs-review` is added.",
      reasonBlock(state.reasons),
      state.verdictReason ? flatten(state.verdictReason) : "",
      "**What could break, and the cheapest check**",
      challengeBlock(state.challenges),
      coverageBlock(state),
      `Cost: ${formatCost(state.costUsd)}.`,
      runNote(state),
    ]);
  }

  const badge = state.badge || verdictBadge(state.verdict) || "unknown";
  return finish([
    GRILL_MARKER,
    stamp,
    `**Grill CI · ${tier} risk · ${badge}**`,
    state.companyLine || "",
    reasonBlock(state.reasons),
    state.verdictReason ? flatten(state.verdictReason) : "",
    "**What could break, and the cheapest check**",
    challengeBlock(state.challenges),
    coverageBlock(state),
    `Cost: ${formatCost(state.costUsd)}.`,
    resultClose(state),
    runNote(state),
  ]);
}
