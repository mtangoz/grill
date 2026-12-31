/**
 * Hosted Grill: the in-chat connector. Off unless GRILL_HOSTED=on.
 *
 * The judge is always scripts/judge.mjs with model openrouter/auto. This file never
 * sets JUDGE_MODEL and never passes a fallback model list. The company excluded is
 * the one that wrote the write-up, not whichever chat the person is sitting in.
 *
 * Request and response bodies are not logged. Errors return a fixed sentence and a
 * request id. A rejected bearer on /mcp logs the reason and public claims only:
 * never the token, and never an email.
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCappedKey, esc, managedKeySpendUsd, page, readManagedKey, removeManagedKey, setKeyLimit, setMonthlyLimit, WELCOME_HEADERS } from "./_pro.mjs";
import { autoChoiceKey, autoChoiceRecord, chargeAutoTopup, startTopupCheckout, topupPriceLabel } from "./_topup.mjs";
import { assignFoundingMember, foundingEntitled, foundingMemberLine, readFoundingNumber } from "./_founding.mjs";
import { countAccountRef, normalizeRef, refFromCookie, refOnceKey, refSetAt } from "./_start.mjs";
import { waitlistFormHtml } from "./_waitlist.mjs";
import { sendResendEmail } from "./_notify.mjs";
import {
  IMPACT_LOOKBACKS_KEY,
  IMPACT_UNSUB_KEY,
  digestForAccount,
  emailReturnWeek,
  impactArm,
  impactDigestKind,
  impactDigestWeek,
  impactExpKey,
  impactEmailOn,
  impactSentKey,
  openImpactToken,
  outcomeConfirmUrl,
  sealImpactToken,
} from "../scripts/impactDigest.mjs";
import {
  DEEPEN_OFF,
  DEEPEN_ONLY_BIG,
  deepenTestEnabled,
  judgeCommitEnabled,
  isThinGrill,
  normalizeDetail,
  appendRunNote,
  findRevisionTarget,
  nearIdenticalDecision,
  renderDeepen,
  renderLayers,
  stripSecrets,
} from "../scripts/judgeCore.mjs";
import {
  ACCOUNT_KEY_LIMIT,
  RELEASE_CHECKS_SCRIPT,
  RESERVE_CHECKS_SCRIPT,
  RESERVE_RUNNING_SCRIPT,
  REVIEW_BODY_MAX,
  TOUCH_REVIEW_KEY_SCRIPT,
  acceptStoredHash,
  accountKeyPepper,
  accountKeyShape,
  bearerAccountKey,
  hashAccountKey,
  mintAccountKey,
  reviewKeyIndex,
  reviewKeyLock,
  reviewKeyPublic,
  reviewKeyRecord,
} from "../scripts/accountKeyCore.mjs";
import {
  changeExample,
  changeSummary,
  changesText,
  changesView,
  decidedLine,
  decisionTitle,
  parseDecided,
  goalFromSubject,
  guardrailsFromSubject,
  addDays,
  isoDate,
  lookBack,
  reviewDateFor,
  outcomesForSaved,
  briefTitle,
  parseRecords,
  plainVerdict,
  predictionFromSubject,
  recordBlock,
  shortDecision,
} from "../scripts/reflection.mjs";
import {
  choiceWithSavedPoints,
  formatDayYear,
  grillSaidSentence,
  isNumberedReply,
  choiceWithLookback,
  listTitle,
  lookbackConfirm,
  lookbackDueLabel,
  numberedOptionsFromSubject,
  recordStory,
} from "../scripts/decisionStory.mjs";
import { extractLookbackCard } from "../scripts/lookbackCard.mjs";
import {
  CAP_RETRY_TEXT,
  CONSENT_TEXT,
  CREDIT_CACHE_MS,
  dailyLimitMessage,
  higherDailyEndedMessage,
  keyAllowanceText,
  monthlyCheckLimitMessage,
  MONTHLY_CHECK_ALLOWANCE,
  proSubscriptionStatus,
  DATA_FLOW_URL,
  EMAIL_CLAIMED_TEXT,
  HOSTED_INSTRUCTIONS,
  JOB_TTL_SECONDS,
  MAX_PASTE_CHARS,
  MAX_QUESTION_CHARS,
  JUDGE_PACKET_MAX,
  MAX_SUBJECT_CHARS,
  JUDGE_PAGE_UNVERIFIED_LINE,
  RECORDS_NOTE,
  RECORDS_QUESTION,
  RUNNING_JOB_LIMIT,
  CAP_COUNTER_TTL_SECONDS,
  allowlistAllows,
  openSignup,
  inviteCodeHash,
  inviteCodesEnabled,
  inviteOnlyText,
  normalizeInviteCode,
  parseInviteCodes,
  readStoredInviteMax,
  storedInviteListed,
  storedInvitesEnabled,
  authorForJudge,
  hostedFeedbackReply,
  companyLabel,
  independenceLine,
  onceDisclosureFor,
  calendarFeed,
  calendarTokenHash,
  calendarTokenShape,
  formatDay,
  dueForLookBack,
  dueForNudge,
  rankDueLookbacks,
  rankThisWeek,
  pinnedThisWeekCount,
  nextWeekStartDay,
  skippedThisWeek,
  groupExactAndLinked,
  digInPrompt,
  checkNowLine,
  sourceAppLine,
  waitingListLine,
  THIS_WEEK_PIN_MAX,
  stakesOf,
  classifyStakes,
  stakesTextFor,
  STAKES_TIERS,
  SNOOZE_DAYS,
  waitingDaysLeft,
  waitingDaysLeftLine,
  lookbackPromptFor,
  CHOICE_OPEN_PROMPT,
  WAITING_METRIC_KEYS,
  yourGrillsFooter,
  earlyRead,
  unconfirmedEarly,
  recordBrief,
  shownChoice,
  FUNNEL_KEYS,
  MCP_CONNECT_BODY_MAX,
  MCP_CONNECT_KEY,
  MCP_SIGNED_IN_KEY,
  MCP_DAY_TTL_SECONDS,
  mcpDayKey,
  acceptsMcpStream,
  isMcpInitialize,
  hasLookback,
  lookbackWhenLabel,
  dueReminderLine,
  newCalendarToken,
  capBlock,
  chargeableUsd,
  checksForCost,
  hostedAccountKey,
  keyLimitWithTopup,
  personSpendKey,
  serviceRevenueKey,
  serviceSpendKey,
  topupBalanceKey,
  topupSessionKey,
  autoTopupCeilingCents,
  autoTopupEnabled,
  autoTopupFailedText,
  autoTopupSpentKey,
  topupPack,
  topupsEnabled,
  checkOnceKey,
  completedGrill,
  dailyCheckKey,
  monthlyCheckKey,
  runFingerprint,
  runLockKey,
  chainIds,
  decisionHabits,
  decisionGroup,
  decisionType,
  decisionTypeId,
  decisionTypeLabel,
  decisionTakeaways,
  decisionSource,
  decisionSourceId,
  decisionSourceLabel,
  LOOKBACK_HOW,
  challengeKindList,
  impactLines,
  outcomeNoteText,
  scorecardLine,
  firstLookbackLine,
  DECISION_SOURCES,
  DECISION_TYPES,
  decryptString,
  encryptString,
  hostedEnabled,
  hostedStillRunningText,
  HOSTED_JUDGE_ATTEMPT_MS,
  HOSTED_JUDGE_DEADLINE_MS,
  NO_JOB_TEXT,
  provenanceLine,
  hostedTools,
  isoDay,
  isoMonth,
  previousIsoMonth,
  projectMonthEndMicros,
  usageReportText,
  USAGE_NO_ACCOUNT_TEXT,
  judgeFailureText,
  keyFromEnv,
  linkChains,
  latestInChain,
  earlierVersionCount,
  earlierVersionsLine,
  choiceWithin24h,
  lookbackOffer,
  lookupActivePro,
  lookbackStatus,
  mcpResource,
  negotiateProtocol,
  newJobCredential,
  parseJobCredential,
  protectedResourceMetadata,
  DAILY_GRILL_LIMIT,
  publicOrigin,
  queryHasToken,
  proDailyLimit,
  resolveDailyLimit,
  recordsForLookBack,
  lookBackTargets,
  lookbackAskText,
  lookbackLabel,
  lookbackSavedOneText,
  lookbackSavedText,
  lookbackSaves,
  lookbackWhichText,
  setLookback,
  PENDING_KEEP_DAYS,
  waitingGrillLine,
  WAITING_GRILL_HOW,
  RECORDS_OFF_DELETES_WAITING,
  RECORDS_OFF_NOTE,
  DELETE_ALL_ALSO_WAITING,
  savedConfirmation,
  serviceFailureText,
  signInUrl,
  sourceAppFromClient,
  PICK_UNSURE_TEXT,
  withYourGrillsFooter,
  isPersonaDetail,
  personaSimLine,
  withPersonaSimLine,
  PERSONA_SIM_PROMPT,
  allotGrill,
  allowanceLine,
  autoChargeNote,
  capPerson,
  checksResetLine,
  freeChecksCounterKey,
  freeChecksFor,
  freeChecksOffer,
  freeKeyUsd,
  howChecksLead,
  inviteAllowanceClause,
  moreChecksSummary,
  personCapUsd,
  accountKeyStoppedLine,
  usesLifetimeFreeChecks,
  toMicros,
  TYPICAL_GRILL_USD,
  wwwAuthenticate,
} from "../scripts/hostedCore.mjs";
import {
  buildFeedbackRecord,
  decryptJson,
  deleteFeedbackForAccount,
  encryptJson,
  reactionKey,
  storeFeedback,
} from "../scripts/feedbackCore.mjs";
import {
  FIRST_CHOICE_LIVE_KEY,
  OUTSIDE_LIVE_KEY,
  OUTSIDE_SEEN_KEY,
  cameBackOps,
  choiceOps,
  choicePick,
  consentShownOps,
  decisionsVisitOps,
  firstChoiceOps,
  followUpOps,
  countsAsOutside,
  firstGrillOps,
  firstGrillTime,
  hashFields,
  internalEmails,
  lookbackDateChange,
  lookbackDoneOps,
  lookbackPeopleChange,
  pickOps,
  recordsAnswerOps,
  secondGrillOps,
  signupGrilledOps,
  signupOps,
  utcDay,
  verdictCollectedOps,
} from "../scripts/outsideLoopCore.mjs";

const JUDGE = fileURLToPath(new URL("../scripts/judge.mjs", import.meta.url));
const CLERK_API = "https://api.clerk.com";
// Clerk Backend: GET /v1/users/{user_id}/oauth_access_tokens/oauth_agentid
const AGENTID_PROVIDER = "oauth_agentid";
// userinfo_endpoint from AgentID's openid-configuration.
const AGENTID_USERINFO = "https://auth.agentid.com/v0/userinfo";
const OWNER_CACHE_SECONDS = 10 * 60;
// A link the person may click to subscribe in Google Calendar. Grill's server never fetches it.
const GOOGLE_CALENDAR_SUBSCRIBE = "https://calendar.google.com/calendar/r";
// The public verdict page links here. The server does not fetch it.
const SHARE_HOME = "https://grillyour.ai/";
const VERSION = "0.2.0";
const jwksCache = new Map();
const userCache = new Map();
const creditCache = new Map();
// Accounts whose ref counts this process has settled, and until when: for good once both once-marks
// are known set, or for REF_RECHECK_MS when the sign-up is counted and no grill has completed yet.
const refCountedCache = new Map();
const REF_RECHECK_MS = 10 * 60 * 1000;
// Clerk's authorization-server documents, keyed by the upstream URL. Public metadata only.
const authMetadataCache = new Map();
// Company named on initialize, kept per sign-in subject and, under it, per client: the token's
// client id plus the User-Agent. A handshake is reused only by the client that made it.
// This process only. The grill request also reads User-Agent, so a different instance still sees that.
const clientHintBySub = new Map();
// The most clients remembered for one person. The oldest goes first.
const CLIENT_HINTS_PER_PERSON = 8;
// Whether this process has already written the day the outside counters went live.
let outsideLiveNoted = false;
// The last UTC day this process wrote as a day it handled an event with the internal list set.
let outsideSeenDay = "";
export const AUTH_METADATA_CACHE_MS = 60_000;

export function resetHostedCaches() {
  jwksCache.clear();
  userCache.clear();
  creditCache.clear();
  refCountedCache.clear();
  authMetadataCache.clear();
  clientHintBySub.clear();
  outsideLiveNoted = false;
  outsideSeenDay = "";
}

class Coded extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function logHosted(requestId, code) {
  console.error(`[grill-hosted] ${requestId} ${code}`);
}

function requestId() {
  return randomBytes(4).toString("hex");
}

function notFound() {
  return new Response("not found", {
    status: 404,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

function fixedError(id, status = 500, code = "") {
  return new Response(serviceFailureText(code, id), {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function unauthorized(origin) {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      "WWW-Authenticate": wwwAuthenticate(origin),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/** MCP Implementation.icons: the pitchfork mark, served from this same site. */
function serverIcons(origin) {
  return [
    { src: `${origin}/brand/icon-512.png`, mimeType: "image/png", sizes: ["512x512"] },
    { src: `${origin}/brand/icon-192.png`, mimeType: "image/png", sizes: ["192x192"] },
    { src: `${origin}/brand/favicon-32.png`, mimeType: "image/png", sizes: ["32x32"] },
  ];
}

function methodNotAllowed() {
  return new Response("That request isn't supported.", {
    status: 405,
    headers: { Allow: "GET, POST", "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** `__route` only selects a handler inside api/hosted.js. It is not a parameter of these handlers. */
function pageUrl(request) {
  const url = new URL(request.url);
  url.searchParams.delete("__route");
  return url;
}

function toolText(text, isError = false) {
  return { content: [{ type: "text", text }], isError };
}

function cookieValue(header, name) {
  const parts = String(header || "").split(";");
  for (const part of parts) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() !== name) continue;
    const raw = part.slice(i + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return "";
}

const rawBodyCache = new WeakMap();

/** The POST body, once. A later read on the same request returns the same bytes. */
async function readRawBody(request) {
  if (rawBodyCache.has(request)) return rawBodyCache.get(request);
  const raw = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
  rawBodyCache.set(request, raw);
  return raw;
}

async function redis(deps, args) {
  if (typeof deps.redis === "function") return deps.redis(args);
  const url = deps.env.UPSTASH_REDIS_REST_URL;
  const token = deps.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Coded("store");
  let res;
  try {
    res = await deps.fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      redirect: "error",
    });
  } catch {
    throw new Coded("store");
  }
  if (!res.ok) throw new Coded("store");
  const body = await res.json().catch(() => null);
  return body?.result ?? null;
}

async function noteFounding(email, deps) {
  try {
    return await assignFoundingMember((args) => redis(deps, args), email);
  } catch {
    return { ok: false, reason: "store" };
  }
}

async function foundingNumber(email, deps) {
  try {
    return await readFoundingNumber((args) => redis(deps, args), email);
  } catch {
    return null;
  }
}

function acctKey(id) {
  return hostedAccountKey(id);
}
/**
 * Grill owns the person ID. The sign-in provider's user ID only points at it, per
 * issuer, so a new provider or a new Clerk instance links back by verified email
 * instead of starting a fresh account.
 */
function identKey(env, sub) {
  const issuer = String(env.CLERK_ISSUER || "").trim().replace(/\/$/, "");
  const ns = createHash("sha256").update(issuer).digest("hex").slice(0, 16);
  return `grill:hosted:ident:${ns}:${sub}`;
}
/** Every provider link a person has, so deleting the account removes them all. */
function identsOf(id) {
  return `grill:hosted:idents:${id}`;
}
function personIndex(email) {
  return `grill:hosted:person:${createHash("sha256").update(String(email).trim().toLowerCase()).digest("hex")}`;
}
function emailIndex(email) {
  return `grill:hosted:email:${createHash("sha256").update(String(email).trim().toLowerCase()).digest("hex")}`;
}
function recordRedisKey(userId, id) {
  return `grill:hosted:record:${userId}:${id}`;
}
function recordIndex(userId) {
  return `grill:hosted:records:${userId}`;
}
function jobRedisKey(id) {
  return `grill:hosted:job:${id}`;
}
function runningKey(userId) {
  return `grill:hosted:running:${userId}`;
}
function pendingIndex(userId) {
  return `grill:hosted:pendings:${userId}`;
}
function pendingRedisKey(userId, id) {
  return `grill:hosted:pending:${userId}:${id}`;
}
const PENDING_TTL_SECONDS = PENDING_KEEP_DAYS * 24 * 60 * 60;
/**
 * Fields that a running grill changes live in their own keys, written with atomic
 * commands, so two grills finishing at once can't overwrite each other's copy of
 * the account record.
 */
function spendLogKey(userId) {
  return `grill:hosted:spendlog:${userId}`;
}
function disclosedKey(userId) {
  return `grill:hosted:disclosed:${userId}`;
}
/**
 * Marks that keep the outside counters to one count per person: the time of the account's first
 * grill that got a verdict, a yes once it was counted as having come back, and the day its
 * first look-back is counted under. A hash, written with atomic commands, like the keys above.
 * Never written for an account on the internal list, or while that list is unset.
 */
function outsideMarkKey(userId) {
  return `grill:hosted:outside:${userId}`;
}
function recordKeyRedisKey(userId) {
  return `grill:hosted:rkey:${userId}`;
}
/**
 * The first-arrival label an account was given after it was made (a chat sign-in, then a signed-in
 * page). Kept apart from the account and written with SET NX, so adopting it never rewrites the
 * account and cannot overwrite a change another request saved meanwhile. Deleted with the account.
 */
function lateRefKey(userId) {
  return `grill:hosted:ref:${userId}`;
}
/** Seven days: long enough for a chat sign-in and a later first grill, short enough to stay brief. */
export const PENDING_REF_TTL_SECONDS = 7 * 24 * 60 * 60;
/**
 * A first-touch label held only until a cookieless MCP call can store it on the account.
 * The key is a hash of the issuer and the sign-in id. The value is the allowlisted label only.
 */
function pendingRefKey(env, sub) {
  const id = String(sub || "").trim();
  if (!id) return "";
  const issuer = String(env?.CLERK_ISSUER || "").trim().replace(/\/$/, "");
  return `grill:hosted:refpending:${createHash("sha256").update(`${issuer}\n${id}`).digest("hex")}`;
}
/** The calendar link, by the hash of its secret: which account, and whether titles are on. */
function calendarFeedKey(hash) {
  return `grill:hosted:calfeed:${hash}`;
}
/** The account's current calendar link hash, so off, reset and delete can find it. */
function calendarOfKey(userId) {
  return `grill:hosted:calof:${userId}`;
}
/** Public snapshot for one opted-in record. The token is the key, and the value is only the two public lines. */
function shareKey(token) {
  return `grill:hosted:share:${token}`;
}
/** Which token belongs to this record, so the owner can show the link and stop sharing. Not the snapshot. */
function shareOfKey(userId, recordId) {
  return `grill:hosted:shareof:${userId}:${recordId}`;
}
/** Set once a UTC day when grill_decided showed the look-back line. */
function remindedKey(userId, day) {
  return `grill:hosted:reminded:${userId}:${day}`;
}
/** A redeemed invite, keyed by a hash of the email. The value is a hash of the code, never the code. */
function inviteGrantKey(email) {
  return `grill:hosted:invite:grant:${createHash("sha256").update(String(email || "").trim().toLowerCase()).digest("hex")}`;
}
function inviteUsesKey(code) {
  return `grill:hosted:invite:uses:${inviteCodeHash(code)}`;
}
const SPEND_LOG_MAX = 400;
/**
 * Active-user counts for the operator's metrics summary. Each key is an Upstash HyperLogLog:
 * it holds an approximate count of distinct members and cannot list them back. The member is
 * a keyed hash (HMAC-SHA256) of the person the starter cap belongs to, salted with
 * GRILL_METRICS_SALT (or GRILL_RECORD_KEY when that isn't set), so it isn't an email, an
 * account id, or a hash anyone could match to an email without the salt. No content, no model.
 */
const ACTIVE_TTL_SECONDS = { day: 120 * 86400, week: 400 * 86400, month: 800 * 86400 };
export function isoWeek(ms = Date.now()) {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}
export function activeKeys(ms = Date.now()) {
  return {
    day: `grill:hosted:active:day:${isoDay(ms)}`,
    week: `grill:hosted:active:week:${isoWeek(ms)}`,
    month: `grill:hosted:active:month:${isoMonth(ms)}`,
  };
}
export function activeMember(person, env = {}) {
  const salt = String(env.GRILL_METRICS_SALT || env.GRILL_RECORD_KEY || "").trim();
  if (!salt || !person) return "";
  return createHmac("sha256", salt).update(`active:${String(person).trim().toLowerCase()}`).digest("hex").slice(0, 32);
}
/** Best effort: a counting failure never blocks or fails a tool call. */
async function countActive(account, deps) {
  try {
    const member = activeMember(capPerson(account), deps.env);
    if (!member) return;
    const keys = activeKeys(typeof deps.now === "number" ? deps.now : Date.now());
    for (const period of ["day", "week", "month"]) {
      await redis(deps, ["PFADD", keys[period], member]);
      await redis(deps, ["EXPIRE", keys[period], String(ACTIVE_TTL_SECONDS[period])]);
    }
  } catch {
    // ignored on purpose
  }
}
/**
 * The run a retry should join. The lock holds a salted fingerprint, not the decision.
 * With no server secret there is no lock, and each completed grill counts on its own.
 */
async function claimRun(account, subject, runId, deps) {
  const fingerprint = runFingerprint(account.id, subject, deps.env);
  if (!fingerprint) return runId;
  const key = runLockKey(account.id, fingerprint);
  const won = await redis(deps, ["SET", key, runId, "NX", "EX", String(JOB_TTL_SECONDS)]);
  if (won === "OK") return runId;
  const existing = await redis(deps, ["GET", key]);
  return typeof existing === "string" && /^[0-9a-f]{32}$/.test(existing) ? existing : runId;
}

/** One completed grill. A second finish of the same run, a follow-up and a poll do not get here. */
async function countCompletedCheck(account, deps, runId, { sourceApp = "", spendRows = 0, checksReserved = false } = {}) {
  if (!runId) return;
  const once = await redis(deps, ["SET", checkOnceKey(runId), "1", "NX", "EX", String(JOB_TTL_SECONDS)]);
  if (once !== "OK") return;
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const monthKey = monthlyCheckKey(account.id, isoMonth(now));
  const dayKey = dailyCheckKey(account.id, isoDay(now));
  // A review that already reserved these counters must not add them again.
  if (!checksReserved) {
    await redis(deps, ["INCR", monthKey]);
    await redis(deps, ["EXPIRE", monthKey, String(CAP_COUNTER_TTL_SECONDS)]);
    await redis(deps, ["INCR", dayKey]);
    await redis(deps, ["EXPIRE", dayKey, String(2 * 24 * 60 * 60)]);
  }
  await countFunnel(deps, FUNNEL_KEYS.grills);
  try {
    await withLateRef(account, deps);
    await countAccountRef((args) => redis(deps, args), account, deps.env, "grill");
  } catch {
    // A missed count is not a failed grill. A later signed-in page tries again.
    refCountedCache.delete(account.id);
    noteRefCountFailed();
  }
  await markEmailReturn(account, deps, "grill");
  await countOutsideGrill(account, deps, { sourceApp, spendRows });
}

/** A funnel step. The value is 1. The key is a fixed name. A missed count does not fail the grill. */
async function countFunnel(deps, key) {
  try {
    await redis(deps, ["INCR", key]);
  } catch {
    // ignored on purpose
  }
}

/**
 * A signed-in MCP step for one UTC day. Best effort: a missed count never fails the request.
 * The first write sets a TTL of about 120 days. Later writes leave that TTL alone.
 */
async function countMcpDay(deps, stage) {
  const key = mcpDayKey(isoDay(nowOf(deps)), stage);
  if (!key) return;
  try {
    await redis(deps, ["INCR", key]);
    await redis(deps, ["EXPIRE", key, String(MCP_DAY_TTL_SECONDS), "NX"]);
  } catch {
    // ignored on purpose
  }
}

/**
 * True when this Clerk sub already maps to a Grill person. One read of the existing
 * ident link. A failed read returns null, and the no-account count is skipped.
 */
async function signedInHasPerson(deps, sub) {
  try {
    const known = await redis(deps, ["GET", identKey(deps.env, sub)]);
    return typeof known === "string" && known.length > 0;
  } catch {
    return null;
  }
}

async function countSignedInMcpStage(deps, sub, stage) {
  await countMcpDay(deps, stage);
  if (stage !== "initialize" && stage !== "tools_list") return;
  const hasPerson = await signedInHasPerson(deps, sub);
  if (hasPerson === false) await countMcpDay(deps, `${stage}_no_account`);
}

// ── Outside counters ─────────────────────────────────────────────────────────
// Whole numbers, written when the event happens, inside the person's own request, and only for
// an account that is not on the operator's internal list. With that list unset, nothing below
// writes anything. The rules are in scripts/outsideLoopCore.mjs. Every write is best effort:
// a missed count never fails the request it rides on.

function nowOf(deps) {
  return typeof deps.now === "number" ? deps.now : Date.now();
}

/**
 * Whether this account's events are counted. Once per process it also writes the day the
 * counters went live, so the readout can tell "nobody yet" from "the list was never set".
 * Once per process per day it writes that day as the last one an event was handled with the
 * list set. The readout cannot see the server's settings: if the list is unset later, that
 * day stops moving, and the readout can show it. Both are a day and nothing else.
 */
async function outsideGate(account, deps) {
  if (!internalEmails(deps.env)) return false;
  const today = isoDay(nowOf(deps));
  if (!outsideLiveNoted) {
    try {
      await redis(deps, ["SET", OUTSIDE_LIVE_KEY, today, "NX"]);
      await redis(deps, ["SET", FIRST_CHOICE_LIVE_KEY, today, "NX"]);
      outsideLiveNoted = true;
    } catch {
      // Tried again on the next event. A missed mark does not stop the count.
    }
  }
  if (today > outsideSeenDay) {
    try {
      await redis(deps, ["SET", OUTSIDE_SEEN_KEY, today]);
      outsideSeenDay = today;
    } catch {
      // Tried again on the next event.
    }
  }
  return countsAsOutside(account, deps.env);
}

async function addOutside(deps, ops) {
  await Promise.all(
    ops.map(async ([key, field, by]) => {
      try {
        await redis(deps, ["HINCRBY", key, field, String(by)]);
      } catch {
        // ignored on purpose
      }
    }),
  );
}

/**
 * A grill that got a verdict. The first one files the person under that day and that app.
 * A later one, 20 hours or more after it, files them once as having come back.
 */
async function countOutsideGrill(account, deps, { sourceApp = "", spendRows = 0 } = {}) {
  try {
    if (!(await outsideGate(account, deps))) return;
    const now = nowOf(deps);
    const key = outsideMarkKey(account.id);
    const marks = hashFields(await redis(deps, ["HGETALL", key]));
    let firstAt = Date.parse(marks.first || "");
    if (!Number.isFinite(firstAt)) {
      // An account that grilled before counting began is filed under the day it started.
      // Its own spend log holds that time already. A new account has only the row just added.
      let oldest = "";
      if (spendRows > 1) {
        try {
          oldest = JSON.parse(await redis(deps, ["LINDEX", spendLogKey(account.id), "0"]))?.at || "";
        } catch {
          oldest = "";
        }
      }
      firstAt = firstGrillTime(now, oldest);
      const won = await redis(deps, ["HSETNX", key, "first", new Date(firstAt).toISOString()]);
      // Two grills finishing together: the one that set the mark counts.
      if (Number(won) !== 1) return;
      await addOutside(deps, firstGrillOps(deps.env, account, { firstAt, app: sourceApp }));
    }
    if (marks.back) return;
    const back = cameBackOps(deps.env, account, { firstAt, now });
    if (!back.length) return;
    if (Number(await redis(deps, ["HSETNX", key, "back", "1"])) !== 1) return;
    await addOutside(deps, back);
  } catch {
    // ignored on purpose
  }
}

/** One outside event, as counter writes. Best effort, and only after the gate. */
async function countOutsideEvent(account, deps, build) {
  try {
    if (!(await outsideGate(account, deps))) return;
    const ops = build();
    if (ops.length) await addOutside(deps, ops);
  } catch {
    // ignored on purpose
  }
}

/**
 * A grill call that is about to reach the judge. The first one notes its time, using an older
 * grill already in the spend log when there is one, and marks that sign-up as having grilled.
 * A later one counts when it is the same day as that first call, and when it is within 7 days.
 */
async function countOutsideGrillCall(account, deps) {
  try {
    if (!(await outsideGate(account, deps))) return;
    const now = nowOf(deps);
    const key = outsideMarkKey(account.id);
    const won = Number(await redis(deps, ["HSETNX", key, "call1", new Date(now).toISOString()]));
    if (won === 1) {
      let oldest = "";
      try {
        const raw = await redis(deps, ["LINDEX", spendLogKey(account.id), "0"]);
        if (typeof raw === "string" && raw) oldest = JSON.parse(raw)?.at || "";
      } catch {
        oldest = "";
      }
      const firstAt = firstGrillTime(now, oldest);
      if (firstAt !== now) {
        // This call is a later grill. The mark keeps the real first time, and the call counts
        // when that first time is still inside the same day or the 7 days.
        await redis(deps, ["HSET", key, "call1", new Date(firstAt).toISOString()]);
        await addOutside(deps, secondGrillOps(deps.env, account, { firstAt, now }));
      }
      const signed = String((await redis(deps, ["HGET", key, "signed"])) || "");
      const grilled = signupGrilledOps(deps.env, account, { signed });
      if (grilled.length && Number(await redis(deps, ["HSETNX", key, "grilled", "1"])) === 1) await addOutside(deps, grilled);
      return;
    }
    const firstAt = Date.parse(String((await redis(deps, ["HGET", key, "call1"])) || ""));
    await addOutside(deps, secondGrillOps(deps.env, account, { firstAt, now }));
  } catch {
    // ignored on purpose
  }
}

/** An outside account was just created. The mark is the sign-up day, and nothing else. */
async function countOutsideSignup(account, deps) {
  try {
    if (!(await outsideGate(account, deps))) return;
    const now = nowOf(deps);
    const key = outsideMarkKey(account.id);
    if (Number(await redis(deps, ["HSETNX", key, "signed", utcDay(now)])) !== 1) return;
    await addOutside(deps, signupOps(deps.env, account, { now }));
  } catch {
    // ignored on purpose
  }
}

/** The records question was shown, in chat or on the judge page. */
async function countOutsideConsentShown(account, deps) {
  await countOutsideEvent(account, deps, () => consentShownOps(deps.env, account, { now: nowOf(deps) }));
}

/** A signed-in GET of /decisions, the list or one decision. Not an export or a confirm page. */
async function countOutsideDecisionsVisit(account, deps) {
  await countOutsideEvent(account, deps, () => decisionsVisitOps(deps.env, account, { now: nowOf(deps) }));
}

/** A finished verdict came back through grill_result, or a later more, options or full layer. */
async function countOutsideCollected(account, deps, detail, text, isError) {
  if (isError) return;
  const body = String(text || "").trim();
  if (!body || body.startsWith("Still grilling")) return;
  const now = nowOf(deps);
  if (detail === "brief") {
    await countOutsideEvent(account, deps, () => verdictCollectedOps(deps.env, account, { now }));
    return;
  }
  await countOutsideEvent(account, deps, () => followUpOps(deps.env, account, { detail, now }));
}

/** One of the four quick picks. The words of the choice are not stored here. */
async function countOutsidePick(account, deps, pick) {
  await countOutsideEvent(account, deps, () => pickOps(deps.env, account, { pick, now: nowOf(deps) }));
}

/** The first yes or no to the records question. */
async function countOutsideRecordsAnswer(account, deps, keep) {
  try {
    if (!(await outsideGate(account, deps))) return;
    await addOutside(deps, recordsAnswerOps(deps.env, account, { keep, now: nowOf(deps) }));
  } catch {
    // ignored on purpose
  }
}

async function countOutsideChoice(account, deps) {
  try {
    if (!(await outsideGate(account, deps))) return;
    const now = nowOf(deps);
    await addOutside(deps, choiceOps(deps.env, account, { now }));
    // Once per person: the first save within 14 days of their first grill.
    const key = outsideMarkKey(account.id);
    const marks = hashFields(await redis(deps, ["HGETALL", key]));
    if (marks.chose) return;
    const first = firstChoiceOps(deps.env, account, { firstAt: Date.parse(marks.first || ""), now });
    if (!first.length) return;
    if (Number(await redis(deps, ["HSETNX", key, "chose", "1"])) !== 1) return;
    await addOutside(deps, first);
  } catch {
    // ignored on purpose
  }
}

/**
 * A look-back date was set, moved or switched off on `row`. This sets the day the look-back is
 * counted under on the row, and returns the counter writes to run once the row is saved.
 * `rows` is every saved record of this person, with this row among them: all already open for
 * the person's own request.
 */
async function outsideLookbackDate(account, deps, row, review, rows) {
  const nothing = async () => {};
  try {
    if (!(await outsideGate(account, deps))) return nothing;
    const now = nowOf(deps);
    const left = row.lookbackDueDay || "";
    // A record answered before the first-answer time was kept has a look-back and no such time.
    // It is done all the same: its next answer is a second one, and would never be counted.
    const done = Boolean(row.lookbackFirstAt) || hasLookback(row);
    const change = lookbackDateChange(deps.env, account, { counted: left, review, done, now });
    if (change.counted === left) return nothing;
    if (change.counted) row.lookbackDueDay = change.counted;
    else delete row.lookbackDueDay;
    return async () => {
      try {
        await addOutside(deps, change.ops);
        const key = outsideMarkKey(account.id);
        const mark = String((await redis(deps, ["HGET", key, "lookback"])) || "");
        const days = rows.map((item) => item.lookbackDueDay || "");
        const people = lookbackPeopleChange(deps.env, account, { mark, days, left, now });
        if (people.mark === mark) return;
        if (!mark) {
          if (Number(await redis(deps, ["HSETNX", key, "lookback", people.mark])) !== 1) return;
        } else if (people.mark) await redis(deps, ["HSET", key, "lookback", people.mark]);
        else await redis(deps, ["HDEL", key, "lookback"]);
        await addOutside(deps, people.ops);
      } catch {
        // ignored on purpose
      }
    };
  } catch {
    return nothing;
  }
}

/** The first look-back answer on a record. `first` is what setLookback returned. */
async function countOutsideLookbackDone(account, deps, row, first) {
  try {
    if (first !== true || !row.lookbackDueDay) return;
    if (!(await outsideGate(account, deps))) return;
    await addOutside(deps, lookbackDoneOps(deps.env, account, { first, counted: row.lookbackDueDay, now: nowOf(deps) }));
  } catch {
    // ignored on purpose
  }
}

/** A pilot count. The number only: no address, no title, no cost. */
async function countImpactMetric(deps, key, label) {
  try {
    const n = Number(await redis(deps, ["INCR", key])) || 0;
    console.log(`[grill-impact] ${label} ${n}`);
  } catch {
    // A missed count does not block the page or the send.
  }
}

/** The weekly email test: this account came back within 7 days of a Monday. The id stays in Redis only. */
async function markEmailReturn(account, deps, kind) {
  try {
    const now = typeof deps.now === "number" ? deps.now : Date.now();
    const week = emailReturnWeek(now);
    if (!week || !account?.id) return;
    const key = impactExpKey(week, kind);
    await redis(deps, ["SADD", key, String(account.id)]);
    await redis(deps, ["EXPIRE", key, String(180 * 24 * 60 * 60)]);
  } catch {
    // A missed mark does not block the page or the grill.
  }
}

async function addToExpSet(deps, weekKey, part, id) {
  try {
    const key = impactExpKey(weekKey, part);
    await redis(deps, ["SADD", key, String(id)]);
    await redis(deps, ["EXPIRE", key, String(180 * 24 * 60 * 60)]);
  } catch {
    // A missed mark does not block the send.
  }
}

async function dailyChecksUsed(account, deps) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  return Number(await redis(deps, ["GET", dailyCheckKey(account.id, isoDay(now))])) || 0;
}

/** The number support and the account pages read. Not the per-day attempt counter. */
async function readMonthlyChecks(account, deps) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  return Number(await redis(deps, ["GET", monthlyCheckKey(account.id, isoMonth(now))])) || 0;
}

async function loadJwks(url, fetchImpl) {
  const hit = jwksCache.get(url);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.keys;
  const res = await fetchImpl(url, { redirect: "error" });
  if (!res.ok) throw new Coded("jwks");
  const body = await res.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  jwksCache.set(url, { at: Date.now(), keys });
  return keys;
}

function blankAuthClaims() {
  return { iss: "", aud: "", azp: "", client_id: "", exp: null, expired: false };
}

/**
 * Claims that may be written when a bearer is rejected. The 60 second leeway
 * matches the check below. Email, subject and every other claim are left out.
 */
function jwtPublicClaims(payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  const exp = typeof body.exp === "number" ? body.exp : null;
  const now = Math.floor(Date.now() / 1000);
  let aud = "";
  if (typeof body.aud === "string") aud = body.aud;
  else if (Array.isArray(body.aud)) aud = body.aud.filter((item) => typeof item === "string");
  return {
    iss: typeof body.iss === "string" ? body.iss : "",
    aud,
    azp: typeof body.azp === "string" ? body.azp : "",
    client_id: typeof body.client_id === "string" ? body.client_id : "",
    exp,
    expired: exp === null || exp + 60 < now,
  };
}

function authRejectLog(request, reason, claims) {
  const safe = claims || blankAuthClaims();
  const ua = String(request.headers.get("user-agent") || "").replace(/[\r\n]+/g, " ").slice(0, 300);
  return `[grill-hosted] auth-reject ${JSON.stringify({
    reason,
    iss: safe.iss,
    aud: safe.aud,
    azp: safe.azp,
    client_id: safe.client_id,
    exp: safe.exp,
    expired: safe.expired === true,
    user_agent: ua,
  })}`;
}

/** One warning line for a presented bearer that did not verify. */
function logBearerReject(request, reason, claims) {
  const text = authRejectLog(request, reason, claims);
  console.warn(text);
}

function jwtFail(reason, claims) {
  return { reason, claims: claims || blankAuthClaims() };
}

/** RS256 signature against the Clerk JWKS. Returns the payload, or null. Claims are not checked here. */
async function verifiedPayload(token, jwksUrl, fetchImpl) {
  const checked = await readSignedPayload(token, jwksUrl, fetchImpl);
  return checked.payload || null;
}

async function readSignedPayload(token, jwksUrl, fetchImpl) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return jwtFail("malformed");
  const [h64, p64, s64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(h64, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(p64, "base64url").toString("utf8"));
  } catch {
    return jwtFail("malformed");
  }
  const claims = jwtPublicClaims(payload);
  if (header.alg !== "RS256" || !header.kid) return jwtFail("alg", claims);
  const keys = await loadJwks(jwksUrl, fetchImpl);
  const jwk = keys.find((key) => key.kid === header.kid) || null;
  if (!jwk) return jwtFail("kid", claims);
  const cryptoKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, Buffer.from(s64, "base64url"), Buffer.from(`${h64}.${p64}`));
  if (!ok) return jwtFail("signature", claims);
  return { payload };
}

