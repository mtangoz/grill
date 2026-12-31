/**
 * The Friday impact note. A separate template from the launch list and from sign-in.
 * Counting matches grillImpact: a Yes, an after mark, or a supersedes line. A verdict is not a change.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { chainIds, grillImpact, hasLookback, impactDetailLine, isoDay, latestInChain, stakesOf } from "./hostedCore.mjs";
import { briefTitle, shortDecision } from "./reflection.mjs";

export const IMPACT_EMAIL_SUBJECT = "Did Grill change your call?";
// The test ends on people reached, not weeks. See docs/experiments/weekly-email.md.
export const IMPACT_PILOT_START = "2027-01-01";
export const IMPACT_PILOT_LAST = "2027-03-19";
export const IMPACT_LOOKBACK_CAP = 3;
export const IMPACT_DECISION = Object.freeze({ recipients: 30, sends: 60, unsubscribeShare: 0.1 });
export const IMPACT_EXP_PREFIX = "grill:exp:weekly-email";
export const IMPACT_RETURN_KINDS = Object.freeze(["grill", "lookback", "tap"]);
export const IMPACT_LOOKBACKS_KEY = "grill:metric:impact_email_lookbacks";
export const IMPACT_UNSUB_KEY = "grill:metric:impact_email_unsubscribes";

const DAY_MS = 24 * 60 * 60 * 1000;

/** On unless this account turned it off. No address means there is nobody to mail. */
export function impactEmailOn(account) {
  const email = String(account?.email || "").trim();
  if (!email) return false;
  return account.impactEmail !== false;
}

export function impactSentKey(email, weekKey) {
  const hash = createHash("sha256").update(String(email || "").trim().toLowerCase()).digest("hex");
  return `grill:hosted:impact-sent:${hash}:${weekKey}`;
}

