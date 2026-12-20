/**
 * How a saved grill is told back on Your grills.
 * These helpers read stored fields only. They do not rewrite a title or a choice,
 * and they do not call a model.
 */

import { parseDecided, parseRecords, shortDecision } from "./reflection.mjs";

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
  return shortDecision(title);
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

/** A yes, ok, or similar short reply. The title is what that reply refers to. */
export function isBareYes(text) {
  const clean = oneLine(text).replace(/[.!]+$/g, "");
  return /^(yes|y|ok|okay|agreed|do it|keep it|proceed|build it|park it|go ahead)$/i.test(clean);
}

/** Numbered replies such as "1. Ok 2. Agreed", or "approve 1 and 2, hold 3". */
export function isNumberedReply(text) {
  const clean = oneLine(text);
  if (!clean) return false;
  if (/(?:^|\s)(?:approve|hold|keep|drop|do)\s+[1-9]\d*(?:\s+and\s+[1-9]\d*)+/i.test(clean)) return true;
  if (/(?:^|\s)(?:approve|hold|keep|drop|do)\s+[1-9]\d*\b/i.test(clean) && /\b[1-9]\d*\b/.test(clean)) return true;
  const marks = clean.match(/(?:^|[^\d])([1-9]\d*)[.)]\s+\S/g) || [];
  return marks.length >= 1 && /(?:^|\s)1[.)]\s/.test(` ${clean}`);
}

/** A stored title that was cut before its last words were saved. */
export function titleLooksCut(title) {
  const text = oneLine(title);
  if (!text || /[.!?]"?$/.test(text)) return false;
  if (/["“‘(]$/.test(text)) return true;
  if (/\b(for|the|a|an|to|of|and|or|it's|so|something|step|sign)$/i.test(text)) return true;
  return text.length >= 70 && text.length <= 95;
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
 * These are the person's words, not a rewrite.
 */
export function numberedOptionsFromSubject(subject) {
  const text = String(subject || "");
  const found = [];
  const re = /(?:^|\n|[^\d])\s*([1-9]\d*)[.)]\s+([^\n]+?)(?=(?:\s+[1-9]\d*[.)]\s+)|$)/g;
  let match;
  while ((match = re.exec(text))) {
    const n = Number(match[1]);
    const point = oneLine(match[2]);
    if (!point) continue;
    if (found.length && n !== found.length + 1) break;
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
 * True only when stored fields make a mismatch plain. A choice that shares no
 * words with a cut title is not proof it belongs to another decision. Short
 * replies and numbered replies are not treated as a mismatch. If it cannot be
 * told, this returns false.
 */
export function choiceDoesNotBelong(title, decided) {
  const choice = parseDecided(decided).text || oneLine(decided);
  if (!choice || isBareYes(choice) || isNumberedReply(choice)) return false;
  const titleWords = new Set(contentWords(title));
  const choiceWords = contentWords(choice);
  if (!titleWords.size || choiceWords.length < 4) return false;
  if (choiceWords.some((word) => titleWords.has(word))) return false;
  const choiceDistinct = distinctiveWords(choice);
  const titleDistinct = distinctiveWords(title);
  if (!choiceDistinct.length || !titleDistinct.length) return false;
  if (titleLooksCut(title)) {
    // A cut title cannot prove the choice belongs elsewhere unless the choice
    // names a subject the remaining title words do not.
    return choiceDistinct.some((word) => !titleWords.has(word)) && titleDistinct.some((word) => !choiceWords.includes(word));
  }
  return true;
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
  const yes = /^yes$/i.test(oneLine(fields.decided));
  const titleAcceptsYes = yes && !titleLooksCut(fields.title) && !titleHasUnsavedChoice(fields.title) && fields.title.length <= 120;
  const bareMissing = isBareYes(fields.decided) && !optionsSaved && (
    titleLooksCut(fields.title) ||
    titleHasUnsavedChoice(fields.title) ||
    (yes && !titleAcceptsYes)
  );
  const pointsMissing = numberedMissing || bareMissing;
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

/** One sentence after a look-back answer, to sit next to the choice. */
export function lookbackConfirm(row) {
  const happened = oneLine(row?.lookback?.happened || "");
  if (!happened) return "";
  if (/came_true:\s*yes/i.test(happened) || /\bheld up\b/i.test(happened)) return "You said it held up.";
  if (/came_true:\s*no/i.test(happened) || /did not hold up/i.test(happened)) return "You said it did not hold up.";
  if (/mixed/i.test(happened)) return "You said it was mixed.";
  return "You recorded a look-back.";
}

/** Whether the list should say a look-back is due. */
export function lookbackDueLabel(row, now = Date.now()) {
  const review = oneLine(row?.review || parseRecords(row?.block || "")[0]?.review || "");
  const today = new Date(typeof now === "number" ? now : Date.parse(now) || Date.now()).toISOString().slice(0, 10);
  if (row?.lookback?.happened) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(review) && review <= today) return "Look-back due";
  if (/^\d{4}-\d{2}-\d{2}$/.test(review)) return `Look back ${formatDayYear(review)}`;
  return "";
}