/** Payload when the token is accepted, otherwise null. Page sign-in uses this. */
async function verifyJwt(token, options) {
  const checked = await checkJwt(token, options);
  return checked.payload || null;
}

async function checkJwt(token, { issuer, jwksUrl, resource, fetchImpl, requireAudience }) {
  const signed = await readSignedPayload(token, jwksUrl, fetchImpl);
  if (!signed.payload) return signed.reason ? signed : jwtFail("malformed");
  const payload = signed.payload;
  const claims = jwtPublicClaims(payload);
  const iss = String(payload.iss || "").replace(/\/$/, "");
  const want = String(issuer || "").replace(/\/$/, "");
  if (!want || iss !== want) return jwtFail("issuer", claims);
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + 60 < now) {
    claims.expired = true;
    return jwtFail("expired", claims);
  }
  claims.expired = false;
  if (typeof payload.nbf === "number" && payload.nbf - 60 > now) return jwtFail("nbf", claims);
  if (typeof payload.sub !== "string" || !payload.sub) return jwtFail("sub", claims);
  if (requireAudience) {
    const aud = Array.isArray(payload.aud) ? payload.aud : typeof payload.aud === "string" ? [payload.aud] : [];
    if (!aud.includes(resource)) return jwtFail("audience", claims);
  }
  return { payload };
}

function jwksUrl(env) {
  if (typeof env.CLERK_JWKS_URL === "string" && env.CLERK_JWKS_URL.trim()) return env.CLERK_JWKS_URL.trim();
  const issuer = String(env.CLERK_ISSUER || "").replace(/\/$/, "");
  return issuer ? `${issuer}/.well-known/jwks.json` : "";
}

async function clerkUser(userId, deps) {
  const hit = userCache.get(userId);
  if (hit && Date.now() - hit.at < CREDIT_CACHE_MS) return hit.user;
  const secret = deps.env.CLERK_SECRET_KEY;
  if (!secret) throw new Coded("clerk");
  const res = await deps.fetch(`${CLERK_API}/v1/users/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${secret}` },
    redirect: "error",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Coded("clerk");
  const user = await res.json();
  userCache.set(userId, { at: Date.now(), user });
  return user;
}

function verifiedEmail(user) {
  const emails = Array.isArray(user?.email_addresses) ? user.email_addresses : [];
  const primary = emails.find((row) => row.id === user.primary_email_address_id) || emails[0];
  if (!primary || primary.verification?.status !== "verified") return "";
  return String(primary.email_address || "").trim().toLowerCase();
}

function cleanEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || email.length > 320 || !/^[^@\s]+@[^@\s]+$/.test(email)) return "";
  return email;
}

/** Clerk's AgentID connection. The strategy on the external account is oauth_agentid. */
function agentIdSignIn(user) {
  const accounts = Array.isArray(user?.external_accounts) ? user.external_accounts : [];
  return accounts.some((row) => {
    const provider = String(row?.provider || "");
    const strategy = String(row?.verification?.strategy || "");
    return provider === AGENTID_PROVIDER || strategy === AGENTID_PROVIDER;
  });
}

function ownerCacheKey(userId) {
  return `grill:hosted:owner:${userId}`;
}

function scopeNames(scopes) {
  if (Array.isArray(scopes)) return scopes.map((item) => String(item).trim()).filter(Boolean);
  if (typeof scopes === "string" && scopes.trim()) return scopes.split(/[\s,]+/).filter(Boolean);
  return null;
}

/** Clerk returns a list, or `{ data: [...] }` on the current API. The token is not kept. */
function agentIdAccessToken(body) {
  const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
  const row = rows[0];
  const token = typeof row?.token === "string" ? row.token.trim() : "";
  if (!token) return "";
  const scopes = scopeNames(row?.scopes);
  if (scopes && !scopes.includes("owner_email")) return "";
  return token;
}

/**
 * The human owner's email, from AgentID, for an agent whose own email is not
 * already allowed. Empty means not allowed: a failed call, no token, no
 * owner_email scope, a missing address, or an owner email that is not verified.
 * The token is not stored and not logged.
 */
async function readOwnerEmail(userId, deps) {
  const secret = deps.env.CLERK_SECRET_KEY;
  if (!secret || !userId) return "";
  let tokenRes;
  try {
    tokenRes = await deps.fetch(`${CLERK_API}/v1/users/${encodeURIComponent(userId)}/oauth_access_tokens/${AGENTID_PROVIDER}`, {
      headers: { Authorization: `Bearer ${secret}` },
      redirect: "error",
    });
  } catch {
    return "";
  }
  if (!tokenRes.ok) return "";
  const token = agentIdAccessToken(await tokenRes.json().catch(() => null));
  if (!token) return "";
  let infoRes;
  try {
    infoRes = await deps.fetch(AGENTID_USERINFO, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
    });
  } catch {
    return "";
  }
  if (!infoRes.ok) return "";
  const info = await infoRes.json().catch(() => null);
  if (info?.owner_email_verified !== true) return "";
  return cleanEmail(info?.owner_email);
}

/** Remember the owner lookup for ten minutes, including a miss, so it is not repeated on every request. */
async function cachedOwnerEmail(userId, deps) {
  const key = ownerCacheKey(userId);
  try {
    const cached = await redis(deps, ["GET", key]);
    if (cached === "-") return "";
    const email = typeof cached === "string" ? cleanEmail(cached) : "";
    if (email) return email;
  } catch {
    // A store miss is not a grant. Ask AgentID for this request.
  }
  const owner = await readOwnerEmail(userId, deps);
  try {
    await redis(deps, ["SET", key, owner || "-", "EX", OWNER_CACHE_SECONDS]);
  } catch {
    // This request still uses the answer it just got.
  }
  return owner;
}

/**
 * Allowed when their own verified email is on the list, or when an AgentID
 * sign-in names a verified owner email that is. The owner is looked up only
 * for an AgentID sign-in whose own email is not already allowed. `human` is
 * the email the starter cap is keyed to: the owner for an agent admitted that
 * way, otherwise their own email.
 */
/** True when this email redeemed a code that is still on GRILL_INVITE_CODES or still in the codes store. */
async function inviteGrantAllows(email, deps) {
  const who = cleanEmail(email);
  if (!who) return false;
  const raw = await redis(deps, ["GET", inviteGrantKey(who)]);
  if (typeof raw !== "string" || !/^[a-f0-9]{64}$/.test(raw)) return false;
  const known = new Set(parseInviteCodes(deps.env).map((row) => inviteCodeHash(row.code)));
  if (known.has(raw)) return true;
  return storedInviteListed((args) => redis(deps, args), raw);
}

async function admit(user, deps, userId) {
  const email = verifiedEmail(user);
  if (!email) return { email: "", human: "", allowed: false };
  const listed = (who) => !openSignup(deps.env) && allowlistAllows(who, deps.env);
  let human = email;
  let allowed = false;
  let founding = false;
  if (!agentIdSignIn(user) || allowlistAllows(email, deps.env)) {
    const coded = await inviteGrantAllows(email, deps);
    allowed = allowlistAllows(email, deps.env) || coded;
    founding = listed(email) || coded;
  } else if (await inviteGrantAllows(email, deps)) {
    allowed = true;
    founding = true;
  } else {
    const owner = await cachedOwnerEmail(user?.id || userId, deps);
    const coded = Boolean(owner) && (await inviteGrantAllows(owner, deps));
    allowed = Boolean(owner) && (allowlistAllows(owner, deps.env) || coded);
    if (allowed) human = owner;
    founding = Boolean(owner) && (listed(owner) || coded);
  }
  if (founding) await noteFounding(human, deps);
  return { email, human, allowed };
}

async function loadAccount(id, deps) {
  const raw = await redis(deps, ["GET", acctKey(id)]);
  if (!raw) return null;
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!account.recordKeyCipher) {
    const cipher = await redis(deps, ["GET", recordKeyRedisKey(id)]);
    if (typeof cipher === "string" && cipher) account.recordKeyCipher = cipher;
  }
  return account;
}

/**
 * Fill account.ref from the late-ref key when the account has none. Only the two paths that count
 * by ref read it (a signed-in page and a completed grill), so an ordinary load pays no extra GET.
 */
async function withLateRef(account, deps) {
  if (!account || normalizeRef(account.ref)) return account;
  const late = normalizeRef(await redis(deps, ["GET", lateRefKey(account.id)]));
  if (late) account.ref = late;
  return account;
}

/**
 * Whether this account has finished a grill. A spend row is pushed for every run, finished or not,
 * so only a row marked done counts; this month's and last month's completed-grill counters cover
 * rows written before rows carried that mark. An account whose only finished grill is older than
 * that, with no marked row, reads as having none: its first grill is not counted. That undercount
 * is accepted on purpose, because a first-grill count needs proof, and an unmarked row is none.
 */
async function hasCompletedGrill(account, deps) {
  const rows = (await redis(deps, ["LRANGE", spendLogKey(account.id), "0", "-1"])) || [];
  for (const raw of rows) {
    try {
      if (JSON.parse(raw)?.done === true) return true;
    } catch {
      // A row that is not JSON proves nothing.
    }
  }
  const now = nowOf(deps);
  const lastMonth = new Date(now);
  lastMonth.setUTCDate(1);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  for (const month of [isoMonth(now), isoMonth(lastMonth.getTime())]) {
    if (Number(await redis(deps, ["GET", monthlyCheckKey(account.id, month)])) > 0) return true;
  }
  return false;
}

async function saveAccount(account, deps) {
  const copy = {
    id: account.id,
    email: account.email,
    records: account.records ?? null,
    keyCipher: account.keyCipher || null,
    keyHash: account.keyHash || null,
    keyLimitUsd: account.keyLimitUsd ?? null,
    keyReset: account.keyReset || null,
    keyName: account.keyName || null,
    recordKeyCipher: account.recordKeyCipher || null,
    spend: (account.spend || []).map((row) => ({
      at: row.at,
      costUsd: Number(row.costUsd) || 0,
      model: typeof row.model === "string" ? row.model : "",
    })),
    createdAt: account.createdAt,
  };
  if (account.disclosed === true) copy.disclosed = true;
  // The person the starter cap belongs to, when this sign-in is an agent.
  if (account.human && account.human !== account.email) copy.human = account.human;
  // Set when this sign-in spends a key minted for someone else. Deleting it must not revoke that key.
  if (account.capFrom) copy.capFrom = account.capFrom;
  // The key holder's createdAt. Empty means that holder had no time, so this sign-in stays grandfathered.
  if (account.capFrom && typeof account.allowanceCreatedAt === "string") copy.allowanceCreatedAt = account.allowanceCreatedAt;
  if (typeof account.stripeCustomerId === "string" && account.stripeCustomerId.startsWith("cus_")) copy.stripeCustomerId = account.stripeCustomerId;
  const openSessions = openTopupSessions(account);
  if (openSessions.length) copy.topupOpenSessions = openSessions;
  if (typeof account.stripePaymentMethodId === "string" && account.stripePaymentMethodId.startsWith("pm_")) copy.stripePaymentMethodId = account.stripePaymentMethodId;
  if (typeof account.cardLast4 === "string" && /^\d{4}$/.test(account.cardLast4)) copy.cardLast4 = account.cardLast4;
  if (account.autoTopup === true || account.autoTopup === false) copy.autoTopup = account.autoTopup;
  if (Number.isFinite(account.autoTopupChangedAt) && account.autoTopupChangedAt > 0) copy.autoTopupChangedAt = account.autoTopupChangedAt;
  if (Number.isFinite(account.autoTopupCheckoutAt) && account.autoTopupCheckoutAt > 0) copy.autoTopupCheckoutAt = account.autoTopupCheckoutAt;
  if (account.autoTopupCheckoutChoice === "1" || account.autoTopupCheckoutChoice === "0") copy.autoTopupCheckoutChoice = account.autoTopupCheckoutChoice;
  if (typeof account.autoTopupCheckoutSession === "string" && account.autoTopupCheckoutSession.startsWith("cs_")) copy.autoTopupCheckoutSession = account.autoTopupCheckoutSession;
  if (account.autoTopupKeptCard === true) copy.autoTopupKeptCard = true;
  if (account.autoTopupCardMissed === true) copy.autoTopupCardMissed = true;
  if ([1000, 2000, 5000].includes(Number(account.autoTopupCeilingCents))) copy.autoTopupCeilingCents = Number(account.autoTopupCeilingCents);
  if (account.autoTopupFailure && typeof account.autoTopupFailure.code === "string") copy.autoTopupFailure = { code: account.autoTopupFailure.code, at: account.autoTopupFailure.at || "" };
  // Absent means the Monday note is on. Only an explicit off is stored.
  if (account.impactEmail === false) copy.impactEmail = false;
  const arrival = normalizeRef(account.ref);
  if (arrival) copy.ref = arrival;
  await redis(deps, ["SET", acctKey(account.id), JSON.stringify(copy)]);
}

function openSecret(cipher, env, name) {
  const master = keyFromEnv(env, name);
  if (!master || !cipher) return null;
  try {
    return decryptString(cipher, master);
  } catch {
    return null;
  }
}

/**
 * Read-only lookup of an existing Grill person. Unlike resolvePerson, this never
 * mints an ID, never writes a link, and never creates an account.
 */
async function findExistingPersonId(sub, email, deps) {
  const ident = identKey(deps.env, sub);
  const known = await redis(deps, ["GET", ident]);
  if (typeof known === "string" && known) return known;
  const own = cleanEmail(email);
  if (own) {
    const id = await redis(deps, ["GET", personIndex(own)]);
    if (typeof id === "string" && id) return id;
  }
  if (await redis(deps, ["GET", acctKey(sub)])) return sub;
  if (own) {
    const claim = await redis(deps, ["GET", emailIndex(own)]);
    const held = claim ? await loadAccount(claim, deps) : null;
    if (held && held.email === own) return claim;
  }
  return "";
}

/**
 * The Grill ID for a signed-in person. Order: this provider's ID already linked;
 * else the person with this verified email; else an account made before Grill IDs,
 * which keeps the provider's ID as its Grill ID so no data moves; else a new ID.
 * Only a verified email may link, or anyone could claim someone else's records.
 */
async function resolvePerson(sub, email, deps) {
  const ident = identKey(deps.env, sub);
  const known = await redis(deps, ["GET", ident]);
  if (known) return known;
  const own = cleanEmail(email);
  let id = own ? await redis(deps, ["GET", personIndex(own)]) : null;
  if (!id) {
    // Accounts made before Grill IDs keep the provider's ID they were filed under:
    // this provider's own, or the one the starter-credit claim for this email names.
    let legacy = (await redis(deps, ["GET", acctKey(sub)])) ? sub : "";
    if (!legacy && own) {
      const claim = await redis(deps, ["GET", emailIndex(own)]);
      const held = claim ? await loadAccount(claim, deps) : null;
      if (held && held.email === own) legacy = claim;
    }
    const mine = legacy || `g_${randomUUID()}`;
    id = mine;
    if (own) {
      const claimed = await redis(deps, ["SET", personIndex(own), mine, "NX"]);
      if (claimed !== "OK") id = (await redis(deps, ["GET", personIndex(own)])) || mine;
    }
  }
  const linked = await redis(deps, ["SET", ident, id, "NX"]);
  if (linked !== "OK") return (await redis(deps, ["GET", ident])) || id;
  await redis(deps, ["SADD", identsOf(id), ident]);
  return id;
}

/** A ref count that failed never blocks a sign-in, but it is logged, so a store that refuses it shows. No account details. */
function noteRefCountFailed() {
  console.error("[grill-hosted] ref count failed");
}

/**
 * Count this account's sign-up, and its first grill when it has completed one. Each count has its
 * own try, so a failed sign-up count does not skip the grill's. When both marks are set, this
 * process stops asking for this account. When only the sign-up is settled and no grill has
 * completed, it asks again after REF_RECHECK_MS, so a first-grill count that failed is retried.
 */
async function countRefNow(account, deps) {
  const command = (args) => redis(deps, args);
  const now = nowOf(deps);
  try {
    // One round trip when both counts already landed, as they have for most returning accounts.
    const marks = await redis(deps, ["EXISTS", refOnceKey(account.id, "signup"), refOnceKey(account.id, "grill")]);
    if (Number(marks) === 2) {
      refCountedCache.set(account.id, Infinity);
      return;
    }
  } catch {
    // Fall through to the counts, which say for themselves whether the store is up.
  }
  let signed = true;
  try {
    await countAccountRef(command, account, deps.env, "signup");
  } catch {
    signed = false;
    noteRefCountFailed();
  }
  let grilled = "unknown";
  try {
    if (await hasCompletedGrill(account, deps)) {
      await countAccountRef(command, account, deps.env, "grill");
      grilled = "counted";
    } else {
      grilled = "none";
    }
  } catch {
    noteRefCountFailed();
  }
  if (!signed || grilled === "unknown") return;
  refCountedCache.set(account.id, grilled === "counted" ? Infinity : now + REF_RECHECK_MS);
}

function refCountSettled(account, deps) {
  const until = refCountedCache.get(account.id);
  return until !== undefined && nowOf(deps) < until;
}

/**
 * A chat app calls /mcp from its own servers, so an account a chat sign-in creates never sees the
 * browser's grill_ref. When that person later opens a signed-in page in a browser whose label was
 * set before the account was made, the label is saved then and the sign-up is counted once. A grill
 * already run counts as the first grill. A cookie with no time, or one set after the account was
 * made, is not used. Only the label is stored.
 */
async function adoptLateRef(account, ref, refAt, deps) {
  const arrival = normalizeRef(ref);
  if (!arrival || normalizeRef(account.ref)) return false;
  const made = Date.parse(account.createdAt || "");
  // The cookie keeps whole seconds, so a link from the account's own second may have come after it.
  // Credit only a cookie from an earlier second.
  if (!Number.isFinite(made) || !(refAt > 0) || refAt >= Math.floor(made / 1000) * 1000) return false;
  // Only the label is written, in its own key, and only once. The account is not saved here, so a
  // change another request saves meanwhile is kept. The request that loses the NX counts nothing.
  const won = await redis(deps, ["SET", lateRefKey(account.id), arrival, "NX"]);
  if (won !== "OK") {
    const kept = normalizeRef(await redis(deps, ["GET", lateRefKey(account.id)]));
    if (kept) account.ref = kept;
    return false;
  }
  // Deletion removes the account before this key. If the account is gone now, the delete ran
  // while this was in flight and may already have swept the key, so take the label back out.
  if (!(await redis(deps, ["GET", acctKey(account.id)]))) {
    await redis(deps, ["DEL", lateRefKey(account.id)]);
    return false;
  }
  account.ref = arrival;
  await countRefNow(account, deps);
  return true;
}

/**
 * Hold a valid grill_ref for this sign-in until a later request with no cookie can use it.
 * Invalid labels are dropped. The first label wins. A store failure never blocks the page.
 */
async function stashPendingRef(sub, cookieHeader, deps) {
  const label = refFromCookie(cookieHeader);
  const key = pendingRefKey(deps.env, sub);
  if (!label || !key) return;
  try {
    await redis(deps, ["SET", key, label, "NX", "EX", String(PENDING_REF_TTL_SECONDS)]);
  } catch {
    // A missed pending label is not a blocked sign-in.
  }
}

/** The pending label, or "" when none is stored or the value is not a valid label. */
async function peekPendingRef(sub, deps) {
  const key = pendingRefKey(deps.env, sub);
  if (!key) return "";
  try {
    const raw = await redis(deps, ["GET", key]);
    const label = normalizeRef(raw);
    if (raw && !label) await redis(deps, ["DEL", key]);
    return label;
  } catch {
    return "";
  }
}

/** Read and delete the pending label. Empty when none is stored or the value is not a valid label. */
async function takePendingRef(sub, deps) {
  const label = await peekPendingRef(sub, deps);
  if (label) await clearPendingRef(sub, deps);
  return label;
}

async function clearPendingRef(sub, deps) {
  const key = pendingRefKey(deps.env, sub);
  if (!key) return;
  try {
    await redis(deps, ["DEL", key]);
  } catch {
    // The key still expires on its own.
  }
}

/**
 * When a signed-in browser request still holds grill_ref, keep the label for a later
 * cookieless MCP call. Used by /start and the homepage, which do not create an account.
 */
export async function stashBrowserRef(request, deps = {}, setCookie = "") {
  const env = deps.env ?? {};
  if (!hostedEnabled(env)) return;
  try {
    const who = await identity(request, { ...deps, env }, { audience: false });
    if (!who?.payload?.sub) return;
    const held = request.headers.get("cookie") || "";
    // A first visit can mint grill_ref on this response. The request cookie does not hold it yet.
    const cookies = refFromCookie(held) ? held : setCookie || held;
    await stashPendingRef(who.payload.sub, cookies, { ...deps, env });
  } catch {
    // The page still loads.
  }
}

/**
 * Give an existing account a pending label when it has none. Same once-only late-ref key as a
 * signed-in page, so a change another request saves meanwhile is kept.
 */
async function adoptPendingRef(account, label, deps) {
  const arrival = normalizeRef(label);
  if (!arrival || normalizeRef(account.ref)) return false;
  const won = await redis(deps, ["SET", lateRefKey(account.id), arrival, "NX"]);
  if (won !== "OK") {
    const kept = normalizeRef(await redis(deps, ["GET", lateRefKey(account.id)]));
    if (kept) account.ref = kept;
    return false;
  }
  if (!(await redis(deps, ["GET", acctKey(account.id)]))) {
    await redis(deps, ["DEL", lateRefKey(account.id)]);
    return false;
  }
  account.ref = arrival;
  await countRefNow(account, deps);
  return true;
}

async function ensureAccount(userId, email, deps, human, ref = "", refAt = 0, sub = "", pending = false) {
  const own = String(email || "").trim().toLowerCase();
  const capEmail = cleanEmail(human) || own;
  let account = await withLateRef(await loadAccount(userId, deps), deps);
  if (!account) {
    account = {
      id: userId,
      email: own,
      human: capEmail,
      records: null,
      keyCipher: null,
      keyHash: null,
      keyLimitUsd: null,
      keyName: null,
      recordKeyCipher: null,
      spend: [],
      createdAt: new Date().toISOString(),
    };
    let arrival = normalizeRef(ref);
    // Peek, do not delete: a failed save must leave the label for the retry.
    if (!arrival && pending && sub) arrival = await peekPendingRef(sub, deps);
    if (arrival) account.ref = arrival;
    await saveAccount(account, deps);
    await countMcpDay(deps, "new_account");
    try {
      await countAccountRef((args) => redis(deps, args), account, deps.env, "signup");
    } catch {
      noteRefCountFailed();
    }
    await countOutsideSignup(account, deps);
  } else if (await adoptLateRef(account, ref, refAt, deps)) {
    // A chat sign-in made this account without the browser's label. Its first signed-in page brought it.
  } else if (pending && !normalizeRef(account.ref) && !normalizeRef(ref) && sub) {
    // A signed-in browser visit stored the label; this cookieless call is the first chance to keep it.
    const held = await peekPendingRef(sub, deps);
    if (held && (await adoptPendingRef(account, held, deps))) await clearPendingRef(sub, deps);
  } else if (normalizeRef(account.ref) && !refCountSettled(account, deps)) {
    // A count that failed earlier is counted now. The once-marks make this a no-op after.
    await countRefNow(account, deps);
  }
  if (sub && normalizeRef(account.ref)) {
    try {
      await clearPendingRef(sub, deps);
    } catch {
      // The pending key still expires on its own.
    }
  }
  if (account.email !== own) {
    // Move the email link with the account, so a reassigned old address can't link in.
    if (account.email) {
      const holder = await redis(deps, ["GET", personIndex(account.email)]);
      if (holder === userId) await redis(deps, ["DEL", personIndex(account.email)]);
    }
    if (own) await redis(deps, ["SET", personIndex(own), userId, "NX"]);
    account.email = own;
    await saveAccount(account, deps);
  }
  await attachFoundingNumber(account, deps, capEmail);
  if (account.keyCipher && account.keyHash) {
    await backfillAllowanceCreatedAt(account, deps);
    return account;
  }
  if ((account.human || account.email) !== capEmail) {
    account.human = capEmail;
    await saveAccount(account, deps);
  }
  const prior = await redis(deps, ["GET", emailIndex(capEmail)]);
  if (prior && prior !== userId) {
    // An agent spends the key already minted for this person. A second sign-in
    // with the same email still does not get a second key.
    if (capEmail !== own) {
      const holder = await loadAccount(prior, deps);
      if (holder?.keyCipher && holder.keyHash) {
        account.keyCipher = holder.keyCipher;
        account.keyHash = holder.keyHash;
        account.keyLimitUsd = holder.keyLimitUsd ?? null;
        account.keyReset = holder.keyReset || null;
        account.keyName = holder.keyName || null;
        account.capFrom = prior;
        account.human = capEmail;
        account.allowanceCreatedAt = typeof holder.createdAt === "string" ? holder.createdAt : "";
        await saveAccount(account, deps);
        return account;
      }
    }
    account.creditBlocked = "email";
    return account;
  }
  const name = `grill-h-${randomBytes(8).toString("hex")}`;
  const master = keyFromEnv(deps.env, "GRILL_KEY_ENCRYPTION_KEY");
  if (!master) throw new Coded("key-encryption");
  const lifetime = usesLifetimeFreeChecks(deps.env, account);
  let made;
  try {
    made = await createCappedKey({
      env: deps.env,
      fetch: deps.fetch,
      name,
      limit: lifetime ? freeKeyUsd(deps.env, account) : personCapUsd(deps.env, account),
      reset: lifetime ? null : "monthly",
    });
  } catch {
    throw new Coded("starter-key");
  }
  // Claim the email atomically. If a second request for the same person got there
  // first, switch off the key just minted so no one ends up with two starter credits.
  const claimed = await redis(deps, ["SET", emailIndex(capEmail), userId, "NX"]);
  const holderId = claimed === "OK" ? userId : await redis(deps, ["GET", emailIndex(capEmail)]);
  if (holderId !== userId) {
    await removeManagedKey(made.hash, { env: deps.env, fetch: deps.fetch }).catch(() => logHosted(deps.requestId, "key-revoke"));
    account.creditBlocked = "email";
    return account;
  }
  const fresh = await loadAccount(userId, deps);
  if (fresh?.keyCipher && fresh.keyHash) {
    await removeManagedKey(made.hash, { env: deps.env, fetch: deps.fetch }).catch(() => logHosted(deps.requestId, "key-revoke"));
    return fresh;
  }
  account.keyCipher = encryptString(made.key, master);
  account.keyHash = made.hash;
  account.keyLimitUsd = made.limitUsd;
  account.keyReset = lifetime ? "lifetime" : "monthly";
  account.keyName = name;
  await saveAccount(account, deps);
  return account;
}

/** A founding number keeps the monthly allowance even when createdAt is after the cutoff. */
async function attachFoundingNumber(account, deps, capEmail) {
  const email = capEmail || account?.human || account?.email;
  const number = await foundingNumber(email, deps);
  if (foundingEntitled(number)) account.foundingNumber = number;
}

/**
 * Copy the key holder's createdAt onto an agent that shares that key.
 * A holder we cannot read is left unset, and an unset time is grandfathered,
 * so this request cannot downgrade the person the cap belongs to.
 */
async function backfillAllowanceCreatedAt(account, deps) {
  if (!account?.capFrom || typeof account.allowanceCreatedAt === "string") return;
  let holder = null;
  try {
    holder = await loadAccount(account.capFrom, deps);
  } catch {
    return;
  }
  if (!holder) return;
  account.allowanceCreatedAt = typeof holder.createdAt === "string" ? holder.createdAt : "";
  await saveAccount(account, deps);
}

/**
 * Early testers get a monthly allowance. A key minted before that was a one-off starter credit
 * with no reset; move it once to the monthly cap. A failure leaves the old key as it was.
 */
async function readTopup(account, deps) {
  if (!topupsEnabled(deps.env)) return { checks: 0, budgetMicros: 0, present: false };
  const key = topupBalanceKey(capPerson(account));
  const checksRaw = await redis(deps, ["HGET", key, "checks"]);
  const budgetRaw = await redis(deps, ["HGET", key, "budget_micros"]);
  return {
    checks: Math.max(0, Number(checksRaw) || 0),
    budgetMicros: Math.max(0, Number(budgetRaw) || 0),
    present: checksRaw != null || budgetRaw != null,
  };
}

async function ensureMonthlyAllowance(account, deps) {
  const lifetime = usesLifetimeFreeChecks(deps.env, account);
  const topup = await readTopup(account, deps);
  let usage = 0;
  if (account.keyHash && topupsEnabled(deps.env) && topup.checks > 0) {
    let live = null;
    let failed = false;
    try {
      live = await readManagedKey(account.keyHash, { env: deps.env, fetch: deps.fetch });
    } catch {
      failed = true;
    }
    if (lifetime) {
      const spent = failed ? null : managedKeySpendUsd(live, { total: true });
      // Do not write a cap computed as if this key had never spent anything.
      if (spent == null) {
        logHosted(deps.requestId || "credit", "key-usage");
        return;
      }
      usage = spent;
    } else if (!failed) {
      usage = Number(live?.usageUsd) || 0;
    }
  }
  const freeUsd = lifetime ? freeKeyUsd(deps.env, account) : personCapUsd(deps.env, account);
  const cap = keyLimitWithTopup(deps.env, topup.budgetMicros / 1_000_000, topup.checks, usage, freeUsd);
  const reset = lifetime ? "lifetime" : "monthly";
  if (!account.keyHash || (account.keyReset === reset && Number(account.keyLimitUsd) === cap)) return;
  try {
    if (lifetime) await setKeyLimit(account.keyHash, cap, { env: deps.env, fetch: deps.fetch, reset: "none" });
    else await setMonthlyLimit(account.keyHash, cap, { env: deps.env, fetch: deps.fetch });
  } catch {
    logHosted(deps.requestId || "credit", "key-monthly");
    return;
  }
  account.keyReset = reset;
  account.keyLimitUsd = cap;
  await saveAccount(account, deps);
}

async function creditOf(account, deps) {
  const now = Date.now();
  const hit = creditCache.get(account.id);
  // A pack bought in the last minute has to be visible. The cache would keep saying the key is empty.
  if (hit && now - hit.at < CREDIT_CACHE_MS && !(hit.out && topupsEnabled(deps.env))) return hit;
  if (!account.keyHash) return { at: now, remaining: 0, out: true };
  await ensureMonthlyAllowance(account, deps);
  const live = await readManagedKey(account.keyHash, { env: deps.env, fetch: deps.fetch });
  if (!live || live.disabled) {
    const row = { at: now, remaining: 0, out: true };
    creditCache.set(account.id, row);
    return row;
  }
  // A monthly key counts this month's use; an old one-off key, if it couldn't be moved, its total.
  const usage = Number(account.keyReset === "monthly" ? live.usageUsd : live.usageTotalUsd) || 0;
  const limit = Number.isFinite(live.limitUsd) ? live.limitUsd : Number(account.keyLimitUsd) || 0;
  const remaining = Math.max(0, limit - usage);
  const row = { at: now, remaining, out: remaining <= 0, usage };
  creditCache.set(account.id, row);
  return row;
}

async function dataKeyFor(account, deps) {
  const master = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  if (!master) throw new Coded("record-key");
  if (account.recordKeyCipher) {
    const raw = decryptString(account.recordKeyCipher, master);
    return Buffer.from(raw, "base64");
  }
  // Two grills can reach here at once. SET NX lets exactly one data key win; the
  // other reads the winner back, so no record is ever sealed with a key that is then lost.
  const mine = encryptString(randomBytes(32).toString("base64"), master);
  await redis(deps, ["SET", recordKeyRedisKey(account.id), mine, "NX"]);
  const winner = await redis(deps, ["GET", recordKeyRedisKey(account.id)]);
  if (typeof winner !== "string" || !winner) throw new Coded("store");
  account.recordKeyCipher = winner;
  return Buffer.from(decryptString(winner, master), "base64");
}

async function loadRecords(account, deps) {
  if (!account.recordKeyCipher) return [];
  const ids = (await redis(deps, ["ZRANGE", recordIndex(account.id), "0", "-1"])) || [];
  let dataKey;
  try {
    dataKey = await dataKeyFor(account, deps);
  } catch {
    return [];
  }
  const rows = [];
  for (const id of ids) {
    const cipher = await redis(deps, ["GET", recordRedisKey(account.id, id)]);
    if (typeof cipher !== "string" || !cipher) continue;
    try {
      rows.push(JSON.parse(decryptString(cipher, dataKey)));
    } catch {
      // A record we cannot read is skipped. It is not logged.
    }
  }
  return rows;
}

async function writeRecord(account, deps, row) {
  const dataKey = await dataKeyFor(account, deps);
  const cipher = encryptString(JSON.stringify(row), dataKey);
  await redis(deps, ["SET", recordRedisKey(account.id, row.id), cipher]);
  await redis(deps, ["ZADD", recordIndex(account.id), Date.parse(row.createdAt) || Date.now(), row.id]);
}

async function calendarState(account, deps) {
  const hash = await redis(deps, ["GET", calendarOfKey(account.id)]);
  if (typeof hash !== "string" || !hash) return { on: false, titles: false };
  const raw = await redis(deps, ["GET", calendarFeedKey(hash)]);
  let feed = null;
  try {
    feed = typeof raw === "string" ? JSON.parse(raw) : null;
  } catch {
    feed = null;
  }
  if (!feed || feed.id !== account.id) return { on: false, titles: false };
  return { on: true, titles: feed.titles === true };
}

async function calendarOff(account, deps) {
  const hash = await redis(deps, ["GET", calendarOfKey(account.id)]);
  if (typeof hash === "string" && hash) await redis(deps, ["DEL", calendarFeedKey(hash)]);
  await redis(deps, ["DEL", calendarOfKey(account.id)]);
}

/** A new secret link. Any old one stops working. The raw token is returned once and not stored. */
async function calendarOn(account, deps, titles) {
  await calendarOff(account, deps);
  const token = newCalendarToken();
  const hash = calendarTokenHash(token);
  await redis(deps, ["SET", calendarFeedKey(hash), JSON.stringify({ id: account.id, titles: titles === true })]);
  await redis(deps, ["SET", calendarOfKey(account.id), hash]);
  return token;
}

/** Titles on or off for the link already issued. The link itself does not change. */
async function calendarTitles(account, deps, titles) {
  const hash = await redis(deps, ["GET", calendarOfKey(account.id)]);
  if (typeof hash !== "string" || !hash) return;
  await redis(deps, ["SET", calendarFeedKey(hash), JSON.stringify({ id: account.id, titles: titles === true })]);
}

/** Form actions shared by /decisions and /account. Returns a fresh link token when one was made. */
async function calendarAction(account, deps, value) {
  if (value === "on") {
    const state = await calendarState(account, deps);
    if (state.on) return { ok: true, fresh: "" };
    return { ok: true, fresh: await calendarOn(account, deps, false) };
  }
  if (value === "reset") {
    const state = await calendarState(account, deps);
    return { ok: true, fresh: await calendarOn(account, deps, state.titles) };
  }
  if (value === "off") {
    await calendarOff(account, deps);
    return { ok: true, fresh: "" };
  }
  if (value === "titles-on" || value === "titles-off") {
    await calendarTitles(account, deps, value === "titles-on");
    return { ok: true, fresh: "" };
  }
  return { ok: false, fresh: "" };
}

function shareTokenShape(token) {
  return /^[A-Za-z0-9_-]{43}$/.test(String(token || ""));
}

function newShareToken() {
  return randomBytes(32).toString("base64url");
}

function shareUrl(origin, token) {
  return `${String(origin).replace(/\/$/, "")}/share/${token}`;
}

/**
 * What a public link may hold. The first challenge line is the sharpest (they are stored
 * most severe first). With no first line, the falsifier is that same check. Nothing else is copied.
 */
function shareSnapshot(row) {
  const parsed = parseRecords(row?.block || "")[0] || {};
  const listed = Array.isArray(row?.challenges) ? oneLine(row.challenges[0]) : "";
  return {
    verdict: oneLine(row?.verdict || parsed.verdict),
    challenge: listed || oneLine(parsed.falsifier),
  };
}

