/**
 * Deterministic look-back card lines from stored record fields.
 * No model call. A line below the confidence threshold is left out rather than guessed.
 */

import { numberedOptionsFromSubject } from "./decisionStory.mjs";
import { parseDecided, parseRecords } from "./reflection.mjs";

/** A line is shown only when its confidence is at least this. Tests pin the value. */
export const LOOKBACK_LINE_MIN = 0.7;

const TASK_START =
  /^(check|ask|say|look|run|call|try|test|verify|confirm|measure|count|see whether|find out|review|compare|inspect)\b/i;

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function clipChip(text) {
  const clean = oneLine(text).replace(/[.]+$/g, "");
  if (clean.length <= 42) return clean;
  const window = clean.slice(0, 43);
  const space = window.lastIndexOf(" ");
  return `${(space > 18 ? window.slice(0, space) : clean.slice(0, 42)).trim()}…`;
}

function fieldsOf(row) {
  const parsed = parseRecords(row?.block || "")[0] || {};
  return {
    title: String(row?.title || parsed.title || ""),
    question: oneLine(row?.question || parsed.question || ""),
    decided: parseDecided(parsed.decided || row?.decided || "").text,
    decidedRaw: oneLine(parsed.decided || row?.decided || ""),
    changed: oneLine(parsed.changed || row?.changed || ""),
    prediction: oneLine(parsed.prediction || row?.prediction || ""),
    goal: oneLine(parsed.goal || row?.goal || ""),
    falsifier: oneLine(row?.falsifier || parsed.falsifier || ""),
    review: oneLine(row?.review || parsed.review || ""),
    options: Array.isArray(row?.options) ? row.options.map(oneLine).filter(Boolean) : [],
    after: parseDecided(parsed.decided || row?.decided || "").after,
  };
}

function looksLikeQuestion(text) {
  const clean = oneLine(text);
  if (!clean) return false;
  if (/\?$/.test(clean)) return true;
  return /^(should|shall|can|could|do|does|did|is|are|was|were|will|would|whether|which|what|who|whom|whose|when|where|why|how)\b/i.test(clean);
}

function firstLine(text) {
  return oneLine(String(text || "").split(/\r?\n/)[0] || "");
}

function extractDecision(fields) {
  const question = firstLine(fields.question);
  const title = firstLine(fields.title);
  if (looksLikeQuestion(question) && question.length <= 160) {
    return { text: question, confidence: 1 };
  }
  if (looksLikeQuestion(title) && title.length <= 160) {
    return { text: title, confidence: 0.95 };
  }
  if (title && title.length <= 140) {
    return { text: title, confidence: 0.8 };
  }
  return { text: "", confidence: 0 };
}

function orOptions(title) {
  const clean = oneLine(title);
  const match = clean.match(/^(.{2,40}?)\s+or\s+(.{2,40})$/i);
  if (!match) return [];
  const left = oneLine(match[1])
    .replace(/^(should|shall|do|does|can)\s+(?:we|i|you|the\s+\w+)\s+/i, "")
    .replace(/\?+$/, "");
  const right = oneLine(match[2]).replace(/\?+$/, "");
  if (!left || !right || left.includes(",") || right.includes(",")) return [];
  if (/^(should|shall|whether|which|what)\b/i.test(left)) return [];
  if (left.split(" ").length > 6 || right.split(" ").length > 6) return [];
  return [left, right];
}

function extractOptions(fields) {
  if (fields.options.length >= 2 && fields.options.length <= 4) {
    return { options: fields.options, confidence: 1, source: "stored" };
  }
  const numbered = numberedOptionsFromSubject(fields.title);
  if (numbered.length >= 2 && numbered.length <= 4) {
    return { options: numbered, confidence: 0.9, source: "numbered" };
  }
  const pair = orOptions(firstLine(fields.question) || firstLine(fields.title));
  if (pair.length === 2) return { options: pair, confidence: 0.75, source: "or" };
  return { options: [], confidence: 0, source: "" };
}

function normalizeChoice(text) {
  return oneLine(text)
    .toLowerCase()
    .replace(/[.!?]+$/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function numberedIndexes(choice) {
  const clean = oneLine(choice);
  const found = new Set();
  const approve = clean.match(/\b(?:approve|hold|keep|drop|do|pick|choose)\s+([1-9]\d*(?:\s*(?:,|and)\s*[1-9]\d*)*)\b(?!\s+[a-z])/i);
  if (approve) {
    for (const n of approve[1].match(/[1-9]\d*/g) || []) found.add(Number(n));
  }
  if (/^[1-9]\d*[.)]?$/.test(clean)) found.add(Number(clean.replace(/\D/g, "")));
  const marks = [...clean.matchAll(/(?:^|[^\d])([1-9]\d*)[.)]\s+/g)];
  if (marks.length) {
    for (const mark of marks) found.add(Number(mark[1]));
  }
  return [...found];
}

