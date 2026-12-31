/**
 * Weekly counts that are not users. Paid-intent is views and Notify me clicks while paid
 * plans are off. Free-to-paid is accounts that reached a paid checkout, once each.
 * Waitlist is sign-ups. Founding members are how many of the 100 numbers are assigned. Start views and tagged /start?ref= and /?ref= counts are top-of-funnel, not users.
 * Connect attempts and signed-in connects are MCP initialize calls between /start and a grill. They are not users.
 * The keys are the same strings the writers use. This file does not
 * import those writers, so the report can ship on its own. The waiting-only
 * email split loads hosted readers only when GRILL_RECORD_KEY is set.
 */
import { redisCommand } from "../api/_account.mjs";
import { isoDay, mcpDayKey } from "./hostedCore.mjs";
import { impactDigestWeek, readEmailExperiment } from "./impactDigest.mjs";

export const PAID_INTENT_KEYS = Object.freeze({
  pricing: "grill:metric:paid_intent_pricing",
  checkout: "grill:metric:paid_intent_checkout",
  notify: "grill:metric:paid_intent_notify",
});
export const FREE_TO_PAID_KEY = "grill:metric:free_to_paid";
export const WAITLIST_SIGNUPS_KEY = "grill:metric:waitlist_signup";
export const FOUNDING_COUNT_KEY = "grill:hosted:founding:count";
export const FUNNEL_KEYS = Object.freeze({
  grills: "grill:metric:funnel_grills",
  choices: "grill:metric:funnel_choices",
  lookbacksSet: "grill:metric:funnel_lookbacks_set",
  lookbacksDone: "grill:metric:funnel_lookbacks_done",
  choicesWithin24h: "grill:metric:funnel_choices:within24h",
});
export const IMPACT_EMAIL_KEYS = Object.freeze({
  lookbacks: "grill:metric:impact_email_lookbacks",
  unsubscribes: "grill:metric:impact_email_unsubscribes",
});
export const START_VIEWS_KEY = "grill:metric:start_views";
/** Same strings as hostedCore. An initialize with no sign-in, then one with a sign-in. */
export const MCP_CONNECT_KEY = "grill:metric:mcp_connect";
export const MCP_SIGNED_IN_KEY = "grill:metric:mcp_signed_in";
/** Same stages as hostedCore.mcpDayKey. Last 7 UTC days, including today. */
export const MCP_DAY_STAGES = Object.freeze([
  "initialize",
  "tools_list",
  "tools_call",
  "new_account",
  "initialize_no_account",
  "tools_list_no_account",
]);

/** Sum the last 7 UTC days of signed-in MCP funnel counts. Read-only. Missing keys are 0. */
export async function mcpSignedInDayTotals(command, now = Date.now()) {
  const totals = Object.fromEntries(MCP_DAY_STAGES.map((stage) => [stage, 0]));
  for (let i = 0; i < 7; i += 1) {
    const day = isoDay(now - i * 24 * 60 * 60 * 1000);
    for (const stage of MCP_DAY_STAGES) {
      totals[stage] += Number(await command(["GET", mcpDayKey(day, stage)])) || 0;
    }
  }
  return totals;
}
/**
 * Fixed channel labels for /start?ref= and /?ref=, always read and always listed first, in this
 * order. Any other label with a count is found by one bounded SCAN and listed after them.
 */
export const START_REF_LABELS = Object.freeze([
  "home",
  "askgrill",
  "hn",
  "smithery",
  "demo",
  "x",
  "readme",
  "notify",
  "data-flow",
  "how-we-test",
  "team-pilot",
  "grilled-plan",
  "mcpso",
  "pulsemcp",
  "lobehub",
  "cursordir",
]);

const START_REF_PREFIX = "grill:metric:start_ref:";
/**
 * Bounds of the SCAN that finds labels off the fixed list: the pattern, the keys the store looks
 * at per call, the most calls, and the most labels read. A cap that is hit is printed.
 */
export const START_REF_SCAN = Object.freeze({ match: `${START_REF_PREFIX}*`, count: 1000, maxCalls: 100, maxLabels: 100 });
const SCAN_NOTES = Object.freeze({
  capped: " (label scan capped: some labels not read)",
  failed: " (label scan failed: only the fixed labels read)",
});

/**
 * True for a label the writers make: the same rule as normalizeRef in api/_start.mjs, applied
 * to a key as stored. A key in capitals or with any other character is not a label.
 */
export function isRefLabel(label) {
  return typeof label === "string" && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(label);
}