function parseShare(raw) {
  let body = null;
  try {
    body = typeof raw === "string" ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") return null;
  const verdict = typeof body.verdict === "string" ? body.verdict : "";
  const challenge = typeof body.challenge === "string" ? body.challenge : "";
  if (!verdict && !challenge) return null;
  return { verdict, challenge };
}

function sharePreview(snapshot) {
  const verdict = snapshot.verdict ? `<p>${esc(snapshot.verdict)}</p>` : "";
  const line = snapshot.challenge ? `<p>${esc(snapshot.challenge)}</p>` : "";
  return `<div class="share-public">${verdict}${line}<p><a href="${SHARE_HOME}">grillyour.ai</a></p></div>`;
}

async function readShareToken(account, deps, recordId) {
  const token = await redis(deps, ["GET", shareOfKey(account.id, recordId)]);
  if (typeof token !== "string" || !shareTokenShape(token)) return "";
  return parseShare(await redis(deps, ["GET", shareKey(token)])) ? token : "";
}

/** Copy the two public lines once. A later edit to the record is not written here. A second share keeps the first copy. */
async function createShare(account, deps, recordId) {
  const current = await readShareToken(account, deps, recordId);
  if (current) return current;
  const rows = await loadRecords(account, deps);
  const row = rows.find((item) => item.id === recordId);
  if (!row) return "";
  const snapshot = shareSnapshot(row);
  if (!snapshot.verdict && !snapshot.challenge) return "";
  const token = newShareToken();
  const body = JSON.stringify({ verdict: snapshot.verdict, challenge: snapshot.challenge });
  await redis(deps, ["SET", shareKey(token), body]);
  const claimed = await redis(deps, ["SET", shareOfKey(account.id, recordId), token, "NX"]);
  if (claimed !== "OK") {
    await redis(deps, ["DEL", shareKey(token)]);
    return readShareToken(account, deps, recordId);
  }
  return token;
}

async function revokeShare(account, deps, recordId) {
  const token = await redis(deps, ["GET", shareOfKey(account.id, recordId)]);
  if (typeof token === "string" && token) await redis(deps, ["DEL", shareKey(token)]);
  await redis(deps, ["DEL", shareOfKey(account.id, recordId)]);
}

async function loadSharePreview(account, deps, recordId) {
  const token = await readShareToken(account, deps, recordId);
  if (token) return parseShare(await redis(deps, ["GET", shareKey(token)]));
  const rows = await loadRecords(account, deps);
  const row = rows.find((item) => item.id === recordId);
  if (!row) return null;
  const snapshot = shareSnapshot(row);
  if (!snapshot.verdict && !snapshot.challenge) return null;
  return snapshot;
}

async function deleteRecordIds(account, deps, ids) {
  for (const id of ids) {
    await revokeShare(account, deps, id);
    await redis(deps, ["DEL", recordRedisKey(account.id, id)]);
    await redis(deps, ["ZREM", recordIndex(account.id), id]);
  }
}

function judgeChildEnv(apiKey, deps) {
  const env = {
    PATH: process.env.PATH || "",
    TMPDIR: process.env.TMPDIR || tmpdir(),
    OPENROUTER_API_KEY: apiKey,
    JUDGE_TIMEOUT_MS: String(Number.isInteger(deps.judgeAttemptMs) ? deps.judgeAttemptMs : HOSTED_JUDGE_ATTEMPT_MS),
  };
  if (deps.judgeOpenRouterUrl) env.JUDGE_OPENROUTER_URL = deps.judgeOpenRouterUrl;
  if (deps.judgeDecisionsUrl) env.JUDGE_DECISIONS_URL = deps.judgeDecisionsUrl;
  // Unset stays off: the child then builds today's prompt. An explicit opt-in is the only copy.
  if (judgeCommitEnabled(deps.env)) env.GRILL_JUDGE_COMMIT = "1";
  return env;
}

export function startJudge({ subject, question, author, check, apiKey, deps, deepen = false }) {
  const dir = deepen ? "" : mkdtempSync(join(tmpdir(), "grill-hosted-"));
  const args = [JUDGE, "--json", "--author", author];
  if (deepen) args.push("--deepen");
  else {
    args.push("--out", join(dir, "report.md"));
    if (question) args.push("--question", question);
    if (check) args.push("--check");
  }
  const child = spawn(process.execPath, args, { env: judgeChildEnv(apiKey, deps), stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const job = { done: false, startedAt: Date.now() };
  // Stop the judge before the function's own limit does, so a slow run still stores a
  // "took too long" result instead of vanishing and reading as expired.
  const deadlineMs = Number.isInteger(deps.judgeDeadlineMs) ? deps.judgeDeadlineMs : HOSTED_JUDGE_DEADLINE_MS;
  const timer = setTimeout(() => {
    stderr += `\n[hosted] deadline: judge stopped after ${deadlineMs}ms, timed out\n`;
    child.kill("SIGKILL");
  }, deadlineMs);
  timer.unref?.();
  job.promise = new Promise((resolve) => {
    const finish = (code) => {
      if (job.done) return;
      clearTimeout(timer);
      let report = "";
      if (dir) {
        try {
          report = readFileSync(join(dir, "report.md"), "utf8");
        } catch {
          report = "";
        }
        rmSync(dir, { recursive: true, force: true });
      }
      let parsed = null;
      try {
        parsed = JSON.parse(stdout);
      } catch {
        parsed = null;
      }
      job.done = true;
      job.outcome = { code: code ?? 1, report, stderr, parsed, ms: Date.now() - job.startedAt };
      resolve(job.outcome);
    };
    child.on("close", (code) => finish(code));
    child.on("error", () => finish(1));
  });
  child.stdin.on("error", () => {});
  child.stdin.end(subject);
  return job;
}

async function waitFor(job, ms) {
  const deadline = Date.now() + ms;
  while (!job.done && Date.now() < deadline) {
    let timer;
    const tick = new Promise((resolve) => {
      timer = setTimeout(resolve, Math.min(200, Math.max(0, deadline - Date.now())));
    });
    await Promise.race([job.promise, tick]);
    clearTimeout(timer);
  }
  return job.done;
}

function schedule(promise, deps, id) {
  if (Array.isArray(deps.backgrounds)) deps.backgrounds.push(promise);
  try {
    const holder = globalThis[Symbol.for("@vercel/request-context")];
    const ctx = typeof holder?.get === "function" ? holder.get() : holder;
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(promise);
  } catch {
    // The promise still runs here. waitUntil is what keeps it alive on Vercel after the response.
  }
  promise.catch(() => logHosted(id, "background"));
}

function clientInfoOf(params) {
  return params?._meta?.clientInfo || params?.clientInfo || params?._meta?.["io.modelcontextprotocol/clientInfo"] || null;
}

function tokenClientId(payload) {
  return typeof payload?.client_id === "string" ? payload.client_id : typeof payload?.azp === "string" ? payload.azp : "";
}

/**
 * Which client a handshake belongs to: the token's client id and the User-Agent. Empty when
 * the request has neither. Two clients like that under one sign-in cannot be told apart, so
 * no company is remembered for them and none is read for them.
 */
function clientHintKey(payload, userAgent) {
  const clientId = tokenClientId(payload);
  const agent = String(userAgent || "");
  return clientId || agent ? JSON.stringify([clientId, agent]) : "";
}

function clientFromToken(payload, params, deps) {
  const sub = typeof payload?.sub === "string" ? payload.sub : "";
  const userAgent = deps?.userAgent || "";
  const key = clientHintKey(payload, userAgent);
  return sourceAppFromClient({
    redirectUri: typeof payload.redirect_uri === "string" ? payload.redirect_uri : "",
    clientId: tokenClientId(payload),
    clientInfo: clientInfoOf(params),
    userAgent,
    remembered: sub && key ? clientHintBySub.get(sub)?.get(key) : null,
  });
}

/** Keep the initialize handshake's company for this same client's later tool calls in this process. */
function rememberClientCompany(payload, params, userAgent) {
  const sub = typeof payload?.sub === "string" ? payload.sub : "";
  const key = clientHintKey(payload, userAgent);
  if (!sub || !key) return;
  const hint = sourceAppFromClient({
    redirectUri: typeof payload?.redirect_uri === "string" ? payload.redirect_uri : "",
    clientId: tokenClientId(payload),
    clientInfo: clientInfoOf(params),
    userAgent,
  });
  const mine = clientHintBySub.get(sub) || new Map();
  mine.delete(key);
  if (hint.company) {
    if (mine.size >= CLIENT_HINTS_PER_PERSON) mine.delete(mine.keys().next().value);
    mine.set(key, hint);
  }
  if (mine.size) clientHintBySub.set(sub, mine);
  else clientHintBySub.delete(sub);
}

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function draftFromGrill({ subject, parsed, sourceApp, supersedes, changed, revisesId = "", now, layers, big = false }) {
  const when = now instanceof Date ? now : new Date(now);
  const challenges = Array.isArray(parsed?.challenges) ? parsed.challenges : [];
  const falsifier = oneLine(challenges[0]?.falsifier) || "none named";
  const thin = isThinGrill(parsed, subject);
  const verdict = thin ? "quick take" : plainVerdict(parsed?.verdict);
  return {
    id: randomBytes(8).toString("hex"),
    createdAt: when.toISOString(),
    date: isoDate(when),
    title: decisionTitle(subject),
    brief: briefTitle(decisionTitle(subject)),
    prediction: predictionFromSubject(subject),
    verdict: verdict === "unknown" ? "" : verdict,
    falsifier,
    goal: goalFromSubject(subject),
    guardrails: guardrailsFromSubject(subject),
    sourceApp: sourceApp || "unknown",
    supersedes: oneLine(supersedes),
    changed: oneLine(changed),
    revisesId: oneLine(revisesId),
    options: numberedOptionsFromSubject(subject),
    challenges: challenges.slice(0, 2).map((row, index) => {
      return `${index + 1}. ${oneLine(row.challenge)} — ${oneLine(row.falsifier)}`;
    }),
    challengeKinds: challengeKindList(challenges),
    layers: layers || null,
    big: big === true,
  };
}

async function revisionCandidates(account, deps) {
  const records = account.recordKeyCipher ? await loadRecords(account, deps) : [];
  const pendings = await loadPendings(account, deps);
  const latest = await loadReaction(account, deps, "latest").catch(() => null);
  const rows = [...records, ...pendings].map((row) => ({
    id: row.id,
    date: row.date,
    title: row.title,
    subject: row.subject || row.title,
    createdAt: row.createdAt,
    decided: row.decided || "",
    noLookback: row.noLookback === true,
  }));
  if (latest?.pendingId && !rows.some((row) => row.id === latest.pendingId)) {
    rows.push({
      id: latest.pendingId,
      date: latest.date || "",
      title: latest.title || "",
      subject: latest.subject || latest.title || "",
      createdAt: latest.createdAt || "",
      decided: "",
    });
  }
  return rows;
}

/**
 * Link this grill to the earlier one it revises, on this account only.
 * Ask the optional choice question unless this is a revision in the same chain.
 */
async function revisionForGrill(account, deps, { subject = "", supersedes = "" } = {}) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const candidates = await revisionCandidates(account, deps);
  const target = findRevisionTarget(candidates, { subject, supersedes, now });
  const revisesId = target?.id ? String(target.id) : "";
  const revising = Boolean(revisesId) || Boolean(String(supersedes || "").trim());
  const noLookback = target?.noLookback === true || candidates.some((row) => row.noLookback === true && nearIdenticalDecision(subject, row.subject || row.title || ""));
  return { revisesId, askChoice: !revising && !noLookback };
}

async function foldedWaitingCount(account, deps) {
  const records = await loadRecords(account, deps);
  const pendings = await loadPendings(account, deps);
  const latest = latestInChain([...records, ...pendings]);
  const pendingIds = new Set(pendings.map((row) => row.id));
  return latest.filter((row) => pendingIds.has(row.id)).length;
}

async function countChoiceWithin24h(deps, createdAt) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  if (choiceWithin24h(createdAt, now)) await countFunnel(deps, FUNNEL_KEYS.choicesWithin24h);
}

async function loadPendings(account, deps, { tidy = true } = {}) {
  if (!account.recordKeyCipher && account.records !== "keep") return [];
  const ids = (await redis(deps, ["ZRANGE", pendingIndex(account.id), "0", "-1"])) || [];
  if (!ids.length) return [];
  let dataKey;
  try {
    dataKey = await dataKeyFor(account, deps);
  } catch {
    return [];
  }
  const rows = [];
  for (const id of ids) {
    const cipher = await redis(deps, ["GET", pendingRedisKey(account.id, id)]);
    if (typeof cipher !== "string" || !cipher) {
      if (tidy) {
        const removed = Number(await redis(deps, ["ZREM", pendingIndex(account.id), id])) || 0;
        if (removed > 0) await countFunnel(deps, WAITING_METRIC_KEYS.expired);
      }
      continue;
    }
    try {
      rows.push(JSON.parse(decryptString(cipher, dataKey)));
    } catch {
      // A draft we cannot read is skipped. It is not logged.
    }
  }
  return rows;
}

async function writePending(account, deps, row) {
  const dataKey = await dataKeyFor(account, deps);
  const cipher = encryptString(JSON.stringify(row), dataKey);
  await redis(deps, ["SET", pendingRedisKey(account.id, row.id), cipher, "EX", PENDING_TTL_SECONDS]);
  await redis(deps, ["ZADD", pendingIndex(account.id), Date.parse(row.createdAt) || Date.now(), row.id]);
  // Keep the index longer than a draft so an expired cipher can still be counted.
  await redis(deps, ["EXPIRE", pendingIndex(account.id), PENDING_TTL_SECONDS * 2]);
  await countFunnel(deps, WAITING_METRIC_KEYS.created);
}

/** Rewrite a waiting draft without counting it as new, and keep the time it has left. */
async function rewritePending(account, deps, row) {
  const dataKey = await dataKeyFor(account, deps);
  const cipher = encryptString(JSON.stringify(row), dataKey);
  const key = pendingRedisKey(account.id, row.id);
  const ttl = Number(await redis(deps, ["TTL", key]));
  const seconds = Number.isFinite(ttl) && ttl > 0 ? ttl : PENDING_TTL_SECONDS;
  await redis(deps, ["SET", key, cipher, "EX", String(seconds)]);
}

async function deletePending(account, deps, id) {
  await redis(deps, ["DEL", pendingRedisKey(account.id, id)]);
  await redis(deps, ["ZREM", pendingIndex(account.id), id]);
}

/**
 * Every draft this account holds: a grill that got a verdict and has no stated choice yet.
 * They go when records are switched off, on Delete all, and with the account.
 */
async function deletePendings(account, deps) {
  const ids = (await redis(deps, ["ZRANGE", pendingIndex(account.id), "0", "-1"])) || [];
  for (const id of ids) await deletePending(account, deps, id);
  await redis(deps, ["DEL", pendingIndex(account.id)]);
}

/** Whether records are on for this account in the store right now, not only when the call began. */
async function recordsStillOn(account, deps) {
  if (account.records !== "keep") return false;
  try {
    return JSON.parse(await redis(deps, ["GET", acctKey(account.id)]))?.records === "keep";
  } catch {
    return false;
  }
}

async function drawTopup(account, deps, paidMicros) {
  const key = topupBalanceKey(capPerson(account));
  const left = Number(await redis(deps, ["HINCRBY", key, "budget_micros", String(-paidMicros)]));
  if (left < 0) await redis(deps, ["HSET", key, "budget_micros", "0"]);
}

async function consumeTopupChecks(account, deps, count) {
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const key = topupBalanceKey(capPerson(account));
  const left = Number(await redis(deps, ["HINCRBY", key, "checks", String(-n)]));
  if (left < 0) await redis(deps, ["HSET", key, "checks", "0"]);
}

async function countSpend(account, deps, costUsd, { completed = false, chargeMicros = null } = {}) {
  const month = isoMonth(typeof deps.now === "number" ? deps.now : Date.now());
  const micros = chargeMicros == null ? toMicros(chargeableUsd(costUsd)) : Math.max(0, Math.floor(Number(chargeMicros) || 0));
  const personKey = personSpendKey(capPerson(account), month);
  const before = Number(await redis(deps, ["GET", personKey])) || 0;
  const lifetime = usesLifetimeFreeChecks(deps.env, account);
  const usedKey = freeChecksCounterKey(deps.env, account, capPerson(account), month);
  const used = Number(await redis(deps, ["GET", usedKey])) || 0;
  const allot = allotGrill({
    usedChecks: used,
    draw: completed ? checksForCost(costUsd, deps.env) : 0,
    allowance: freeChecksFor(deps.env, account),
    beforeMicros: before,
    chargeMicros: micros,
    freeCapMicros: toMicros(personCapUsd(deps.env, account)),
    topups: topupsEnabled(deps.env),
  });
  if (allot.freeMicros > 0) {
    const serviceKey = serviceSpendKey(month);
    await redis(deps, ["INCRBY", serviceKey, String(allot.freeMicros)]);
    await redis(deps, ["EXPIRE", serviceKey, String(CAP_COUNTER_TTL_SECONDS)]);
    await redis(deps, ["INCRBY", personKey, String(allot.freeMicros)]);
    await redis(deps, ["EXPIRE", personKey, String(CAP_COUNTER_TTL_SECONDS)]);
  }
  if (topupsEnabled(deps.env) && allot.paidMicros > 0) await drawTopup(account, deps, allot.paidMicros);
  if (allot.freeChecks > 0) {
    await redis(deps, ["INCRBY", usedKey, String(allot.freeChecks)]);
    // A lifetime counter must not expire: a TTL would hand the free checks back.
    if (!lifetime) await redis(deps, ["EXPIRE", usedKey, String(CAP_COUNTER_TTL_SECONDS)]);
  }
  return { freePart: allot.freeMicros, paidPart: allot.paidMicros, checks: allot.paidChecks, freeChecks: allot.freeChecks };
}

async function refillPrepaid(account, deps) {
  if (!autoTopupEnabled(deps.env) || account?.autoTopup !== true) return "";
  const month = isoMonth(typeof deps.now === "number" ? deps.now : Date.now());
  const userMicros = Number(await redis(deps, ["GET", personSpendKey(capPerson(account), month)])) || 0;
  const freeUsed = Number(await redis(deps, ["GET", freeChecksCounterKey(deps.env, account, capPerson(account), month)])) || 0;
  const dollarFull = userMicros >= toMicros(personCapUsd(deps.env, account));
  const checksFull = freeUsed >= freeChecksFor(deps.env, account);
  if (!dollarFull && !checksFull) return "";
  let topup = await readTopup(account, deps);
  if (topup.checks > 0) return "";
  const result = await chargeAutoTopup({ env: deps.env, fetch: deps.fetch, account, command: (args) => redis(deps, args) });
  if (result.state === "credited") return "credited";
  if (result.state === "failed") return "failed";
  if (result.state !== "busy") return "";
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    topup = await readTopup(account, deps);
    if (topup.checks > 0) return "credited";
  }
  return "";
}

async function capReached(account, deps) {
  const month = isoMonth(typeof deps.now === "number" ? deps.now : Date.now());
  const serviceMicros = Number(await redis(deps, ["GET", serviceSpendKey(month)])) || 0;
  const userMicros = Number(await redis(deps, ["GET", personSpendKey(capPerson(account), month)])) || 0;
  const freeChecksUsed = Number(await redis(deps, ["GET", freeChecksCounterKey(deps.env, account, capPerson(account), month)])) || 0;
  const topup = await readTopup(account, deps);
  const revenueMicros = topupsEnabled(deps.env) ? Number(await redis(deps, ["GET", serviceRevenueKey(month)])) || 0 : 0;
  return capBlock({
    serviceMicros,
    userMicros,
    env: deps.env,
    topupChecks: topup.checks,
    topupBudgetMicros: topup.budgetMicros,
    topupPresent: topup.present,
    origin: deps.origin,
    revenueMicros,
    freeChecksUsed,
    account,
  });
}

/** True exactly once per account, even when two grills finish together. */
async function firstDisclosure(account, deps) {
  if (account.disclosed === true) return false;
  const won = await redis(deps, ["SET", disclosedKey(account.id), "1", "NX"]);
  account.disclosed = true;
  return won === "OK";
}

async function composeReport({ outcome, subject, sourceApp, author = "none", account, credit, supersedes, changed, deps, depthJob, big, markedBig = false, runId }) {
  const stderr = String(outcome?.stderr || "");
  const parsed = outcome?.parsed || null;
  if (!outcome || outcome.code !== 0 || (!parsed && !String(outcome.report || "").trim())) {
    if (depthJob) await depthJob.promise;
    logHosted(deps.requestId, `judge-exit ${outcome?.code ?? "none"}`);
    const topup = topupsEnabled(deps.env) ? await readTopup(account, deps).catch(() => ({})) : {};
    return {
      text: judgeFailureText(stderr, deps.requestId, {
        env: deps.env,
        origin: deps.origin,
        topupPresent: topup.present,
        topupChecks: topup.checks,
        topupBudgetMicros: topup.budgetMicros,
        allowance: freeChecksFor(deps.env, account),
        account,
      }),
      isError: true,
    };
  }
  const now = typeof deps.now === "number" ? new Date(deps.now) : new Date();
  const revision = await revisionForGrill(account, deps, { subject, supersedes });
  const layers = renderLayers(parsed || {}, {
    subject,
    big: big === true,
    deepenTest: deepenTestEnabled(deps.env),
    choiceQuestion: revision.askChoice,
  });
  const offer = lookbackOffer(subject, {
    thin: isThinGrill(parsed, subject),
    burst: (await dailyChecksUsed(account, deps)) >= 2,
    now,
  });
  layers.provenance = provenanceLine(parsed, now);
  if (depthJob) {
    const depthOutcome = await depthJob.promise;
    if (big === true && deepenTestEnabled(deps.env)) layers.deepen = renderDeepen(depthOutcome?.parsed?.depth) || "";
  }
  // A grill can finish minutes after it started. If records were switched off in between, or
  // the account was deleted, that already removed the drafts, and this grill must not add one
  // after it. So the stored choice is read again here, and the rest of this call follows it.
  const keep = await recordsStillOn(account, deps);
  if (!keep && account.records === "keep") account.records = "off";
  const thin = isThinGrill(parsed, subject);
  const personaLine = thin ? "" : personaSimLine(subject, { thin, env: deps.env });
  if (keep && offer) layers.brief = `${layers.brief.trim()}\n\n${offer}`;
  let pendingId = "";
  let title = "";
  let date = "";
  if (keep) {
    const draft = draftFromGrill({
      subject,
      parsed,
      sourceApp,
      supersedes: typeof supersedes === "string" ? supersedes : "",
      changed: typeof changed === "string" ? changed : "",
      revisesId: revision.revisesId,
      now,
      layers,
      big: markedBig === true,
    });
    pendingId = draft.id;
    title = draft.title;
    date = draft.date;
    await writePending(account, deps, draft);
  }
  const cost = Number(parsed?.costUsd) || 0;
  const model = typeof parsed?.servedModel === "string" ? parsed.servedModel : "";
  const verdict = thin ? "quick take" : plainVerdict(parsed?.verdict);
  // Atomic appends and counters only. The account record itself is not rewritten
  // here, so a grill finishing in the background can't undo another one's changes.
  const done = completedGrill(parsed);
  // `done` marks a run that finished, so the late-ref path can tell a first grill from a failed run.
  const row = { at: new Date().toISOString(), costUsd: cost, model };
  if (done) row.done = true;
  const spendRows = Number(await redis(deps, ["RPUSH", spendLogKey(account.id), JSON.stringify(row)])) || 0;
  await redis(deps, ["LTRIM", spendLogKey(account.id), String(-SPEND_LOG_MAX), "-1"]);
  const split = await countSpend(account, deps, cost, { completed: done });
  if (done) {
    await countCompletedCheck(account, deps, runId, { sourceApp, spendRows });
    if (split.checks > 0) await consumeTopupChecks(account, deps, split.checks);
  }
  let text = appendRunNote(layers.brief, parsed || {}, Number(outcome.ms));
  // `author` is the company the judge was told to leave out, or "none". With "none" nobody was
  // excluded: the verdict says so on its own line, and the first-use line makes no company claim.
  const gapLine = independenceLine({ author, sourceApp, servedModel: model });
  if (gapLine) text = `${text}\n${gapLine}`;
  if (await firstDisclosure(account, deps)) text = `${onceDisclosureFor(author)}\n\n${text}`;
  // Optional persona sim line, after the run note, outside the verdict and the draft.
  if (personaLine) {
    text = withPersonaSimLine(text, subject, { thin, env: deps.env });
    await countFunnel(deps, PERSONA_SIM_SHOWN_KEY);
  }
  // Accounts that already keep records get one footer to Your grills. Off stays quiet.
  const waitingCount = keep ? await foldedWaitingCount(account, deps) : 0;
  text = withYourGrillsFooter(text, keep ? "keep" : "off", waitingCount);
  creditCache.delete(account.id);
  return {
    text: `${text.trim()}\n`,
    layers,
    isError: false,
    grill: {
      subject,
      model,
      verdict: verdict || "unknown",
      layer1: String(layers.brief || ""),
      pendingId,
      title,
      date,
      createdAt: now.toISOString(),
    },
  };
}

/** Encrypted for 15 minutes so a later reaction can include this grill if they say yes. */
async function rememberGrill(account, deps, grill, jobHex) {
  if (!grill) return;
  const key = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  if (!key) return;
  try {
    const blob = encryptJson(grill, key);
    const ttl = String(JOB_TTL_SECONDS);
    await redis(deps, ["SET", reactionKey(account.id, "latest"), blob, "EX", ttl]);
    if (jobHex) await redis(deps, ["SET", reactionKey(account.id, `jid:${jobHex}`), blob, "EX", ttl]);
    if (grill.pendingId) await redis(deps, ["SET", reactionKey(account.id, `pending:${grill.pendingId}`), blob, "EX", ttl]);
  } catch {
    logHosted(deps.requestId, "react");
  }
}

async function storeJobResult(credential, result, deps) {
  const cipher = encryptString(
    JSON.stringify({ text: result.text, layers: result.layers || null, isError: result.isError }),
    credential.key,
  );
  await redis(deps, ["SET", jobRedisKey(credential.id), cipher, "EX", JOB_TTL_SECONDS]);
}

function deepenReply(layer) {
  if (typeof layer !== "string") return `${DEEPEN_ONLY_BIG}\n`;
  if (!layer.trim()) return "The judge did not answer the four depth questions.\n";
  return layer.endsWith("\n") ? layer : `${layer}\n`;
}

function layerFromStored(stored, detail) {
  const key = ["more", "options", "full", "deepen", "provenance"].includes(detail) ? detail : "brief";
  if (key === "brief") return String(stored?.text || stored?.layers?.brief || "");
  const layer = stored?.layers?.[key];
  return typeof layer === "string" && layer.trim() ? layer : "";
}

async function callGrill(args, account, payload, params, deps) {
  if (account.creditBlocked === "email") {
    return toolText(EMAIL_CLAIMED_TEXT, true);
  }
  const refilled = await refillPrepaid(account, deps);
  if (refilled === "failed") return toolText(autoTopupFailedText(deps.origin, deps.env, account));
  const capped = await capReached(account, deps);
  if (capped) {
    logHosted(deps.requestId, `cap-${capped.which}`);
    return toolText(capped.text);
  }
  const credit = await creditOf(account, deps);
  if (credit.out) {
    const topup = topupsEnabled(deps.env) ? await readTopup(account, deps) : {};
    if (!(topupsEnabled(deps.env) && topup.checks > 0)) {
      return toolText(
        keyAllowanceText({
          env: deps.env,
          origin: deps.origin,
          topupPresent: topup.present,
          topupChecks: topup.checks,
          topupBudgetMicros: topup.budgetMicros,
          allowance: freeChecksFor(deps.env, account),
          account,
        }),
        true,
      );
    }
  }
  const keepArg = args.keep_records;
  if (account.records !== "keep" && account.records !== "off" && typeof keepArg !== "boolean") {
    await countOutsideConsentShown(account, deps);
    return toolText(CONSENT_TEXT);
  }
  if (typeof keepArg === "boolean" && account.records !== (keepArg ? "keep" : "off")) {
    const firstAnswer = needsRecordChoice(account);
    account.records = keepArg ? "keep" : "off";
    await saveAccount(account, deps);
    // Saying no to records also drops any draft still waiting for a choice.
    if (!keepArg) await deletePendings(account, deps);
    if (firstAnswer) await countOutsideRecordsAnswer(account, deps, keepArg);
  }
  const subject = typeof args.subject === "string" ? args.subject : "";
  const question = typeof args.question === "string" ? args.question.trim() : "";
  if (!subject.trim()) return toolText("There's no subject to grill. Write it, show it to the person, then call again.", true);
  if (subject.length > MAX_SUBJECT_CHARS) return toolText(`The subject is ${subject.length} characters; trim it under ${MAX_SUBJECT_CHARS}.`, true);
  if (question.length > MAX_QUESTION_CHARS) return toolText(`The question is over ${MAX_QUESTION_CHARS} characters; shorten it.`, true);
  const client = clientFromToken(payload, params, deps);
  const author = authorForJudge({ explicit: args.author, company: client.company });
  if (author.error) return toolText(author.error, true);
  if (account.records === "keep" && !keyFromEnv(deps.env, "GRILL_RECORD_KEY")) {
    logHosted(deps.requestId, "record-key");
    return toolText("Grill can't save decision records right now because of a setup problem on our side. Turn records off on your account page to grill without saving, or write to support@grillyour.ai.", true);
  }
  const slotWait = Number.isInteger(deps.waitMs) ? deps.waitMs : 45_000;
  const slotDeadline = Date.now() + Math.max(0, slotWait);
  let running = Number(await redis(deps, ["SCARD", runningKey(account.id)])) || 0;
  while (running >= RUNNING_JOB_LIMIT && Date.now() < slotDeadline) {
    const pause = Math.min(250, slotDeadline - Date.now());
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    running = Number(await redis(deps, ["SCARD", runningKey(account.id)])) || 0;
  }
  if (running >= RUNNING_JOB_LIMIT) return toolText(CAP_RETRY_TEXT, true);
  const used = await dailyChecksUsed(account, deps);
  const email = account.human || account.email || "";
  const lookup = (address) => lookupActivePro(address, (args) => redis(deps, args));
  const monthlySoFar = await readMonthlyChecks(account, deps);
  if (monthlySoFar >= MONTHLY_CHECK_ALLOWANCE && (await lookup(email))) {
    return toolText(monthlyCheckLimitMessage({ count: monthlySoFar }));
  }
  const decision = await resolveDailyLimit({ used, email, env: deps.env, lookup });
  // Prepaid checks use the same higher daily cap as an active subscription. The Pro store
  // lookup above already ran only once the free cap was reached. This read does too.
  let prepaid = false;
  if (used >= DAILY_GRILL_LIMIT && decision.limit <= DAILY_GRILL_LIMIT && topupsEnabled(deps.env)) {
    const topup = await readTopup(account, deps);
    if (topup.checks > 0 || topup.budgetMicros > 0) {
      decision.limit = proDailyLimit(deps.env);
      prepaid = true;
    }
  }
  if (used >= decision.limit) {
    if (!decision.paid && !prepaid) {
      const status = await proSubscriptionStatus(email, (args) => redis(deps, args));
      if (status === "canceled") {
        return toolText(higherDailyEndedMessage({ limit: decision.limit, topups: topupsEnabled(deps.env), origin: deps.origin }));
      }
    }
    const monthlyChecks = decision.paid ? monthlySoFar : 0;
    return toolText(
      dailyLimitMessage({
        limit: decision.limit,
        monthlyChecks,
        paid: decision.paid,
        prepaid,
        topups: topupsEnabled(deps.env),
        origin: deps.origin,
      }),
    );
  }
  const apiKey = openSecret(account.keyCipher, deps.env, "GRILL_KEY_ENCRYPTION_KEY");
  if (!apiKey) {
    logHosted(deps.requestId, "key-open");
    return toolText(serviceFailureText("key-encryption", deps.requestId), true);
  }
  const credential = newJobCredential();
  const runId = await claimRun(account, subject, credential.id, deps);
  await redis(deps, ["SADD", runningKey(account.id), credential.id]);
  await redis(deps, ["EXPIRE", runningKey(account.id), JOB_TTL_SECONDS]);
  await countOutsideGrillCall(account, deps);
  const wantDeepen = args.big === true && deepenTestEnabled(deps.env);
  const depthJob = wantDeepen ? startJudge({ subject, author: author.author, apiKey, deps, deepen: true }) : null;
  const job = startJudge({
    subject,
    question,
    author: author.author,
    check: args.quality_check !== false,
    apiKey,
    deps,
  });
  const waitMs = Number.isInteger(deps.waitMs) ? deps.waitMs : 45_000;
  const release = async () => {
    await redis(deps, ["SREM", runningKey(account.id), credential.id]);
  };
  const done = await waitFor(job, waitMs);
  if (done) {
    await release();
    const result = await composeReport({
      outcome: job.outcome,
      subject,
      sourceApp: client.sourceApp,
      author: author.author,
      account,
      credit,
      supersedes: args.supersedes,
      changed: args.changed,
      deps,
      depthJob,
      big: wantDeepen,
      markedBig: args.big === true,
      runId,
    });
    if (!result.isError && account.records !== "keep") {
      const stored = newJobCredential();
      await storeJobResult(stored, result, deps);
      await rememberGrill(account, deps, result.grill, stored.id);
      return toolText(`${result.text.trim()}\n\nfollow: ${stored.jobId}\n`, false);
    }
    if (!result.isError) await rememberGrill(account, deps, result.grill, "");
    return toolText(result.text, result.isError);
  }
  const pending = job.promise.then(async (outcome) => {
    try {
      let result;
      try {
        result = await composeReport({
          outcome,
          subject,
          sourceApp: client.sourceApp,
          author: author.author,
          account,
          credit,
          supersedes: args.supersedes,
          changed: args.changed,
          deps,
          depthJob,
          big: wantDeepen,
          markedBig: args.big === true,
          runId,
        });
      } catch {
        // Store a told failure rather than nothing, so grill_result does not read it as expired.
        logHosted(deps.requestId, "compose");
        result = { text: `${serviceFailureText("store", deps.requestId)}\n`, layers: null, isError: true };
      }
      await storeJobResult(credential, result, deps);
      if (!result.isError) await rememberGrill(account, deps, result.grill, credential.id);
    } finally {
      await release();
    }
  });
  schedule(pending, deps, deps.requestId);
  return toolText(hostedStillRunningText(credential.jobId));
}

async function layerFromPending(account, deps, detail) {
  if (account.records !== "keep") return "";
  const pendings = await loadPendings(account, deps);
  const pending = pendings[pendings.length - 1];
  const layer = pending?.layers?.[detail];
  return typeof layer === "string" ? layer : "";
}

const PERSONA_SIM_SHOWN_KEY = "grill:metric:persona_sim_shown";
const PERSONA_SIM_ASKED_KEY = "grill:metric:persona_sim_asked";

async function callResult(args, account, deps) {
  // Static prompt, no model call, no stored layer needed.
  if (isPersonaDetail(args.detail)) {
    await countFunnel(deps, PERSONA_SIM_ASKED_KEY);
    return toolText(`${PERSONA_SIM_PROMPT}\n`);
  }
  const detail = String(args.detail || "").trim().toLowerCase() === "provenance" ? "provenance" : normalizeDetail(args.detail);
  if (detail === "deepen" && !deepenTestEnabled(deps.env)) return toolText(`${DEEPEN_OFF}\n`);
  const credential = parseJobCredential(typeof args.job_id === "string" ? args.job_id : "");
  if (!credential) {
    if (detail === "deepen") {
      const pendings = account.records === "keep" ? await loadPendings(account, deps) : [];
      return toolText(deepenReply(pendings.at(-1)?.layers?.deepen));
    }
    const layer = await layerFromPending(account, deps, detail);
    if (!layer.trim()) {
      return toolText("No stored layer for that. Pass the job id from the grill, including a follow: line, and do not show that line.", true);
    }
    await countOutsideCollected(account, deps, detail, layer, false);
    return toolText(`${layer.trim()}\n`);
  }
  const waitMs = Number.isInteger(deps.waitMs) ? deps.waitMs : 45_000;
  const deadline = Date.now() + waitMs;
  let cipher = null;
  while (Date.now() <= deadline) {
    cipher = await redis(deps, ["GET", jobRedisKey(credential.id)]);
    if (typeof cipher === "string" && cipher) break;
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(200, deadline - Date.now())));
  }
  if (typeof cipher !== "string" || !cipher) {
    const running = Number(await redis(deps, ["SISMEMBER", runningKey(account.id), credential.id])) || 0;
    if (!running) return toolText(NO_JOB_TEXT, true);
    return toolText(hostedStillRunningText(credential.jobId));
  }
  let stored;
  try {
    stored = JSON.parse(decryptString(cipher, credential.key));
  } catch {
    logHosted(deps.requestId, "job-decrypt");
    return toolText("Grill couldn't read that stored result. Run the grill again to get a fresh one.", true);
  }
  if (detail === "deepen") return toolText(deepenReply(stored?.layers?.deepen));
  const layer = layerFromStored(stored, detail);
  if (!layer.trim()) return toolText("That layer is not stored for this grill.", true);
  await countOutsideCollected(account, deps, detail, layer, Boolean(stored.isError));
  return toolText(layer.endsWith("\n") ? layer : `${layer}\n`, Boolean(stored.isError));
}

async function loadReaction(account, deps, slot) {
  const key = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  if (!key) return null;
  const blob = await redis(deps, ["GET", reactionKey(account.id, slot)]);
  if (typeof blob !== "string" || !blob) return null;
  try {
    return decryptJson(blob, key);
  } catch {
    return null;
  }
}

async function callFeedback(args, account, deps) {
  const rating = typeof args.rating === "string" ? args.rating.trim() : "";
  if (rating !== "helped" && rating !== "meh") return toolText("rating is helped or meh.", true);
  const key = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  if (!key) return toolText("Grill couldn't store that reaction.", true);
  const jobRaw = typeof args.job_id === "string" ? args.job_id.trim() : "";
  const ref = typeof args.record_ref === "string" ? args.record_ref.trim() : "";
  let ctx = null;
  if (jobRaw) {
    const parsed = parseJobCredential(jobRaw);
    if (!parsed) return toolText("No grill to attach that to.", true);
    ctx = await loadReaction(account, deps, `jid:${parsed.id}`);
  } else if (ref) {
    const rows = account.records === "keep" ? await loadRecords(account, deps) : [];
    const pendings = account.records === "keep" ? await loadPendings(account, deps) : [];
    const resolved = resolveRef([...rows, ...pendings], ref);
    if (resolved.kind === "many") return toolText(ambiguousRefText(resolved.items), true);
    ctx = await loadReaction(account, deps, `pending:${ref}`);
    if (!ctx && resolved.kind === "one") ctx = await loadReaction(account, deps, `pending:${resolved.item.id}`);
    if (!ctx) {
      const latest = await loadReaction(account, deps, "latest");
      if (latest && resolved.kind === "one" && latest.pendingId === resolved.item.id) ctx = latest;
      else if (latest && resolved.kind === "none" && matchesRef({ id: latest.pendingId, date: latest.date, title: latest.title }, ref)) ctx = latest;
    }
    if (!ctx && resolved.kind === "one" && rows.some((row) => row.id === resolved.item.id)) {
      ctx = { model: "", verdict: resolved.item.verdict || "unknown", subject: "", layer1: "" };
    }
  } else {
    ctx = await loadReaction(account, deps, "latest");
  }
  if (!ctx) return toolText("No grill to attach that to.", true);
  const share = args.share_grill === true;
  const built = buildFeedbackRecord({
    rating,
    reason: args.reason,
    at: new Date(typeof deps.now === "number" ? deps.now : Date.now()).toISOString(),
    model: ctx.model,
    verdict: ctx.verdict,
    accountId: account.id,
    share,
    subject: ctx.subject,
    layer1: ctx.layer1,
  });
  if (built.error) return toolText("Grill couldn't store that reaction.", true);
  try {
    await storeFeedback((command) => redis(deps, command), key, built.record);
  } catch {
    logHosted(deps.requestId, "feedback");
    return toolText("Grill couldn't store that reaction.", true);
  }
  return toolText(hostedFeedbackReply(share, built.record));
}

/**
 * Own-account usage only. Reads the same counters the stops and caps already use.
 * Does not create an account, mint a key, or call the router.
 */
async function callUsage(sub, email, deps) {
  const personId = await findExistingPersonId(sub, email, deps);
  if (!personId) return toolText(USAGE_NO_ACCOUNT_TEXT);
  const account = await loadAccount(personId, deps);
  if (!account) return toolText(USAGE_NO_ACCOUNT_TEXT);
  const now = nowOf(deps);
  const month = isoMonth(now);
  const lastMonth = previousIsoMonth(now);
  const today = Number(await redis(deps, ["GET", dailyCheckKey(account.id, isoDay(now))])) || 0;
  const thisMonth = Number(await redis(deps, ["GET", monthlyCheckKey(account.id, month)])) || 0;
  const lastMonthCount = Number(await redis(deps, ["GET", monthlyCheckKey(account.id, lastMonth)])) || 0;
  const spentMicros = Number(await redis(deps, ["GET", personSpendKey(capPerson(account), month)])) || 0;
  const capMicros = toMicros(personCapUsd(deps.env, account));
  const freeUsed = Number(await redis(deps, ["GET", freeChecksCounterKey(deps.env, account, capPerson(account), month)])) || 0;
  const topup = await readTopup(account, deps);
  return toolText(
    usageReportText({
      today,
      thisMonth,
      lastMonth: lastMonthCount,
      spentMicros,
      capMicros,
      projectedMicros: projectMonthEndMicros(spentMicros, now),
      freeUsed,
      freeAllowance: freeChecksFor(deps.env, account),
      lifetime: usesLifetimeFreeChecks(deps.env, account),
      prepaidChecks: topupsEnabled(deps.env) ? topup.checks : 0,
    }),
  );
}

