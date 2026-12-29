/**
 * How a saved grill is told back on Your grills.
 * These helpers read stored fields only. They do not rewrite a title or a choice,
 * and they do not call a model.
 */

import { briefTitle, parseDecided, parseRecords, shortDecision } from "./reflection.mjs";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "onto", "over", "under",
  "about", "after", "before", "than", "then", "when", "what", "which", "while", "your",
  "you", "our", "their", "its", "are", "was", "were", "been", "being", "have", "has",
  "had", "will", "would", "could", "should", "can", "may", "might", "not", "but", "or",
  "if", "of", "to", "in", "on", "at", "by", "as", "is", "it", "a", "an", "we", "i",
]);

/** A date a person can read, with the year, so 5 Nov 2027 is not read as 5 Nov this year. */
export function formatDayYear(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return "";
  return `${Number(match[3])} ${month} ${match[1]}`;
}

/** Shorten a stored title for the list. The stored title itself is left as saved. */
export function listTitle(title) {
  return briefTitle(title);
}

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function contentWords(text) {
  return oneLine(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP.has(word));
}

/** A bare yes. The title is what that reply refers to. */
export function isBareYes(text) {
  const clean = oneLine(text).replace(/[.!]+$/g, "");
  return /^(yes|y)$/i.test(clean);
}

/** A short reply that is not a bare yes and not a numbered reply. */
export function isShortReply(text) {
  const clean = oneLine(text).replace(/[.!]+$/g, "");
  return /^(ok|okay|agreed|do it|keep it|proceed|build it|park it|go ahead)$/i.test(clean);
}

/** Numbered replies such as "1. Ok 2. Agreed", or "approve 1 and 2, hold 3". */
export function isNumberedReply(text) {
  const clean = oneLine(text);
  if (!clean) return false;
  if (/(?:^|\s)(?:approve|hold|keep|drop|do)\s+[1-9]\d*(?:\s+and\s+[1-9]\d*)+/i.test(clean)) return true;
  const marks = clean.match(/(?:^|[^\d])([1-9]\d*)[.)]\s+\S/g) || [];
  return marks.length >= 1 && /(?:^|\s)1[.)]\s/.test(` ${clean}`);
}