/** A pilot Friday at or after 18:00 UTC, from the start through the backstop. */
export function impactDigestWeek(now = Date.now()) {
  const date = new Date(now);
  if (date.getUTCDay() !== 5 || date.getUTCHours() < 18) return null;
  const key = isoDay(now);
  if (key < IMPACT_PILOT_START || key > IMPACT_PILOT_LAST) return null;
  const index = Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${IMPACT_PILOT_START}T00:00:00Z`)) / (7 * DAY_MS));
  const endMs = Date.parse(`${key}T00:00:00Z`);
  return { key, index, startMs: endMs - 7 * DAY_MS, endMs };
}

function instantOf(row) {
  const created = Date.parse(row?.createdAt || "");
  if (Number.isFinite(created)) return created;
  const day = String(row?.date || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return Date.parse(`${day}T00:00:00Z`);
  return NaN;
}

export function weekGrills(rows, startMs, endMs) {
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const at = instantOf(row);
    return Number.isFinite(at) && at >= startMs && at < endMs;
  });
}

function reviewDay(row) {
  const review = String(row?.review || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(review) ? review : "";
}

/**
 * Records the Friday note may count. A no-look-back mark is read as stored, and
 * nothing here writes it back. Fold first, then drop a chain whose latest version
 * is marked, so filtering cannot promote an earlier version into the count.
 */
export function impactDigestRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const skip = new Set();
  for (const row of latestInChain(list)) {
    if (row?.noLookback !== true) continue;
    for (const id of chainIds(list, row.id)) skip.add(id);
  }
  return list.filter((row) => row?.noLookback !== true && !skip.has(row?.id));
}

/**
 * Latest versions the Friday look-back list may use. Fold on the stored rows
 * first, so dropping a dismissed middle version cannot turn an earlier version
 * into a chain head. A chain whose latest version is dismissed stays out.
 */
export function impactLookbackRows(rows) {
  return latestInChain(Array.isArray(rows) ? rows : []).filter((row) => row?.noLookback !== true);
}

/**
 * Waiting grills the Friday note may count. Same set as Your grills: fold records
 * and drafts together, keep only the latest item of each chain, and keep that item
 * only when it is still a draft. A chain whose latest version is marked no look-back
 * needed stays out, including an earlier draft that version replaced.
 */
export function waitingDigestRows(records, drafts) {
  const saved = Array.isArray(records) ? records : [];
  const pending = Array.isArray(drafts) ? drafts : [];
  const pendingIds = new Set(pending.map((row) => row?.id).filter(Boolean));
  return latestInChain([...saved, ...pending]).filter((row) => pendingIds.has(row?.id) && row?.noLookback !== true);
}

/** One short line: the count and the Your grills link. No titles or verdicts. */
export function waitingImpactLine(count, decisionsUrl) {
  const n = Math.floor(Number(count) || 0);
  if (n < 1) return "";
  const head = n === 1 ? "1 grill is waiting for you to say what you decided" : `${n} grills are waiting for you to say what you decided`;
  return `${head}: ${decisionsUrl}`;
}

function byReviewThenId(a, b) {
  const left = reviewDay(a);
  const right = reviewDay(b);
  return left < right ? -1 : left > right ? 1 : String(a.id).localeCompare(String(b.id));
}

function openLookback(row) {
  return Boolean(reviewDay(row)) && (!hasLookback(row) || (row?.lookback?.early === true && row?.lookback?.confirmed !== true));
}

/**
 * Up to three un-reviewed look-backs for the digest.
 * Only the latest saved version of each revision chain is considered, matching Your grills.
 * Folding happens before the three-item cap so a replaced version cannot take a slot.
 * High-stakes rows due on or before the send day come first, including older overdue ones.
 * Newly due normal or low rows follow: due after the previous Friday and on or before this Friday,
 * so a look-back due on the send day is included that Friday and not again the next week.
 * Each group is sorted by review day, then id.
 */
export function newlyDueLookbacks(rows, startMs, endMs) {
  const startDay = isoDay(startMs);
  const endDay = isoDay(endMs);
  const open = latestInChain(Array.isArray(rows) ? rows : []).filter(openLookback);
  const high = open.filter((row) => reviewDay(row) <= endDay && stakesOf(row) === "high").sort(byReviewThenId);
  const newlyDue = open
    .filter((row) => {
      const review = reviewDay(row);
      return review > startDay && review <= endDay && stakesOf(row) !== "high";
    })
    .sort(byReviewThenId);
  return [...high, ...newlyDue].slice(0, IMPACT_LOOKBACK_CAP);
}

export function outcomeConfirmUrl(origin, id, value) {
  const url = new URL("/decisions", origin);
  url.searchParams.set("confirm", "outcome");
  url.searchParams.set("id", id);
  url.searchParams.set("value", value);
  url.searchParams.set("from", "email");
  return url.toString();
}

/** The note body. A zero count is left out. No verdict text. The detail line matches Your grills. */
export function impactDigestText({ changed, count, unknown = 0, doubted, flagged, lookbacks, waiting = 0, decisionsUrl, unsubscribeUrl, settingsUrl }) {
  const lines = [];
  if (count > 0) lines.push(`This week: ${changed} of ${count} grills changed your call.`);
  const detail = impactDetailLine({ unknown: Number(unknown) || 0, doubted: Number(doubted) || 0, flagged: Number(flagged) || 0 });
  if (detail) lines.push(detail);
  for (const item of lookbacks || []) {
    if (lines.length) lines.push("");
    lines.push(`Look-back due: ${item.label}`);
    if (item.card) lines.push(`Card: ${item.card}`);
    lines.push(`Held up: ${item.held}`);
    lines.push(`Didn't: ${item.no}`);
    lines.push(`Mixed: ${item.mixed}`);
  }
  const waitingLine = waitingImpactLine(waiting, decisionsUrl);
  if (waitingLine) {
    if (lines.length) lines.push("");
    lines.push(waitingLine);
  }
  lines.push("");
  lines.push(`Your grills → ${decisionsUrl}`);
  lines.push("");
  lines.push(`Unsubscribe: ${unsubscribeUrl}`);
  lines.push(`Email settings: ${settingsUrl}`);
  return `${lines.join("\n")}\n`;
}

/**
 * Why this account would get a Friday note, or null when there is nothing to say.
 * "impact" is this week's saved grills or a due look-back. "waiting" is only waiting grills.
 */
export function impactDigestKind(rows, window, drafts = []) {
  const counted = impactDigestRows(rows);
  const grills = weekGrills(counted, window.startMs, window.endMs);
  const due = newlyDueLookbacks(impactLookbackRows(rows), window.startMs, window.endMs);
  if (grills.length || due.length) return "impact";
  if (waitingDigestRows(rows, drafts).length) return "waiting";
  return null;
}