async function callLookBack(args, account, deps) {
  const records = typeof args.records === "string" ? args.records : "";
  const happened = typeof args.happened === "string" ? args.happened : "";
  if (records.length > MAX_PASTE_CHARS || happened.length > MAX_PASTE_CHARS) {
    return toolText("That paste is too long. Split it under 100,000 characters.", true);
  }
  const saved = account.records === "keep" ? await loadRecords(account, deps) : [];
  if (args.view === "changes") return toolText(changesForAccount(records, happened, account, saved));
  if (args.view === "waiting") return toolText(await waitingListForAccount(account, deps));
  if (!records.trim() && account.records !== "keep") {
    return toolText("Paste one or more decision records. Saving is off on this account, so Grill has none to read. Grill stores nothing either way.", true);
  }
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const picked = recordsForLookBack(saved, { records, now });
  // The saved decisions this call is about: the ones due, the ones named, or the ones a paste matches.
  let targets = lookBackTargets(saved, picked, records);
  if (picked.mode === "named") {
    const resolved = resolveRef(saved, records);
    if (resolved.kind === "many") return toolText(ambiguousRefText(resolved.items), true);
    targets = resolved.kind === "one" ? [resolved.item] : [];
  }
  const pasted = picked.mode === "pasted";
  const recordText = pasted ? picked.text : targets.map((row) => row.block).join("\n\n");
  if (!recordText.trim()) {
    if (picked.mode === "due") return toolText("No saved decision is due for a look-back yet. Name one by its title, or paste a record.");
    if (picked.mode === "named") return toolText("No saved decision matched that name.");
    return toolText("Paste one or more decision records. Grill stores nothing until you choose to keep them.", true);
  }
  const several = targets.length > 1;
  // Several saved decisions and one prompt: name each, so the person can say which one they mean.
  if (!several && !pasted && !happened.trim() && targets[0]?.choiceOpen) {
    return toolText(`${lookbackLabel(targets[0])}: ${CHOICE_OPEN_PROMPT}`);
  }
  if (several && !pasted && !happened.trim()) return toolText(lookbackAskText(targets, now));
  const plan = account.records === "keep" ? lookbackSaves(targets, happened) : { saves: [], unmatched: [] };
  // An answer that names none of several decisions is not scored against all of them either.
  if (several && !pasted && !plan.saves.length) return toolText(lookbackWhichText(targets));
  const savedRows = [];
  for (const save of plan.saves) {
    const row = save.row;
    const firstLook = !hasLookback(row);
    const firstEver = setLookback(row, save.happened, now);
    markLookbackTiming(row, now);
    await writeRecord(account, deps, row);
    if (firstLook) {
      await countFunnel(deps, FUNNEL_KEYS.lookbacksDone);
      await markEmailReturn(account, deps, "lookback");
    }
    await countOutsideLookbackDone(account, deps, row, firstEver);
    savedRows.push(row);
  }
  if (!several || pasted) {
    const text = lookBack({ records: recordText, happened });
    // Nothing was saved: the paste route's reading as it is, and it says nothing is stored.
    if (!savedRows.length) return toolText(text);
    // One decision, and its answer was saved: the same reading without those words.
    if (!several) return toolText(lookbackSavedOneText(text));
    return toolText(lookbackSavedText({ reading: text, saved: savedRows, pasted: true }));
  }
  // Read back only the decisions the answer named, each against its own lines.
  const reading = lookBack({
    records: plan.saves.map((save) => save.row.block).join("\n\n"),
    happened: plan.saves.map((save) => `title: ${parseRecords(save.row.block || "")[0]?.title || save.row.title}\n${save.lines}`).join("\n"),
  });
  const remaining = targets.filter((row) => !savedRows.includes(row) && !hasLookback(row));
  return toolText(lookbackSavedText({ reading, saved: savedRows, unmatched: plan.unmatched, remaining }));
}

/** How many saved records the changes view reads. Older ones are left out. */
const SAVED_CHANGES_CAP = 200;

/** "What has Grill done for me?" A paste wins; otherwise the latest saved records, with their own look-back notes. */
export function changesForAccount(records, happened, account, saved) {
  if (parseRecords(records).length) return changesView({ records, happened });
  if (account.records !== "keep") {
    return "Saving is off on this account, so Grill has no records to read. Paste one or more decision records. Grill stores nothing either way.";
  }
  const rows = saved.slice(-SAVED_CHANGES_CAP);
  const parsed = rows.map((row) => parseRecords(row.block || "")[0]).filter(Boolean);
  if (!parsed.length) return "No saved decisions yet. After a grill, say what you chose and it is saved here.";
  const summary = changeSummary({ records: parsed, outcomes: outcomesForSaved(rows) });
  const readNote = saved.length > rows.length ? `Read the latest ${rows.length} of your ${saved.length} saved decisions.` : "";
  return changesText(summary, { storedNote: "Read from the records you chose to keep. Nothing new is stored.", readNote });
}

function refKey(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function matchesRef(item, ref) {
  const raw = String(ref || "").trim();
  if (!raw) return false;
  const needle = refKey(raw);
  const title = refKey(item.title);
  const brief = refKey(recordBrief(item));
  const stamp = refKey(`${item.date || ""} ${item.title || ""}`);
  const briefStamp = refKey(`${item.date || ""} ${recordBrief(item) || ""}`);
  return item.id === raw || stamp === needle || briefStamp === needle || title === needle || brief === needle
    || (title && (needle.includes(title) || title.includes(needle)))
    || (brief && (needle.includes(brief) || brief.includes(needle)));
}

/** Exact id, then exact full title, then exact brief, then containment. A step counts only when it hits one record. */
function resolveRef(items, ref) {
  const raw = String(ref || "").trim();
  if (!raw) return { kind: "none" };
  const needle = refKey(raw);
  const steps = [
    (item) => item.id === raw,
    (item) => {
      const title = refKey(item.title);
      const stamp = refKey(`${item.date || ""} ${item.title || ""}`);
      return Boolean(title) && (title === needle || stamp === needle);
    },
    (item) => {
      const brief = refKey(recordBrief(item));
      const stamp = refKey(`${item.date || ""} ${recordBrief(item) || ""}`);
      const label = refKey(lookbackLabel(item));
      return Boolean(brief) && (brief === needle || stamp === needle || label === needle);
    },
    (item) => {
      const title = refKey(item.title);
      const brief = refKey(recordBrief(item));
      return (title && (needle.includes(title) || title.includes(needle))) || (brief && (needle.includes(brief) || brief.includes(needle)));
    },
  ];
  for (const step of steps) {
    const hits = (items || []).filter(step);
    if (hits.length === 1) return { kind: "one", item: hits[0] };
    if (hits.length > 1) return { kind: "many", items: hits };
  }
  return { kind: "none" };
}

function ambiguousRefText(items) {
  const listed = (items || []).map((item) => `${item.date || ""} ${recordBrief(item) || item.title || "Untitled"}`.trim()).join("; ");
  return `Nothing was changed. Which record did you mean? ${listed}.`;
}

/**
 * Turn one waiting draft into a saved record. Chat (`grill_decided`) and the
 * `/decisions` taps share this path so the look-back date and counters stay the same.
 */
async function savePendingAsRecord(account, deps, pending, {
  decided = "",
  decidedText = "",
  confidence = "",
  prediction = "",
  proposedBy = "",
  captureSource = "chat",
    choiceOpen = false,
    pick = "",
    countChoice = true,
} = {}) {
  const rows = await loadRecords(account, deps);
  const now = typeof deps.now === "number" ? new Date(deps.now) : new Date();
  const review = reviewDateFor([pending.title, pending.prediction, pending.goal, pending.falsifier, decided].filter(Boolean).join("\n"), now);
  const fields = {
    date: pending.date || isoDate(now),
    title: pending.title,
    prediction: prediction || pending.prediction || "",
    verdict: pending.verdict || "unknown",
    falsifier: pending.falsifier || "none named",
    confidence,
    review,
    goal: pending.goal || "",
    guardrails: pending.guardrails || "",
    source_app: pending.sourceApp || "",
    proposed_by: proposedBy,
    decided: choiceOpen ? "" : decidedText,
    supersedes: pending.supersedes || "",
    changed: pending.changed || "",
  };
  const block = recordBlock(fields);
  const stakes = classifyStakes({
    big: pending.big === true,
    text: stakesTextFor({ title: pending.title, block, decided }, decided),
    now,
  });
  const row = {
    id: pending.id,
    createdAt: pending.createdAt || now.toISOString(),
    block,
    sourceApp: pending.sourceApp || "unknown",
    challenges: pending.challenges || [],
    challengeKinds: pending.challengeKinds || [],
    options: pending.options || [],
    lookback: null,
    date: fields.date,
    title: fields.title,
    brief: pending.brief || briefTitle(fields.title),
    verdict: fields.verdict,
    review,
    supersedes: fields.supersedes,
    revisesId: pending.revisesId || "",
    decided: choiceOpen ? "" : decided,
    captureSource: captureSource === "page" ? "page" : "chat",
    stakes,
    big: pending.big === true,
    choiceOpen: choiceOpen === true,
    pinned: pending.pinned === true,
    skipUntil: pending.skipUntil || "",
  };
  const countLookbackDate = await outsideLookbackDate(account, deps, row, review, [...rows, row]);
  await writeRecord(account, deps, row);
  await deletePending(account, deps, pending.id);
  if (countChoice) {
    await countFunnel(deps, FUNNEL_KEYS.choices);
    await countChoiceWithin24h(deps, pending.createdAt);
    await countOutsideChoice(account, deps);
  }
  if (review) await countFunnel(deps, FUNNEL_KEYS.lookbacksSet);
  if (pick) await countOutsidePick(account, deps, pick);
  await countLookbackDate();
  await countFunnel(deps, captureSource === "page" ? WAITING_METRIC_KEYS.confirmed_page : WAITING_METRIC_KEYS.confirmed_chat);
  return { row, review, rows };
}

/** Keep the grill, with no choice and no look-back. Not a decision, and not a drop. */
async function savePendingNoLookback(account, deps, pending, { captureSource = "page" } = {}) {
  const now = typeof deps.now === "number" ? new Date(deps.now) : new Date();
  const fields = {
    date: pending.date || isoDate(now),
    title: pending.title,
    prediction: pending.prediction || "",
    verdict: pending.verdict || "unknown",
    falsifier: pending.falsifier || "none named",
    confidence: "",
    review: "",
    goal: pending.goal || "",
    guardrails: pending.guardrails || "",
    source_app: pending.sourceApp || "",
    proposed_by: "",
    decided: "",
    supersedes: pending.supersedes || "",
    changed: pending.changed || "",
  };
  const row = {
    id: pending.id,
    createdAt: pending.createdAt || now.toISOString(),
    block: recordBlock(fields),
    sourceApp: pending.sourceApp || "unknown",
    challenges: pending.challenges || [],
    challengeKinds: pending.challengeKinds || [],
    options: pending.options || [],
    lookback: null,
    date: fields.date,
    title: fields.title,
    brief: pending.brief || briefTitle(fields.title),
    verdict: fields.verdict,
    review: "",
    supersedes: fields.supersedes,
    revisesId: pending.revisesId || "",
    decided: "",
    captureSource: captureSource === "chat" ? "chat" : "page",
    stakes: classifyStakes({
      big: pending.big === true,
      text: stakesTextFor({ title: pending.title, block: recordBlock(fields), decided: "" }, ""),
      now,
    }),
    big: pending.big === true,
    choiceOpen: false,
    noLookback: true,
    pinned: pending.pinned === true,
    skipUntil: pending.skipUntil || "",
  };
  await writeRecord(account, deps, row);
  await deletePending(account, deps, pending.id);
  await countFunnel(deps, WAITING_METRIC_KEYS.no_lookback);
  return row;
}

function markLookbackTiming(row, now) {
  if (!row?.lookback) return;
  const review = String(row.review || "");
  const today = new Date(typeof now === "number" ? now : Date.now()).toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(review) && review > today) {
    row.lookback.early = true;
    delete row.lookback.confirmed;
  } else {
    row.lookback.confirmed = true;
    delete row.lookback.early;
  }
}

function noLookbackPick(value) {
  const pick = String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  return pick === "no look-back needed" || pick === "no-lookback" ? "no look-back needed" : "";
}

function decidedRefs(args) {
  const refs = [];
  if (typeof args.record_ref === "string" && args.record_ref.trim()) refs.push(args.record_ref.trim());
  if (Array.isArray(args.record_refs)) {
    for (const item of args.record_refs) {
      if (typeof item === "string" && item.trim()) refs.push(item.trim());
    }
  }
  return refs;
}

async function waitingListForAccount(account, deps) {
  if (account.records !== "keep") {
    return "Saving is off on this account, so Grill has no waiting grills to list.";
  }
  const records = await loadRecords(account, deps);
  const drafts = await loadPendings(account, deps);
  const chained = linkChains([...records, ...drafts]);
  const latestIds = new Set(chained.filter((row) => !row.replacedByIds.length).map((row) => row.id));
  const latest = chained
    .filter((row) => latestIds.has(row.id) && drafts.some((draft) => draft.id === row.id))
    .map((row) => ({ ...row, earlierCount: earlierVersionCount(chained, row.id) }));
  if (!latest.length) return "No grills are waiting for your call.";
  return ["Waiting grills:", ...latest.map((draft) => waitingListLine(draft))].join("\n");
}

async function markWaitingNoLookback(args, account, deps) {
  if (account.records !== "keep") {
    return toolText(`Decision records are off for this account, so Grill did not keep that choice. To keep choices for a look-back, turn records on at ${SHARE_HOME}account.`);
  }
  const refs = decidedRefs(args);
  if (!refs.length) return toolText("Name the waiting grill by its id or brief title.", true);
  const drafts = await loadPendings(account, deps);
  const chosen = [];
  for (const ref of refs) {
    const resolved = resolveRef(drafts, ref);
    if (resolved.kind === "many") return toolText(ambiguousRefText(resolved.items), true);
    if (resolved.kind !== "one") return toolText("No waiting grill matched that name. Nothing was changed.", true);
    if (!chosen.some((item) => item.id === resolved.item.id)) chosen.push(resolved.item);
  }
  const marked = [];
  for (const pending of chosen) {
    await savePendingNoLookback(account, deps, pending, { captureSource: "chat" });
    marked.push(recordBrief(pending) || pending.title || pending.id);
  }
  const noun = marked.length === 1 ? "grill" : "grills";
  return toolText(`Marked ${marked.length} waiting ${noun} as no look-back needed: ${marked.join("; ")}. The ${noun} ${marked.length === 1 ? "is" : "are"} kept.`);
}

async function callDecided(args, account, deps) {
  const tidy = noLookbackPick(args.pick);
  if (tidy) return markWaitingNoLookback(args, account, deps);
  const pick = choicePick(args.pick);
  // "not sure yet" is the choice. It saves nothing, so an empty decided line is still a real pick.
  if (pick === "not sure yet") {
    await countOutsidePick(account, deps, pick);
    return toolText(PICK_UNSURE_TEXT);
  }
  const decided = typeof args.decided === "string" ? args.decided.replace(/\s+/g, " ").trim() : "";
  if (!decided) return toolText("Add the decided line only in the person's own words. Grill will not invent one.", true);
  // Records off still names the pick. A rejected call, with no decided line, does not.
  if (account.records !== "keep") {
    if (pick) await countOutsidePick(account, deps, pick);
    return toolText(`Decision records are off for this account, so Grill did not keep that choice. To keep choices for a look-back, turn records on at ${SHARE_HOME}account.`);
  }
  const confidence = typeof args.confidence === "string" ? args.confidence.replace(/\s+/g, " ").trim() : "";
  const prediction = typeof args.prediction === "string" ? args.prediction.replace(/\s+/g, " ").trim() : "";
  const proposedBy = typeof args.proposed_by === "string" ? args.proposed_by : "";
  const after = typeof args.after === "string" || typeof args.after === "number" ? String(args.after) : "";
  const decidedText = decidedLine(decided, after);
  const ref = typeof args.record_ref === "string" ? args.record_ref.trim() : "";
  const rows = await loadRecords(account, deps);
  const pendingsForRef = ref ? await loadPendings(account, deps) : [];
  const resolved = ref ? resolveRef([...rows, ...pendingsForRef], ref) : { kind: "none" };
  if (resolved.kind === "many") return toolText(ambiguousRefText(resolved.items), true);
  const saved = resolved.kind === "one" && rows.some((row) => row.id === resolved.item.id) ? resolved.item : null;
  if (saved) {
    const parsed = parseRecords(saved.block)[0];
    if (!parsed) {
      logHosted(deps.requestId, "record-parse");
      return toolText("That saved record couldn't be read, so nothing was changed. Open your decisions page to check it, or grill the decision again.", true);
    }
    saved.block = recordBlock({
      ...parsed,
      decided: decidedText,
      proposed_by: proposedBy || parsed.proposed_by,
      confidence: confidence || parsed.confidence,
      prediction: prediction || parsed.prediction,
    });
    const hadChoice = Boolean(String(parsed.decided || saved.decided || "").trim());
    saved.decided = decided;
    saved.choiceOpen = false;
    await writeRecord(account, deps, saved);
    if (!hadChoice) {
      await countFunnel(deps, FUNNEL_KEYS.choices);
      await countChoiceWithin24h(deps, saved.createdAt);
      await countOutsideChoice(account, deps);
    }
    if (pick) await countOutsidePick(account, deps, pick);
    const pointsNote = numberedPointsNote(decided, saved.options);
    return toolText(withReminder(`${savedConfirmation(parsed.review)}${pointsNote}`, await reminderLine(account, deps, rows, saved.id)));
  }
  const pendings = ref ? pendingsForRef : await loadPendings(account, deps);
  const pending = ref ? (resolved.kind === "one" ? resolved.item : null) : pendings[pendings.length - 1];
  if (!pending) return toolText("No grill is waiting for a choice. A record is saved only after the person states one.", true);
  const savedPending = await savePendingAsRecord(account, deps, pending, {
    decided,
    decidedText,
    confidence,
    prediction,
    proposedBy,
    captureSource: "chat",
    pick,
  });
  const pointsNote = numberedPointsNote(decided, pending.options);
  return toolText(withReminder(`${savedConfirmation(savedPending.review)}${pointsNote}`, await reminderLine(account, deps, savedPending.rows, pending.id)));
}

function numberedPointsNote(decided, options) {
  if (!isNumberedReply(decided)) return "";
  const points = Array.isArray(options) ? options.filter(Boolean) : [];
  if (points.length >= 2) return "";
  return " The points those numbers refer to were not saved.";
}

function withReminder(confirmation, line) {
  return line ? `${confirmation}\n${line}` : confirmation;
}

/**
 * At most once a UTC day: how many other saved calls wait for a look-back. A count only.
 * The once-a-day mark is set with SET NX, so two decisions at once show it once.
 */
async function reminderLine(account, deps, rows, exceptId) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const due = dueForNudge(rows, now).filter((row) => row.id !== exceptId);
  if (!due.length) return "";
  try {
    const won = await redis(deps, ["SET", remindedKey(account.id, isoDay(now)), "1", "NX", "EX", String(2 * 24 * 60 * 60)]);
    if (won !== "OK") return "";
  } catch {
    return "";
  }
  return dueReminderLine(due.length);
}

async function identity(request, deps, { audience }) {
  if (queryHasToken(pageUrl(request).href)) return { error: unauthorized(publicOrigin(request)) };
  const origin = publicOrigin(request);
  const token = audience ? (request.headers.get("authorization") || "").match(/^Bearer\s+(\S+)$/i)?.[1] || "" : cookieValue(request.headers.get("cookie"), "__session");
  if (!audience) {
    // Clerk's session token lives about a minute. After a handshake, Grill's own signed
    // cookie keeps the person signed in to these pages for a few hours.
    const clerk = token ? await clerkCookieIdentity(request, deps) : null;
    if (clerk) return clerk;
    const sub = readPageCookie(cookieValue(request.headers.get("cookie"), PAGE_COOKIE), deps.env, deps.now);
    return sub ? { payload: { sub }, origin } : { error: null, missing: true };
  }
  if (!token) return { error: unauthorized(origin), missing: true };
  const url = jwksUrl(deps.env);
  if (!url || !deps.env.CLERK_ISSUER) throw new Coded("clerk");
  const checked = await checkJwt(token, {
    issuer: deps.env.CLERK_ISSUER,
    jwksUrl: url,
    resource: mcpResource(origin),
    fetchImpl: deps.fetch,
    requireAudience: true,
  });
  if (!checked.payload) {
    logBearerReject(request, checked.reason, checked.claims);
    return { error: unauthorized(origin), missing: true };
  }
  return { payload: checked.payload, origin };
}

/** True when this browser already has a Grill page session. A public page uses it for the signed-in header. It does not start sign-in. */
export async function hasPageSession(request, deps = {}) {
  const env = deps.env ?? {};
  if (!hostedEnabled(env)) return false;
  try {
    const who = await identity(request, { ...deps, env }, { audience: false });
    return Boolean(who?.payload?.sub);
  } catch {
    return false;
  }
}

async function clerkCookieIdentity(request, deps) {
  const origin = publicOrigin(request);
  const token = cookieValue(request.headers.get("cookie"), "__session");
  const url = jwksUrl(deps.env);
  if (!url || !deps.env.CLERK_ISSUER) throw new Coded("clerk");
  const payload = await verifyJwt(token, { issuer: deps.env.CLERK_ISSUER, jwksUrl: url, fetchImpl: deps.fetch, requireAudience: false });
  return payload ? { payload, origin } : null;
}

// Grill's pages run no Clerk script. A production Clerk instance only hands this site a
// session through its handshake: the browser visits Clerk's Frontend API, which sends it
// back with a one-time nonce that the server trades for the session cookie. This is the
// same exchange Clerk's own server SDK does (format "nonce").
const PAGE_COOKIE = "__Host-grill_page";
const FLASH_COOKIE = "__Host-grill_flash";
const SAVED_COOKIE = "__Host-grill_saved";
const NEW_KEY_COOKIE = "__Host-grill_newkey";
const FLASH_SECONDS = 120;
const HANDSHAKE_STATE_COOKIE = "__Host-grill_hs";
const HANDSHAKE_MARK = "__grill_hs";
const PAGE_SESSION_SECONDS = 12 * 60 * 60;
const CLERK_API_VERSION = "2026-05-12";
const CLERK_HANDSHAKE_PARAMS = ["__clerk_handshake", "__clerk_handshake_nonce", "__clerk_help", "__clerk_db_jwt", "__clerk_hs_reason"];

function pageSessionKey(env) {
  const master = keyFromEnv(env, "GRILL_RECORD_KEY");
  return master ? createHmac("sha256", master).update("grill-page-session-v1").digest() : null;
}