/** Highlight a chip only when the stored choice matches it. */
export function choiceMatchesOption(choice, option, index) {
  const words = normalizeChoice(choice);
  const chip = normalizeChoice(option);
  if (!words || !chip) return false;
  if (words === chip) return true;
  const indexes = numberedIndexes(choice);
  return indexes.includes(index + 1);
}

function choiceWithoutReason(choice) {
  const because = oneLine(choice).match(/^(.*?)(?:,?\s+because\s+)(.+)$/i);
  return because?.[1] ? oneLine(because[1]).replace(/[.,;:]+$/, "") : oneLine(choice);
}

function extractWhy(fields) {
  const because = fields.decided.match(/^(.*?)(?:,?\s+because\s+)(.+)$/i);
  if (because?.[2]) return { text: oneLine(because[2]), confidence: 1 };
  if (fields.changed) return { text: fields.changed, confidence: 0.95 };
  if (fields.after) return { text: `after ${fields.after}`, confidence: 0.7 };
  return { text: "Not given", confidence: 1 };
}

export function looksLikeTask(text) {
  const clean = oneLine(text);
  if (!clean) return false;
  if (TASK_START.test(clean)) return true;
  if (/\?$/.test(clean) && /^(did|does|is|are|has|have|was|were)\b/i.test(clean)) return true;
  return false;
}

function observable(text) {
  const clean = oneLine(text);
  if (!clean || /^none named\.?$/i.test(clean) || /^not stated\.?$/i.test(clean)) return false;
  return clean.length >= 8;
}

function extractSuccess(fields) {
  if (observable(fields.prediction) && !looksLikeTask(fields.prediction)) {
    return { text: fields.prediction, label: "Success looks like", confidence: 0.95 };
  }
  if (observable(fields.goal) && !looksLikeTask(fields.goal)) {
    return { text: fields.goal, label: "Success looks like", confidence: 0.9 };
  }
  if (observable(fields.falsifier)) {
    const task = looksLikeTask(fields.falsifier);
    return {
      text: fields.falsifier,
      label: task ? "Check" : "Success looks like",
      confidence: task ? 0.8 : 0.75,
    };
  }
  return { text: "", label: "Success looks like", confidence: 0 };
}

function withDate(text, review) {
  if (!text) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(review)) return text;
  return `${text} · ${review}`;
}

function shown(line) {
  return line.confidence >= LOOKBACK_LINE_MIN && line.text ? line : { ...line, text: "" };
}

/**
 * Card lines for one stored record or waiting draft.
 * Options that cannot be read with confidence become "Options not recorded".
 */
export function extractLookbackCard(row) {
  const fields = fieldsOf(row);
  const decision = shown(extractDecision(fields));
  const optionPack = extractOptions(fields);
  const optionsOk = optionPack.confidence >= LOOKBACK_LINE_MIN && optionPack.options.length >= 2;
  const chips = optionsOk
    ? optionPack.options.map((option, index) => ({
        text: clipChip(option),
        full: option,
        chosen: choiceMatchesOption(choiceWithoutReason(fields.decided), option, index),
      }))
    : fields.decided
      ? [{ text: clipChip(choiceWithoutReason(fields.decided)), full: choiceWithoutReason(fields.decided), chosen: true }]
      : [];
  const why = extractWhy(fields);
  const success = shown(extractSuccess(fields));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(fields.review) ? fields.review : "";
  return {
    decision: decision.text,
    decisionConfidence: extractDecision(fields).confidence,
    options: chips,
    optionsRecorded: optionsOk,
    optionsConfidence: optionPack.confidence,
    chosen: fields.decided,
    why: why.confidence >= LOOKBACK_LINE_MIN ? why.text : "Not given",
    whyConfidence: why.confidence,
    success: success.text ? withDate(success.text, date) : date && success.confidence >= LOOKBACK_LINE_MIN ? date : "",
    successLabel: success.label,
    successConfidence: extractSuccess(fields).confidence,
    successDate: date,
    checkNowIsTask: looksLikeTask(fields.falsifier),
  };
}

export function fillRate(cards, key) {
  const list = Array.isArray(cards) ? cards : [];
  if (!list.length) return 0;
  const filled = list.filter((card) => {
    if (key === "options") return card.optionsRecorded === true;
    if (key === "why") return Boolean(card.why) && card.why !== "Not given";
    return Boolean(card[key]);
  }).length;
  return filled / list.length;
}