/**
 * One account's note for this week, or null when there is nothing new to say.
 * The counts are grillImpact on this week's grills only.
 * Records marked no look-back needed stay out of the weekly counts and the look-back list.
 * Look-back reminders use only the latest saved version of each revision chain.
 * Waiting grills add one count-and-link line, and a waiting-only account still qualifies.
 */
export function digestForAccount(rows, window, urls, drafts = []) {
  const counted = impactDigestRows(rows);
  const grills = weekGrills(counted, window.startMs, window.endMs);
  const due = newlyDueLookbacks(impactLookbackRows(rows), window.startMs, window.endMs);
  const waiting = waitingDigestRows(rows, drafts);
  if (!grills.length && !due.length && !waiting.length) return null;
  const summary = grillImpact(grills);
  const text = impactDigestText({
    changed: summary.changed,
    count: summary.count,
    unknown: summary.unknown,
    doubted: summary.doubted,
    flagged: summary.flagged,
    lookbacks: due.map((item) => ({
      label: briefTitle(item.brief || item.title || "") || shortDecision(item.title || ""),
      card: urls.card ? urls.card(item.id) : "",
      held: urls.outcome(item.id, "held"),
      no: urls.outcome(item.id, "no"),
      mixed: urls.outcome(item.id, "mixed"),
    })),
    waiting: waiting.length,
    decisionsUrl: urls.decisions,
    unsubscribeUrl: urls.unsubscribe,
    settingsUrl: urls.settings,
  });
  return { subject: IMPACT_EMAIL_SUBJECT, text, waitingOnly: !grills.length && !due.length };
}

export function sealImpactToken(accountId, secret, exp) {
  const body = Buffer.from(JSON.stringify({ id: String(accountId), exp: Number(exp) })).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function openImpactToken(token, secret, now) {
  if (typeof token !== "string" || !secret) return null;
  const split = token.lastIndexOf(".");
  if (split <= 0) return null;
  const body = token.slice(0, split);
  const mac = token.slice(split + 1);
  const expected = createHmac("sha256", secret).update(body).digest();
  let got;
  try {
    got = Buffer.from(mac, "base64url");
  } catch {
    return null;
  }
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  let claims;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!claims || typeof claims.id !== "string" || !claims.id || typeof claims.exp !== "number") return null;
  if (!(claims.exp > now)) return null;
  return { id: claims.id };
}

/** A fixed split by account id: about one in four is held out and not sent. The same every week. */
export function impactArm(accountId) {
  const byte = createHash("sha256").update(`weekly-email-v1:${String(accountId)}`).digest()[0];
  return byte % 4 === 0 ? "holdout" : "send";
}

export function impactExpKey(weekKey, part) {
  return `${IMPACT_EXP_PREFIX}:${weekKey}:${part}`;
}

/** The pilot Friday (after the 18:00 UTC send) in the last seven days, or null. */
export function emailReturnWeek(now = Date.now()) {
  for (let back = 0; back < 8; back += 1) {
    const at = now - back * DAY_MS;
    const day = new Date(at);
    if (day.getUTCDay() !== 5) continue;
    const key = isoDay(at);
    const sendAt = Date.parse(`${key}T18:00:00Z`);
    if (now < sendAt || now - sendAt >= 7 * DAY_MS) continue;
    if (key < IMPACT_PILOT_START || key > IMPACT_PILOT_LAST) return null;
    return key;
  }
  return null;
}

function armRow(ids, sets) {
  const row = { weeks: 0, returned: 0, activity: 0, tapOnly: 0 };
  for (const id of ids) {
    row.weeks += 1;
    const active = sets.grill.has(id) || sets.lookback.has(id);
    const tapped = sets.tap.has(id);
    if (active || tapped) row.returned += 1;
    if (active) row.activity += 1;
    else if (tapped) row.tapOnly += 1;
  }
  return row;
}

function add(a, b) {
  return { weeks: a.weeks + b.weeks, returned: a.returned + b.returned, activity: a.activity + b.activity, tapOnly: a.tapOnly + b.tapOnly };
}

/**
 * The pre-set readout. Ready once 30 people and 60 sends are reached and a full week has passed
 * after that Friday, or a week after the backstop. A return is a grill, a look-back or a Yes/No tap
 * within 7 days of a Friday; activity (grill or look-back) is kept apart from a tap alone.
 */