function pageCookieValue(sub, env, now) {
  const key = pageSessionKey(env);
  if (!key || !sub) return "";
  const at = typeof now === "number" ? now : Date.now();
  const body = Buffer.from(JSON.stringify({ sub, exp: Math.floor(at / 1000) + PAGE_SESSION_SECONDS })).toString("base64url");
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

function readPageCookie(value, env, now) {
  const key = pageSessionKey(env);
  const [body, mac, extra] = String(value || "").split(".");
  if (!key || !body || !mac || extra !== undefined) return "";
  const want = createHmac("sha256", key).update(body).digest();
  const got = Buffer.from(mac, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return "";
  let claims;
  try {
    claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return "";
  }
  const at = Math.floor((typeof now === "number" ? now : Date.now()) / 1000);
  if (typeof claims?.sub !== "string" || !claims.sub || typeof claims.exp !== "number" || claims.exp < at) return "";
  return claims.sub;
}

function pageCookieHeader(value, maxAge = PAGE_SESSION_SECONDS) {
  return `${PAGE_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

/** The same signed value as the page cookie, carried in the form. A POST can prove who it is when the cookie is not sent. */
function pageField(sub, env, now) {
  const value = pageCookieValue(sub, env, now);
  return value ? `<input type="hidden" name="page" value="${esc(value)}">` : "";
}

function rememberPage(response, sub, deps) {
  const value = pageCookieValue(sub, deps?.env, deps?.now);
  if (value) response.headers.append("Set-Cookie", pageCookieHeader(value));
  return response;
}

/** The new calendar link, carried to the next GET and then forgotten. Not stored on the server. */
function flashCookieHeader(value, maxAge = FLASH_SECONDS) {
  return `${FLASH_COOKIE}=${value ? encodeURIComponent(value) : ""}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

/** A one-time saved line. The calendar-link notice is an event, so a reload of the same address does not announce it again. */
function savedNoticeCookie(value, maxAge = FLASH_SECONDS) {
  return `${SAVED_COOKIE}=${value ? encodeURIComponent(value) : ""}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

/** The new CI key, carried to the next GET and then forgotten. Not stored on the server. Bound to one account. */
function packNewKey(accountId, key) {
  return Buffer.from(JSON.stringify({ id: String(accountId || ""), key }), "utf8").toString("base64url");
}

function unpackNewKey(value) {
  try {
    const parsed = JSON.parse(Buffer.from(String(value || ""), "base64url").toString("utf8"));
    if (!parsed || typeof parsed.id !== "string" || !parsed.id || !accountKeyShape(parsed.key)) return null;
    return { id: parsed.id, key: parsed.key };
  } catch {
    return null;
  }
}

function newKeyCookieHeader(value, maxAge = FLASH_SECONDS) {
  return `${NEW_KEY_COOKIE}=${value ? encodeURIComponent(value) : ""}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function readNewKey(request, accountId) {
  const packed = unpackNewKey(cookieValue(request.headers.get("cookie"), NEW_KEY_COOKIE));
  if (!packed || packed.id !== accountId) return "";
  return packed.key;
}

function readFlashLink(request) {
  const value = cookieValue(request.headers.get("cookie"), FLASH_COOKIE);
  if (!value) return "";
  let url;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.origin !== publicOrigin(request)) return "";
  if (!/^\/decisions\/calendar\/[A-Za-z0-9_-]{43}\.ics$/.test(url.pathname)) return "";
  return url.toString();
}

function seeOther(location, cookies = []) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function wantsInPlace(request) {
  return request.method === "POST" && request.headers.get("x-grill-inplace") === "1";
}

function cookieHeaderAfter(request, response) {
  const jar = new Map();
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  const set = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  for (const cookie of set) {
    const pair = String(cookie).split(";")[0];
    const i = pair.indexOf("=");
    if (i < 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!value || /(?:^|;)\s*Max-Age=0(?:;|$)/i.test(cookie)) jar.delete(name);
    else jar.set(name, value);
  }
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function followInPlace(request, deps, response, again) {
  if (!wantsInPlace(request) || !response || response.status !== 303) return response;
  const location = response.headers.get("location") || "";
  let dest;
  try {
    dest = new URL(location, publicOrigin(request));
  } catch {
    return response;
  }
  const here = new URL(publicOrigin(request));
  if (dest.origin !== here.origin) {
    return new Response(JSON.stringify({ navigate: dest.toString() }), {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const headers = new Headers({ cookie: cookieHeaderAfter(request, response) });
  return again(new Request(dest.toString(), { headers }), deps);
}

function bareHost(host) {
  return String(host || "")
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
}

/** Apex and www are the same site. The public host and the request host both count, so a rewrite that sets x-forwarded-host still matches the browser. */
function sameSiteOrigin(header, request) {
  let posted;
  try {
    posted = new URL(header);
  } catch {
    return false;
  }
  if (posted.protocol !== "https:" && posted.protocol !== "http:") return false;
  const want = bareHost(posted.host);
  if (!want) return false;
  const candidates = [];
  try {
    candidates.push(publicOrigin(request));
  } catch {
    /* request.url is not a URL */
  }
  try {
    candidates.push(new URL(request.url).origin);
  } catch {
    /* ignore */
  }
  for (const candidate of candidates) {
    let url;
    try {
      url = new URL(candidate);
    } catch {
      continue;
    }
    if (url.protocol === posted.protocol && bareHost(url.host) === want) return true;
  }
  return false;
}

/** The hidden page value is the CSRF token. It has to be this person's, not merely well-signed. */
function signedPageMatches(page, sub, env, now) {
  if (!sub || !page) return false;
  return readPageCookie(page, env, now) === sub;
}

/**
 * A same-site account form.
 * Safari sends Origin "null" (the four letters, which are not a URL) after the Clerk handshake
 * on accounts.grillyour.ai, and when this page's Referrer-Policy is no-referrer. That post is
 * this site when Sec-Fetch-Site is same-origin, none, or absent, and the form carries the signed
 * page value. Any other Origin needs that value too. A missing Origin header is still accepted:
 * a cross-site browser sends its own Origin, or "null", rather than no header.
 * A cross-site post with a foreign Origin and no valid page value is rejected.
 */
export function originAllowed(request, { sub = "", page = "", env = {}, now } = {}) {
  const raw = request.headers.get("origin");
  const header = raw == null ? "" : String(raw).trim();
  const fetchSite = String(request.headers.get("sec-fetch-site") || "").trim().toLowerCase();
  const signed = signedPageMatches(page, sub, env, now);
  if (header && header.toLowerCase() !== "null") {
    if (sameSiteOrigin(header, request)) return true;
    return signed;
  }
  const trusted = fetchSite === "same-origin" || fetchSite === "none" || fetchSite === "";
  if (!trusted) return false;
  if (header.toLowerCase() === "null") return signed;
  return true;
}

/** Origin, Sec-Fetch-Site, and host only. No cookie, no page value, no key. */
function logOriginReject(request, id) {
  const clip = (value) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
  const forwarded = request.headers.get("x-forwarded-host");
  let host = "";
  if (forwarded) host = forwarded.split(",")[0];
  else {
    try {
      host = new URL(request.url).host;
    } catch {
      host = "";
    }
  }
  logHosted(id, `origin-reject ${JSON.stringify({ origin: clip(request.headers.get("origin")), site: clip(request.headers.get("sec-fetch-site")), host: clip(host) })}`);
}

/**
 * The page path and query this request was for, on the public origin, without handshake leftovers.
 * This address is handed to the sign-in company as the place to come back to, so on /judge it
 * follows the same rule as returnTo: only the first `q` is kept, and one over JUDGE_PACKET_MAX
 * is dropped and marked `over=1`. A decision too long to grill is never passed along.
 */
function cleanPageUrl(request, { keepMark = false } = {}) {
  const url = pageUrl(request);
  const clean = new URL(`${publicOrigin(request)}${url.pathname}`);
  const judge = url.pathname === "/judge";
  let sawPacket = false;
  for (const [k, v] of url.searchParams) {
    if (CLERK_HANDSHAKE_PARAMS.includes(k) || k === HANDSHAKE_MARK) continue;
    if (judge && k === "q") {
      if (sawPacket) continue;
      sawPacket = true;
      if (v.length > JUDGE_PACKET_MAX) {
        clean.searchParams.set("over", "1");
        continue;
      }
    }
    if (judge && k === "over") {
      clean.searchParams.set(k, v);
      continue;
    }
    clean.searchParams.append(k, v);
  }
  if (keepMark) clean.searchParams.set(HANDSHAKE_MARK, "done");
  return clean;
}

/** A browser that may be signed in to Clerk: Clerk's client marker is set, or it just came back from sign-in. */
function mayBeSignedIn(request) {
  const uat = Number(cookieValue(request.headers.get("cookie"), "__client_uat"));
  return (Number.isFinite(uat) && uat > 0) || pageUrl(request).searchParams.get("from") === "signin";
}

function handshakeStart(request, deps) {
  if (request.method !== "GET" || pageUrl(request).searchParams.has(HANDSHAKE_MARK) || !mayBeSignedIn(request)) return null;
  const issuer = String(deps.env.CLERK_ISSUER || "").replace(/\/+$/, "");
  if (!/^https:\/\//.test(issuer)) return null;
  const state = randomBytes(16).toString("base64url");
  const back = cleanPageUrl(request);
  back.searchParams.set(HANDSHAKE_MARK, state);
  const to = new URL(`${issuer}/v1/client/handshake`);
  to.searchParams.set("redirect_url", back.toString());
  to.searchParams.set("__clerk_api_version", CLERK_API_VERSION);
  to.searchParams.set("suffixed_cookies", "false");
  to.searchParams.set("__clerk_hs_reason", "grill-page");
  to.searchParams.set("format", "nonce");
  const headers = new Headers({ Location: to.toString(), "Cache-Control": "no-store" });
  headers.append("Set-Cookie", `${HANDSHAKE_STATE_COOKIE}=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
  return new Response(null, { status: 307, headers });
}

/** The cookie directives Clerk sent back: from the nonce (Backend API) or a signed handshake token. */
async function handshakeDirectives(request, deps) {
  const url = pageUrl(request);
  const cookies = request.headers.get("cookie");
  const nonce = url.searchParams.get("__clerk_handshake_nonce") || cookieValue(cookies, "__clerk_handshake_nonce");
  const token = url.searchParams.get("__clerk_handshake") || cookieValue(cookies, "__clerk_handshake");
  if (nonce) {
    const secret = deps.env.CLERK_SECRET_KEY;
    if (!secret) throw new Coded("clerk");
    const res = await deps.fetch(`${CLERK_API}/v1/clients/handshake_payload?nonce=${encodeURIComponent(nonce)}`, {
      headers: { Authorization: `Bearer ${secret}`, "Clerk-API-Version": CLERK_API_VERSION },
      redirect: "error",
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => null);
    return Array.isArray(body?.directives) ? body.directives.filter((x) => typeof x === "string") : [];
  }
  if (token) {
    const payload = await verifiedPayload(token, jwksUrl(deps.env), deps.fetch);
    return Array.isArray(payload?.handshake) ? payload.handshake.filter((x) => typeof x === "string") : [];
  }
  return null;
}

/**
 * Back from Clerk's handshake. Only a return that carries the state this browser was sent
 * with is used, so a link with someone else's nonce cannot sign this browser in as them.
 */
async function handshakeReturn(request, deps) {
  if (request.method !== "GET") return null;
  const url = pageUrl(request);
  const mark = url.searchParams.get(HANDSHAKE_MARK) || "";
  const state = cookieValue(request.headers.get("cookie"), HANDSHAKE_STATE_COOKIE);
  if (!mark || mark === "done") return null;
  const headers = new Headers({ "Cache-Control": "no-store" });
  headers.append("Set-Cookie", `${HANDSHAKE_STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  let sub = "";
  if (state && state.length === mark.length && timingSafeEqual(Buffer.from(state), Buffer.from(mark))) {
    const directives = (await handshakeDirectives(request, deps)) || [];
    let session = "";
    for (const directive of directives) {
      const name = directive.slice(0, directive.indexOf("=")).trim();
      // Clerk's own cookies only, as Clerk sent them: the session, its client marker, and handshake clean-up.
      if (!/^__(session|client_uat|refresh|clerk_[a-z_]+)$/.test(name) || /[\r\n]/.test(directive)) continue;
      headers.append("Set-Cookie", directive);
      if (name === "__session") session = directive.slice(directive.indexOf("=") + 1).split(";")[0].trim();
    }
    if (session) {
      const payload = await verifyJwt(session, { issuer: deps.env.CLERK_ISSUER, jwksUrl: jwksUrl(deps.env), fetchImpl: deps.fetch, requireAudience: false });
      if (payload?.sub) sub = payload.sub;
    }
  }
  if (sub) {
    await stashPendingRef(sub, request.headers.get("cookie"), deps);
    const value = pageCookieValue(sub, deps.env, deps.now);
    if (value) headers.append("Set-Cookie", pageCookieHeader(value));
    const clean = cleanPageUrl(request);
    // `from=signin` only marks this return. An assistant hint on /judge stays.
    const keptFrom = clean.searchParams.getAll("from").filter((value) => value !== "signin");
    clean.searchParams.delete("from");
    for (const value of keptFrom) clean.searchParams.append("from", value);
    headers.set("Location", clean.toString());
  } else {
    headers.set("Location", cleanPageUrl(request, { keepMark: true }).toString());
  }
  return new Response(null, { status: 303, headers });
}

function sseWanted(request) {
  const accept = request.headers.get("accept") || "";
  return accept.includes("text/event-stream") && !accept.includes("application/json");
}

function rpcResponse(id, result, request) {
  const body = { jsonrpc: "2.0", id, result };
  if (sseWanted(request)) {
    return new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, {
      status: 200,
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
    });
  }
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const FEEDBACK_RATE_PER_MINUTE = 60;

async function feedbackLimited(deps) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const minute = Math.floor(now / 60000);
  const key = `grill:hosted:feedbackrate:${minute}`;
  const n = Number(await redis(deps, ["INCR", key])) || 0;
  await redis(deps, ["EXPIRE", key, "120"]);
  return n > FEEDBACK_RATE_PER_MINUTE;
}

/** The installed tool posts here. The body is not logged. Hosted chat uses the tool instead. */
export async function handleFeedback(request, deps) {
  if (!hostedEnabled(deps.env)) return notFound();
  const headers = { "Cache-Control": "no-store" };
  if (request.method !== "POST") return new Response("That request isn't supported.", { status: 405, headers: { ...headers, Allow: "POST" } });
  const raw = await request.text();
  if (Buffer.byteLength(raw) > 250_000) return new Response("no", { status: 413, headers });
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("no", { status: 400, headers });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return new Response("no", { status: 400, headers });
  const key = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  if (!key) return new Response("no", { status: 503, headers });
  try {
    if (await feedbackLimited(deps)) return new Response("no", { status: 429, headers });
  } catch {
    return new Response("no", { status: 503, headers });
  }
  const accountId = typeof body.account_id === "string" ? body.account_id.trim() : "";
  if (!accountId || accountId.length > 200) return new Response("no", { status: 400, headers });
  const built = buildFeedbackRecord({
    rating: body.rating,
    reason: body.reason,
    at: new Date(typeof deps.now === "number" ? deps.now : Date.now()).toISOString(),
    model: body.model,
    verdict: body.verdict,
    accountId,
    share: body.share_grill === true,
    subject: body.subject,
    layer1: body.layer1,
  });
  if (built.error) return new Response("no", { status: 400, headers });
  try {
    await storeFeedback((command) => redis(deps, command), key, built.record);
  } catch {
    logHosted(deps.requestId || "feedback", "feedback");
    return new Response("no", { status: 503, headers });
  }
  return new Response(null, { status: 204, headers });
}

/**
 * A chat app's first POST, before sign-in. The body is read only when the
 * Accept header is already the MCP pair, and only up to a short cap. The
 * counter is one INCR. A failure here still returns the same 401.
 */
async function mcpConnectBody(request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MCP_CONNECT_BODY_MAX) return "";
  const body = request.body;
  if (!body) return "";
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MCP_CONNECT_BODY_MAX) return "";
      chunks.push(Buffer.from(value));
    }
  } catch {
    return "";
  } finally {
    try {
      await reader.cancel();
    } catch {
      // The bytes already copied are the whole prefix.
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function noteMcpConnect(request, deps) {
  try {
    if (!acceptsMcpStream(request.headers.get("accept"))) return;
    const raw = await mcpConnectBody(request);
    if (!isMcpInitialize(raw)) return;
    await countFunnel(deps, MCP_CONNECT_KEY);
  } catch {
    // A missed counter is not a blocked connect. The 401 is unchanged.
  }
}

export async function handleMcp(request, deps) {
  const id = requestId();
  const userAgent = String(request.headers.get("user-agent") || "").replace(/[\r\n]+/g, " ").slice(0, 300);
  deps = { ...deps, requestId: id, userAgent, origin: publicOrigin(request) };
  if (!hostedEnabled(deps.env)) return notFound();
  let toolCallId;
  try {
    const origin = publicOrigin(request);
    if (queryHasToken(pageUrl(request).href)) return unauthorized(origin);
    if (request.method === "DELETE") {
      const who = await identity(request, deps, { audience: true });
      if (who.error) return who.error;
      return new Response(null, { status: 204 });
    }
    if (request.method !== "POST") return unauthorized(origin);
    const who = await identity(request, deps, { audience: true });
    if (who.error) {
      await noteMcpConnect(request, deps);
      return who.error;
    }
    const raw = await request.text();
    if (raw.length > 1_500_000) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    if (msg === null || typeof msg !== "object" || Array.isArray(msg)) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const rpcId = msg.id;
    toolCallId = msg.method === "tools/call" ? rpcId : undefined;
    if (rpcId === undefined || rpcId === null) return new Response(null, { status: 202 });
    if (msg.method === "initialize") {
      rememberClientCompany(who.payload, msg.params, userAgent);
      await countFunnel(deps, MCP_SIGNED_IN_KEY);
      await countSignedInMcpStage(deps, who.payload.sub, "initialize");
      return rpcResponse(
        rpcId,
        {
          protocolVersion: negotiateProtocol(msg.params?.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "grill", title: "Grill", version: VERSION, websiteUrl: origin, icons: serverIcons(origin) },
          instructions: HOSTED_INSTRUCTIONS,
        },
        request,
      );
    }
    if (msg.method === "ping") return rpcResponse(rpcId, {}, request);
    if (msg.method === "tools/list") {
      await countSignedInMcpStage(deps, who.payload.sub, "tools_list");
      return rpcResponse(rpcId, { tools: hostedTools() }, request);
    }
    if (msg.method === "tools/call") {
      await countMcpDay(deps, "tools_call");
      const user = await clerkUser(who.payload.sub, deps);
      const gate = await admit(user, deps, who.payload.sub);
      if (!gate.email) return rpcResponse(rpcId, toolText("Grill needs a verified email on this account before it can run.", true), request);
      if (!gate.allowed) return rpcResponse(rpcId, toolText(inviteOnlyText(publicOrigin(request)), true), request);
      const name = msg.params?.name;
      const args = msg.params?.arguments ?? {};
      // Usage is a read of an existing account. Creating one here would mint a key
      // for a caller who only asked how many grills they have run.
      if (name === "grill_usage") {
        return rpcResponse(rpcId, await callUsage(who.payload.sub, gate.email, deps), request);
      }
      const personId = await resolvePerson(who.payload.sub, gate.email, deps);
      const account = await ensureAccount(personId, gate.email, deps, gate.human, refFromCookie(request.headers.get("cookie")), 0, who.payload.sub, true);
      await countActive(account, deps);
      let result;
      if (name === "grill") result = await callGrill(args, account, who.payload, msg.params, deps);
      else if (name === "grill_result") result = await callResult(args, account, deps);
      else if (name === "grill_look_back") result = await callLookBack(args, account, deps);
      else if (name === "grill_decided") result = await callDecided(args, account, deps);
      else if (name === "grill_feedback") result = await callFeedback(args, account, deps);
      else result = toolText(`Grill has no tool called ${JSON.stringify(String(name ?? ""))}. The tools are grill, grill_result, grill_look_back, grill_decided, grill_feedback and grill_usage.`, true);
      return rpcResponse(rpcId, result, request);
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpcId, error: { code: -32601, message: `Method not found: ${msg.method}` } }), {
      status: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    if (code) logHosted(id, code);
    else logHosted(id, `error ${describeError(error)}`);
    // Inside a tool call, answer as a tool result so the chat shows one plain sentence, not a failed request.
    if (toolCallId !== undefined && toolCallId !== null) {
      return rpcResponse(toolCallId, toolText(serviceFailureText(code, id), true), request);
    }
    return fixedError(id, 500, code);
  }
}

/**
 * Error name and a clipped message for the server log only. Anything shaped like a
 * key, token or long secret is cut before it is written. Never request or response bodies.
 */
export function describeError(error) {
  const message = String(error?.message || "")
    .replace(/grill_[A-Za-z0-9_-]{8,}/g, "grill_<redacted>")
    .replace(/(sk-[A-Za-z0-9_-]{8})[A-Za-z0-9_-]+/g, "$1…")
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, "<redacted>")
    .slice(0, 160);
  return `${error?.name || "Error"}/${error?.constructor?.name || "?"}: ${message}`;
}

const AUTH_METADATA_CORS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
});

function authMetadataPreflight() {
  return new Response(null, {
    status: 204,
    headers: { ...AUTH_METADATA_CORS, "Access-Control-Max-Age": "600", "Cache-Control": "no-store" },
  });
}

function authMetadataMethodNotAllowed() {
  return new Response("That request isn't supported.", {
    status: 405,
    headers: {
      ...AUTH_METADATA_CORS,
      Allow: "GET, HEAD, OPTIONS",
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

function authMetadataRedirect(location) {
  return new Response(null, {
    status: 302,
    headers: { ...AUTH_METADATA_CORS, Location: location, "Cache-Control": "no-store" },
  });
}

function authMetadataJson(body, method) {
  return new Response(method === "HEAD" ? null : JSON.stringify(body), {
    status: 200,
    headers: {
      ...AUTH_METADATA_CORS,
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${AUTH_METADATA_CACHE_MS / 1000}`,
    },
  });
}

/**
 * Which Clerk document to serve. Path insertion (`/mcp`) is how the client
 * names our resource. It is not part of Clerk's issuer, so both the root
 * and the /mcp form read the same upstream document.
 */
function authMetadataKind(request) {
  return new URL(request.url).pathname.includes("openid-configuration") ? "openid-configuration" : "oauth-authorization-server";
}

/**
 * Authorization-server metadata for older MCP clients that look it up on the
 * connector host (RFC 8414 path insertion included) instead of only following
 * authorization_servers on the protected-resource document. The body is Clerk's
 * document at CLERK_ISSUER, returned as JSON with CORS, cached briefly. A failed
 * read redirects to that same document. Protected-resource metadata is a separate
 * document: the /mcp path serves the same JSON as the root path.
 */
export async function handleAuthorizationServer(request, deps) {
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method === "OPTIONS") return authMetadataPreflight();
  if (request.method !== "GET" && request.method !== "HEAD") return authMetadataMethodNotAllowed();
  const issuer = String(deps.env.CLERK_ISSUER || "").trim().replace(/\/+$/, "");
  if (!issuer) {
    const id = requestId();
    logHosted(id, "clerk-issuer");
    return fixedError(id, 500, "clerk");
  }
  const upstream = `${issuer}/.well-known/${authMetadataKind(request)}`;
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const hit = authMetadataCache.get(upstream);
  if (hit && now - hit.at < AUTH_METADATA_CACHE_MS) return authMetadataJson(hit.body, request.method);
  let res;
  try {
    res = await deps.fetch(upstream, { headers: { accept: "application/json" }, redirect: "follow" });
  } catch {
    return authMetadataRedirect(upstream);
  }
  if (!res?.ok) return authMetadataRedirect(upstream);
  let body;
  try {
    body = await res.json();
  } catch {
    return authMetadataRedirect(upstream);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return authMetadataRedirect(upstream);
  authMetadataCache.set(upstream, { at: now, body });
  return authMetadataJson(body, request.method);
}

export async function handleProtectedResource(request, deps) {
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method === "DELETE") return methodNotAllowed();
  const origin = publicOrigin(request);
  const issuer = typeof deps.env.CLERK_ISSUER === "string" ? deps.env.CLERK_ISSUER.trim() : "";
  if (!issuer) {
    const id = requestId();
    logHosted(id, "clerk-issuer");
    return fixedError(id, 500, "clerk");
  }
  return new Response(JSON.stringify(protectedResourceMetadata(origin, issuer)), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function returnTo(request) {
  const url = pageUrl(request);
  const back = new URL(`${publicOrigin(request)}${url.pathname}`);
  // The decision is the whole point of coming back to /judge. Keep a short q.
  // An over-long one is not copied into the sign-in company's redirect.
  // `from=signin` is this return. An assistant hint is a second `from`, so both survive.
  if (url.pathname === "/judge") {
    const q = url.searchParams.get("q");
    if (typeof q === "string" && q.length > JUDGE_PACKET_MAX) back.searchParams.set("over", "1");
    else if (typeof q === "string" && q.length > 0) back.searchParams.set("q", q);
    const hint = judgeHintFromList(url.searchParams.getAll("from"));
    back.searchParams.set("from", "signin");
    if (hint) back.searchParams.append("from", hint.name);
    return back.toString();
  }
  // An outcome link in the Monday note has to survive sign-in, and still must not record on the way in.
  if (url.pathname === "/decisions" && url.searchParams.get("confirm") === "outcome") {
    const id = url.searchParams.get("id") || "";
    const value = url.searchParams.get("value") || "";
    if (id.length > 0 && id.length <= 80 && /^[A-Za-z0-9_-]+$/.test(id) && /^(held|no|mixed)$/.test(value)) {
      back.searchParams.set("confirm", "outcome");
      back.searchParams.set("id", id);
      back.searchParams.set("value", value);
    }
  }
  // A checkout return has to survive sign-in, or the notice is gone when they come back.
  if (url.pathname === "/account") {
    const topup = url.searchParams.get("topup") || "";
    if (topup === "ok" || topup === "cancel" || topup === "unready" || topup === "failed") {
      back.searchParams.set("topup", topup);
      const sessionId = url.searchParams.get("session_id") || "";
      if (topup === "ok" && /^cs_(?:test|live)_[A-Za-z0-9]{8,200}$/.test(sessionId)) back.searchParams.set("session_id", sessionId);
    }
  }
  back.searchParams.set("from", "signin");
  return back.toString();
}

function signInRedirect(request, deps) {
  const location = signInUrl(deps.env, returnTo(request));
  if (!location) return null;
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

function terminal(title, inner) {
  return page(title, `${inner}<p><a href="/">Back to Grill</a></p>`);
}

/** A signed-in page. `nav` marks Your grills ("decisions") or Account ("account"). */
function appPage(title, inner, nav = "other") {
  return page(title, inner, { nav });
}

function signInMissed(request, deps) {
  const again = signInUrl(deps.env, returnTo(request));
  const link = again ? `<p><a href="${esc(again)}">Try sign-in again</a></p>` : "";
  return terminal(
    "Sign-in didn't come back · Grill",
    `<h1>Sign-in didn't come back to this page.</h1>
    <p>This browser has no session for this site. Try signing in again. If it still doesn't come back, write to support@grillyour.ai.</p>
    ${link}`,
  );
}

async function pageVisitor(request, deps) {
  let who = await identity(request, deps, { audience: false });
  if (who.error) return { redirect: who.error };
  if (who.missing || !who.payload) {
    const back = await handshakeReturn(request, deps);
    if (back) return { redirect: back };
    if (request.method === "POST") {
      // Clerk's __session lasts about a minute, and these pages run no Clerk script to refresh it.
      // Safari can also leave that cookie off a form POST. The form carries the same signed value as
      // the page cookie, so the action still belongs to this person. With neither, go to sign-in.
      const form = new URLSearchParams(await readRawBody(request));
      const sub = readPageCookie(form.get("page") || "", deps.env, deps.now);
      if (sub) who = { payload: { sub }, origin: publicOrigin(request) };
    }
  }
  if (who.missing || !who.payload) {
    if (request.method === "POST") {
      const redirect = signInRedirect(request, deps);
      if (!redirect) return { html: terminal("Sign-in isn't set up · Grill", "<h1>Sign-in isn't set up.</h1><p>This page can't open a sign-in right now. Write to support@grillyour.ai.</p>") };
      return { redirect };
    }
    const start = handshakeStart(request, deps);
    if (start) return { redirect: start };
    if (pageUrl(request).searchParams.get("from") === "signin") return { html: signInMissed(request, deps) };
    const redirect = signInRedirect(request, deps);
    if (!redirect) return { html: terminal("Sign-in isn't set up · Grill", "<h1>Sign-in isn't set up.</h1><p>This page can't open a sign-in right now. Write to support@grillyour.ai.</p>") };
    return { redirect };
  }
  const user = await clerkUser(who.payload.sub, deps);
  if (!user) return { missing: true };
  const email = verifiedEmail(user);
  if (!email) return { html: appPage("Verified email needed · Grill", "<h1>Grill needs a verified email on this account.</h1><p>Add one with your sign-in company, then come back.</p><p><a href=\"/\">Back to Grill</a></p>") };
  await stashPendingRef(who.payload.sub, request.headers.get("cookie"), deps);
  return { user, email, sub: who.payload.sub };
}

async function pageUser(request, deps) {
  const visitor = await pageVisitor(request, deps);
  if (visitor.redirect || visitor.missing || visitor.html || !visitor.user) return visitor;
  const gate = await admit(visitor.user, deps, visitor.sub);
  if (!gate.email) return { html: appPage("Verified email needed · Grill", "<h1>Grill needs a verified email on this account.</h1><p>Add one with your sign-in company, then come back.</p><p><a href=\"/\">Back to Grill</a></p>") };
  if (!gate.allowed) return { html: inviteOnlyPage(request) };
  const personId = await resolvePerson(visitor.sub, gate.email, deps);
  const cookies = request.headers.get("cookie");
  const account = await ensureAccount(personId, gate.email, deps, gate.human, refFromCookie(cookies), refSetAt(cookies, deps.env), visitor.sub);
  return { account, email: gate.email, sub: visitor.sub };
}

function inviteOnlyPage(request) {
  const ref = refFromCookie(request?.headers?.get("cookie"));
  return appPage(
    "Invite only · Grill",
    `<h1>Grill in chat is invite-only for now.</h1>
    <p>You hit the invite wall. This email isn't on the list yet.</p>
    <p>If you have an invite code, <a href="/redeem">enter it here</a>.</p>
    <p>If you were invited, disconnect Grill, connect again, and sign in with the email your invite went to.</p>
    <h2>No invite code?</h2>
    <p>Join the waitlist. Nothing is emailed, and joining does not let you in. Once you are let in, the free option works in your own AI chat.</p>
    ${waitlistFormHtml({ ref })}
    <p>To ask for an invite, write to <a href="mailto:support@grillyour.ai">support@grillyour.ai</a>.</p>
    <p><a href="/">Back to Grill</a></p>`,
  );
}

function html(status, body) {
  return new Response(body, { status, headers: WELCOME_HEADERS });
}

function htmlPage(body, { clearFlash = false, clearSaved = false, clearNewKey = false } = {}) {
  const res = html(200, body);
  if (clearFlash) res.headers.append("Set-Cookie", flashCookieHeader("", 0));
  if (clearSaved) res.headers.append("Set-Cookie", savedNoticeCookie("", 0));
  if (clearNewKey) res.headers.append("Set-Cookie", newKeyCookieHeader("", 0));
  return res;
}

function showDay(iso) {
  return formatDay(iso) || String(iso || "");
}

function showDayYear(iso) {
  return formatDayYear(iso) || String(iso || "");
}

function chainNote(row, byId) {
  const parts = [];
  if (row.replacesId && byId.get(row.replacesId)) {
    const prev = byId.get(row.replacesId);
    parts.push(`Replaces ${showDay(prev.date)} ${prev.title}.`);
  }
  if (row.replacedByIds?.length) {
    const next = row.replacedByIds.map((id) => byId.get(id)).filter(Boolean);
    if (next.length) parts.push(`Later call: ${next.map((item) => `${showDay(item.date)} ${item.title}`).join("; ")}.`);
  }
  return parts.join(" ");
}

/** One headline, then either the first look-back or the counts, then up to three examples. */
function renderImpact(rows, type, source, now) {
  const lines = impactLines(rows);
  if (!lines.length) return "";
  const counted = decisionTakeaways(rows, { now }).looked >= 1;
  const detail = counted && lines.length > 1 ? `\n    <p class="small">${esc(lines.slice(1).join(" "))}</p>` : "";
  const learningLine = counted ? scorecardLine(rows, { type, source }) : "";
  const learning = learningLine ? `\n    <p class="small">${esc(learningLine)}</p>` : "";
  const waiting = counted ? "" : firstLookbackLine(rows);
  const instead = waiting ? `\n    <p class="small">${esc(waiting)}</p>` : "";
  const examples = changeExamples(rows);
  const collapsed = examples
    ? `\n    <details class="changes-more"><summary>Before and after</summary>${examples}\n    </details>`
    : "";
  return `<section id="impact">
    <h2>What Grill changed</h2>
    <p class="scorecard">${esc(lines[0])}</p>${detail}${instead}${learning}${collapsed}
  </section>`;
}

function impactTaps(id) {
  const buttons = [
    ["changed", "Yes"],
    ["kept", "No"],
  ]
    .map(([value, label]) => `<button type="submit" name="value" value="${value}">${label}</button>`)
    .join(" ");
  return `<form method="post" action="/decisions" class="outcomes"><input type="hidden" name="action" value="impact"><input type="hidden" name="id" value="${esc(id)}">${buttons}</form>`;
}

function impactNote(row) {
  if (row?.impact === "changed") return "You said this one changed the call.";
  if (row?.impact === "kept") return "You said you kept the call.";
  const parsed = parseRecords(row?.block || "")[0] || {};
  if (parseDecided(parsed.decided || "").after) return "You marked this as changed after a challenge.";
  return "";
}

function renderNudge(rows, { waiting = 0, now, type = "", source = "" } = {}) {
  if (rows.length < 3) return "";
  const line = decisionTakeaways(rows, { waiting, now, filtered: Boolean(type || source) }).nudges[0];
  return line ? `<p class="takeaway">${esc(line)}</p>` : "";
}

function inlineBold(text) {
  return esc(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

/** Up to three calls that moved, read on each visit. These are the person's calls; Grill argued the other side. */
export function changeExamples(rows) {
  const parsed = (rows || []).map((row) => parseRecords(row.block || "")[0]).filter(Boolean);
  const summary = changeSummary({ records: parsed, outcomes: outcomesForSaved(rows || []) });
  if (!summary.changed.length) return "";
  const examples = summary.changed.slice(0, 3).map((item) => `<li>${inlineBold(changeExample(item))}</li>`).join("");
  return `\n    <ul class="changes">${examples}</ul>`;
}

/** The verdict as a person reads it. An empty or unknown verdict stays "No verdict". */
function saidVerdict(raw) {
  const text = String(raw || "").trim();
  if (!text || text.toLowerCase() === "unknown") return "";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function waitingPickForm(id) {
  return `<form method="post" action="/decisions" class="outcomes">
        <input type="hidden" name="action" value="waiting">
        <input type="hidden" name="id" value="${id}">
        <button type="submit" name="value" value="going-ahead">Going ahead</button>
        <button type="submit" name="value" value="dropped">Not doing it</button>
        <button type="submit" name="value" value="no-lookback">No look-back needed</button>
        <button type="submit" name="value" value="not-decision">Not a decision</button>
      </form>
      <p class="small pick-help">Not doing it: You decided against this. No look-back needed: this grill is not worth revisiting, and it is not a decision.</p>
      <details>
        <summary>Changed it</summary>
        <form method="post" action="/decisions">
          <input type="hidden" name="action" value="waiting">
          <input type="hidden" name="id" value="${id}">
          <input type="hidden" name="value" value="changed">
          <label for="changed-${id}">What did you decide instead?</label>
          <input id="changed-${id}" type="text" name="decided" maxlength="280" aria-label="What did you decide instead?">
          <p class="row"><button type="submit">Save this call</button></p>
        </form>
      </details>`;
}

function digInBlock(item) {
  const prompt = digInPrompt(item);
  const id = esc(item.id || "grill");
  return `<details class="dig-in">
      <summary>Copy dig-in prompt</summary>
      <p>Grill can't link back to the original chat.</p>
      <label for="dig-${id}">Ready prompt</label>
      <textarea id="dig-${id}" readonly>${esc(prompt)}</textarea>
      <p class="row"><button type="button" class="copy-dig" data-target="dig-${id}">Copy prompt</button></p>
    </details>`;
}

function lookbackLines(item, now, kind) {
  const waiting = kind === "waiting";
  const parsed = parseRecords(item.block || "")[0] || {};
  const extracted = extractLookbackCard(item);
  const verdict = saidDraftVerdict(item.verdict || parsed.verdict);
  const cheap = String(item.falsifier || parsed.falsifier || "").replace(/\s+/g, " ").trim();
  const challenge = String((item.challenges || [])[0] || "").replace(/\s+/g, " ").trim();
  const check = checkNowLine({ ...item, kind, waiting }, now);
  const app = sourceAppLine(item);
  const day = formatDayYear(item.date || parsed.date) || item.date || "";
  const left = waiting ? waitingDaysLeftLine(waitingDaysLeft(item.createdAt, now)) : "";
  const due = waiting ? "" : lookbackDueLabel(item, now);
  const successDate = extracted.successDate ? formatDayYear(extracted.successDate) : "";
  const successText = extracted.success
    ? extracted.success.replace(/\s·\s\d{4}-\d{2}-\d{2}$/, successDate ? ` · ${successDate}` : "")
    : "";
  const sameCheck = cheap && check && cheap.replace(/\s+/g, " ").trim() === check.replace(/\s+/g, " ").trim();
  const chips = extracted.options
    .map((chip) => `<span class="chip${chip.chosen ? " chosen" : ""}"${chip.chosen ? ' aria-current="true"' : ""}>${esc(chip.text)}</span>`)
    .join(" ");
  const optionsLine = extracted.optionsRecorded
    ? `<p class="look-line"><span class="look-label">Options</span> <span class="option-chips">${chips}</span></p>`
    : `<p class="look-line"><span class="look-label">Options</span> Options not recorded${chips ? ` · ${chips}` : ""}</p>`;
  const full = String(item.title || parsed.title || "Untitled").replace(/\s+/g, " ").trim() || "Untitled";
  return `<div class="look-back-card">
      ${extracted.decision ? `<p class="look-line"><span class="look-label">Decision</span> ${esc(extracted.decision)}</p>` : ""}
      ${waiting ? "" : optionsLine}
      ${!waiting && extracted.why ? `<p class="look-line"><span class="look-label">Why</span> ${esc(extracted.why)}</p>` : ""}
      ${successText ? `<p class="look-line"><span class="look-label">${esc(extracted.successLabel)}</span> ${esc(successText)}</p>` : ""}
      <p class="verdict-badge">${esc(verdict)}</p>
      ${!sameCheck && check && check !== cheap ? `<p class="look-line"><span class="look-label">${extracted.checkNowIsTask ? "Check" : "What to check now"}</span> ${esc(check)}</p>` : ""}
      <details class="full-grill">
        <summary>Full grill</summary>
        ${cheap ? `<p>Cheap test: ${esc(cheap)}</p>` : ""}
        ${challenge ? `<p>First challenge: ${esc(challenge)}</p>` : ""}
        <p>${esc(full)}</p>
      </details>
      <p class="meta">${esc(day)}${app ? ` · from ${esc(app)}` : ""}${left ? ` · ${esc(left)}` : ""}${due ? ` · ${esc(due)}` : ""}</p>
    </div>`;
}

function cardMoreMenu(item, { kind = "", waiting = false, query = {} } = {}) {
  const id = esc(item.id);
  const pinKind = kind === "waiting" || kind === "due" ? kind : "";
  const href = waiting ? "" : listHref({ id: item.id, type: query.type, source: query.source });
  const pinLabel = item.pinned === true ? "Pinned" : "Pin";
  return `<details class="card-more">
      <summary>More</summary>
      ${waiting ? "" : pickForm(item)}
      ${
        pinKind
          ? `<form method="post" action="/decisions" class="outcomes">
        <input type="hidden" name="action" value="pin">
        <input type="hidden" name="id" value="${id}">
        <input type="hidden" name="kind" value="${esc(pinKind)}">
        <button type="submit" name="value" value="${item.pinned === true ? "off" : "on"}">${pinLabel}</button>
      </form>
      <form method="post" action="/decisions" class="outcomes">
        <input type="hidden" name="action" value="skip-week">
        <input type="hidden" name="id" value="${id}">
        <input type="hidden" name="kind" value="${esc(pinKind)}">
        <button type="submit">Not this week</button>
      </form>`
          : ""
      }
      ${
        waiting
          ? ""
          : `<form method="post" action="/decisions" class="outcomes">
        <input type="hidden" name="action" value="pick">
        <input type="hidden" name="id" value="${id}">
        <button type="submit" name="value" value="no-lookback">No look-back needed</button>
      </form>`
      }
      ${digInBlock(item)}
    </details>`;
}

/** One expandable card. This week cards start open. The rest start as a brief title. */
function renderGrillCard(item, now, { kind = "", open = false, query = {} } = {}) {
  const waiting = kind === "waiting";
  const parsed = parseRecords(item.block || "")[0] || {};
  const full = String(item.title || parsed.title || "Untitled").replace(/\s+/g, " ").trim() || "Untitled";
  const title = waiting ? item.brief || briefTitle(full) : recordBrief(item) || listTitle(full);
  const id = esc(item.id);
  const href = waiting ? "" : listHref({ id: item.id, type: query.type, source: query.source });
  const group = kind || (waiting ? "waiting" : decisionGroup(item, now));
  const summary = esc(title);
  const actions = waiting
    ? waitingPickForm(id)
    : `${item.noLookback === true ? "" : resultTaps(item, { tooEarly: group === "due", listCard: true })}`;
  return `<li class="decision" id="${waiting ? "draft" : "grill"}-${id}">
      <span id="${id}" class="card-anchor"></span>
      <details class="grill-card"${open ? " open" : ""}>
        <summary>${summary}</summary>
        ${href ? `<p class="small"><a class="record-title" href="${esc(href)}">Open this record</a></p>` : ""}
        ${lookbackLines(item, now, group)}
        ${earlierVersionsLine(item.earlierCount) ? `<p class="small">${esc(earlierVersionsLine(item.earlierCount))}</p>` : ""}
        ${item.noLookback === true ? `<p class="meta">No look-back needed</p>` : ""}
        ${actions}
        ${cardMoreMenu(item, { kind: group, waiting, query })}
      </details>
    </li>`;
}

function renderGroupedCards(items, now, query) {
  const groups = groupExactAndLinked(items);
  return groups
    .map((group) => {
      if (group.length === 1) return renderGrillCard(group[0].item, now, { kind: group[0].kind, query });
      const inner = group.map((entry) => renderGrillCard(entry.item, now, { kind: entry.kind, query })).join("");
      const label = group.some((entry) => entry.item.replacesId || entry.item.replacedByIds?.length)
        ? "Linked revisions"
        : "Same decision";
      return `<li class="decision-group"><p class="small">${esc(label)}</p><ul class="decisions">${inner}</ul></li>`;
    })
    .join("");
}

const OUTCOME_NOTES = {
  held: "came_true: yes\nhappened: Held up.",
  no: "came_true: no\nhappened: It did not hold up.",
  mixed: "happened: Mixed.",
};

function outcomeTaps(id) {
  const buttons = [
    ["held", "Held up"],
    ["no", "Didn't"],
    ["mixed", "Mixed"],
  ]
    .map(([value, label]) => `<button type="submit" name="value" value="${value}">${label}</button>`)
    .join(" ");
  return `<form method="post" action="/decisions" class="outcomes"><input type="hidden" name="action" value="outcome"><input type="hidden" name="id" value="${esc(id)}">${buttons}</form>`;
}

function resultTaps(row, { tooEarly = false, listCard = false } = {}) {
  const id = typeof row === "string" ? row : row.id;
  const recorded = typeof row === "object" && hasLookback(row);
  const note = recorded ? outcomeNoteText(row.lookback?.happened) : "";
  const buttons = (
    listCard
      ? [
          ["win", "Win"],
          ["miss", "Miss"],
          ["mixed", "Mixed"],
        ]
      : [
          ["win", "Win so far"],
          ["miss", "Miss so far"],
          ["mixed", "Mixed"],
        ]
  )
    .map(([value, label]) => `<button type="submit" name="value" value="${value}">${label}</button>`)
    .join(" ");
  const noteBox =
    listCard && !recorded
      ? ""
      : `<label for="result-note-${esc(id)}">Optional note</label>
      <input id="result-note-${esc(id)}" type="text" name="note" maxlength="140" value="${esc(note)}" aria-label="Optional note">`;
  const heading = listCard ? "How did it go?" : "Log a result";
  const resultForm = `<form method="post" action="/decisions" class="outcomes${listCard ? " lookback-actions" : ""}">
      <input type="hidden" name="action" value="result">
      <input type="hidden" name="id" value="${esc(id)}">
      <p class="row">${buttons}</p>
      ${noteBox}
    </form>`;
  if (!listCard) {
    return `<p class="small">${heading}</p>${resultForm}`;
  }
  return `<div class="lookback-row">
      <p class="small">${heading}</p>
      ${resultForm}${tooEarly ? snoozeTap(id) : ""}
    </div>`;
}

function pickForm(row) {
  const id = esc(row.id);
  return `<details class="change-pick">
      <summary>Change pick</summary>
      <form method="post" action="/decisions" class="outcomes">
        <input type="hidden" name="action" value="pick">
        <input type="hidden" name="id" value="${id}">
        <button type="submit" name="value" value="going-ahead">Going ahead</button>
        <button type="submit" name="value" value="dropped">Not doing it</button>
        <button type="submit" name="value" value="clear">Clear this pick</button>
      </form>
      <p class="small pick-help">Not doing it: You decided against this.</p>
      <form method="post" action="/decisions">
        <input type="hidden" name="action" value="pick">
        <input type="hidden" name="id" value="${id}">
        <input type="hidden" name="value" value="changed">
        <label for="pick-changed-${id}">What did you decide instead?</label>
        <input id="pick-changed-${id}" type="text" name="decided" maxlength="280" aria-label="What did you decide instead?">
        <p class="row"><button type="submit">Save this call</button></p>
      </form>
    </details>`;
}

function composeOutcome(previous, value) {
  const base = OUTCOME_NOTES[value];
  if (!base) return "";
  const note = outcomeNoteText(previous);
  return note ? `${base}\nnote: ${note}` : base;
}

function composeNote(previous, note) {
  const clean = String(note || "").replace(/\s+/g, " ").trim().slice(0, 140);
  const lines = String(previous || "")
    .split(/\n/)
    .filter((line) => !/^note:/i.test(line.trim()));
  if (clean) lines.push(`note: ${clean}`);
  return lines.map((line) => line.trim()).filter(Boolean).join("\n");
}

function stakesTaps(id, current) {
  const buttons = STAKES_TIERS.map((tier) => {
    const pressed = current === tier ? ' aria-pressed="true"' : "";
    const label = tier === "high" ? "High stakes" : tier === "low" ? "Low stakes" : "Normal stakes";
    return `<button type="submit" name="value" value="${tier}"${pressed}>${label}</button>`;
  }).join(" ");
  return `<form method="post" action="/decisions" class="outcomes"><input type="hidden" name="action" value="stakes"><input type="hidden" name="id" value="${esc(id)}">${buttons}</form>`;
}

function snoozeTap(id) {
  return `<form method="post" action="/decisions" class="outcomes lookback-actions"><input type="hidden" name="action" value="snooze"><input type="hidden" name="id" value="${esc(id)}"><button type="submit">Too early</button></form>`;
}

function saidDraftVerdict(raw) {
  const text = String(raw || "").trim();
  if (!text) return "No verdict";
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function renderThisWeek(cards, now, query, note = "") {
  if (!cards.length && !note) return "";
  const items = cards.map((card) => renderGrillCard(card.row, now, { kind: card.kind, open: true, query })).join("");
  return `<section id="this-week">
    <h2>This week</h2>
    ${note ? `<p class="form-status" role="status">${esc(note)}</p>` : ""}
    ${items ? `<ul class="decisions">${items}</ul>` : `<p class="small">Nothing is pinned or due this week.</p>`}
  </section>`;
}

/** Waiting drafts the signed-in owner can confirm or delete. */
function renderWaiting(drafts, now = Date.now(), rest = null) {
  const list = Array.isArray(drafts) ? drafts : [];
  const count = Array.isArray(drafts) ? list.length : Math.floor(Number(drafts) || 0);
  const line = waitingGrillLine(count);
  if (!line) return "";
  const items = Array.isArray(rest)
    ? renderGroupedCards(rest, now, {})
    : list.map((draft) => renderGrillCard(draft, now, { kind: "waiting" })).join("");
  return `<section id="waiting">
    <p class="action"><strong>${esc(line)}</strong></p>
    <p>${esc(WAITING_GRILL_HOW)}</p>
    ${items ? `<ul class="decisions">${items}</ul>` : ""}
  </section>`;
}

function renderNamedGroup(id, label, entries, now, query) {
  if (!entries.length) return "";
  const items = renderGroupedCards(entries, now, query);
  return `<section id="${id}"><h2>${label}</h2><ul class="decisions">${items}</ul></section>`;
}

function calendarUrl(origin, token) {
  return `${String(origin).replace(/\/$/, "")}/decisions/calendar/${token}.ics`;
}

/** The calendar switch. A fresh link is shown once, right after it is made. */
function renderCalendar(action, calendar, freshUrl, field = "") {
  const form = (value, label) =>
    `<form method="post" action="${action}" data-full="1">${field}<input type="hidden" name="action" value="calendar"><button type="submit" name="value" value="${value}">${label}</button></form>`;
  if (!calendar?.on) {
    return `<section class="banner">
    <h2>Look-back reminders in your calendar</h2>
    <p>Off. Switch it on to get a private link your calendar app can subscribe to. Each saved decision shows up on its look-back date as "Grill look-back due", with no title unless you add titles. Your calendar company fetches the link to show it.</p>
    ${form("on", "Get a calendar link")}
  </section>`;
  }
  const webcal = freshUrl.replace(/^https?:/, "webcal:");
  const fresh = freshUrl
    ? `<p><strong>Copy this link now. It is shown only once.</strong></p>
    <p><input readonly style="width:100%;box-sizing:border-box" value="${esc(freshUrl)}" aria-label="Calendar link"></p>
    <p class="row"><a class="button" href="${esc(webcal)}">Open in my calendar app</a> <a class="button" href="${GOOGLE_CALENDAR_SUBSCRIBE}?cid=${encodeURIComponent(webcal)}">Add to Google Calendar</a></p>
    <p class="small">In another calendar, choose "subscribe" or "add from URL" and paste the link. Anyone with the link can see your look-back dates${calendar.titles ? " and titles" : ""}.</p>`
    : `<p>On. The link was shown when you made it. Lost it? Get a new link; the old one stops working.</p>`;
  return `<section class="banner">
    <h2>Look-back reminders in your calendar</h2>
    ${fresh}
    <p>Titles in the calendar: ${calendar.titles ? "on" : "off"}.</p>
    <div class="row">${calendar.titles ? form("titles-off", "Hide titles") : form("titles-on", "Show titles")} ${form("reset", "Get a new link")} ${form("off", "Turn off")}</div>
  </section>`;
}

const APP_LABELS = { claude: "Claude", "claude-code": "Claude Code", chatgpt: "ChatGPT", cursor: "Cursor", grok: "Grok Bot", gemini: "Gemini", meta: "Meta AI", muse: "Meta AI" };

const EMPTY_DECISIONS = "<p><strong>No decisions saved yet.</strong></p>\n    <p>Say “grill this: …” in your AI. When you tell it your call, it’s saved here.</p>";

const NARROW = `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>`;

/** One saved grill. The story first, then the look-back, then quieter controls. */
function renderDecision(row, byId, extra = {}) {
  const story = recordStory(row);
  const status = lookbackStatus(row, extra.now);
  const chain = chainNote(row, byId);
  const id = encodeURIComponent(row.id);
  const chained = Boolean(row.replacesId || row.replacedByIds?.length);
  const chainLink = chained ? ` <a class="button" href="/decisions?confirm=delete-chain&amp;id=${esc(id)}">Delete this chain</a>` : "";
  const shared = extra.shareUrl || "";
  const sharing = shared
    ? `<p><input readonly style="width:100%;box-sizing:border-box" value="${esc(shared)}" aria-label="Share link"></p>
      <form method="post" action="/decisions"><input type="hidden" name="action" value="unshare"><input type="hidden" name="id" value="${esc(row.id)}"><p class="row"><button type="submit">Stop sharing</button></p></form>`
    : "";
  const shareLink = shared ? "" : `<a class="button" href="/decisions?confirm=share&amp;id=${esc(id)}">Share verdict</a> `;
  const when = story.date ? showDayYear(story.date) : "";
  const app = String(row.sourceApp || "").trim();
  const meta = [when, app && app !== "unknown" ? `from ${APP_LABELS[app] || app}` : ""].filter(Boolean).join(" · ");
  const early = earlyRead(row, extra.now);
  const answered = hasLookback(row);
  const earlyOpen = unconfirmedEarly(row);
  const changedCall = impactNote(row);
  const whenLabel = lookbackWhenLabel(row);
  const note = outcomeNoteText(row.lookback?.happened);
  const confirm = lookbackConfirm(row);
  const stateLine = [
    early ? "Early read." : "",
    status.text,
    whenLabel,
  ]
    .filter(Boolean)
    .join(" ");
  const savedPoints = Array.isArray(story.options) && story.options.length >= 2
    ? `<p>Saved points: ${story.options.map((point, index) => `${index + 1}. ${esc(point)}`).join(" ")}</p>`
    : "";
  const shown = shownChoice(row);
  const choiceText = shown ? choiceWithLookback(shown, answered || earlyOpen ? confirm : "") : choiceWithLookback("", answered || earlyOpen ? confirm : "");
  const choiceBlock = story.mismatch
    ? `<p>The stored choice does not belong to this decision. Stored words: ${esc(story.storedChoice)}</p>`
    : row.noLookback === true
      ? `<p>No look-back needed. This grill is not worth revisiting.</p>${savedPoints}`
      : `<p>You chose: ${esc(choiceText)}</p>${savedPoints}`;
  const missingPoints = story.pointsMissing
    ? `<p>The points that answer refers to were not saved.</p>`
    : "";
  const challenges = (story.challenges || []).filter(Boolean);
  const pushed = challenges.length
    ? `<details class="pushed"><summary>What Grill pushed back on</summary>${challenges.map((line) => `<p>${esc(line)}</p>`).join("")}</details>`
    : "";
  const prediction = story.prediction
    ? `<p>You predicted: ${esc(story.prediction)}</p>`
    : "";
  return appPage(
    `${story.title || "Untitled"} · Grill`,
    `${NARROW}
    <style>
    .decision-text { color: var(--ink); font-size: 1.35rem; line-height: 1.3; overflow-wrap: anywhere; }
    .outcomes { display: flex; flex-wrap: wrap; gap: 8px; }
    .outcomes button { min-height: 44px; }
    .quiet-ask { color: var(--quiet); font-size: 0.95rem; }
    details.pushed, details.more, details.change-answer { margin: 1rem 0; }
    details.pushed summary, details.more summary, details.change-answer summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
    @media (max-width: 40rem) { .outcomes button { width: auto; flex: 1 1 30%; } }
    </style>
    <p><a href="${esc(extra.back || "/decisions")}">Your grills</a></p>
    <h1 class="record-title decision-text">${esc(recordBrief(row) || story.title || "Untitled")}</h1>
    <details class="full-decision"><summary>Full decision</summary><p class="decision-text">${esc(story.title || "Untitled")}</p></details>
    ${meta ? `<p class="record-meta">${esc(meta)}</p>` : ""}
    ${chain ? `<p>${esc(chain)}</p>` : ""}
    ${extra.needChoice ? `<p class="form-status" role="status" aria-live="polite">Type what you decided instead, then save.</p>` : ""}
    ${choiceBlock}
    ${pickForm(row)}
    ${missingPoints}
    <p>${esc(story.grillSaid)}</p>
    ${pushed}
    <section id="look-back">
      ${earlyOpen ? `<p class="action"><strong>You logged an early result. Confirm it or update it.</strong></p>` : answered ? "" : `<p class="action"><strong>Did this hold up?</strong></p>`}
      ${prediction}
      <p>${esc(stateLine)}</p>
      ${note ? `<p>Note: ${esc(note)}</p>` : ""}
      ${row.noLookback === true ? "" : resultTaps(row)}
      ${earlyOpen ? `<form method="post" action="/decisions"><input type="hidden" name="action" value="confirm-result"><input type="hidden" name="id" value="${esc(row.id)}"><p class="row"><button type="submit">Confirm this result</button></p></form>` : ""}
      ${answered || earlyOpen ? "" : outcomeTaps(row.id)}
      ${answered ? "" : `<form method="post" action="/decisions" class="outcomes"><input type="hidden" name="action" value="snooze"><input type="hidden" name="id" value="${esc(row.id)}"><button type="submit">Not yet, ask me later</button></form>`}
      ${stakesTaps(row.id, stakesOf(row, extra.now))}
      ${
        answered
          ? `<form method="post" action="/decisions">
        <input type="hidden" name="action" value="note">
        <input type="hidden" name="id" value="${esc(row.id)}">
        <label for="note">Note</label>
        <input id="note" type="text" name="note" maxlength="140" value="${esc(note)}" aria-label="Note">
        <p class="row"><button type="submit">Save note</button></p>
      </form>
      <details class="change-answer">
        <summary>Change this answer</summary>
        ${outcomeTaps(row.id)}
      </details>`
          : ""
      }
    </section>
    <section id="changed-call" class="quiet-ask">
      <p>Did this grill change your call?</p>
      ${changedCall ? `<p>${esc(changedCall)}</p>` : ""}
      ${impactTaps(row.id)}
    </section>
    <details class="more">
      <summary>More</summary>
      ${reviewForm(row)}
      ${sharing}
      <p class="row">${shareLink}<a class="button" href="/decisions?confirm=delete&amp;id=${esc(id)}">Delete this record</a>${chainLink}</p>
    </details>`,
    "decisions",
  );
}

function validDay(value) {
  const day = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || isoDate(parsed) !== day ? "" : day;
}

function reviewForm(row) {
  const id = esc(row.id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.review || ""))) {
    return `<form method="post" action="/decisions">
      <input type="hidden" name="action" value="review">
      <input type="hidden" name="id" value="${id}">
      <p class="row"><button type="submit" name="value" value="on">Add a look-back</button></p>
    </form>`;
  }
  return `<form method="post" action="/decisions">
      <input type="hidden" name="action" value="review">
      <input type="hidden" name="id" value="${id}">
      <label for="review">Look-back</label>
      <input id="review" type="date" name="review" value="${esc(row.review)}">
      <p class="row"><button type="submit" name="value" value="set">Save date</button> <button type="submit" name="value" value="off">No look-back</button></p>
    </form>`;
}

function listHref({ id = "", type = "", source = "" } = {}) {
  const params = new URLSearchParams();
  if (id) params.set("id", id);
  if (type) params.set("type", type);
  if (source) params.set("source", source);
  const query = params.toString();
  return query ? `/decisions?${query}` : "/decisions";
}

function filterChips(rows, kind, selected, keep) {
  const catalog = kind === "source" ? DECISION_SOURCES : DECISION_TYPES;
  const valueOf = kind === "source" ? decisionSource : decisionType;
  const present = new Set(rows.map((row) => valueOf(row)));
  if (present.size < 2 && (!selected || present.has(selected))) return "";
  const items = catalog.filter((item) => present.has(item.id) || item.id === selected);
  const allHref = listHref(keep);
  const all = `<a class="chip" href="${esc(allHref)}"${selected ? "" : ' aria-current="page"'}>All</a>`;
  const chips = items.map((item) => {
    const current = item.id === selected ? ' aria-current="page"' : "";
    const href = listHref({ ...keep, [kind === "source" ? "source" : "type"]: item.id });
    return `<a class="chip" href="${esc(href)}"${current}>${esc(item.label)}</a>`;
  });
  const name = kind === "source" ? "Source" : "Type";
  return `<span class="filter"><span class="small">${name}</span> ${all} ${chips.join(" ")}</span>`;
}

function filterRow(rows, type, source) {
  const types = filterChips(rows, "type", type, { source });
  const sources = filterChips(rows, "source", source, { type });
  if (!types && !sources) return "";
  return `<p class="filters">${types}${sources}</p>`;
}

function emptyInView(type, source) {
  if (type && source) return `No ${decisionTypeLabel(type).toLowerCase()} decisions from ${decisionSourceLabel(source)} yet.`;
  if (type) return `No ${decisionTypeLabel(type).toLowerCase()} decisions yet.`;
  if (source) return `No decisions from ${decisionSourceLabel(source)} yet.`;
  return "";
}

const LIST_STYLE = `<style>
    @media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}
    .chip { display: inline-block; min-height: 44px; padding: 8px 12px; margin: 0; border: 1px solid var(--rule); border-radius: 999px; text-decoration: none; color: var(--ink); background: transparent; box-sizing: border-box; }
    .chip[aria-current="page"] { background: var(--ink); color: var(--paper); }
    .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 0.6rem 0 0.2rem; }
    .filter { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .action { color: var(--ink); margin: 1.1rem 0 0.2rem; }
    .scorecard { color: var(--ink); margin: 0.9rem 0 0.2rem; }
    ul.decisions { list-style: none; padding: 0; margin: 0.2rem 0 0.6rem; }
    .decision { display: block; padding: 0.75rem 0; border-bottom: 1px solid var(--rule); }
    .decision .record-title { display: block; margin: 0; font-size: 1.02rem; overflow-wrap: break-word; }
    .decision .meta { margin: 0.15rem 0 0; color: var(--quiet); font-size: 0.9rem; }
    details.grill-card > summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; overflow-wrap: anywhere; }
    details.grill-card[open] > summary { font-weight: 650; }
    .look-back-card { margin: 0.35rem 0 0.2rem; }
    .look-line { margin: 0.28rem 0; overflow-wrap: anywhere; }
    .look-label { display: inline-block; min-width: 7.4rem; color: var(--quiet); font-size: 0.86rem; font-weight: 650; }
    .option-chips, .look-line .chip { display: inline-flex; flex-wrap: wrap; gap: 6px; }
    .look-line .chip { min-height: 32px; padding: 4px 10px; border: 1px solid var(--rule); border-radius: 999px; color: var(--ink); background: transparent; }
    .look-line .chip.chosen { background: var(--ink); color: var(--paper); border-color: var(--ink); }
    .verdict-badge { display: inline-block; margin: 0.35rem 0; padding: 2px 10px; border: 1px solid var(--rule); border-radius: 999px; font-size: 0.86rem; font-weight: 650; }
    details.full-grill, details.card-more, details.change-pick, details.dig-in { margin: 0.35rem 0; }
    details.full-grill summary, details.card-more summary, details.change-pick summary, details.dig-in summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
    .card-anchor { display: block; height: 0; overflow: hidden; }
    .decision-group { list-style: none; margin: 0.4rem 0; }
    textarea[readonly] { min-height: 8rem; }
    .footer { margin-top: 1.5rem; }
    .settings summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; list-style: none; }
    .settings summary::-webkit-details-marker { display: none; }
    .outcomes { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 8px; margin: 0.35rem 0 0; }
    .outcomes button { min-height: 44px; }
    .lookback-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0.35rem 0 0; }
    .lookback-row .small { flex: 1 1 100%; margin: 0; }
    .lookback-row .outcomes { display: contents; margin: 0; }
    .lookback-row .outcomes .row { display: contents; }
    .lookback-row label, .lookback-row input[name="note"] { flex: 1 1 100%; }
    @media (max-width: 40rem) {
      .outcomes button { width: auto; flex: 1 1 auto; }
      .lookback-row button, details.card-more button { width: auto; flex: 1 1 4.6rem; }
    }
    @media (max-width: 390px) {
      .decision .record-title, .decision .meta, .look-line { overflow-wrap: break-word; }
      .look-label { min-width: 0; display: block; }
    }
    </style>`;

function renderAccountLink() {
  return `<p class="small footer"><a href="/account">Account</a></p>`;
}

/** Export, JSON and Delete all. Delete all stays off a filtered list, which is not the whole set. */
function renderExportLinks(total, filtered) {
  if (!total) return "";
  const remove = filtered ? "" : ` · <a href="/decisions?confirm=delete-all">Delete all</a>`;
  return `<p class="small"><a href="/decisions?export=text">Export</a> · <a href="/decisions?export=json">JSON</a>${remove}</p>`;
}

/** Fewer than this many free checks left, and no prepaid checks, and the page points at Add checks. */
const LOW_FREE_CHECKS = 10;

async function freeChecksRemaining(account, deps) {
  const cap = freeChecksFor(deps.env, account);
  const month = isoMonth(typeof deps.now === "number" ? deps.now : Date.now());
  const used = Number(await redis(deps, ["GET", freeChecksCounterKey(deps.env, account, capPerson(account), month)])) || 0;
  return Math.max(0, cap - Math.max(0, Math.floor(used)));
}

function checksNotice({ topups = false, freeRemaining = 0, prepaid = 0 } = {}) {
  if (!topups) return "";
  const free = Math.max(0, Math.floor(Number(freeRemaining) || 0));
  const paid = Math.max(0, Math.floor(Number(prepaid) || 0));
  // Prepaid checks still run a grill, so a low free allowance with a balance stays quiet.
  if (paid > 0 || free >= LOW_FREE_CHECKS) return "";
  const text = free <= 0
    ? "No checks left."
    : "The free allowance is nearly used up, and there are no prepaid checks.";
  return `<p class="banner" id="low-checks" role="status">${esc(text)} <a href="/account#checks">Add checks</a></p>`;
}

function renderDecisions(account, rows, _credit, habits, extra = {}) {
  const type = decisionTypeId(extra.type);
  const source = decisionSourceId(extra.source);
  const now = extra.now;
  const waitingAll = Array.isArray(extra.waitingDrafts) ? extra.waitingDrafts : [];
  const chained = linkChains([...rows, ...waitingAll]);
  const latestIds = new Set(chained.filter((row) => !row.replacedByIds.length).map((row) => row.id));
  const linked = chained.filter((row) => rows.some((item) => item.id === row.id));
  const byId = new Map(chained.map((row) => [row.id, row]));
  const shown = linked
    .filter((row) => latestIds.has(row.id) && (!type || decisionType(row) === type) && (!source || decisionSource(row) === source))
    .map((row) => ({ ...row, earlierCount: earlierVersionCount(chained, row.id) }));
  const query = { type, source };
  const open = shown
    .filter((row) => decisionGroup(row, now) === "open")
    .sort((a, b) => String(a.review || "9999").localeCompare(String(b.review || "9999")));
  const closed = shown
    .filter((row) => decisionGroup(row, now) === "closed")
    .sort((a, b) => String(b.lookback?.at || b.createdAt || b.date || "").localeCompare(String(a.lookback?.at || a.createdAt || a.date || "")));
  const narrowed = Boolean(type || source);
  const keeping = account.records === "keep";
  // A grill can wait for a choice only while records are on, and it belongs to no filter.
  const waitingDrafts = chained
    .filter((row) => latestIds.has(row.id) && waitingAll.some((draft) => draft.id === row.id))
    .map((row) => ({ ...row, earlierCount: earlierVersionCount(chained, row.id) }));
  const week = keeping && !narrowed ? rankThisWeek({ records: shown, drafts: waitingDrafts, now }) : { cards: [] };
  const weekIds = new Set(week.cards.map((card) => card.row.id));
  const waitingRest = waitingDrafts
    .filter((draft) => !weekIds.has(draft.id))
    .map((draft) => ({ id: draft.id, title: draft.title, kind: "waiting", item: draft, replacesId: draft.replacesId, replacedByIds: draft.replacedByIds }));
  const waiting = keeping && !narrowed ? renderWaiting(waitingDrafts.length ? waitingDrafts : habits?.waiting || 0, now, waitingRest) : "";
  const empty = shown.length ? "" : narrowed ? `<p>${esc(emptyInView(type, source))}</p>` : waiting || week.cards.length ? "" : EMPTY_DECISIONS;
  const how = shown.length < 3 && !(narrowed && !shown.length) ? `<p class="small">${LOOKBACK_HOW}</p>` : "";
  const dueRest = shown
    .filter((row) => decisionGroup(row, now) === "due" && !weekIds.has(row.id))
    .map((row) => ({ id: row.id, title: row.title, kind: "due", item: row, replacesId: row.replacesId, replacedByIds: row.replacedByIds }));
  const openRest = open
    .filter((row) => !weekIds.has(row.id))
    .map((row) => ({ id: row.id, title: row.title, kind: "open", item: row, replacesId: row.replacesId, replacedByIds: row.replacedByIds }));
  const closedRest = closed
    .filter((row) => !weekIds.has(row.id))
    .map((row) => ({ id: row.id, title: row.title, kind: "closed", item: row, replacesId: row.replacesId, replacedByIds: row.replacedByIds }));
  const dueCount = shown.filter((row) => decisionGroup(row, now) === "due").length;
  const dueLine = dueCount ? `<p class="action"><strong>${dueCount} ${dueCount === 1 ? "decision" : "decisions"} due for a look-back</strong></p>` : "";
  return appPage(
    "Your grills",
    `${LIST_STYLE}
    <h1>Your grills</h1>
    ${extra.low || ""}
    ${renderThisWeek(week.cards, now, query, extra.weekNote || "")}
    ${renderImpact(shown.filter((row) => row.noLookback !== true), type, source, now)}
    ${waiting}
    ${filterRow(linked.filter((row) => latestIds.has(row.id)), type, source)}
    ${dueLine}
    ${renderNamedGroup("due", "Due", dueRest, now, query)}
    ${renderNamedGroup("open", "Open", openRest, now, query)}
    ${renderNamedGroup("closed", "Closed", closedRest, now, query)}
    ${empty}
    ${how}
    ${renderNudge(shown, { waiting: waiting ? 0 : habits?.waiting || 0, now, type, source })}
    ${renderAccountLink()}
    <details class="settings">
    <summary>Settings ▸</summary>
    ${renderExportLinks(linked.length, narrowed)}
    <p>Records are ${keeping ? "on" : account.records === "off" ? "off" : "not chosen yet"}. Turning this off leaves the ones already here until you delete them. ${esc(RECORDS_OFF_DELETES_WAITING)}</p>
    <form method="post" action="/decisions" class="row">
      <input type="hidden" name="action" value="records">
      <button type="submit" name="value" value="keep">Keep my decision records</button>
      <button type="submit" name="value" value="off">Don't keep records</button>
    </form>
    ${renderCalendar("/decisions", extra.calendar, extra.freshUrl || "")}
    </details>`,
    "decisions",
  );
}

/** The confirm page. The preview is the same HTML the public page will show. */
function renderShareConfirm(recordId, snapshot) {
  return appPage(
    "Share this verdict? · Grill",
    `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>
    <h1>Share this verdict?</h1>
    <p>This is everything a public link will show.</p>
    ${sharePreview(snapshot)}
    <form method="post" action="/decisions">
      <input type="hidden" name="action" value="share">
      <input type="hidden" name="id" value="${esc(recordId)}">
      <button type="submit" name="confirm" value="share">Share verdict</button>
    </form>
    <p><a href="/decisions">Don't share</a></p>`,
    "decisions",
  );
}

function renderPublicShare(snapshot) {
  return page("A Grill verdict", sharePreview(snapshot));
}

/** Asks before one record, or a whole chain, is deleted. The confirm value is the button they press. */
function renderDeleteOneConfirm(row, chainCount) {
  const chain = chainCount > 0;
  const what = chain ? "Delete this chain" : "Delete this record";
  const detail = chain
    ? `This removes ${chainCount} record${chainCount === 1 ? "" : "s"} in this chain, including “${esc(row.title || "Untitled")}”.`
    : `This removes “${esc(row.title || "Untitled")}”.`;
  return appPage(
    `${what}? · Grill`,
    `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>
    <h1>${what}?</h1>
    <p>${detail} Export first if you want a copy. This cannot be undone.</p>
    <form method="post" action="/decisions">
      <input type="hidden" name="action" value="${chain ? "delete-chain" : "delete"}">
      <input type="hidden" name="id" value="${esc(row.id)}">
      <button type="submit" name="confirm" value="delete">${what}</button>
    </form>
    <p><a href="/decisions">Keep it</a></p>`,
    "decisions",
  );
}

/** A page the person has to read. The confirm value is the button they press, not a hidden field. */
function renderDeleteAllConfirm() {
  return appPage(
    "Delete all records? · Grill",
    `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>
    <h1>Delete all records?</h1>
    <p>This removes every saved decision on this page. ${esc(DELETE_ALL_ALSO_WAITING)} Export first if you want a copy. This cannot be undone.</p>
    <form method="post" action="/decisions">
      <input type="hidden" name="action" value="delete-all">
      <button type="submit" name="confirm" value="delete">Delete all records</button>
    </form>
    <p><a href="/decisions">Keep them</a></p>`,
    "decisions",
  );
}

const ACCOUNT_STYLE = `<style>
    :root { --help:#4a453f; --switch-off:#7a746c; }
    @media (prefers-color-scheme: dark) { :root { --help:#c8c0b6; } }
    @media (max-width: 40rem) {
      button, .button { width: 100%; box-sizing: border-box; text-align: center; }
      #delete-account a.danger { width: auto; }
    }
    #checks { margin: 0.15rem 0 1.5rem; }
    .balance { margin: 0.15rem 0 0; color: var(--muted); }
    .balance .num { display: block; font-size: 3.4rem; line-height: 0.95; letter-spacing: -0.04em; font-weight: 650; color: var(--ink); }
    .buy { margin: 1rem 0 0.4rem; }
    label.pack-option { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 0.75rem; min-height: 44px; font-weight: 650; color: var(--ink); }
    .pack-switch { display: inline-flex; align-items: center; gap: 8px; flex-direction: row-reverse; }
    .pack-switch .when-on { display: none; }
    .pack-switch input:checked ~ .when-off { display: none; }
    .pack-switch input:checked ~ .when-on { display: inline; }
    label.pack-option input { appearance: none; width: 44px; height: 26px; min-height: 26px; margin: 0; flex: 0 0 auto; border-radius: 999px; background: var(--switch-off); box-shadow: inset 0 0 0 1px var(--switch-off); position: relative; }
    label.pack-option input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 22px; height: 22px; border-radius: 50%; background: var(--paper); }
    label.pack-option input:checked { background: var(--ink); }
    label.pack-option input:checked::after { left: 20px; }
    button.switch, p.switch { position: relative; display: flex; align-items: center; width: 100%; min-height: 44px; margin: 0.75rem 0 0.35rem; padding: 10px 68px 10px 14px; box-sizing: border-box; border: 1px solid var(--switch-off); border-radius: 12px; background: transparent; color: var(--ink); font: 650 0.98rem var(--sans); text-align: left; }
    button.switch::after, p.switch::after { content: ""; position: absolute; right: 12px; top: 50%; width: 44px; height: 26px; margin-top: -13px; border-radius: 999px; background: var(--switch-off); box-shadow: inset 0 0 0 1px var(--switch-off); }
    button.switch::before, p.switch::before { content: ""; position: absolute; right: 32px; top: 50%; width: 22px; height: 22px; margin-top: -11px; border-radius: 50%; background: var(--paper); z-index: 1; }
    button.switch[aria-pressed="true"] { border-color: var(--ink); }
    button.switch[aria-pressed="true"]::after { background: var(--ink); }
    button.switch[aria-pressed="true"]::before { right: 14px; }
    .setting { border-top: 1px solid var(--rule); padding: 0.7rem 0 0.35rem; }
    .setting-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
    .setting-name { flex: 1 1 8rem; font-weight: 650; color: var(--ink); }
    .state { flex: 0 0 auto; font-weight: 700; color: var(--help); }
    .state[data-state="on"] { color: var(--ink); }
    .small, details.quiet summary, .consent { color: var(--help); }
    .setting-row button { flex: 1 1 100%; }
    @media (min-width: 40.01rem) { .setting-row button { flex: 0 0 auto; width: auto; } }
    #settings > h2 { margin-bottom: 0.2rem; }
    details summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; color: var(--ink); }
    details.quiet { margin-top: 0.4rem; }
    details.quiet summary { font-weight: 650; }
    details.more-checks summary { color: var(--ink); font-size: 1rem; font-weight: 550; letter-spacing: 0; text-transform: none; }
    #delete-account { margin: 2.6rem 0 0; padding-top: 1.2rem; border-top: 1px solid var(--rule); }
    #delete-account summary { list-style: none; color: #8d3b32; font-weight: 650; }
    #delete-account summary::-webkit-details-marker { display: none; }
    #delete-account a.danger { color: #8d3b32; font-weight: 650; }
    @media (prefers-color-scheme: dark) {
      #delete-account summary, #delete-account a.danger { color: #f0b4aa; }
    }
    #ci-keys pre.config { margin: 0.55rem 0 0.7rem; max-width: 100%; overflow-x: auto; white-space: pre-wrap; }
    #ci-keys ol { margin-top: 0.35rem; }
    </style>`;

function checksLeftCount(freeLeft, prepaid) {
  return Math.max(0, Math.floor(Number(freeLeft) || 0)) + Math.max(0, Math.floor(Number(prepaid) || 0));
}

function settingRow(name, state, stateKey, control) {
  return `<div class="setting-row"><span class="setting-name">${name}</span> <span class="state" data-state="${stateKey}">${state}</span> ${control}</div>`;
}

function renderAccount(account, credit, extra = {}) {
  const field = extra.field || "";
  const status = extra.status ? `<p class="banner" role="status">${esc(extra.status)}</p>` : "";
  const freeLeft = typeof extra.freeRemaining === "number" ? extra.freeRemaining : freeChecksFor(extra.env, account);
  const prepaid = Math.max(0, Math.floor(Number(extra.topup?.checks) || 0));
  const left = checksLeftCount(freeLeft, prepaid);
  const noun = left === 1 ? "check" : "checks";
  const allowance = esc(allowanceLine(freeLeft, extra.env, account));
  const stopped = credit?.out ? `<p>${esc(accountKeyStoppedLine(extra.env, account))}</p>` : "";
  return appPage(
    "Your Grill account",
    `${ACCOUNT_STYLE}
    <h1>Your account</h1>
    ${status}
    ${extra.low || ""}
    <section id="checks">
      <p class="balance"><span class="num">${left}</span> ${noun} left</p>
      <p class="small">${esc(checksResetLine(extra.env, account, prepaid))}</p>
      ${stopped}
      ${renderTopup(extra, { account, freeLeft, prepaid })}
      ${renderHowChecks(extra, allowance, account)}
    </section>
    <section id="settings">
      <h2>Settings</h2>
      ${renderRecordsSetting(account, field)}
      ${renderAccountCalendar(extra.calendar, extra.freshUrl || "", field)}
      ${renderImpactEmail(account, field)}
    </section>
    ${renderCiKeys(extra.ciKeys || [], field, extra.newKey || "")}
    ${renderAccountDetails(account, extra)}
    <details id="delete-account">
      <summary>Delete account ▸</summary>
      <p class="small">Deleting the account removes your records, switches off the model-router key, deletes CI keys, and deletes the sign-in.</p>
      <p><a class="danger" href="/account?confirm=delete">Delete this account</a></p>
    </details>`,
    "account",
  );
}

/** The action step from pr-review/example.yml. A test checks it stays that step. */
const PR_REVIEW_STEP = [
  "      - uses: mtangoz/grill/pr-review@<sha>",
  '        with: {grill-key: "${{ secrets.GRILL_KEY }}"}',
].join("\n");

const PR_REVIEW_README = "https://github.com/mtangoz/grill/blob/main/pr-review/README.md";

function renderCiKeys(keys, field, newKey) {
  const rows = (Array.isArray(keys) ? keys : []).map((row) => {
    const created = formatDay(String(row.createdAt || "").slice(0, 10));
    const used = formatDay(String(row.lastUsedAt || "").slice(0, 10));
    const when = used ? `Last used ${used}.` : "Not used yet.";
    const made = created ? `Created ${created}.` : "";
    return `<li><code>${esc(row.prefix)}</code> ${esc(`${made} ${when}`.trim())}
      <form method="post" action="/account">${field}<input type="hidden" name="action" value="revoke-key"><button type="submit" name="value" value="${esc(row.id)}">Revoke</button></form></li>`;
  });
  const once = newKey
    ? `<p><strong>Copy this key now. It is shown only once.</strong></p><p><input readonly style="width:100%;box-sizing:border-box" value="${esc(newKey)}" aria-label="CI key"></p>`
    : "";
  const create = rows.length >= ACCOUNT_KEY_LIMIT
    ? `<p class="small">Revoke a key to make another.</p>`
    : `<form method="post" action="/account" data-full="1">${field}<input type="hidden" name="action" value="create-key"><button type="submit">Create a key</button></form>`;
  const list = rows.length ? `<ul>${rows.join("")}</ul>` : `<p class="small">No keys yet.</p>`;
  return `<section class="setting" id="ci-keys">
    <h2>CI key</h2>
    <p class="small">A key lets a workflow ask Grill to review a pull request. Grill runs the judge and counts the review on this account. The full key is shown once. This key is not a sign-in.</p>
    ${once}
    ${list}
    ${create}
    <p><strong>On a pull request</strong></p>
    <ol>
      <li>Create a key.</li>
      <li>Save it as the GitHub Actions secret <code>GRILL_KEY</code>.</li>
      <li>Add a workflow that uses <code>mtangoz/grill/pr-review@&lt;sha&gt;</code> and passes that secret as <code>grill-key</code>.</li>
    </ol>
    <pre class="config">${esc(PR_REVIEW_STEP)}</pre>
    <p class="small">Pin a full commit SHA in place of <code>&lt;sha&gt;</code>. Do not use <code>@main</code>. The <a href="${PR_REVIEW_README}">full example</a> is in pr-review/README.md.</p>
  </section>`;
}

function renderAccountDetails(account, extra) {
  const founding = extra.founding ? `<p>${esc(foundingMemberLine(extra.founding))}</p>` : "";
  return `<details class="quiet" id="account-details">
    <summary>Account details</summary>
    ${founding}
    <p>${esc(account.email)}</p>
    <p>Grill holds a model-router key for you. It is not shown here. The write-up you approve passes through Grill's server in memory and is not stored.</p>
    <p><a href="/decisions">Your grills</a></p>
  </details>`;
}

function renderRecordsSetting(account, field) {
  const mode = account.records === "keep" ? "on" : account.records === "off" ? "off" : "unset";
  const label = mode === "on" ? "On" : mode === "off" ? "Off" : "Not chosen";
  const flip = mode === "on"
    ? `<button type="submit" name="value" value="off">Turn records off</button>`
    : `<button type="submit" name="value" value="keep">Turn records on</button>`;
  const chooseOff = mode === "unset"
    ? `<form method="post" action="/account">${field}<input type="hidden" name="action" value="records"><button type="submit" name="value" value="off">Don't keep records</button></form>`
    : "";
  return `<section class="setting" id="records">
    <form method="post" action="/account">${field}<input type="hidden" name="action" value="records">${settingRow("Decision records", label, mode, flip)}</form>
    ${chooseOff}
    <details>
      <summary>About decision records</summary>
      <p class="small">${esc(RECORDS_OFF_NOTE)}</p>
    </details>
  </section>`;
}

/** Calendar on /account: one row that flips, and the link tools folded away. /decisions keeps renderCalendar. */
function renderAccountCalendar(calendar, freshUrl, field) {
  const on = Boolean(calendar?.on);
  const flip = on
    ? `<button type="submit" name="value" value="off">Turn calendar off</button>`
    : `<button type="submit" name="value" value="on">Turn calendar on</button>`;
  const form = (value, label) =>
    `<form method="post" action="/account" data-full="1">${field}<input type="hidden" name="action" value="calendar"><button type="submit" name="value" value="${value}">${label}</button></form>`;
  let detail;
  if (!on) {
    detail = `<p>Switch it on to get a private link your calendar app can subscribe to. Each saved decision shows up on its look-back date as "Grill look-back due", with no title unless you add titles. Your calendar company fetches the link to show it.</p>`;
  } else {
    const webcal = String(freshUrl || "").replace(/^https?:/, "webcal:");
    const fresh = freshUrl
      ? `<p><strong>Copy this link now. It is shown only once.</strong></p>
      <p><input readonly style="width:100%;box-sizing:border-box" value="${esc(freshUrl)}" aria-label="Calendar link"></p>
      <p class="row"><a class="button" href="${esc(webcal)}">Open in my calendar app</a> <a class="button" href="${GOOGLE_CALENDAR_SUBSCRIBE}?cid=${encodeURIComponent(webcal)}">Add to Google Calendar</a></p>
      <p class="small">In another calendar, choose "subscribe" or "add from URL" and paste the link. Anyone with the link can see your look-back dates${calendar.titles ? " and titles" : ""}.</p>`
      : `<p>On. The link was shown when you made it. Lost it? Get a new link; the old one stops working.</p>`;
    const titles = calendar.titles ? form("titles-off", "Hide titles") : form("titles-on", "Show titles");
    detail = `${fresh}
      <p>Titles in the calendar: ${calendar.titles ? "on" : "off"}.</p>
      <div class="row">${titles} ${form("reset", "Get a new link")}</div>`;
  }
  return `<section class="setting" id="calendar">
    <form method="post" action="/account" data-full="1">${field}<input type="hidden" name="action" value="calendar">${settingRow("Calendar look-back reminders", on ? "On" : "Off", on ? "on" : "off", flip)}</form>
    <details${freshUrl ? " open" : ""}>
      <summary>About calendar reminders</summary>
      ${detail}
    </details>
  </section>`;
}

async function autoTopupView(account, deps) {
  const month = isoMonth(typeof deps.now === "number" ? deps.now : Date.now());
  const spent = Number(await redis(deps, ["GET", autoTopupSpentKey(account.id, month)])) || 0;
  const hasCard = typeof account.stripePaymentMethodId === "string" && account.stripePaymentMethodId.startsWith("pm_");
  return {
    on: account.autoTopup === true,
    hasCard,
    ceilingCents: autoTopupCeilingCents(account),
    spentCents: Math.max(0, spent),
    last4: /^\d{4}$/.test(account.cardLast4 || "") ? account.cardLast4 : "",
    failure: account.autoTopup === true ? "" : account.autoTopupFailure?.code || "",
  };
}

function autoFailureSentence(code) {
  if (code === "card_declined") return "The card was declined.";
  if (code === "authentication_required") return "The card needs a bank check, which can't be done from here.";
  return "The payment didn't go through.";
}

/** The big pack button shows at this many free checks left, and only when nothing is prepaid. */
const PACK_BUTTON_FREE = 10;

function renderTopup(extra, { account = null, freeLeft = 0, prepaid = 0 } = {}) {
  const topup = extra.topup;
  if (!topup) return "";
  const pack = topup.pack;
  const field = extra.field || "";
  const auto = topup.auto;
  const price = esc(topupPriceLabel(pack.priceCents));
  const consent = auto
    ? `<p class="small consent">Automatically add another ${pack.checks} checks (${price}) when I run out, up to ${esc(topupPriceLabel(auto.ceilingCents))} a month. You can turn this off anytime on this page.</p>`
    : "";
  const opted = Boolean(auto?.on);
  const choice = auto
    ? `<label class="pack-option"><span>Auto-add with this pack</span> <span class="pack-switch"><input type="checkbox" name="auto_topup" value="1"${opted ? " checked" : ""}><span class="state when-off" data-state="off">Off</span><span class="state when-on" data-state="on">On</span></span></label>`
    : "";
  const form = pack.priceId
    ? `<form method="post" action="/account" class="buy" data-full="1">${field}<input type="hidden" name="action" value="topup">${consent}${choice}<button type="submit" class="primary">Add ${pack.checks} checks · ${price}</button></form>`
    : `<p>Adding checks isn't ready on this server yet.</p>`;
  const urgent = prepaid <= 0 && freeLeft <= PACK_BUTTON_FREE;
  const allowance = freeChecksFor(extra.env, account);
  const buy = !pack.priceId || urgent
    ? form
    : `<details class="more-checks"><summary>${esc(moreChecksSummary(allowance, pack.checks, topupPriceLabel(pack.priceCents), extra.env, account))} ▸</summary>${form}</details>`;
  return `${buy}${auto && (auto.hasCard || auto.on) ? renderAutoTopup(auto, field) : ""}`;
}

function renderHowChecks(extra, allowance, account = null) {
  const topup = extra.topup;
  if (!topup) {
    return `<details class="how"><summary>How checks work</summary><p>${allowance}</p></details>`;
  }
  const checks = Math.max(0, Math.floor(Number(topup.checks) || 0));
  const lead = howChecksLead({ env: extra.env, account, checks, auto: Boolean(topup.auto) });
  return `<details class="how">
    <summary>How checks work</summary>
    <p>${allowance}</p>
    <p>${esc(lead)}</p>
    <p class="small">${topup.auto ? "One payment. A card is saved for a later pack only when auto-add is ticked." : "One payment."}</p>
  </details>`;
}

function renderAutoTopup(auto, field) {
  const state = auto.on ? "On" : "Off";
  const pressed = auto.on ? "true" : "false";
  const card = auto.last4 ? ` Card ending ${esc(auto.last4)}.` : "";
  const why = !auto.on && auto.failure ? `<p>${esc(autoFailureSentence(auto.failure))}</p>` : "";
  const label = `Auto-add when I run out · ${state}`;
  const control = auto.on
    ? `<form method="post" action="/account">${field}<input type="hidden" name="action" value="auto-topup"><button type="submit" class="switch" name="value" value="off" aria-pressed="true" data-state="on">${label}</button></form>`
    : auto.hasCard
      ? `<form method="post" action="/account">${field}<input type="hidden" name="action" value="auto-topup"><button type="submit" class="switch" name="value" value="on" aria-pressed="false" data-state="off">${label}</button></form>`
      : `<p class="switch" aria-pressed="${pressed}" data-state="off">${label}</p>`;
  const options = [1000, 2000, 5000]
    .map((cents) => `<option value="${cents}"${cents === auto.ceilingCents ? " selected" : ""}>${esc(topupPriceLabel(cents))}</option>`)
    .join("");
  return `${control}
    ${why}
    <details class="ceiling"${auto.on ? " open" : ""}>
      <summary>Monthly ceiling</summary>
      <p>Up to ${esc(topupPriceLabel(auto.ceilingCents))} a month. Spent this month: ${esc(topupPriceLabel(auto.spentCents))}.${card}</p>
      <form method="post" action="/account">${field}<input type="hidden" name="action" value="auto-ceiling"><label class="choice">Monthly ceiling <select name="value">${options}</select></label> <button type="submit">Save</button></form>
    </details>`;
}

function renderImpactEmail(account, field = "") {
  const on = account?.impactEmail !== false;
  const button = on
    ? `<button type="submit" name="value" value="off">Turn off weekly email</button>`
    : `<button type="submit" name="value" value="on">Turn on weekly email</button>`;
  const detail = on
    ? `<p>A Friday note when a grill changed your call, a look-back comes due, or a grill is waiting for your call. A quiet week sends nothing.</p>`
    : `<p>The Friday note stays off until you turn it on.</p>`;
  return `<section class="setting" id="weekly-email">
    <form method="post" action="/account">${field}<input type="hidden" name="action" value="impact-email">${settingRow("Weekly email", on ? "On" : "Off", on ? "on" : "off", button)}</form>
    <details>
      <summary>About the Friday note</summary>
      ${detail}
    </details>
  </section>`;
}

function renderUnsubscribed() {
  return page(
    "Weekly email is off · Grill",
    `<h1>Weekly email is off.</h1>
    <p>You won't get the Friday note. You can turn it back on from your account.</p>
    <p><a href="/account">Email settings</a></p>`,
  );
}

function renderUnsubscribeBad() {
  return page(
    "Unsubscribe link · Grill",
    `<h1>That unsubscribe link doesn't work.</h1>
    <p>Turn the Friday note off from your account.</p>
    <p><a href="/account">Email settings</a></p>`,
  );
}

const OUTCOME_LABELS = { held: "Held up", no: "Didn't", mixed: "Mixed" };

function renderOutcomeConfirm(row, value) {
  const label = OUTCOME_LABELS[value];
  if (!label) return "";
  return appPage(
    "Record this look-back? · Grill",
    `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>
    <h1>Record this look-back?</h1>
    <p>Look-back due: ${esc(shortDecision(row.title || ""))}</p>
    <p>This records it as ${label}.</p>
    <form method="post" action="/decisions">
      <input type="hidden" name="action" value="outcome">
      <input type="hidden" name="id" value="${esc(row.id)}">
      <input type="hidden" name="value" value="${value}">
      <input type="hidden" name="from" value="email">
      <button type="submit" name="confirm" value="record">${label}</button>
    </form>
    <p><a href="/decisions">Your grills</a></p>`,
    "decisions",
  );
}

function renderDeleteAccountConfirm(field = "") {
  return appPage(
    "Delete this account? · Grill",
    `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>
    <h1>Delete this account?</h1>
    <p>This removes your records, switches off the model-router key, deletes CI keys, and deletes the sign-in. This cannot be undone.</p>
    <form method="post" action="/account" data-full="1">
      ${field}
      <input type="hidden" name="action" value="delete-account">
      <button type="submit" name="confirm" value="delete">Delete this account</button>
    </form>
    <p><a href="/account">Keep this account</a></p>`,
    "account",
  );
}

async function exportRecords(account, deps, kind) {
  const rows = await loadRecords(account, deps);
  if (kind === "json") {
    const body = JSON.stringify(
      rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt,
        source_app: row.sourceApp,
        challenges: row.challenges || [],
        challenge_kinds: row.challengeKinds || [],
        options: row.options || [],
        impact: row.impact === "changed" || row.impact === "kept" ? row.impact : "",
        lookback: row.lookback || null,
        lookback_first_at: row.lookbackFirstAt || "",
        lookback_counted_day: row.lookbackDueDay || "",
        capture_source: row.captureSource === "page" || row.captureSource === "chat" ? row.captureSource : "",
        stakes: stakesOf(row, typeof deps.now === "number" ? deps.now : Date.now()),
        choice_open: row.choiceOpen === true,
        brief: recordBrief(row),
        no_lookback: row.noLookback === true,
        block: row.block,
      })),
      null,
      2,
    );
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="grill-records.json"',
        "Cache-Control": "no-store",
      },
    });
  }
  const text = rows.map((row) => row.block).filter(Boolean).join("\n\n");
  return new Response(text, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": 'attachment; filename="grill-records.txt"',
      "Cache-Control": "no-store",
    },
  });
}