/**
 * Labels off the fixed list that have a start_ref key, sorted. The scan stops after
 * maxCalls calls, or once it holds more than maxLabels labels, and then says it was capped.
 */
export async function scanStartRefLabels(command, limits = START_REF_SCAN) {
  const found = new Set();
  const done = (state) => ({ labels: [...found].sort().slice(0, limits.maxLabels), state });
  let cursor = "0";
  for (let calls = 0; calls < limits.maxCalls; calls += 1) {
    const reply = await command(["SCAN", cursor, "MATCH", limits.match, "COUNT", String(limits.count)]);
    if (!Array.isArray(reply) || !Array.isArray(reply[1])) throw new Error("unexpected SCAN reply");
    for (const key of reply[1]) {
      const label = String(key).startsWith(START_REF_PREFIX) ? String(key).slice(START_REF_PREFIX.length) : "";
      if (isRefLabel(label) && !START_REF_LABELS.includes(label)) found.add(label);
    }
    if (found.size > limits.maxLabels) return done("capped");
    cursor = String(reply[0] ?? "0");
    if (cursor === "0") return done("complete");
  }
  return done("capped");
}

/**
 * Installed tools that opted in to the usage ping and sent one, once per install. A number only.
 * api/_ping.mjs adds to it only while GRILL_PING_PEPPER is set, so 0 can mean "not set".
 */
export const INSTALL_PINGS_KEY = "grill:ping:unique";

/** The weekly email test in two lines, plus a waiting-only split when that split was read. Counts only. */
export function emailTestLines(test) {
  if (!test) return [];
  const rate = (row) => `${row.returned}/${row.weeks} returned (${row.activity} grill or look-back, ${row.tapOnly} tap only)`;
  const lines = [
    `email test: ${test.recipients} people, ${test.sends} sends, ${test.ready ? "ready to decide" : "not ready"}, guardrail ${test.guardrail}, clicks ${test.clicks}`,
    `email test arms: sent ${rate(test.send)} · held out ${rate(test.holdout)}`,
  ];
  if (test.waitingSend && test.waitingHoldout && test.otherSend && test.otherHoldout) {
    lines.push(
      `email test waiting-only: sent ${rate(test.waitingSend)} · held out ${rate(test.waitingHoldout)} · other weeks sent ${rate(test.otherSend)} · held out ${rate(test.otherHoldout)}`,
    );
  }
  return lines;
}

/** Classify eligible person-weeks from current records and drafts. No new stored field. */
async function emailWeekKind(env, fetchImpl) {
  const key = typeof env.GRILL_RECORD_KEY === "string" ? env.GRILL_RECORD_KEY.trim() : "";
  if (!key) return null;
  const hosted = await import("../api/_hosted.mjs");
  return async (accountId, weekKey) => {
    const week = impactDigestWeek(Date.parse(`${weekKey}T18:00:00Z`));
    return hosted.impactDigestKindForAccount(accountId, week, { env, fetch: fetchImpl });
  };
}