export function experimentReadout(weeks, totals, now = Date.now()) {
  let send = { weeks: 0, returned: 0, activity: 0, tapOnly: 0 };
  let holdout = { ...send };
  let waitingSend = { ...send };
  let waitingHoldout = { ...send };
  let otherSend = { ...send };
  let otherHoldout = { ...send };
  let split = false;
  let clicks = 0;
  for (const week of weeks || []) {
    const sets = { grill: new Set(week.grill || []), lookback: new Set(week.lookback || []), tap: new Set(week.tap || []) };
    send = add(send, armRow(week.send || [], sets));
    holdout = add(holdout, armRow(week.holdout || [], sets));
    if (Array.isArray(week.waitingSend) || Array.isArray(week.waitingHoldout)) {
      split = true;
      const waitingSendIds = new Set(week.waitingSend || []);
      const waitingHoldoutIds = new Set(week.waitingHoldout || []);
      waitingSend = add(waitingSend, armRow([...waitingSendIds], sets));
      waitingHoldout = add(waitingHoldout, armRow([...waitingHoldoutIds], sets));
      otherSend = add(otherSend, armRow((week.send || []).filter((id) => !waitingSendIds.has(id)), sets));
      otherHoldout = add(otherHoldout, armRow((week.holdout || []).filter((id) => !waitingHoldoutIds.has(id)), sets));
    }
    clicks += Number(week.clicks) || 0;
  }
  const recipients = Number(totals?.recipients) || 0;
  const sends = Number(totals?.sends) || 0;
  const unsubscribes = Number(totals?.unsubscribes) || 0;
  const reached = recipients >= IMPACT_DECISION.recipients && sends >= IMPACT_DECISION.sends;
  const settleFrom = reached && totals?.lastSendWeek ? totals.lastSendWeek : reached ? null : IMPACT_PILOT_LAST;
  const ready = Boolean(settleFrom) && now >= Date.parse(`${settleFrom}T18:00:00Z`) + 7 * DAY_MS;
  const guardrail = recipients > 0 && unsubscribes / recipients > IMPACT_DECISION.unsubscribeShare ? "pause" : "ok";
  const readout = { ready, reached, recipients, sends, unsubscribes, clicks, send, holdout, guardrail };
  if (split) {
    readout.waitingSend = waitingSend;
    readout.waitingHoldout = waitingHoldout;
    readout.otherSend = otherSend;
    readout.otherHoldout = otherHoldout;
  }
  return readout;
}

/** Every pilot Friday key up to now. */
export function pilotWeeksSoFar(now = Date.now()) {
  const keys = [];
  for (let at = Date.parse(`${IMPACT_PILOT_START}T18:00:00Z`); at <= now && isoDay(at) <= IMPACT_PILOT_LAST; at += 7 * DAY_MS) keys.push(isoDay(at));
  return keys;
}

/** Reads the test sets through a Redis command function, then the pre-set readout. Ids stay in memory. */
export async function readEmailExperiment(command, now = Date.now(), kindOf = null) {
  const weeks = [];
  let lastSendWeek = null;
  const seen = new Set();
  let sends = 0;
  let reachedAt = null;
  for (const key of pilotWeeksSoFar(now)) {
    const list = async (part) => {
      const got = await command(["SMEMBERS", impactExpKey(key, part)]);
      return Array.isArray(got) ? got.map(String) : [];
    };
    const week = { key, send: await list("send"), holdout: await list("holdout"), grill: await list("grill"), lookback: await list("lookback"), tap: await list("tap") };
    week.clicks = Number(await command(["GET", impactExpKey(key, "clicks")])) || 0;
    if (typeof kindOf === "function") {
      week.waitingSend = [];
      week.waitingHoldout = [];
      for (const id of week.send) {
        if ((await kindOf(id, key)) === "waiting") week.waitingSend.push(id);
      }
      for (const id of week.holdout) {
        if ((await kindOf(id, key)) === "waiting") week.waitingHoldout.push(id);
      }
    }
    weeks.push(week);
    for (const id of week.send) seen.add(id);
    sends += week.send.length;
    if (week.send.length) lastSendWeek = key;
    if (!reachedAt && seen.size >= IMPACT_DECISION.recipients && sends >= IMPACT_DECISION.sends) reachedAt = key;
  }
  const unsubscribes = Number(await command(["GET", IMPACT_UNSUB_KEY])) || 0;
  return experimentReadout(weeks, { recipients: seen.size, sends, unsubscribes, lastSendWeek: reachedAt || lastSendWeek }, now);
}