async function deleteAccount(account, deps, sub) {
  if (account.keyHash && !account.capFrom) {
    try {
      await removeManagedKey(account.keyHash, { env: deps.env, fetch: deps.fetch });
    } catch {
      logHosted(deps.requestId || "account", "key-revoke");
    }
  }
  const secret = deps.env.CLERK_SECRET_KEY;
  if (!secret) throw new Coded("clerk");
  const res = await deps.fetch(`${CLERK_API}/v1/users/${encodeURIComponent(sub)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${secret}` },
    redirect: "error",
  });
  if (!res.ok && res.status !== 404) throw new Coded("clerk-delete");
  const ids = (await redis(deps, ["ZRANGE", recordIndex(account.id), "0", "-1"])) || [];
  await deleteRecordIds(account, deps, ids);
  await redis(deps, ["DEL", recordIndex(account.id)]);
  await deletePendings(account, deps);
  await redis(deps, ["DEL", acctKey(account.id)]);
  await redis(deps, ["DEL", spendLogKey(account.id)]);
  await redis(deps, ["DEL", disclosedKey(account.id)]);
  await redis(deps, ["DEL", outsideMarkKey(account.id)]);
  await redis(deps, ["DEL", autoChoiceKey(account.id)]);
  for (const kind of ["signup", "grill"]) await redis(deps, ["DEL", refOnceKey(account.id, kind)]);
  await redis(deps, ["DEL", recordKeyRedisKey(account.id)]);
  await redis(deps, ["DEL", lateRefKey(account.id)]);
  await clearPendingRef(sub, deps);
  await deleteFeedbackForAccount((command) => redis(deps, command), account.id);
  await calendarOff(account, deps);
  // A borrowing agent does not hold the cap, so their delete leaves the shared key and its index.
  if (!account.capFrom) {
    const indexEmail = account.human || account.email;
    const holder = await redis(deps, ["GET", emailIndex(indexEmail)]);
    if (!holder || holder === account.id) await redis(deps, ["DEL", emailIndex(indexEmail)]);
  }
  const idents = (await redis(deps, ["SMEMBERS", identsOf(account.id)])) || [];
  for (const key of new Set([...idents, identKey(deps.env, sub)])) await redis(deps, ["DEL", key]);
  await redis(deps, ["DEL", identsOf(account.id)]);
  if (account.email) {
    const holder = await redis(deps, ["GET", personIndex(account.email)]);
    if (holder === account.id) await redis(deps, ["DEL", personIndex(account.email)]);
  }
  await deleteReviewKeys(account, deps);
  await redis(deps, ["DEL", ownerCacheKey(sub)]);
  userCache.delete(sub);
  creditCache.delete(account.id);
}