export async function readWeeklyMetrics(env = {}, fetchImpl = globalThis.fetch, now = Date.now()) {
  const url = typeof env.UPSTASH_REDIS_REST_URL === "string" ? env.UPSTASH_REDIS_REST_URL.trim() : "";
  const token = typeof env.UPSTASH_REDIS_REST_TOKEN === "string" ? env.UPSTASH_REDIS_REST_TOKEN.trim() : "";
  if (!url || !token) {
    const err = new Error("not configured");
    err.code = "unconfigured";
    throw err;
  }
  const command = redisCommand(env, fetchImpl);
  const n = async (key) => Number(await command(["GET", key])) || 0;
  const startRefs = {};
  const signupRefs = {};
  const firstGrillRefs = {};
  for (const label of START_REF_LABELS) {
    startRefs[label] = await n(`grill:metric:start_ref:${label}`);
    signupRefs[label] = await n(`grill:metric:signup_ref:${label}`);
    firstGrillRefs[label] = await n(`grill:metric:first_grill_ref:${label}`);
  }
  // A label off the fixed list is listed only with a count. Its sign-ups and first grills are read
  // too: the cookie carries any valid label, so those counts exist for it as well.
  const scan = await scanStartRefLabels(command).catch(() => ({ labels: [], state: "failed" }));
  for (const label of scan.labels) {
    const starts = await n(`grill:metric:start_ref:${label}`);
    if (starts <= 0) continue;
    startRefs[label] = starts;
    signupRefs[label] = await n(`grill:metric:signup_ref:${label}`);
    firstGrillRefs[label] = await n(`grill:metric:first_grill_ref:${label}`);
  }
  return {
    label: "Weekly metrics",
    // The UTC day of this reading, so two lines in metrics.jsonl can be told apart.
    date: new Date(now).toISOString().slice(0, 10),
    countsAsUsers: false,
    paidIntentPricing: await n(PAID_INTENT_KEYS.pricing),
    paidIntentCheckout: await n(PAID_INTENT_KEYS.checkout),
    paidIntentNotify: await n(PAID_INTENT_KEYS.notify),
    freeToPaid: await n(FREE_TO_PAID_KEY),
    waitlist: await n(WAITLIST_SIGNUPS_KEY),
    founding: await n(FOUNDING_COUNT_KEY),
    startViews: await n(START_VIEWS_KEY),
    startRefs,
    startRefScan: scan.state,
    signupRefs,
    firstGrillRefs,
    connectAttempts: await n(MCP_CONNECT_KEY),
    signedInConnects: await n(MCP_SIGNED_IN_KEY),
    grills: await n(FUNNEL_KEYS.grills),
    choices: await n(FUNNEL_KEYS.choices),
    choicesWithin24h: await n(FUNNEL_KEYS.choicesWithin24h),
    lookbacksSet: await n(FUNNEL_KEYS.lookbacksSet),
    lookbacksDone: await n(FUNNEL_KEYS.lookbacksDone),
    emailLookbacks: await n(IMPACT_EMAIL_KEYS.lookbacks),
    emailUnsubscribes: await n(IMPACT_EMAIL_KEYS.unsubscribes),
    installPings: await n(INSTALL_PINGS_KEY),
    emailTest: await readEmailExperiment(command, now, await emailWeekKind(env, fetchImpl).catch(() => null)).catch(() => null),
  };
}

function foundingShown(report) {
  const n = Math.floor(Number(report.founding) || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100, n);
}

/** Channel tags with a non-zero count, for one weekly line: the fixed labels in order, then the rest sorted. */
export function labeledRefLine(title, counts) {
  const others = Object.keys(counts ?? {})
    .filter((label) => isRefLabel(label) && !START_REF_LABELS.includes(label))
    .sort();
  const parts = [];
  for (const label of [...START_REF_LABELS, ...others]) {
    const n = Math.floor(Number(counts?.[label]) || 0);
    if (n > 0) parts.push(`${label} ${n}`);
  }
  return parts.length ? `${title}: ${parts.join(" · ")}` : `${title}: none`;
}

/** Channel tags with a non-zero count, for the weekly line, and a short note when the label scan was capped or failed. */
export function startRefLine(startRefs, scanState) {
  return `${labeledRefLine("start refs", startRefs)}${Object.hasOwn(SCAN_NOTES, scanState) ? SCAN_NOTES[scanState] : ""}`;
}

/** The lines a person reads. The JSON line is the same numbers, for metrics.jsonl. */
export function weeklyMetricLines(report) {
  return [
    `paid-intent pricing: ${report.paidIntentPricing}`,
    `paid-intent checkout: ${report.paidIntentCheckout}`,
    `paid-intent notify: ${report.paidIntentNotify}`,
    `free-to-paid: ${report.freeToPaid}`,
    `waitlist: ${report.waitlist ?? 0}`,
    `founding members: ${foundingShown(report)}/100`,
    `start views: ${report.startViews ?? 0}`,
    startRefLine(report.startRefs, report.startRefScan),
    labeledRefLine("signup refs", report.signupRefs),
    labeledRefLine("first grills", report.firstGrillRefs),
    `connect attempts: ${report.connectAttempts ?? 0}`,
    `signed-in connects: ${report.signedInConnects ?? 0}`,
    `grills: ${report.grills ?? 0}`,
    `choices logged: ${report.choices ?? 0}`,
    `choices within 24h: ${report.choicesWithin24h ?? 0} of ${report.grills ?? 0} verdicts`,
    `look-backs set: ${report.lookbacksSet ?? 0}`,
    `look-backs done: ${report.lookbacksDone ?? 0}`,
    `email look-backs: ${report.emailLookbacks ?? 0}`,
    `email unsubscribes: ${report.emailUnsubscribes ?? 0}`,
    ...emailTestLines(report.emailTest),
    `opt-in install pings: ${report.installPings ?? 0}`,
    JSON.stringify(report),
  ];
}