/** A stored title that was cut before its last words were saved. */
export function titleLooksCut(title) {
  const text = oneLine(title);
  if (!text || /[.!?]"?$/.test(text)) return false;
  if (/["“‘(]$/.test(text)) return true;
  if (/\b(for|the|a|an|to|of|and|or|it's|so)$/i.test(text)) return true;
  return false;
}

function titleHasUnsavedChoice(title) {
  const text = oneLine(title);
  return /\balternative\s*:/i.test(text) || /\(\d+\)/.test(text) || /\b\d+[.)]\s+\S/.test(text);
}

const GENERIC_CHOICE = new Set([
  "proceed", "final", "recommendation", "merge", "green", "founder", "delegated",
  "call", "agent", "approve", "hold", "keep", "separate", "build", "park", "do",
  "it", "the", "with", "when", "for", "and",
]);

function distinctiveWords(text) {
  return contentWords(text).filter((word) => !GENERIC_CHOICE.has(word));
}

/**
 * Numbered points written in the decision text. Empty when none are there.
 * A trailing newline or a following sentence does not drop the list.
 * These are the person's words, not a rewrite.
 */
export function numberedOptionsFromSubject(subject) {
  const found = [];
  const keepComplete = () => found.length >= 2;
  for (const raw of String(subject || "").split(/\r?\n/)) {
    const match = raw.match(/^\s*([1-9]\d*)[.)]\s+(.+)$/);
    if (!match) {
      if (!raw.trim()) continue;
      if (found.length && /^\s+/.test(raw)) continue;
      if (found.length) {
        if (keepComplete()) break;
        found.length = 0;
      }
      continue;
    }
    const n = Number(match[1]);
    const point = oneLine(match[2]);
    if (!point) continue;
    if (found.length && n !== found.length + 1) {
      if (keepComplete()) break;
      found.length = 0;
    }
    if (!found.length && n !== 1) continue;
    found.push(point);
  }
  return found.length >= 2 ? found : [];
}

/**
 * When the person answered by number, keep their words and add the points those
 * numbers refer to, if those points were saved. Do not invent points.
 */
export function choiceWithSavedPoints(decided, options) {
  const words = parseDecided(decided).text || oneLine(decided);
  const points = Array.isArray(options) ? options.map(oneLine).filter(Boolean) : [];
  if (!words || !isNumberedReply(words) || points.length < 2) {
    return { text: words, added: false, missing: isNumberedReply(words) && points.length < 2 };
  }
  const listed = points.map((point, index) => `${index + 1}. ${point}`).join(" ");
  return { text: `${words} (${listed})`, added: true, missing: false };
}

/**
 * Word overlap is not proof that a stored choice belongs to another decision.
 * A valid choice can use different words from the title. Stored fields cannot
 * flag a mismatch without also flagging those choices, so this does not flag.
 */
export function choiceDoesNotBelong() {
  return false;
}

function firstChallenge(challenges) {
  const list = Array.isArray(challenges) ? challenges : [];
  const line = oneLine(list[0] || "");
  return line.replace(/^\d+\.\s*/, "");
}

/** What Grill said, as a sentence a person can read. */
export function grillSaidSentence(verdict, { falsifier = "", challenges = [] } = {}) {
  const raw = oneLine(verdict).toLowerCase();
  if (!raw || raw === "unknown") return "Grill did not store a verdict.";
  if (raw === "solid if") {
    const check = oneLine(falsifier);
    return check
      ? `Solid, if this check holds: ${check}`
      : "Solid, if this check holds.";
  }
  if (raw === "shaky") {
    const doubt = firstChallenge(challenges);
    return doubt ? `Shaky. Grill doubted this: ${doubt}` : "Shaky.";
  }
  if (raw === "quick take") return "Quick take, a lighter check.";
  if (raw === "solid") return "Solid.";
  if (raw === "doesn't hold up" || raw === "does not hold up") return "Doesn't hold up.";
  return `${raw.charAt(0).toUpperCase()}${raw.slice(1)}.`;
}

function recordFields(row) {
  const parsed = parseRecords(row?.block || "")[0] || {};
  return {
    title: oneLine(row?.title || parsed.title || "") || "Untitled",
    date: oneLine(row?.date || parsed.date || ""),
    decided: parseDecided(parsed.decided || row?.decided || "").text,
    verdict: oneLine(row?.verdict || parsed.verdict || ""),
    falsifier: oneLine(parsed.falsifier || row?.falsifier || ""),
    prediction: oneLine(parsed.prediction || row?.prediction || ""),
    goal: oneLine(parsed.goal || row?.goal || ""),
    options: Array.isArray(row?.options) ? row.options : [],
    challenges: Array.isArray(row?.challenges) ? row.challenges : [],
  };
}

/**
 * The opening story of a record: what was decided, the date with the year,
 * what was chosen, and what Grill said.
 */
export function recordStory(row) {
  const fields = recordFields(row);
  const day = formatDayYear(fields.date);
  const mismatch = choiceDoesNotBelong(fields.title, fields.decided);
  const numbered = choiceWithSavedPoints(fields.decided, fields.options);
  const optionsSaved = Array.isArray(fields.options) && fields.options.length >= 2;
  const numberedMissing = isNumberedReply(fields.decided) && !optionsSaved;
  const yes = isBareYes(fields.decided);
  const titleAcceptsYes = yes && !titleLooksCut(fields.title) && !titleHasUnsavedChoice(fields.title);
  const yesMissing = yes && !optionsSaved && !titleAcceptsYes;
  const pointsMissing = numberedMissing || yesMissing;
  return {
    ...fields,
    day,
    mismatch,
    pointsMissing,
    choiceText: mismatch ? "" : numbered.added ? numbered.text : fields.decided,
    storedChoice: fields.decided,
    grillSaid: grillSaidSentence(fields.verdict, fields),
  };
}

/** The stored look-back with any `note:` line left off. */
function lookbackAnswerText(happened) {
  const lines = String(happened || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^note:/i.test(line));
  const body = lines.join("\n").trim();
  if (/\b(?:came_true|happened):/i.test(body)) return body.replace(/\s+note:\s*.+$/i, "").trim();
  return body;
}

/** One sentence after a look-back answer, to sit next to the choice. */
export function lookbackConfirm(row) {
  const happened = oneLine(lookbackAnswerText(row?.lookback?.happened || ""));
  if (!happened) return "";
  const came = happened.match(/came_true:\s*(yes|no|mixed)/i)?.[1]?.toLowerCase() || "";
  if (came === "yes") return "You said it held up.";
  if (came === "no") return "You said it did not hold up.";
  if (came === "mixed") return "You said it was mixed.";
  if (/^(?:happened:\s*)?mixed\.?$/i.test(happened)) return "You said it was mixed.";
  return "You recorded a look-back.";
}

/** Join the stored choice to the look-back confirmation without a second full stop. */
export function choiceWithLookback(choice, confirm) {
  const text = String(choice || "").trim() || "Not logged.";
  if (!confirm) return text;
  const stop = /[.!?]$/.test(text) ? "" : ".";
  return `${text}${stop} ${confirm}`;
}

/** Whether the list should say a look-back is due. */
export function lookbackDueLabel(row, now = Date.now()) {
  const review = oneLine(row?.review || parseRecords(row?.block || "")[0]?.review || "");
  const today = new Date(typeof now === "number" ? now : Date.parse(now) || Date.now()).toISOString().slice(0, 10);
  if (lookbackAnswerText(row?.lookback?.happened)) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(review) && review <= today) return "Look-back due";
  if (/^\d{4}-\d{2}-\d{2}$/.test(review)) return `Look back ${formatDayYear(review)}`;
  return "";
}