const REDEEM_NARROW = `<style>@media (max-width: 40rem){button,.button{width:100%;box-sizing:border-box;text-align:center}}</style>`;
const REDEEM_ERRORS = {
  empty: "Enter an invite code.",
  bad: "That code didn't work.",
  used: "That code has been used up.",
};

function redeemCommand(deps) {
  return (args) => redis(deps, args);
}

/** Env codes and the codes store. Empty env plus an empty store is off, which is the same door as before. */
async function invitesOpen(deps) {
  if (inviteCodesEnabled(deps.env)) return true;
  try {
    return await storedInvitesEnabled(redeemCommand(deps));
  } catch {
    return false;
  }
}

/** A code from GRILL_INVITE_CODES, or else a single-use (or capped) code in the store. */
async function resolveInvite(code, deps) {
  const trimmed = String(code ?? "").trim();
  if (!trimmed) return { reason: "empty" };
  const normalized = normalizeInviteCode(trimmed);
  if (!normalized) return { reason: "bad" };
  const spec = parseInviteCodes(deps.env).find((row) => row.code === normalized);
  if (spec) return { spec, normalized };
  const max = await readStoredInviteMax(redeemCommand(deps), normalized);
  if (max == null) return { reason: "bad" };
  return { spec: { code: normalized, max }, normalized };
}

async function grantStillListed(hash, deps) {
  if (!/^[a-f0-9]{64}$/.test(String(hash || ""))) return false;
  if (parseInviteCodes(deps.env).some((row) => inviteCodeHash(row.code) === hash)) return true;
  return storedInviteListed(redeemCommand(deps), hash);
}

function renderRedeemed(env, { number = null } = {}) {
  const member = number ? `<p>${esc(foundingMemberLine(number))}</p>` : "";
  return appPage(
    "You're in · Grill",
    `${REDEEM_NARROW}
    <h1>You're in.</h1>
    <p>Early-tester access is on for this email.</p>
    ${member}
    <p>${esc(freeChecksOffer(env))}</p>
    <p>Next: <a href="/start">connect Grill to your AI</a>.</p>
    <p><a class="button" href="/decisions">Your grills</a></p>
    <p><a href="/">Back to Grill</a></p>`,
  );
}

function renderInviteOff() {
  return appPage(
    "Invite codes aren't on · Grill",
    `<h1>Invite codes aren't on.</h1>
    <p>There isn't an invite code to enter right now. To ask for an invite, write to <a href="mailto:support@grillyour.ai">support@grillyour.ai</a>.</p>
    <p><a href="/">Back to Grill</a></p>`,
  );
}

function renderRedeemForm(error, env = {}) {
  const note = REDEEM_ERRORS[error] ? `<p><strong>${REDEEM_ERRORS[error]}</strong></p>` : "";
  return appPage(
    "Enter an invite code · Grill",
    `${REDEEM_NARROW}
    <h1>Enter an invite code</h1>
    <p>Grill in chat is invite-only. A code lets you in as an early tester: free, ${esc(inviteAllowanceClause(env))}.</p>
    ${note}
    <form method="post" action="/redeem">
      <label for="code">Invite code</label>
      <input id="code" name="code" type="text" maxlength="80" autocomplete="off" spellcheck="false" required>
      <p class="row"><button type="submit">Continue</button></p>
    </form>
    <p><a href="/">Back to Grill</a></p>`,
  );
}

function renderRedeemConfirm(code, env = {}) {
  return appPage(
    "Use this invite code? · Grill",
    `${REDEEM_NARROW}
    <h1>Use this invite code?</h1>
    <p>This gives you early-tester access: free, ${esc(inviteAllowanceClause(env))}.</p>
    <p class="banner">${esc(code)}</p>
    <form method="post" action="/redeem">
      <input type="hidden" name="code" value="${esc(code)}">
      <button type="submit" name="confirm" value="redeem">Use this code</button>
    </form>
    <p><a href="/redeem">Use a different code</a></p>
    <p><a href="/">Back to Grill</a></p>`,
  );
}

/**
 * Count one use and remember the email. The same email a second time does not count again.
 * Past the max, the count is put back and this email is not granted.
 */
async function redeemInvite(email, code, deps) {
  if (!(await invitesOpen(deps))) return { ok: false, reason: "off" };
  const found = await resolveInvite(code, deps);
  if (found.reason) return { ok: false, reason: found.reason };
  const { spec, normalized } = found;
  const who = cleanEmail(email);
  if (!who) return { ok: false, reason: "bad" };
  const grantKey = inviteGrantKey(who);
  const existing = await redis(deps, ["GET", grantKey]);
  if (typeof existing === "string" && (await grantStillListed(existing, deps))) return { ok: true, already: true };
  if (spec.max != null) {
    const current = Number(await redis(deps, ["GET", inviteUsesKey(normalized)])) || 0;
    if (current >= spec.max) return { ok: false, reason: "used" };
  }
  if (existing) await redis(deps, ["DEL", grantKey]);
  const claimed = await redis(deps, ["SET", grantKey, inviteCodeHash(normalized), "NX"]);
  if (!claimed) return { ok: true, already: true };
  let n;
  try {
    n = Number(await redis(deps, ["INCR", inviteUsesKey(normalized)]));
  } catch (error) {
    await redis(deps, ["DEL", grantKey]);
    throw error;
  }
  if (spec.max != null && n > spec.max) {
    await redis(deps, ["DEL", grantKey]);
    await redis(deps, ["INCRBY", inviteUsesKey(normalized), "-1"]);
    return { ok: false, reason: "used" };
  }
  return { ok: true, already: false };
}

async function previewInvite(email, code, deps) {
  if (!(await invitesOpen(deps))) return { ok: false, reason: "off" };
  if (await inviteGrantAllows(email, deps)) return { ok: true, already: true };
  const found = await resolveInvite(code, deps);
  if (found.reason) return { ok: false, reason: found.reason };
  if (found.spec.max != null) {
    const current = Number(await redis(deps, ["GET", inviteUsesKey(found.normalized)])) || 0;
    if (current >= found.spec.max) return { ok: false, reason: "used" };
  }
  return { ok: true, confirm: true, code: found.normalized };
}

export async function handleRedeem(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method === "DELETE") return methodNotAllowed();
  if (request.method !== "GET" && request.method !== "POST" && request.method !== "HEAD") return methodNotAllowed();
  try {
    const visitor = await pageVisitor(request, deps);
    if (visitor.redirect) return visitor.redirect;
    if (visitor.missing) return html(200, terminal("Account deleted · Grill", "<h1>This account has been deleted.</h1>"));
    if (visitor.html) return html(200, visitor.html);
    const gate = await admit(visitor.user, deps, visitor.sub);
    if (gate.allowed) {
      if (request.method === "POST") return seeOther(`${publicOrigin(request)}/redeem?done=1`);
      const number = await foundingNumber(gate.human || gate.email, deps);
      return htmlPage(renderRedeemed(deps.env, { number }));
    }
    if (!(await invitesOpen(deps))) return html(200, renderInviteOff());
    if (request.method === "POST") {
      const form = new URLSearchParams(await readRawBody(request));
      const typed = form.get("code") ?? "";
      if (form.get("confirm") === "redeem") {
        const result = await redeemInvite(visitor.email, typed, deps);
        if (result.ok) return seeOther(`${publicOrigin(request)}/redeem?done=1`);
        if (result.reason === "off") return html(200, renderInviteOff());
        return html(200, renderRedeemForm(result.reason, deps.env));
      }
      const preview = await previewInvite(visitor.email, typed, deps);
      if (preview.already) return seeOther(`${publicOrigin(request)}/redeem?done=1`);
      if (preview.confirm) return html(200, renderRedeemConfirm(preview.code, deps.env));
      if (preview.reason === "off") return html(200, renderInviteOff());
      return html(200, renderRedeemForm(preview.reason || "bad", deps.env));
    }
    return htmlPage(renderRedeemForm("", deps.env));
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    if (code) logHosted(id, code);
    else logHosted(id, `error ${describeError(error)}`);
    return fixedError(id, 500, code);
  }
}

const JUDGE_BODY_MAX = 60_000;

function needsRecordChoice(account) {
  return account?.records !== "keep" && account?.records !== "off";
}

/**
 * A /judge `from` run through the same client name list as a connector, so `muse` and
 * `meta` name Meta the way a connector's client name does. The page names the company
 * with companyLabel. `signin` is the sign-in return, not an assistant. Anything else
 * excludes nobody, and the page says independence is not verified.
 */
function judgeHint(raw) {
  const name = String(raw || "").trim();
  if (!name || name.toLowerCase() === "signin") return null;
  const mapped = sourceAppFromClient({ clientInfo: { name } });
  const label = companyLabel(mapped.company);
  if (!mapped.company || !label) return null;
  return { name, company: mapped.company, label };
}

function judgeHintFromList(values) {
  for (const value of values) {
    const hint = judgeHint(value);
    if (hint) return hint;
  }
  return null;
}

/** The decision from `q`, or a refusal. An over-long value is not returned. */
function packetFromQuery(url) {
  if (url.searchParams.get("over") === "1") return { text: "", tooLong: true };
  const q = url.searchParams.get("q");
  if (typeof q !== "string" || q.length === 0) return { text: "", tooLong: false };
  if (q.length > JUDGE_PACKET_MAX) return { text: "", tooLong: true };
  return { text: q, tooLong: false };
}

/** What a person copies. A job id is for an assistant, so it never reaches this page. */
function personVerdict(text) {
  const raw = String(text || "").trim();
  if (/^Still grilling \(job /.test(raw)) {
    return "The judge is still working, and this page has nothing to copy yet. Wait a minute, then press the button again with the same decision.";
  }
  return raw.replace(/\n*follow:\s*\S+\s*$/g, "").trim();
}

/** The records note as HTML, with its address as a link. The words are the ones the chat shows. */
function recordsNoteHtml() {
  const [before, after = ""] = RECORDS_NOTE.split(DATA_FLOW_URL);
  return `${esc(before)}<a href="${esc(DATA_FLOW_URL)}">${esc(DATA_FLOW_URL)}</a>${esc(after)}`;
}

function renderJudge({ packet, tooLong, askRecords, verdict, note, hint }) {
  const capped = tooLong ? `<p>That decision is over ${JUDGE_PACKET_MAX} characters. Shorten it, then try again.</p>` : "";
  const empty = note ? `<p>${esc(note)}</p>` : "";
  const fromLine = hint ? `<p class="small">Judge: not from ${esc(hint.label)}</p>` : `<p class="small">${esc(JUDGE_PAGE_UNVERIFIED_LINE)}</p>`;
  const fromField = hint ? `<input type="hidden" name="from" value="${esc(hint.name)}">` : "";
  const result = verdict
    ? `<h2>Verdict</h2>
    <p>Copy this back into your assistant.</p>
    <pre id="verdict" class="config">${esc(verdict)}</pre>`
    : "";
  const buttons = askRecords
    ? `<p>${esc(RECORDS_QUESTION)}</p>
    <p class="small">${recordsNoteHtml()}</p>
    <div class="row"><button type="submit" name="keep" value="yes">Yes</button> <button type="submit" name="keep" value="no">No</button></div>`
    : `<p class="row"><button type="submit">Grill this</button></p>`;
  return appPage(
    "Grill this decision · Grill",
    `<h1>Grill this decision</h1>
    <p>This uses the same outside judge as Grill in chat. Nothing is sent until you press the button.</p>
    ${capped}${empty}${fromLine}${result}
    <form method="post" action="/judge">
      ${fromField}
      <label for="q">Decision</label>
      <textarea id="q" name="q">${esc(packet || "")}</textarea>
      ${buttons}
    </form>
    <p class="small"><a href="/decisions">Your grills</a></p>`,
  );
}

/**
 * A signed-in page for an assistant that cannot add a connector.
 * GET only shows the decision from `q`. POST runs the same hosted grill as
 * the connector: the same judge, the same caps, and the same record default.
 * A `q` over JUDGE_PACKET_MAX is refused and not sent.
 */
export async function handleJudge(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id, origin: publicOrigin(request) };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method !== "GET" && request.method !== "POST" && request.method !== "HEAD") return methodNotAllowed();
  try {
    const session = await pageUser(request, deps);
    if (session.redirect) return session.redirect;
    if (session.missing) return html(200, terminal("Account deleted · Grill", "<h1>This account has been deleted.</h1>"));
    if (session.html) return html(200, session.html);
    const url = pageUrl(request);
    if (request.method === "GET" || request.method === "HEAD") {
      const packet = packetFromQuery(url);
      const hint = judgeHintFromList(url.searchParams.getAll("from"));
      const askRecords = needsRecordChoice(session.account);
      if (request.method === "GET" && askRecords) await countOutsideConsentShown(session.account, deps);
      return htmlPage(renderJudge({ packet: packet.text, tooLong: packet.tooLong, askRecords, verdict: "", hint }));
    }
    const raw = await readRawBody(request);
    if (raw.length > JUDGE_BODY_MAX) {
      return htmlPage(renderJudge({ packet: "", tooLong: true, askRecords: needsRecordChoice(session.account), verdict: "" }));
    }
    const form = new URLSearchParams(raw);
    const posted = form.get("q") ?? "";
    const hint = judgeHint(form.get("from"));
    const pageFor = (extra) => htmlPage(renderJudge({ packet: extra.packet ?? "", tooLong: false, askRecords: needsRecordChoice(session.account), verdict: "", hint, ...extra }));
    if (posted.length > JUDGE_PACKET_MAX) {
      return pageFor({ packet: "", tooLong: true });
    }
    if (!posted.trim()) {
      return pageFor({ packet: posted, note: "There's no decision to grill." });
    }
    const keep = form.get("keep");
    const args = { subject: posted };
    if (keep === "yes") args.keep_records = true;
    else if (keep === "no") args.keep_records = false;
    const waited = { ...deps, waitMs: Number.isInteger(deps.waitMs) ? deps.waitMs : 240_000 };
    const params = hint ? { clientInfo: { name: hint.name } } : {};
    // No `sub` here on purpose. A company remembered from this person's connector handshake
    // belongs to another assistant. On this page only `from` names who wrote the decision.
    const result = await callGrill(args, session.account, {}, params, waited);
    const text = result?.content?.[0]?.text || "";
    if (text.trim() === CONSENT_TEXT) {
      return pageFor({ packet: posted, askRecords: true });
    }
    return pageFor({ packet: posted, verdict: personVerdict(text), askRecords: needsRecordChoice(session.account) });
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    if (code) logHosted(id, code);
    else logHosted(id, `error ${describeError(error)}`);
    return fixedError(id, 500, code);
  }
}

function withInPlaceConnect(response) {
  if (!response?.headers?.get) return response;
  const type = response.headers.get("Content-Type") || "";
  const csp = response.headers.get("Content-Security-Policy") || "";
  if (!type.includes("text/html") || !csp || csp.includes("connect-src")) return response;
  response.headers.set("Content-Security-Policy", `${csp}; connect-src 'self'`);
  return response;
}

export async function handleDecisions(request, deps) {
  const response = await decisionsPage(request, deps);
  return withInPlaceConnect(await followInPlace(request, deps, response, decisionsPage));
}

async function decisionsPage(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method === "DELETE") return methodNotAllowed();
  try {
    const session = await pageUser(request, deps);
    if (session.redirect) return session.redirect;
    if (session.missing) return html(200, terminal("Account deleted · Grill", "<h1>This account has been deleted.</h1>"));
    if (session.html) return html(200, session.html);
    const url = pageUrl(request);
    let fresh = "";
    if (request.method === "GET" && url.searchParams.get("from") === "email") {
      const week = emailReturnWeek(typeof deps.now === "number" ? deps.now : Date.now());
      if (week) await redis(deps, ["INCR", impactExpKey(week, "clicks")]).catch(() => {});
    }
    if (request.method === "GET" && url.searchParams.get("export") === "text") return exportRecords(session.account, deps, "text");
    if (request.method === "GET" && url.searchParams.get("export") === "json") return exportRecords(session.account, deps, "json");
    if (request.method === "GET" && url.searchParams.get("confirm") === "delete-all") return html(200, renderDeleteAllConfirm());
    const confirmOne = request.method === "GET" ? url.searchParams.get("confirm") : "";
    if (confirmOne === "delete" || confirmOne === "delete-chain") {
      const rows = await loadRecords(session.account, deps);
      const target = rows.find((row) => row.id === (url.searchParams.get("id") || ""));
      if (!target) return seeOther(`${publicOrigin(request)}/decisions`);
      const count = confirmOne === "delete-chain" ? chainIds(rows, target.id).length : 0;
      return html(200, renderDeleteOneConfirm(target, count));
    }
    if (request.method === "GET" && confirmOne === "share") {
      const recordId = url.searchParams.get("id") || "";
      const snapshot = await loadSharePreview(session.account, deps, recordId);
      if (!snapshot) return seeOther(`${publicOrigin(request)}/decisions`);
      return html(200, renderShareConfirm(recordId, snapshot));
    }
    if (request.method === "GET" && confirmOne === "outcome") {
      const recordId = url.searchParams.get("id") || "";
      const value = url.searchParams.get("value") || "";
      const rows = await loadRecords(session.account, deps);
      const row = rows.find((item) => item.id === recordId);
      const body = row ? renderOutcomeConfirm(row, value) : "";
      if (!body) return seeOther(`${publicOrigin(request)}/decisions`);
      return html(200, body);
    }
    if (request.method === "POST") {
      const form = new URLSearchParams(await readRawBody(request));
      const action = form.get("action") || "";
      let next = `${publicOrigin(request)}/decisions`;
      if (action === "records") {
        const value = form.get("value");
        if (value === "keep" || value === "off") {
          const firstAnswer = needsRecordChoice(session.account);
          session.account.records = value;
          await saveAccount(session.account, deps);
          if (value === "off") await deletePendings(session.account, deps);
          if (firstAnswer) await countOutsideRecordsAnswer(session.account, deps, value === "keep");
        }
      } else if (action === "delete" && form.get("confirm") === "delete") {
        await deleteRecordIds(session.account, deps, [form.get("id") || ""]);
      } else if (action === "delete-chain" && form.get("confirm") === "delete") {
        const rows = await loadRecords(session.account, deps);
        await deleteRecordIds(session.account, deps, chainIds(rows, form.get("id") || ""));
      } else if (action === "delete-all" && form.get("confirm") === "delete") {
        const rows = await loadRecords(session.account, deps);
        await deleteRecordIds(session.account, deps, rows.map((row) => row.id));
        // A draft is a decision too, waiting for a choice. Delete all means all.
        await deletePendings(session.account, deps);
      } else if (action === "share" && form.get("confirm") === "share") {
        const recordId = form.get("id") || "";
        await createShare(session.account, deps, recordId);
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "unshare") {
        const recordId = form.get("id") || "";
        await revokeShare(session.account, deps, recordId);
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "outcome") {
        const recordId = form.get("id") || "";
        const fromEmail = form.get("from") === "email";
        const note = OUTCOME_NOTES[form.get("value") || ""];
        // The email link only opens the confirm page. Recording needs the confirm button, and a signed-in POST.
        if (note && recordId && (!fromEmail || form.get("confirm") === "record")) {
          const rows = await loadRecords(session.account, deps);
          const row = rows.find((item) => item.id === recordId);
          if (row) {
            const now = typeof deps.now === "number" ? deps.now : Date.now();
            const finished = hasLookback(row) && !earlyRead(row, now);
            const happened = composeOutcome(row.lookback?.happened, form.get("value") || "");
            const firstEver = setLookback(row, happened, now);
            markLookbackTiming(row, now);
            await writeRecord(session.account, deps, row);
            await countOutsideLookbackDone(session.account, deps, row, firstEver);
            if (!finished && !earlyRead(row, now)) {
              await countFunnel(deps, FUNNEL_KEYS.lookbacksDone);
              await markEmailReturn(session.account, deps, "lookback");
              if (fromEmail) await countImpactMetric(deps, IMPACT_LOOKBACKS_KEY, "lookbacks");
            }
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "impact") {
        const recordId = form.get("id") || "";
        const value = form.get("value") || "";
        if ((value === "changed" || value === "kept") && recordId) {
          const rows = await loadRecords(session.account, deps);
          const row = rows.find((item) => item.id === recordId);
          if (row) {
            row.impact = value;
            await writeRecord(session.account, deps, row);
            await markEmailReturn(session.account, deps, "tap");
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "note") {
        const recordId = form.get("id") || "";
        const rows = await loadRecords(session.account, deps);
        const row = rows.find((item) => item.id === recordId);
        if (row) {
          const now = typeof deps.now === "number" ? deps.now : Date.now();
          // A note keeps the time of the tap it sits beside. A note on its own does not close the look-back.
          const firstEver = setLookback(row, composeNote(row.lookback?.happened, form.get("note")), now, { keepAt: true });
          await writeRecord(session.account, deps, row);
          await countOutsideLookbackDone(session.account, deps, row, firstEver);
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "review") {
        const recordId = form.get("id") || "";
        const rows = await loadRecords(session.account, deps);
        const row = rows.find((item) => item.id === recordId);
        if (row) {
          const parsed = parseRecords(row.block || "")[0];
          if (parsed) {
            const value = form.get("value") || "";
            const now = typeof deps.now === "number" ? new Date(deps.now) : new Date();
            const hadReview = /^\d{4}-\d{2}-\d{2}$/.test(String(row.review || ""));
            let review = String(row.review || "");
            if (value === "off") review = "";
            else if (value === "on") review = reviewDateFor([row.title, row.decided, parsed.prediction, parsed.goal].filter(Boolean).join("\n"), now);
            else if (value === "set") {
              const posted = validDay(form.get("review"));
              if (posted) review = posted;
            }
            // Only a real change of date is an event for the outside counters.
            const dateChanged = review !== String(row.review || "");
            row.block = recordBlock({ ...parsed, review });
            row.review = review;
            const countLookbackDate = dateChanged ? await outsideLookbackDate(session.account, deps, row, review, rows) : null;
            await writeRecord(session.account, deps, row);
            if (!hadReview && /^\d{4}-\d{2}-\d{2}$/.test(review)) await countFunnel(deps, FUNNEL_KEYS.lookbacksSet);
            if (countLookbackDate) await countLookbackDate();
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "pin" || action === "skip-week") {
        const recordId = form.get("id") || "";
        const kind = form.get("kind") || "";
        const now = typeof deps.now === "number" ? deps.now : Date.now();
        const rows = await loadRecords(session.account, deps);
        const drafts = await loadPendings(session.account, deps);
        if (kind === "waiting") {
          const draft = drafts.find((item) => item.id === recordId);
          if (draft) {
            if (action === "skip-week") draft.skipUntil = nextWeekStartDay(now);
            else if (form.get("value") === "off") draft.pinned = false;
            else if (pinnedThisWeekCount({ records: rows, drafts, now }) >= THIS_WEEK_PIN_MAX && draft.pinned !== true) {
              next = `${publicOrigin(request)}/decisions?notice=pin-cap`;
            } else draft.pinned = true;
            if (!String(next).includes("notice=pin-cap")) await rewritePending(session.account, deps, draft);
          }
        } else {
          const row = rows.find((item) => item.id === recordId);
          if (row) {
            if (action === "skip-week") row.skipUntil = nextWeekStartDay(now);
            else if (form.get("value") === "off") row.pinned = false;
            else if (pinnedThisWeekCount({ records: rows, drafts, now }) >= THIS_WEEK_PIN_MAX && row.pinned !== true) {
              next = `${publicOrigin(request)}/decisions?notice=pin-cap`;
            } else row.pinned = true;
            if (!String(next).includes("notice=pin-cap")) await writeRecord(session.account, deps, row);
          }
        }
      } else if (action === "waiting") {
        if (session.account.records === "keep") {
          const pendingId = form.get("id") || "";
          const value = form.get("value") || "";
          const pendings = await loadPendings(session.account, deps);
          const pending = pendings.find((item) => item.id === pendingId);
          if (pending && value === "not-decision") {
            await deletePending(session.account, deps, pending.id);
            await countFunnel(deps, WAITING_METRIC_KEYS.deleted_not_decision);
          } else if (pending && value === "no-lookback") {
            await savePendingNoLookback(session.account, deps, pending);
          } else if (pending && (value === "going-ahead" || value === "dropped" || value === "changed")) {
            const typed = String(form.get("decided") || "").replace(/\s+/g, " ").trim();
            const choiceOpen = value === "changed" && !typed;
            const decided = value === "going-ahead" ? "Going ahead." : value === "dropped" ? "Not doing it." : typed;
            await savePendingAsRecord(session.account, deps, pending, {
              decided,
              decidedText: decided,
              captureSource: "page",
              choiceOpen,
              countChoice: !choiceOpen,
            });
          }
        }
      } else if (action === "stakes") {
        const recordId = form.get("id") || "";
        const value = String(form.get("value") || "").trim().toLowerCase();
        if (STAKES_TIERS.includes(value) && recordId) {
          const rows = await loadRecords(session.account, deps);
          const row = rows.find((item) => item.id === recordId);
          if (row && stakesOf(row, typeof deps.now === "number" ? deps.now : Date.now()) !== value) {
            row.stakes = value;
            await writeRecord(session.account, deps, row);
            await countFunnel(deps, WAITING_METRIC_KEYS.stakes_override);
          } else if (row) {
            row.stakes = value;
            await writeRecord(session.account, deps, row);
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "snooze") {
        const recordId = form.get("id") || "";
        const rows = await loadRecords(session.account, deps);
        const row = rows.find((item) => item.id === recordId);
        if (row) {
          const parsed = parseRecords(row.block || "")[0];
          if (parsed) {
            const now = typeof deps.now === "number" ? new Date(deps.now) : new Date();
            const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
            const review = isoDate(addDays(today, SNOOZE_DAYS));
            const dateChanged = review !== String(row.review || "");
            row.block = recordBlock({ ...parsed, review });
            row.review = review;
            const countLookbackDate = dateChanged ? await outsideLookbackDate(session.account, deps, row, review, rows) : null;
            await writeRecord(session.account, deps, row);
            if (countLookbackDate) await countLookbackDate();
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "close-rest") {
        const rows = await loadRecords(session.account, deps);
        const now = typeof deps.now === "number" ? deps.now : Date.now();
        const ranked = rankDueLookbacks(rows, now);
        const posted = new Set(form.getAll("id").map((id) => String(id || "")).filter(Boolean));
        const leadIds = new Set(ranked.lead.map((row) => row.id));
        const overflow = ranked.overflow.filter((row) => posted.has(row.id) && !leadIds.has(row.id));
        for (const row of overflow) {
          const parsed = parseRecords(row.block || "")[0];
          if (!parsed) continue;
          row.block = recordBlock({ ...parsed, review: "" });
          row.review = "";
          await writeRecord(session.account, deps, row);
        }
      } else if (action === "calendar") {
        const result = await calendarAction(session.account, deps, form.get("value") || "");
        if (result.ok) fresh = result.fresh;
      } else if (action === "result") {
        const recordId = form.get("id") || "";
        const mapped = { win: "held", miss: "no", mixed: "mixed" }[form.get("value") || ""];
        const note = OUTCOME_NOTES[mapped || ""];
        if (note && recordId) {
          const rows = await loadRecords(session.account, deps);
          const row = rows.find((item) => item.id === recordId);
          if (row && row.noLookback !== true) {
            const now = typeof deps.now === "number" ? deps.now : Date.now();
            const finished = hasLookback(row) && !earlyRead(row, now);
            let happened = composeOutcome(row.lookback?.happened, mapped);
            const typed = String(form.get("note") || "").replace(/\s+/g, " ").trim().slice(0, 140);
            if (typed) happened = composeNote(happened, typed);
            const firstEver = setLookback(row, happened, now);
            markLookbackTiming(row, now);
            await writeRecord(session.account, deps, row);
            await countOutsideLookbackDone(session.account, deps, row, firstEver);
            if (!finished && !earlyRead(row, now)) {
              await countFunnel(deps, FUNNEL_KEYS.lookbacksDone);
              await markEmailReturn(session.account, deps, "lookback");
            }
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "confirm-result") {
        const recordId = form.get("id") || "";
        const rows = await loadRecords(session.account, deps);
        const row = rows.find((item) => item.id === recordId);
        if (row && unconfirmedEarly(row)) {
          const now = typeof deps.now === "number" ? deps.now : Date.now();
          row.lookback.confirmed = true;
          delete row.lookback.early;
          await writeRecord(session.account, deps, row);
          if (!earlyRead(row, now)) {
            await countFunnel(deps, FUNNEL_KEYS.lookbacksDone);
            await markEmailReturn(session.account, deps, "lookback");
          }
        }
        if (recordId) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      } else if (action === "pick") {
        const recordId = form.get("id") || "";
        const value = form.get("value") || "";
        const rows = await loadRecords(session.account, deps);
        const row = rows.find((item) => item.id === recordId);
        if (row) {
          const parsed = parseRecords(row.block || "")[0];
          if (parsed) {
            const now = typeof deps.now === "number" ? new Date(deps.now) : new Date();
            if (value === "no-lookback" || value === "clear") {
              row.block = recordBlock({ ...parsed, decided: "", review: value === "no-lookback" ? "" : parsed.review });
              row.decided = "";
              row.noLookback = value === "no-lookback";
              if (value === "no-lookback") row.review = "";
              else if (value === "clear" && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.review || ""))) {
                const review = reviewDateFor([row.title, parsed.prediction, parsed.goal, parsed.falsifier].filter(Boolean).join("\n"), now);
                row.review = review;
                row.block = recordBlock({ ...parsed, decided: "", review });
                row.noLookback = false;
              } else {
                row.noLookback = false;
              }
            } else if (value === "changed" && !String(form.get("decided") || "").replace(/\s+/g, " ").trim()) {
              next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}&notice=need-choice`;
            } else if (value === "going-ahead" || value === "dropped" || value === "changed") {
              const typed = String(form.get("decided") || "").replace(/\s+/g, " ").trim();
              const decided = value === "going-ahead" ? "Going ahead." : value === "dropped" ? "Not doing it." : typed;
              const hadChoice = Boolean(String(parsed.decided || row.decided || "").trim()) && row.noLookback !== true;
              let review = String(row.review || parsed.review || "");
              if (!/^\d{4}-\d{2}-\d{2}$/.test(review)) {
                review = reviewDateFor([row.title, parsed.prediction, parsed.goal, parsed.falsifier, decided].filter(Boolean).join("\n"), now);
              }
              row.block = recordBlock({ ...parsed, decided, review });
              row.decided = decided;
              row.review = review;
              row.noLookback = false;
              row.choiceOpen = false;
              if (!hadChoice) {
                await countFunnel(deps, FUNNEL_KEYS.choices);
                await countChoiceWithin24h(deps, row.createdAt);
                await countOutsideChoice(session.account, deps);
              }
              await writeRecord(session.account, deps, row);
            }
            if (value === "no-lookback" || value === "clear") await writeRecord(session.account, deps, row);
          }
        }
        if (recordId && !String(next).includes("notice=need-choice")) next = `${publicOrigin(request)}/decisions?id=${encodeURIComponent(recordId)}`;
      }
      const cookies = fresh ? [flashCookieHeader(calendarUrl(publicOrigin(request), fresh))] : [];
      return seeOther(next, cookies);
    }
    if (request.method === "GET" && !url.searchParams.get("confirm") && url.searchParams.get("id")) {
      const recordId = url.searchParams.get("id") || "";
      const loaded = linkChains(await loadRecords(session.account, deps));
      const row = loaded.find((item) => item.id === recordId);
      if (!row) return seeOther(`${publicOrigin(request)}/decisions`);
      const byId = new Map(loaded.map((item) => [item.id, item]));
      const origin = publicOrigin(request);
      const token = await readShareToken(session.account, deps, row.id);
      const now = typeof deps.now === "number" ? deps.now : Date.now();
      const shared = token ? shareUrl(origin, token) : "";
      const type = decisionTypeId(url.searchParams.get("type"));
      const source = decisionSourceId(url.searchParams.get("source"));
      const back = listHref({ type, source });
      if (request.method === "GET") await countOutsideDecisionsVisit(session.account, deps);
      const needChoice = url.searchParams.get("notice") === "need-choice";
      return htmlPage(renderDecision(row, byId, { now, shareUrl: shared, back, needChoice }));
    }
    const flashed = readFlashLink(request);
    const rows = await loadRecords(session.account, deps);
    // Reading credit also moves an old one-off key onto the monthly safety cap.
    if (session.account.keyHash) await creditOf(session.account, deps);
    const waitingDrafts = await loadPendings(session.account, deps);
    const waiting = latestInChain([...rows, ...waitingDrafts]).filter((row) => waitingDrafts.some((draft) => draft.id === row.id)).length;
    const now = typeof deps.now === "number" ? deps.now : Date.now();
    if (request.method === "GET" && waiting > 0) await countFunnel(deps, WAITING_METRIC_KEYS.page);
    const habits = decisionHabits({ records: latestInChain(rows), waiting, now });
    const calendar = await calendarState(session.account, deps);
    const origin = publicOrigin(request);
    const shares = new Map();
    for (const row of rows) {
      const token = await readShareToken(session.account, deps, row.id);
      if (token) shares.set(row.id, shareUrl(origin, token));
    }
    const type = decisionTypeId(url.searchParams.get("type"));
    const source = decisionSourceId(url.searchParams.get("source"));
    if (request.method === "GET") await countOutsideDecisionsVisit(session.account, deps);
    const topupOn = topupsEnabled(deps.env);
    const prepaid = topupOn ? (await readTopup(session.account, deps)).checks : 0;
    const low = checksNotice({ topups: topupOn, freeRemaining: await freeChecksRemaining(session.account, deps), prepaid });
    const weekNote = url.searchParams.get("notice") === "pin-cap" ? "Two cards are already pinned this week." : "";
    return htmlPage(renderDecisions(session.account, rows, null, habits, { now, calendar, freshUrl: flashed, env: deps.env, shares, type, source, low, waitingDrafts, weekNote }), { clearFlash: Boolean(flashed) });
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    if (code) logHosted(id, code);
    else logHosted(id, `error ${describeError(error)}`);
    return fixedError(id, 500, code);
  }
}

const TOPUP_NOTES = {
  unready: "Adding checks isn't ready just now. Try again in a minute.",
  failed: "The payment page did not open. Nothing was charged. Try again in a minute.",
};

const TOPUP_SESSION_RE = /^cs_(?:test|live)_[A-Za-z0-9]{8,200}$/;

function openTopupSessions(account) {
  const raw = Array.isArray(account?.topupOpenSessions) ? account.topupOpenSessions : [];
  return raw.filter((id) => typeof id === "string" && TOPUP_SESSION_RE.test(id)).slice(-5);
}

async function rememberOpenTopup(account, sessionId, read) {
  if (!TOPUP_SESSION_RE.test(String(sessionId || ""))) return;
  const pending = [];
  for (const id of openTopupSessions(account)) {
    if (id === sessionId) continue;
    const marked = await read(["GET", topupSessionKey(id)]);
    if (marked !== "credited") pending.push(id);
  }
  account.topupOpenSessions = [...pending, sessionId].slice(-5);
}

function topupReturnNote(query, { checks = 0, owned = false, credited = false } = {}) {
  if (query === "cancel") return "Payment not completed. Nothing was charged.";
  if (query !== "ok") return "";
  // A bare ?topup=ok is not proof of a payment. Only this account's checkout session is.
  if (!owned) return "If you completed payment, your checks will appear shortly.";
  if (!credited) return "Payment received. It's processing, refresh in a moment.";
  const left = Math.max(0, Math.floor(Number(checks) || 0));
  return `Payment received. Prepaid checks left: ${left}.`;
}

const ACCOUNT_NOTICES = {
  missed: "That did not go through. Try the button again.",
  origin: "That request did not come from this site. Try the button again.",
  "keys-full": "This account already has the most keys it can hold. Revoke one to make another.",
  "keys-unready": "Keys aren't ready on this server yet.",
};

const SAVED_NOTICES = {
  "records-on": "Saved. Decision records are on.",
  "records-off": "Saved. Decision records are off.",
  "email-on": "Saved. Weekly email is on.",
  "email-off": "Saved. Weekly email is off.",
  "calendar-on": "Saved. Calendar reminders are on.",
  "calendar-off": "Saved. Calendar reminders are off.",
  "calendar-titles-on": "Saved. Calendar titles are on.",
  "calendar-titles-off": "Saved. Calendar titles are off.",
  "calendar-link": "Saved. A new calendar link is ready.",
  "ceiling-10": "Saved. The monthly ceiling is $10.",
  "ceiling-20": "Saved. The monthly ceiling is $20.",
  "ceiling-50": "Saved. The monthly ceiling is $50.",
  "auto-on": "Saved. Auto-add is on.",
  "auto-off": "Saved. Auto-add is off.",
};

function savedMatches(code, account, calendar) {
  const ceiling = autoTopupCeilingCents(account);
  const checks = {
    "records-on": account?.records === "keep",
    "records-off": account?.records === "off",
    "email-on": account?.impactEmail !== false,
    "email-off": account?.impactEmail === false,
    "calendar-on": Boolean(calendar?.on),
    "calendar-off": !calendar?.on,
    "calendar-titles-on": Boolean(calendar?.on && calendar?.titles),
    "calendar-titles-off": Boolean(calendar?.on && !calendar?.titles),
    "calendar-link": Boolean(calendar?.on),
    "ceiling-10": ceiling === 1000,
    "ceiling-20": ceiling === 2000,
    "ceiling-50": ceiling === 5000,
    "auto-on": account?.autoTopup === true,
    "auto-off": account?.autoTopup !== true,
  };
  return Boolean(checks[code]);
}

function savedAccountNotice(code, account, calendar, flashCode = "") {
  if (code === "key-revoked") return "Saved. That key no longer works.";
  if (code === "calendar-link" && flashCode !== "calendar-link") return "";
  if (!savedMatches(code, account, calendar)) return "";
  return SAVED_NOTICES[code] || "";
}

async function listReviewKeys(account, deps) {
  const hashes = (await redis(deps, ["SMEMBERS", reviewKeyIndex(account.id)])) || [];
  const rows = [];
  for (const hash of hashes) {
    if (!/^[a-f0-9]{64}$/.test(String(hash))) continue;
    const raw = await redis(deps, ["GET", reviewKeyRecord(hash)]);
    if (typeof raw !== "string") {
      await redis(deps, ["SREM", reviewKeyIndex(account.id), hash]);
      continue;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (!acceptStoredHash(hash, parsed?.hash) || parsed?.accountId !== account.id) continue;
    const pub = reviewKeyPublic(parsed);
    if (pub) rows.push(pub);
  }
  rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return rows;
}

async function createReviewKey(account, deps) {
  const pepper = accountKeyPepper(deps.env);
  if (!pepper) return { ok: false, reason: "unready" };
  const lock = reviewKeyLock(account.id);
  const won = await redis(deps, ["SET", lock, "1", "NX", "EX", "15"]);
  if (won !== "OK") return { ok: false, reason: "busy" };
  try {
    const existing = (await redis(deps, ["SMEMBERS", reviewKeyIndex(account.id)])) || [];
    let live = 0;
    for (const hash of existing) {
      const raw = await redis(deps, ["GET", reviewKeyRecord(hash)]);
      if (typeof raw === "string") live += 1;
      else await redis(deps, ["SREM", reviewKeyIndex(account.id), hash]);
    }
    if (live >= ACCOUNT_KEY_LIMIT) return { ok: false, reason: "full" };
    const minted = mintAccountKey();
    const hash = hashAccountKey(minted.key, pepper);
    const now = new Date(typeof deps.now === "number" ? deps.now : Date.now()).toISOString();
    const row = { id: minted.id, accountId: account.id, prefix: minted.prefix, hash, createdAt: now, lastUsedAt: "" };
    const wrote = await redis(deps, ["SET", reviewKeyRecord(hash), JSON.stringify(row), "NX"]);
    if (wrote !== "OK") return { ok: false, reason: "busy" };
    try {
      await redis(deps, ["SADD", reviewKeyIndex(account.id), hash]);
    } catch (error) {
      await redis(deps, ["DEL", reviewKeyRecord(hash)]);
      throw error;
    }
    return { ok: true, key: minted.key };
  } finally {
    await redis(deps, ["DEL", lock]);
  }
}

async function revokeReviewKey(account, deps, id) {
  if (!/^[a-f0-9]{16}$/.test(String(id || ""))) return false;
  const hashes = (await redis(deps, ["SMEMBERS", reviewKeyIndex(account.id)])) || [];
  let removed = false;
  for (const hash of hashes) {
    const raw = await redis(deps, ["GET", reviewKeyRecord(hash)]);
    let parsed = null;
    try {
      parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    if (parsed?.id !== id) continue;
    await redis(deps, ["DEL", reviewKeyRecord(hash)]);
    await redis(deps, ["SREM", reviewKeyIndex(account.id), hash]);
    removed = true;
  }
  return removed;
}

async function deleteReviewKeys(account, deps) {
  const hashes = (await redis(deps, ["SMEMBERS", reviewKeyIndex(account.id)])) || [];
  for (const hash of hashes) await redis(deps, ["DEL", reviewKeyRecord(String(hash))]);
  await redis(deps, ["DEL", reviewKeyIndex(account.id)]);
  await redis(deps, ["DEL", reviewKeyLock(account.id)]);
}

async function accountFromReviewKey(token, deps) {
  const pepper = accountKeyPepper(deps.env);
  const hash = pepper ? hashAccountKey(token, pepper) : "";
  const raw = hash ? await redis(deps, ["GET", reviewKeyRecord(hash)]) : null;
  let parsed = null;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const matches = acceptStoredHash(hash, parsed?.hash);
  if (!pepper) return { error: "unready" };
  if (!matches || !parsed?.accountId) return { error: "bad" };
  const account = await loadAccount(parsed.accountId, deps);
  if (!account) return { error: "bad" };
  const now = new Date(typeof deps.now === "number" ? deps.now : Date.now()).toISOString();
  // One script: write last-used only if the record and the list membership are still there.
  // A revoke between the read above and this script does not bring the key back.
  const touched = await redis(deps, [
    "EVAL",
    TOUCH_REVIEW_KEY_SCRIPT,
    "2",
    reviewKeyRecord(hash),
    reviewKeyIndex(account.id),
    hash,
    now,
  ]);
  if (typeof touched !== "string" || !touched) return { error: "bad" };
  return { account };
}

const REVIEW_LIMIT_TEXT = "This account is over its limit. Nothing was sent.";
const REVIEW_BUSY_TEXT = "Grill is busy on this account. Try again in a minute.";

function reviewJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function scrubReview(value) {
  if (typeof value === "string") return stripSecrets(value).text;
  if (Array.isArray(value)) return value.map(scrubReview);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = scrubReview(item);
    return out;
  }
  return value;
}

async function reviewAllowance(account, deps) {
  const open = { text: "", dayLimit: DAILY_GRILL_LIMIT, monthLimit: 0 };
  if (account.creditBlocked === "email") return { ...open, text: "This account can't run a review right now." };
  const refilled = await refillPrepaid(account, deps);
  if (refilled === "failed") return { ...open, text: "A payment didn't go through, so this review didn't run." };
  if (await capReached(account, deps)) return { ...open, text: REVIEW_LIMIT_TEXT };
  const credit = await creditOf(account, deps);
  if (credit.out) {
    const topup = topupsEnabled(deps.env) ? await readTopup(account, deps) : {};
    if (!(topupsEnabled(deps.env) && topup.checks > 0)) return { ...open, text: REVIEW_LIMIT_TEXT };
  }
  const running = Number(await redis(deps, ["SCARD", runningKey(account.id)])) || 0;
  if (running >= RUNNING_JOB_LIMIT) return { ...open, text: REVIEW_BUSY_TEXT };
  const used = await dailyChecksUsed(account, deps);
  const email = account.human || account.email || "";
  const lookup = (address) => lookupActivePro(address, (args) => redis(deps, args));
  const monthlySoFar = await readMonthlyChecks(account, deps);
  const paid = Boolean(await lookup(email));
  if (monthlySoFar >= MONTHLY_CHECK_ALLOWANCE && paid) return { ...open, text: REVIEW_LIMIT_TEXT, monthLimit: MONTHLY_CHECK_ALLOWANCE };
  const decision = await resolveDailyLimit({ used, email, env: deps.env, lookup });
  if (used >= DAILY_GRILL_LIMIT && decision.limit <= DAILY_GRILL_LIMIT && topupsEnabled(deps.env)) {
    const topup = await readTopup(account, deps);
    if (topup.checks > 0 || topup.budgetMicros > 0) decision.limit = proDailyLimit(deps.env);
  }
  const monthLimit = paid ? MONTHLY_CHECK_ALLOWANCE : 0;
  if (used >= decision.limit) return { ...open, text: REVIEW_LIMIT_TEXT, dayLimit: decision.limit, monthLimit };
  return { text: "", dayLimit: decision.limit, monthLimit };
}

async function recordReviewSpend(account, deps, parsed, runId, { checksReserved = false, chargeMicros = null } = {}) {
  const cost = Number(parsed?.costUsd) || 0;
  const model = typeof parsed?.servedModel === "string" ? parsed.servedModel : "";
  const done = completedGrill(parsed);
  const row = { at: new Date().toISOString(), costUsd: cost, model };
  if (done) row.done = true;
  const spendRows = Number(await redis(deps, ["RPUSH", spendLogKey(account.id), JSON.stringify(row)])) || 0;
  await redis(deps, ["LTRIM", spendLogKey(account.id), String(-SPEND_LOG_MAX), "-1"]);
  const split = await countSpend(account, deps, cost, { completed: done, chargeMicros });
  if (done) {
    await countCompletedCheck(account, deps, runId, { sourceApp: "", spendRows, checksReserved });
    if (split.checks > 0) await consumeTopupChecks(account, deps, split.checks);
  }
}

const REVIEW_AUTH_FAILS_PER_MINUTE = 60;
const REVIEW_DAY_TTL = 2 * 24 * 60 * 60;

function firstAddress(header) {
  const first = String(header || "").split(",")[0].trim();
  return first ? first.slice(0, 80) : "";
}

/** Vercel's own forwarded header, then the usual proxy headers. Empty when none of them name an address. */
export function clientAddress(request) {
  return (
    firstAddress(request.headers.get("x-vercel-forwarded-for")) ||
    firstAddress(request.headers.get("x-forwarded-for")) ||
    firstAddress(request.headers.get("x-real-ip"))
  );
}

function reviewFailKey(address, deps) {
  const pepper = accountKeyPepper(deps.env) || String(deps.env.GRILL_RECORD_KEY || "grill-review-fail");
  const hash = createHmac("sha256", pepper).update(address).digest("hex").slice(0, 32);
  const minute = Math.floor(nowOf(deps) / 60000);
  return `grill:hosted:reviewfail:${minute}:${hash}`;
}

async function reviewAuthBlocked(request, deps) {
  const address = clientAddress(request);
  // No shared bucket. A missing address must not let one caller lock everyone out.
  if (!address) return false;
  const n = Number(await redis(deps, ["GET", reviewFailKey(address, deps)])) || 0;
  return n >= REVIEW_AUTH_FAILS_PER_MINUTE;
}

async function noteReviewAuthFail(request, deps) {
  const address = clientAddress(request);
  if (!address) return false;
  const key = reviewFailKey(address, deps);
  const n = Number(await redis(deps, ["INCR", key])) || 0;
  await redis(deps, ["EXPIRE", key, "120"]);
  return n > REVIEW_AUTH_FAILS_PER_MINUTE;
}

function reviewUrlHasKey(url) {
  const raw = String(url || "");
  const looks = (value) => /grill_/i.test(value);
  if (looks(raw)) return true;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  if (looks(decoded)) return true;
  try {
    return looks(decodeURIComponent(decoded));
  } catch {
    return false;
  }
}

function reviewCheckKeys(account, deps) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  return {
    day: dailyCheckKey(account.id, isoDay(now)),
    month: monthlyCheckKey(account.id, isoMonth(now)),
  };
}

async function reserveReviewSlots(account, deps, jobId, dayLimit, monthLimit) {
  const runningName = runningKey(account.id);
  const running = await redis(deps, [
    "EVAL",
    RESERVE_RUNNING_SCRIPT,
    "1",
    runningName,
    String(RUNNING_JOB_LIMIT),
    jobId,
    String(JOB_TTL_SECONDS),
  ]);
  if (Number(running) !== 1) return { status: "busy", keys: null };
  const keys = reviewCheckKeys(account, deps);
  try {
    const checks = await redis(deps, [
      "EVAL",
      RESERVE_CHECKS_SCRIPT,
      "2",
      keys.day,
      keys.month,
      String(dayLimit),
      String(monthLimit),
      String(REVIEW_DAY_TTL),
      String(CAP_COUNTER_TTL_SECONDS),
    ]);
    if (Number(checks) !== 1) {
      await redis(deps, ["SREM", runningName, jobId]);
      return { status: "limit", keys: null };
    }
    return { status: "", keys };
  } catch (error) {
    await redis(deps, ["SREM", runningName, jobId]);
    throw error;
  }
}

async function releaseReviewChecks(keys, deps) {
  await redis(deps, ["EVAL", RELEASE_CHECKS_SCRIPT, "2", keys.day, keys.month]);
}

/**
 * POST /api/review. A Grill account key, not a sign-in token.
 * The judge is the same unpinned call a hosted grill makes. The write-up is not stored.
 */
export async function handleReview(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id, origin: publicOrigin(request) };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method !== "POST") {
    return new Response("That request isn't supported.", {
      status: 405,
      headers: { Allow: "POST", "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (reviewUrlHasKey(request.url)) return reviewJson(400, { error: "Send the key in the Authorization header." });
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > REVIEW_BODY_MAX) return reviewJson(413, { error: "That request is too big. Nothing was sent." });
  try {
    if (await reviewAuthBlocked(request, deps)) return reviewJson(429, { error: "Too many tries. Wait a minute." });
    const token = bearerAccountKey(request.headers.get("authorization"));
    if (!token) {
      if (await noteReviewAuthFail(request, deps)) return reviewJson(429, { error: "Too many tries. Wait a minute." });
      return reviewJson(401, { error: "That key didn't work." });
    }
    const who = await accountFromReviewKey(token, deps);
    if (who.error === "unready") return reviewJson(503, { error: "Grill can't check keys right now." });
    if (!who.account) {
      if (await noteReviewAuthFail(request, deps)) return reviewJson(429, { error: "Too many tries. Wait a minute." });
      return reviewJson(401, { error: "That key didn't work." });
    }
    const account = who.account;
    const raw = await readRawBody(request);
    if (Buffer.byteLength(raw) > REVIEW_BODY_MAX) return reviewJson(413, { error: "That request is too big. Nothing was sent." });
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reviewJson(400, { error: "Grill couldn't read that request." });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reviewJson(400, { error: "Grill couldn't read that request." });
    await countActive(account, deps);
    const allowance = await reviewAllowance(account, deps);
    if (allowance.text) {
      logHosted(id, "review-limit");
      return reviewJson(429, { error: allowance.text });
    }
    const subject = typeof body.subject === "string" ? body.subject : "";
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!subject.trim()) return reviewJson(400, { error: "There's no write-up to review." });
    if (subject.length > MAX_SUBJECT_CHARS || question.length > MAX_QUESTION_CHARS) {
      return reviewJson(413, { error: "That request is too big. Nothing was sent." });
    }
    const subjectClean = stripSecrets(subject);
    const questionClean = stripSecrets(question);
    if (subjectClean.secrets.length || questionClean.secrets.length) {
      return reviewJson(400, { error: "This write-up seems to contain a password, key or token, so Grill didn't send it." });
    }
    const author = authorForJudge({ explicit: typeof body.author === "string" ? body.author : "" });
    if (author.error) return reviewJson(400, { error: "The author company was not recognized. Nothing was sent." });
    const apiKey = openSecret(account.keyCipher, deps.env, "GRILL_KEY_ENCRYPTION_KEY");
    if (!apiKey) {
      logHosted(id, "key-open");
      return reviewJson(503, { error: "Grill couldn't run the judge just now." });
    }
    const credential = newJobCredential();
    const runId = await claimRun(account, subjectClean.text, credential.id, deps);
    const slot = await reserveReviewSlots(account, deps, credential.id, allowance.dayLimit, allowance.monthLimit);
    if (slot.status === "busy") return reviewJson(429, { error: REVIEW_BUSY_TEXT });
    if (slot.status) return reviewJson(429, { error: REVIEW_LIMIT_TEXT });
    const reserved = slot.keys;
    let settled = false;
    let released = false;
    const releaseOnce = async () => {
      if (released) return;
      released = true;
      await releaseReviewChecks(reserved, deps);
    };
    try {
      // A typical cost is counted before the judge, so a burst cannot all slip under the cap.
      await countSpend(account, deps, TYPICAL_GRILL_USD, { completed: false });
      await countOutsideGrillCall(account, deps);
      const job = startJudge({
        subject: subjectClean.text,
        question: questionClean.text,
        author: author.author,
        check: false,
        apiKey,
        deps,
      });
      const outcome = await job.promise;
      const parsed = outcome?.parsed;
      if (!outcome || outcome.code !== 0 || !parsed) {
        logHosted(id, `judge-exit ${outcome?.code ?? "none"}`);
        await releaseOnce();
        settled = true;
        return reviewJson(502, { error: "The judge didn't send back a verdict." });
      }
      // The reserved check stays, including when the verdict is not one Grill recognises.
      const actual = toMicros(chargeableUsd(parsed.costUsd));
      const extra = Math.max(0, actual - toMicros(TYPICAL_GRILL_USD));
      await recordReviewSpend(account, deps, parsed, runId, { checksReserved: true, chargeMicros: extra });
      settled = true;
      return reviewJson(200, scrubReview({
        verdict: typeof parsed.verdict === "string" ? parsed.verdict : "",
        verdictReason: typeof parsed.verdictReason === "string" ? parsed.verdictReason : "",
        challenges: Array.isArray(parsed.challenges) ? parsed.challenges : [],
        servedModel: typeof parsed.servedModel === "string" ? parsed.servedModel : "",
        costUsd: typeof parsed.costUsd === "number" ? parsed.costUsd : null,
        degraded: Array.isArray(parsed.degraded) ? parsed.degraded : [],
        decorrelated: parsed.decorrelated === true,
        declaredAuthor: typeof parsed.declaredAuthor === "string" ? parsed.declaredAuthor : "",
        ms: Number(outcome.ms) || 0,
      }));
    } finally {
      if (!settled) await releaseOnce().catch(() => {});
      await redis(deps, ["SREM", runningKey(account.id), credential.id]);
    }
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    if (code) logHosted(id, code);
    else logHosted(id, `error ${describeError(error)}`);
    return reviewJson(503, { error: "Grill couldn't run the judge just now." });
  }
}

export async function handleAccount(request, deps) {
  let response = await accountPage(request, deps);
  if (wantsInPlace(request)) {
    response = await followInPlace(request, deps, response, async (next, nextDeps) => {
      const followed = await accountPage(next, nextDeps);
      if (followed?.headers?.get?.("x-grill-keep-newkey") === "1") followed.headers.delete("x-grill-keep-newkey");
      else if (followed?.headers?.append) followed.headers.append("Set-Cookie", newKeyCookieHeader("", 0));
      return followed;
    });
  }
  if (response?.headers?.get?.("x-grill-keep-newkey") === "1") {
    response.headers.delete("x-grill-keep-newkey");
    return withInPlaceConnect(response);
  }
  if (response?.headers?.append) response.headers.append("Set-Cookie", newKeyCookieHeader("", 0));
  return withInPlaceConnect(response);
}

async function accountPage(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id, origin: publicOrigin(request) };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method === "DELETE") return methodNotAllowed();
  if (request.method === "GET" && pageUrl(request).searchParams.get("deleted") === "1") {
    return html(200, terminal("Account deleted · Grill", "<h1>Your Grill account is deleted.</h1><p>The records, the model-router key and the CI keys are gone.</p>"));
  }
  const unsubscribe = pageUrl(request).searchParams.get("unsubscribe") || "";
  if (unsubscribe && (request.method === "GET" || request.method === "POST")) {
    try {
      return await impactUnsubscribe(unsubscribe, deps);
    } catch (error) {
      const code = error instanceof Coded ? error.code : "";
      if (code) logHosted(id, code);
      else logHosted(id, `error ${describeError(error)}`);
      return fixedError(id, 500, code);
    }
  }
  try {
    const session = await pageUser(request, deps);
    if (session.redirect) return session.redirect;
    if (session.missing) return html(200, terminal("Account deleted · Grill", "<h1>This account has been deleted.</h1>"));
    if (session.html) return html(200, session.html);
    const field = pageField(session.sub, deps.env, deps.now);
    if (request.method === "GET" && pageUrl(request).searchParams.get("confirm") === "delete") {
      return rememberPage(html(200, renderDeleteAccountConfirm(field)), session.sub, deps);
    }
    if (request.method === "POST") {
      const back = `${publicOrigin(request)}/account`;
      const done = (location, cookies = []) => rememberPage(seeOther(location, cookies), session.sub, deps);
      const missed = () => done(`${back}?notice=missed`);
      const form = new URLSearchParams(await readRawBody(request));
      if (!originAllowed(request, { sub: session.sub, page: form.get("page") || "", env: deps.env, now: deps.now })) {
        logOriginReject(request, id);
        return done(`${back}?notice=origin`);
      }
      const action = form.get("action") || "";
      if (action === "calendar") {
        const value = form.get("value") || "";
        const result = await calendarAction(session.account, deps, value);
        if (!result.ok) return missed();
        const cookies = result.fresh ? [flashCookieHeader(calendarUrl(publicOrigin(request), result.fresh))] : [];
        const saved = { on: "calendar-on", off: "calendar-off", "titles-on": "calendar-titles-on", "titles-off": "calendar-titles-off", reset: "calendar-link" }[value];
        if (saved === "calendar-link") cookies.push(savedNoticeCookie("calendar-link"));
        return done(saved ? `${back}?saved=${saved}` : back, cookies);
      }
      if (action === "records") {
        const value = form.get("value");
        if (value !== "keep" && value !== "off") return missed();
        const firstAnswer = needsRecordChoice(session.account);
        session.account.records = value;
        await saveAccount(session.account, deps);
        if (value === "off") await deletePendings(session.account, deps);
        if (firstAnswer) await countOutsideRecordsAnswer(session.account, deps, value === "keep");
        return done(`${back}?saved=${value === "keep" ? "records-on" : "records-off"}`);
      }
      if (action === "impact-email") {
        const value = form.get("value");
        if (value !== "on" && value !== "off") return missed();
        if (value === "off" && session.account.impactEmail !== false) {
          session.account.impactEmail = false;
          await saveAccount(session.account, deps);
          await countImpactMetric(deps, IMPACT_UNSUB_KEY, "unsubscribes");
        } else if (value === "on" && session.account.impactEmail === false) {
          delete session.account.impactEmail;
          await saveAccount(session.account, deps);
        }
        return done(`${back}?saved=${value === "on" ? "email-on" : "email-off"}`);
      }
      if (action === "delete-account") {
        if (form.get("confirm") !== "delete") return missed();
        await deleteAccount(session.account, deps, session.sub);
        return seeOther(`${back}?deleted=1`, [pageCookieHeader("", 0)]);
      }
      if (action === "auto-topup" && autoTopupEnabled(deps.env)) {
        const value = form.get("value");
        if (value === "off") {
          const at = typeof deps.now === "number" ? deps.now : Date.now();
          session.account.autoTopup = false;
          session.account.autoTopupChangedAt = at;
          delete session.account.autoTopupCardMissed;
          delete session.account.autoTopupKeptCard;
          await saveAccount(session.account, deps);
          await redis(deps, ["SET", autoChoiceKey(session.account.id), autoChoiceRecord(at, false)]);
          return done(`${back}?saved=auto-off`);
        }
        if (value === "on" && typeof session.account.stripePaymentMethodId === "string" && session.account.stripePaymentMethodId.startsWith("pm_")) {
          const at = typeof deps.now === "number" ? deps.now : Date.now();
          session.account.autoTopup = true;
          session.account.autoTopupFailure = null;
          session.account.autoTopupChangedAt = at;
          delete session.account.autoTopupCardMissed;
          delete session.account.autoTopupKeptCard;
          await saveAccount(session.account, deps);
          await redis(deps, ["SET", autoChoiceKey(session.account.id), autoChoiceRecord(at, true)]);
          return done(`${back}?saved=auto-on`);
        }
        return done(back);
      }
      if (action === "auto-ceiling" && autoTopupEnabled(deps.env)) {
        const cents = Number(form.get("value"));
        const saved = { 1000: "ceiling-10", 2000: "ceiling-20", 5000: "ceiling-50" }[cents];
        if (saved) {
          session.account.autoTopupCeilingCents = cents;
          await saveAccount(session.account, deps);
          return done(`${back}?saved=${saved}`);
        }
        return done(back);
      }
      if (action === "create-key") {
        const made = await createReviewKey(session.account, deps);
        if (!made.ok && made.reason === "full") return done(`${back}?notice=keys-full`);
        if (!made.ok && made.reason === "unready") return done(`${back}?notice=keys-unready`);
        if (!made.ok) return missed();
        const response = done(back, [newKeyCookieHeader(packNewKey(session.account.id, made.key))]);
        response.headers.set("x-grill-keep-newkey", "1");
        return response;
      }
      if (action === "revoke-key") {
        const removed = await revokeReviewKey(session.account, deps, form.get("value") || "");
        if (!removed) return missed();
        return done(`${back}?saved=key-revoked`);
      }
      if (action === "topup") {
        if (!topupsEnabled(deps.env)) return done(`${back}?topup=unready`);
        try {
          const result = await startTopupCheckout({
            env: deps.env,
            fetch: deps.fetch,
            account: session.account,
            origin: publicOrigin(request),
            autoTopup: autoTopupEnabled(deps.env) && form.get("auto_topup") === "1",
          });
          await rememberOpenTopup(session.account, result.sessionId, (args) => redis(deps, args));
          if (result.sessionId) {
            session.account.autoTopupCheckoutAt = typeof deps.now === "number" ? deps.now : Date.now();
            session.account.autoTopupCheckoutChoice = autoTopupEnabled(deps.env) && form.get("auto_topup") === "1" ? "1" : "0";
            session.account.autoTopupCheckoutSession = result.sessionId;
          }
          if (result.sessionId || session.account.stripeCustomerId) await saveAccount(session.account, deps);
          if (result.state === "redirect") return rememberPage(seeOther(result.url), session.sub, deps);
          return done(`${back}?topup=unready`);
        } catch (error) {
          const code = typeof error?.stripeCode === "string" ? error.stripeCode : "";
          logHosted(id, code ? `topup-checkout ${code}` : "topup-checkout");
          return done(`${back}?topup=failed`);
        }
      }
      return missed();
    }
    const flashed = readFlashLink(request);
    const credit = session.account.keyHash ? await creditOf(session.account, deps) : { remaining: 0, out: false };
    const calendar = await calendarState(session.account, deps);
    const founding = await foundingNumber(session.account.email, deps);
    const topupQuery = pageUrl(request).searchParams.get("topup") || "";
    const sessionId = pageUrl(request).searchParams.get("session_id") || "";
    const notice = ACCOUNT_NOTICES[pageUrl(request).searchParams.get("notice") || ""] || "";
    const savedCode = pageUrl(request).searchParams.get("saved") || "";
    const savedFlash = cookieValue(request.headers.get("cookie"), SAVED_COOKIE);
    const saved = savedAccountNotice(savedCode, session.account, calendar, savedFlash);
    let keptCard = "";
    if (!notice && !saved && session.account.autoTopupKeptCard === true) {
      keptCard = "Auto-add stays on the card already saved. This payment did not save a new card.";
      delete session.account.autoTopupKeptCard;
      await saveAccount(session.account, deps);
    } else if (!notice && !saved && session.account.autoTopupCardMissed === true) {
      keptCard = "Auto-add is still off. This payment did not save a card. Tick auto-add on the next pack to turn it on.";
      delete session.account.autoTopupCardMissed;
      await saveAccount(session.account, deps);
    }
    const owned = topupQuery === "ok" && TOPUP_SESSION_RE.test(sessionId) && openTopupSessions(session.account).includes(sessionId);
    const credited = owned && (await redis(deps, ["GET", topupSessionKey(sessionId)])) === "credited";
    const prepaid = topupsEnabled(deps.env) ? await readTopup(session.account, deps) : { checks: 0 };
    const topupNote = topupReturnNote(topupQuery, { checks: prepaid.checks, owned, credited }) || TOPUP_NOTES[topupQuery] || "";
    const topup = topupsEnabled(deps.env)
      ? {
          pack: topupPack(deps.env),
          checks: prepaid.checks,
          auto: autoTopupEnabled(deps.env) ? await autoTopupView(session.account, deps) : null,
        }
      : null;
    const status = notice || saved || keptCard || topupNote;
    const freeRemaining = await freeChecksRemaining(session.account, deps);
    const low = checksNotice({ topups: Boolean(topup), freeRemaining, prepaid: topup?.checks ?? 0 });
    const ciKeys = await listReviewKeys(session.account, deps);
    const newKey = readNewKey(request, session.account.id);
    return rememberPage(
      htmlPage(renderAccount(session.account, credit, { calendar, freshUrl: flashed, env: deps.env, founding, topup, field, status, low, freeRemaining, ciKeys, newKey }), { clearFlash: Boolean(flashed), clearSaved: savedFlash === "calendar-link" }),
      session.sub,
      deps,
    );
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    if (code) logHosted(id, code);
    else logHosted(id, `error ${describeError(error)}`);
    return fixedError(id, 500, code);
  }
}

function digestOrigin(env) {
  const set = typeof env?.GRILL_PRO_ORIGIN === "string" ? env.GRILL_PRO_ORIGIN.trim().replace(/\/$/, "") : "";
  if (/^https:\/\/[A-Za-z0-9.-]+$/.test(set)) return set;
  return SHARE_HOME.replace(/\/$/, "");
}

async function listAccountIds(deps) {
  const ids = [];
  const prefix = "grill:hosted:acct:";
  let cursor = "0";
  for (let i = 0; i < 1000; i += 1) {
    const result = await redis(deps, ["SCAN", cursor, "MATCH", `${prefix}*`, "COUNT", "100"]);
    const next = Array.isArray(result) ? String(result[0] ?? "0") : "0";
    const keys = Array.isArray(result?.[1]) ? result[1] : [];
    for (const key of keys) {
      const id = String(key).startsWith(prefix) ? String(key).slice(prefix.length) : "";
      if (id) ids.push(id);
    }
    cursor = next;
    if (cursor === "0") break;
  }
  return ids;
}

/** One click from the Monday note. No sign-in. A second click does not count again. */
async function impactUnsubscribe(token, deps) {
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const key = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  const opened = key ? openImpactToken(token, key, now) : null;
  if (!opened) return html(200, renderUnsubscribeBad());
  const account = await loadAccount(opened.id, deps);
  if (account && account.impactEmail !== false) {
    account.impactEmail = false;
    await saveAccount(account, deps);
    await countImpactMetric(deps, IMPACT_UNSUB_KEY, "unsubscribes");
  }
  return html(200, renderUnsubscribed());
}

/**
 * Read-time kind for one account and one Friday window. Does not tidy expired drafts.
 * Used by the weekly metrics split. Returns "waiting", "impact", or null.
 */
export async function impactDigestKindForAccount(accountId, week, deps) {
  const account = await loadAccount(accountId, deps);
  if (!account || !week) return null;
  const rows = await loadRecords(account, deps);
  const drafts = await loadPendings(account, deps, { tidy: false });
  return impactDigestKind(rows, week, drafts);
}

/**
 * The Friday batch. Opt-out: every signed-in account is included until they turn it off.
 * A week with no new grill, no newly due look-back and no waiting grill sends nothing. One send per address per week.
 */
export async function runImpactDigest(deps) {
  if (!hostedEnabled(deps.env)) return { sent: 0, skipped: 0, reason: "off" };
  const now = typeof deps.now === "number" ? deps.now : Date.now();
  const week = impactDigestWeek(now);
  if (!week) return { sent: 0, skipped: 0, reason: "not-scheduled" };
  const from = typeof deps.env.GRILL_PRO_EMAIL_FROM === "string" ? deps.env.GRILL_PRO_EMAIL_FROM.trim() : "";
  const apiKey = typeof deps.env.RESEND_API_KEY === "string" ? deps.env.RESEND_API_KEY.trim() : "";
  const recordKey = keyFromEnv(deps.env, "GRILL_RECORD_KEY");
  if (!from || !apiKey || !recordKey) return { sent: 0, skipped: 0, reason: "unconfigured" };
  const origin = digestOrigin(deps.env);
  const ids = await listAccountIds(deps);
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let held = 0;
  for (const id of ids) {
    const account = await loadAccount(id, deps);
    if (!impactEmailOn(account)) {
      skipped += 1;
      continue;
    }
    const email = String(account.email).trim().toLowerCase();
    const rows = await loadRecords(account, deps);
    const drafts = await loadPendings(account, deps);
    const token = sealImpactToken(account.id, recordKey, now + 60 * 24 * 60 * 60 * 1000);
    const unsubscribe = `${origin}/account?unsubscribe=${encodeURIComponent(token)}`;
    const packed = digestForAccount(rows, week, {
      outcome: (recordId, value) => outcomeConfirmUrl(origin, recordId, value),
      card: (recordId) => `${origin}/decisions#${encodeURIComponent(recordId)}`,
      decisions: `${origin}/decisions?from=email`,
      unsubscribe,
      settings: `${origin}/account`,
    }, drafts);
    if (!packed) {
      skipped += 1;
      continue;
    }
    // The fixed holdout would have got a note this week. Logged, not sent. Settings still work for them.
    if ((typeof deps.impactArm === "function" ? deps.impactArm : impactArm)(account.id) === "holdout") {
      await addToExpSet(deps, week.key, "holdout", account.id);
      held += 1;
      continue;
    }
    const marker = impactSentKey(email, week.key);
    const claimed = await redis(deps, ["SET", marker, "1", "NX", "EX", String(14 * 24 * 60 * 60)]);
    if (claimed !== "OK") {
      skipped += 1;
      continue;
    }
    try {
      await sendResendEmail(deps.env, deps.fetch, {
        to: email,
        subject: packed.subject,
        text: packed.text,
        headers: {
          "List-Unsubscribe": `<${unsubscribe}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      });
      sent += 1;
      await addToExpSet(deps, week.key, "send", account.id);
    } catch {
      await redis(deps, ["DEL", marker]).catch(() => {});
      failed += 1;
      console.error("[grill-impact] resend failed");
    }
  }
  console.log(`[grill-impact] sent ${sent} held ${held} skipped ${skipped}`);
  if (failed) throw new Error("resend");
  return { sent, held, skipped, week: week.key };
}

function calendarResponse(body) {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="grill-look-backs.ics"',
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * The private calendar feed. No sign-in: the secret in the path is the key, because calendar
 * apps cannot send a header. Unknown, malformed or switched-off links all get the same 404.
 * The token is never logged.
 */
export async function handleCalendar(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed();
  try {
    const url = pageUrl(request);
    const fromPath = url.pathname.match(/^\/decisions\/calendar\/([^/]+)$/)?.[1] || "";
    const token = String(url.searchParams.get("t") || fromPath).replace(/\.ics$/i, "");
    if (!calendarTokenShape(token)) return notFound();
    const raw = await redis(deps, ["GET", calendarFeedKey(calendarTokenHash(token))]);
    let feed = null;
    try {
      feed = typeof raw === "string" ? JSON.parse(raw) : null;
    } catch {
      feed = null;
    }
    if (!feed?.id) return notFound();
    const account = await loadAccount(feed.id, deps);
    if (!account) return notFound();
    const rows = await loadRecords(account, deps);
    const now = typeof deps.now === "number" ? deps.now : Date.now();
    return calendarResponse(calendarFeed({ rows, origin: publicOrigin(request), titles: feed.titles === true, now }));
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    logHosted(id, code || "calendar");
    return fixedError(id, 500, code);
  }
}

/**
 * A public verdict page. No sign-in: the token in the path is the key. The body is the snapshot
 * taken when the owner opted in, not the live record. Unknown, malformed or revoked tokens are the same 404.
 * The token is not logged.
 */
export async function handleShare(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id };
  if (!hostedEnabled(deps.env)) return notFound();
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("That request isn't supported.", {
      status: 405,
      headers: { Allow: "GET, HEAD", "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  try {
    const url = pageUrl(request);
    const fromPath = url.pathname.match(/^\/share\/([^/]+)$/)?.[1] || "";
    const token = String(url.searchParams.get("t") || fromPath);
    if (!shareTokenShape(token)) return notFound();
    const snapshot = parseShare(await redis(deps, ["GET", shareKey(token)]));
    if (!snapshot) return notFound();
    return html(200, renderPublicShare(snapshot));
  } catch (error) {
    const code = error instanceof Coded ? error.code : "";
    logHosted(id, code || "share");
    return fixedError(id, 500, code);
  }
}

/** Test hook: the list page with no session or store. */
export function renderDecisionsForTest(account, rows, extra = {}) {
  const waitingDrafts = Array.isArray(extra.waitingDrafts) ? extra.waitingDrafts : [];
  return renderDecisions(account, rows, null, { waiting: extra.waiting || waitingDrafts.length || 0 }, { ...extra, waitingDrafts });
}

/** Test hook: one record page with no session or store. */
export function renderDecisionForTest(row, extra = {}) {
  const linked = linkChains([row, ...(extra.others || [])]);
  const found = linked.find((item) => item.id === row.id) || row;
  const byId = new Map(linked.map((item) => [item.id, item]));
  return renderDecision(found, byId, extra);
}
