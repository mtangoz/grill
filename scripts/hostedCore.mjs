/**
 * Pure helpers for hosted Grill. No network and no logging.
 * The installed local tool does not import this file.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { foundingEntitled } from "../api/_founding.mjs";
import { addDays, briefTitle, confidenceValue, isoDate, lookBackPrompt, parseDecided, parseOutcomes, parseRecords, plainVerdict, REVIEW_DAYS, reviewDateFor, shortDecision } from "./reflection.mjs";
import { CHALLENGE_KINDS, OWN_PLAN_RULE, SCOPE_GUARD, SESSION_TALLY_RULE, SOLID_LOOP_RULE, VERDICTS, clientCompanyHint } from "./judgeCore.mjs";
import { INDEPENDENCE_NOT_VERIFIED, INDEPENDENCE_RELAY, buildGrillTools, groundedAuthor } from "../server/index.mjs";
import { FEEDBACK_KEEP_DAYS, FEEDBACK_POINTER } from "./feedbackCore.mjs";
import { QUICK_PICKS, internalEmails } from "./outsideLoopCore.mjs";
import {
  RELEASE_CHECKS_SCRIPT,
  RESERVE_CHECKS_SCRIPT,
  RESERVE_RUNNING_SCRIPT,
  TOUCH_REVIEW_KEY_SCRIPT,
} from "./accountKeyCore.mjs";

export { SCOPE_GUARD };

/** First use only. One line. The privacy page holds the rest. Same words as the local server. */
export const ONCE_DISCLOSURE =
  "This goes to an outside judge from a different company, and the router does not keep it. https://grillyour.ai/data-flow/";

/**
 * The same line on a run that ruled nobody out, because Grill could not tell who wrote the
 * write-up. It is the sentence above without the company claim, built from it so the two
 * cannot drift apart. Same words as the local server.
 */
export const ONCE_DISCLOSURE_UNVERIFIED = ONCE_DISCLOSURE.replace(" from a different company", "");

export { INDEPENDENCE_NOT_VERIFIED };

export const HOSTED_PROTOCOLS = Object.freeze(["2025-11-25", "2025-06-18", "2025-03-26"]);
export const CLAUDE_WEB_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
export const CLAUDE_CODE_CLIENT_ID = "https://claude.ai/oauth/claude-code-client-metadata";
export const TYPICAL_GRILL_USD = 0.03;
export const MAX_SUBJECT_CHARS = 200_000;
/** A /judge link carries the decision in the query string. Longer than this is refused and not sent. */
export const JUDGE_PACKET_MAX = 4000;
export const MAX_QUESTION_CHARS = 600;
export const MAX_PASTE_CHARS = 100_000;
export const JOB_TTL_SECONDS = 15 * 60;
/**
 * The hosted judge has to finish inside the function that runs it (vercel.json maxDuration
 * for api/hosted.js). Past that, Vercel kills the function, nothing is stored, and the job
 * reads as expired. Leave 30 seconds to write the result; a test pins this to vercel.json.
 */
export const HOSTED_JUDGE_DEADLINE_MS = 270_000;
/** One judge attempt, so a hung first attempt still leaves room for one retry inside the deadline. */
export const HOSTED_JUDGE_ATTEMPT_MS = 180_000;
export const DAILY_GRILL_LIMIT = 30;
/** Completed checks per UTC day when GRILL_PRO_DAILY_LIMIT is unset or not a whole number. */
export const DEFAULT_PRO_DAILY_LIMIT = 100;
/** Completed checks in a UTC month for an account with an active row in the Pro store. The number is not a setting. */
export const MONTHLY_CHECK_ALLOWANCE = 200;
export const RUNNING_JOB_LIMIT = 3;
export const CREDIT_CACHE_MS = 60_000;
/**
 * The person's router key has no allowance left this month, or the judge answered 402.
 * The name is older than the wording: no tool text says "credit", and
 * scripts/platformPolicy.test.mjs holds that line.
 */
export const OUT_OF_CREDIT =
  "You've hit this month's limit on the key for your account, so this one didn't run. It resets next month on the 1st at 00:00 UTC. Nothing was charged to you. Wait until then.";
/** One email, two sign-ins, and the second one cannot share the first one's account. */
export const EMAIL_CLAIMED_TEXT =
  "This email is already set up with Grill on another sign-in. Sign in with that one instead, or write to support@grillyour.ai if you've lost it.";
/** The invite-only reply. `origin` makes the redeem link absolute for the host they are on. */
export function inviteOnlyText(origin = "") {
  const base = String(origin || "").replace(/\/$/, "");
  const redeem = base ? `${base}/redeem` : "/redeem";
  return `Grill in chat is invite-only for now, and this email isn't on the list yet. If you were invited, disconnect Grill, connect again, and sign in with the email your invite went to. If you have an invite code, enter it at ${redeem}. To ask for an invite, write to support@grillyour.ai.`;
}

export const INVITE_ONLY = inviteOnlyText();
/** The page that says what goes where and what is kept. The records note points at it. */
export const DATA_FLOW_URL = "https://grillyour.ai/data-flow/";

/** The one question. /judge shows this line above its Yes and No buttons. It does not change. */
export const RECORDS_QUESTION = "Keep a record of your decisions on your Grill account? Yes / No";

/**
 * What the person reads under the question, before anything is sent: where the decision goes
 * whichever way they answer, and what a yes adds. It asks nothing, so the first reply still
 * holds one question. It makes no claim about which company the judge is from, because this
 * is shown before Grill has looked at who is asking.
 */
export const RECORDS_NOTE = `Either way, your decision goes through Grill's server to an outside AI judge that OpenRouter picks, and to a quality check by TypeSafe. If you say yes, Grill keeps an encrypted record that its operators could open, and, while the Friday email test runs, may email you on a Friday about choices you saved, look-backs that are due, and grills waiting for your call, unless you turn that off. What is kept and for how long: ${DATA_FLOW_URL}`;

export const CONSENT_TEXT = [
  RECORDS_QUESTION,
  "",
  RECORDS_NOTE,
  "",
  "Ask that once, and show the paragraph under the question with it. Then call grill again with keep_records true or false. Do not send the decision until they answer.",
].join("\n");

/**
 * What the person is told after a reaction when the grill itself was not sent. It names what
 * buildFeedbackRecord stores that came from them or from the grill, and for how long.
 */
export const FEEDBACK_KEPT_TEXT = `Noted. Grill keeps the rating, your one-line reason, the verdict label and the judge model for ${FEEDBACK_KEEP_DAYS} days. Not the decision.`;

/** The reply to grill_feedback. `record` is what was stored: it holds the grill only when they said yes to sending it. */
export function hostedFeedbackReply(share, record) {
  if (share && (record?.subject || record?.layer1)) return "Noted. This grill was sent so Grill can learn from it.";
  if (share) return "Noted. The rating was stored. That grill's text was no longer available to send.";
  return FEEDBACK_KEPT_TEXT;
}

/** When three grills are still running after the wait. The assistant retries. The person is not asked for a job id. */
export const CAP_RETRY_TEXT =
  "Three grills are already running on this account, so this one didn't start. There is no clock reset: it clears as soon as one of them finishes. Wait and retry. Wait about 2 minutes, then call grill again yourself. Do not ask the person for a job id.";

const AUTHOR_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function hostedEnabled(env = {}) {
  return env.GRILL_HOSTED === "on";
}

export function negotiateProtocol(asked) {
  return HOSTED_PROTOCOLS.includes(asked) ? asked : HOSTED_PROTOCOLS[0];
}

export function publicOrigin(request) {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host");
  const host = (forwardedHost ? forwardedHost.split(",")[0].trim() : url.host) || url.host;
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const proto = (forwardedProto ? forwardedProto.split(",")[0].trim() : url.protocol.replace(":", "")) || "https";
  return `${proto}://${host}`;
}

export function mcpResource(origin) {
  return `${String(origin).replace(/\/$/, "")}/mcp`;
}

export function wwwAuthenticate(origin) {
  const base = String(origin).replace(/\/$/, "");
  return `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`;
}

export function protectedResourceMetadata(origin, issuer) {
  return {
    resource: mcpResource(origin),
    authorization_servers: [String(issuer || "").trim()],
    scopes_supported: ["openid", "profile", "email", "offline_access"],
    bearer_methods_supported: ["header"],
  };
}

export function queryHasToken(url) {
  const params = new URL(url).searchParams;
  return params.has("token") || params.has("access_token");
}

/**
 * Account Portal sign-in URL. The Frontend API host (CLERK_ISSUER) does not serve /sign-in.
 * Development `name.clerk.accounts.dev` becomes `name.accounts.dev`. Staging
 * `name.clerk.accountsstage.dev` becomes `name.accountsstage.dev`. Production
 * `clerk.example.com` becomes `accounts.example.com`. An absolute CLERK_SIGN_IN_URL wins.
 * Returns "" when the host cannot be derived and no override is set.
 */
export function signInUrl(env, redirectUrl) {
  const chosen = absoluteHttpUrl(env?.CLERK_SIGN_IN_URL) || derivedSignIn(env?.CLERK_ISSUER);
  if (!chosen) return "";
  const url = new URL(chosen);
  if (redirectUrl) url.searchParams.set("redirect_url", String(redirectUrl));
  return url.toString();
}

function absoluteHttpUrl(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

function derivedSignIn(issuer) {
  let host = "";
  try {
    host = new URL(String(issuer || "").trim()).hostname.toLowerCase();
  } catch {
    return "";
  }
  if (!host) return "";
  // Same host rewrite Clerk uses for the Account Portal (buildAccountsBaseUrl).
  const mapped = host.replace(/clerk\.accountsstage\./, "accountsstage.").replace(/clerk\.accounts\.|clerk\./, "accounts.");
  if (mapped === host) return "";
  return `https://${mapped}/sign-in`;
}

function hostOf(raw) {
  try {
    return new URL(String(raw)).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isLoopbackRedirect(raw) {
  try {
    const url = new URL(String(raw));
    const host = url.hostname.toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]") return false;
    return url.pathname === "/callback" || url.pathname.endsWith("/callback");
  } catch {
    return false;
  }
}

function rememberedHint(remembered) {
  const company = String(remembered?.company || "").trim().toLowerCase();
  const sourceApp = String(remembered?.sourceApp || "").trim().toLowerCase();
  if (!AUTHOR_RE.test(company) || !AUTHOR_RE.test(sourceApp)) return null;
  return { company, sourceApp };
}

/**
 * Map an OAuth client to the company to exclude and the source_app to store.
 * The OAuth client wins. Otherwise the same name list as the local server:
 * clientInfo from initialize, then a User-Agent that says Cursor, then a hint
 * remembered from this client's own handshake, then the rest of the User-Agent
 * list. An unknown client still excludes nothing.
 */
export function sourceAppFromClient({ redirectUri = "", clientId = "", clientInfo = null, userAgent = "", remembered = null } = {}) {
  const redirect = String(redirectUri || "").trim();
  const client = String(clientId || "").trim();
  const redirectHost = hostOf(redirect);
  const clientHost = hostOf(client);

  if (redirect === CLAUDE_WEB_REDIRECT || redirect.startsWith(`${CLAUDE_WEB_REDIRECT}?`)) {
    return { company: "anthropic", sourceApp: "claude" };
  }
  if (client === CLAUDE_CODE_CLIENT_ID || (isLoopbackRedirect(redirect) && /claude-code/i.test(client))) {
    return { company: "anthropic", sourceApp: "claude-code" };
  }
  if (redirectHost === "claude.ai" || (clientHost === "claude.ai" && !/claude-code/i.test(client))) {
    return { company: "anthropic", sourceApp: "claude" };
  }
  if (["chatgpt.com", "chat.openai.com"].includes(redirectHost) || ["chatgpt.com", "chat.openai.com"].includes(clientHost)) {
    return { company: "openai", sourceApp: "chatgpt" };
  }
  if (
    redirectHost === "grok.com" ||
    redirectHost.endsWith(".grok.com") ||
    redirectHost === "grok.x.ai" ||
    clientHost === "grok.com" ||
    clientHost === "grok.x.ai"
  ) {
    return { company: "x-ai", sourceApp: "grok" };
  }
  if (
    redirectHost === "gemini.google.com" ||
    redirectHost === "aistudio.google.com" ||
    clientHost === "gemini.google.com" ||
    clientHost === "aistudio.google.com"
  ) {
    return { company: "google", sourceApp: "gemini" };
  }
  // OpenRouter serves Meta's models under meta-llama/, so that prefix is the family to leave out.
  if (redirectHost === "agent.meta.ai" || clientHost === "agent.meta.ai") {
    return { company: "meta-llama", sourceApp: "muse" };
  }

  // Cursor is not one model company, so the judge still excludes nobody.
  // The name is stored on new records. Older ones stay unknown.
  const named = String(clientInfo?.name || clientInfo?.title || "");
  if (/\bcursor\b/i.test(named)) return { company: "", sourceApp: "cursor" };
  if (/\b(?:muse|meta)\b/i.test(named)) return { company: "meta-llama", sourceApp: "muse" };
  const fromName = clientCompanyHint({ clientInfo });
  if (fromName) return fromName;
  // Read before the remembered hint, so a company kept from a handshake is never used for Cursor.
  if (/\bcursor\b/i.test(String(userAgent || ""))) return { company: "", sourceApp: "cursor" };
  const kept = rememberedHint(remembered);
  if (kept) return kept;
  const fromAgent = clientCompanyHint({ userAgent });
  if (fromAgent) return fromAgent;
  return { company: "", sourceApp: "unknown" };
}

/**
 * Which company the judge must not come from.
 *
 * A company named on the call wins when it is one the router uses, after common names are
 * mapped to the router's prefix (`xai` to `x-ai`, `claude` to `anthropic`). That holds even
 * when it differs from the recognised client's company. Whether it should is an open owner
 * decision.
 *
 * `none`, or any name the router does not use, is not a company. It never replaces the
 * recognised client's company, so the assistant cannot switch the exclusion off.
 *
 * With no company from either, the author is `none`: nobody is excluded, and the verdict
 * says independence was not verified.
 */
export function authorForJudge({ explicit = "", company = "" } = {}) {
  const given = String(explicit || "").trim().toLowerCase();
  if (given && !AUTHOR_RE.test(given)) return { error: "author must be a lowercase model-family name, like openai." };
  const named = groundedAuthor(given);
  if (named) return { author: named };
  const client = groundedAuthor(company);
  if (client) return { author: client };
  return { author: "none" };
}

/** Companies a served model slug can be named as, in plain words. One word each, so the note stays short. */
const JUDGE_COMPANY_NAMES = Object.freeze({
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "x-ai": "xAI",
  xai: "xAI",
  deepseek: "DeepSeek",
  "meta-llama": "Meta",
  meta: "Meta",
  mistralai: "Mistral",
  mistral: "Mistral",
});

/**
 * The company behind the model that answered, as a person would say it.
 * Empty when the slug does not name one of those companies, so a reply never invents one.
 */
export function judgeCompanyName(servedModel) {
  const slug = String(servedModel || "").trim().toLowerCase();
  if (!slug || slug.startsWith("openrouter/")) return "";
  if (/(^|[/.])claude[-.\d]/.test(slug)) return "Anthropic";
  return JUDGE_COMPANY_NAMES[slug.split("/")[0]] || "";
}

/** The plain name for a company id from sourceAppFromClient, or "" when Grill has no name for it. */
export function companyLabel(company) {
  const id = String(company || "").trim().toLowerCase();
  return Object.hasOwn(JUDGE_COMPANY_NAMES, id) ? JUDGE_COMPANY_NAMES[id] : "";
}

/**
 * One line on every hosted verdict that excluded nobody. `author` is what authorForJudge
 * returned: `none` means neither the client nor the call named a company the router uses.
 *
 * An unknown client is told which company judged, when Grill has a name for it, so the person
 * can see whether it matches their own assistant. Cursor runs several companies' models, and
 * some served models come from a company Grill has no name for: those get the plain line.
 * Anything but a named company counts as `none`, so a caller that forgets `author` still
 * gets the line.
 */
export function independenceLine({ author = "none", sourceApp = "", servedModel = "" } = {}) {
  if (groundedAuthor(author)) return "";
  const company = String(sourceApp || "") === "unknown" ? judgeCompanyName(servedModel) : "";
  if (company) {
    return `${INDEPENDENCE_NOT_VERIFIED} Grill couldn't tell which AI you're using. This judge is from ${company}. If yours is too, name it next time.`;
  }
  return `${INDEPENDENCE_NOT_VERIFIED} Grill couldn't tell which company's model wrote this, so no company was ruled out.`;
}

/** The first-use line for this run: without the company claim when nobody was excluded. */
export function onceDisclosureFor(author) {
  return groundedAuthor(author) ? ONCE_DISCLOSURE : ONCE_DISCLOSURE_UNVERIFIED;
}

/** On /judge, above the button, when the link named no assistant whose company Grill knows. */
export const JUDGE_PAGE_UNVERIFIED_LINE = `${INDEPENDENCE_NOT_VERIFIED} Grill can't tell which company's model wrote this, so no company is ruled out.`;

export function starterCreditUsd(env = {}) {
  const n = Number(env.GRILL_STARTER_CREDIT_USD);
  if (Number.isFinite(n) && n > 0 && n <= 50) return Math.round(n * 100) / 100;
  return 1;
}

/** Open sign-up is off unless GRILL_OPEN_SIGNUP is exactly "on". Turn it on only once the spending caps are set. */
export function openSignup(env = {}) {
  return env.GRILL_OPEN_SIGNUP === "on";
}

/**
 * Who may grill. With open sign-up on, any verified email. Otherwise only the
 * emails on GRILL_HOSTED_ALLOWLIST; an empty or unset list lets nobody in, so a
 * missing setting can never open the door by accident.
 */
export function allowlistAllows(email, env = {}) {
  const who = String(email || "").trim().toLowerCase();
  if (!who) return false;
  if (openSignup(env)) return true;
  const raw = typeof env.GRILL_HOSTED_ALLOWLIST === "string" ? env.GRILL_HOSTED_ALLOWLIST.trim() : "";
  if (!raw) return false;
  const list = raw.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  return list.includes(who);
}

const INVITE_CODE_MAX_LEN = 80;
const INVITE_MAX_USES = 1_000_000;

/** A shareable code: trimmed, lowercased, at most 80 characters, no control characters. */
export function normalizeInviteCode(raw) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text || text.length > INVITE_CODE_MAX_LEN) return "";
  if (/[\u0000-\u001f\u007f]/.test(text)) return "";
  return text;
}

/**
 * GRILL_INVITE_CODES: comma-separated codes. A trailing `:N` (a whole number, 0 to
 * 1,000,000) is that code's max uses. No count means no limit. A colon that is not
 * a use count skips that entry, so a typo cannot become an unlimited code. The first
 * copy of a code wins. Unset, blank, or nothing valid means the feature is off.
 * This does not change the $5 or $20 caps.
 */
export function parseInviteCodes(env = {}) {
  const raw = typeof env.GRILL_INVITE_CODES === "string" ? env.GRILL_INVITE_CODES : "";
  if (!raw.trim()) return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(",")) {
    const piece = part.trim();
    if (!piece) continue;
    const counted = piece.match(/^(.*):(\d+)$/);
    let code = "";
    let max = null;
    if (counted) {
      code = normalizeInviteCode(counted[1]);
      max = Number(counted[2]);
      if (!code || !Number.isInteger(max) || max > INVITE_MAX_USES) continue;
    } else if (piece.includes(":")) {
      continue;
    } else {
      code = normalizeInviteCode(piece);
      if (!code) continue;
    }
    if (seen.has(code)) continue;
    seen.add(code);
    out.push({ code, max });
  }
  return out;
}

export function inviteCodesEnabled(env = {}) {
  return parseInviteCodes(env).length > 0;
}

/** How many stored codes exist. Redeem stays off when this is 0 and GRILL_INVITE_CODES is empty. */
export const STORED_INVITE_COUNT_KEY = "grill:hosted:invite:stored:count";

/** A lead label an operator makes up. Not an email. One stored code per label. */
export function normalizeLead(raw) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(text)) return "";
  return text;
}

export function storedInviteHashKey(hash) {
  if (!/^[a-f0-9]{64}$/.test(String(hash || ""))) return "";
  return `grill:hosted:invite:stored:${hash}`;
}

/** The store key for a code. The value is the max uses. The code itself is not the key. */
export function storedInviteKey(code) {
  return storedInviteHashKey(inviteCodeHash(code));
}

export function storedInviteLeadKey(lead) {
  const normalized = normalizeLead(lead);
  if (!normalized) return "";
  return `grill:hosted:invite:lead:${createHash("sha256").update(normalized).digest("hex")}`;
}

/**
 * Save one code in the existing store. `max` defaults to 1, so a lead's code is single-use.
 * A lead label can have only one code. The plaintext code is not written.
 * `command` is a Redis command function. This does not change open sign-up or the allowlist.
 */
export async function saveStoredInviteCode(command, code, { max = 1, lead = "" } = {}) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return { ok: false, reason: "bad" };
  if (!Number.isInteger(max) || max < 1 || max > INVITE_MAX_USES) return { ok: false, reason: "bad" };
  const leadKey = lead ? storedInviteLeadKey(lead) : "";
  if (lead && !leadKey) return { ok: false, reason: "lead" };
  if (leadKey && (await command(["GET", leadKey]))) return { ok: false, reason: "lead" };
  const key = storedInviteKey(normalized);
  if (!key) return { ok: false, reason: "bad" };
  const claimed = await command(["SET", key, String(max), "NX"]);
  if (!claimed) return { ok: false, reason: "exists" };
  try {
    if (leadKey) {
      const linked = await command(["SET", leadKey, inviteCodeHash(normalized), "NX"]);
      if (!linked) {
        await command(["DEL", key]);
        return { ok: false, reason: "lead" };
      }
    }
    await command(["INCR", STORED_INVITE_COUNT_KEY]);
  } catch (error) {
    await command(["DEL", key]);
    if (leadKey) await command(["DEL", leadKey]);
    throw error;
  }
  return { ok: true, max };
}

/** Max uses for a stored code, or null when this code is not in the store. */
export async function readStoredInviteMax(command, code) {
  const key = storedInviteKey(code);
  if (!key) return null;
  const raw = await command(["GET", key]);
  if (raw == null) return null;
  const max = Number(raw);
  if (!Number.isInteger(max) || max < 0 || max > INVITE_MAX_USES) return null;
  return max;
}

/** True when a redeemed hash still belongs to a stored code. */
export async function storedInviteListed(command, codeHash) {
  const key = storedInviteHashKey(codeHash);
  if (!key) return false;
  return (await command(["GET", key])) != null;
}

export async function storedInvitesEnabled(command) {
  return (Number(await command(["GET", STORED_INVITE_COUNT_KEY])) || 0) > 0;
}

export function inviteCodeHash(code) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return "";
  return createHash("sha256").update(normalized).digest("hex");
}

// ── Spending caps ────────────────────────────────────────────────────────────
// Two hard caps on what Grill pays for starter credit, counted in Upstash in
// micro-dollars (whole numbers, so INCRBY stays atomic and exact):
//   - one for the whole service per calendar month (UTC), GRILL_MONTHLY_CAP_USD, default $20;
//   - one per person per calendar month, GRILL_USER_MONTHLY_CAP_USD, default $5: a safety cap on
//     what Grill pays for free use. The allowance a person sees is GRILL_FREE_CHECKS (default 100),
//     counted in the same units as a prepaid pack, and it resets on the 1st. Each person's router
//     key is minted at the safety cap with a monthly reset.
// A person is keyed by the human email the starter credit belongs to, so an agent
// signed in for someone shares that person's cap. Each person's router key is
// still capped by the router itself; these counters are the second lock.

export const DEFAULT_MONTHLY_CAP_USD = 20;
/** Safety cap on dollars Grill pays for one person's free use in a month. Not shown. */
export const TESTER_MONTHLY_USD = 5;
export const DEFAULT_USER_MONTHLY_CAP_USD = TESTER_MONTHLY_USD;
/** Free checks each UTC month. Same units as a prepaid pack. GRILL_FREE_CHECKS overrides it. */
export const DEFAULT_FREE_CHECKS = 100;
/** Free checks each UTC month for an address on GRILL_INTERNAL_EMAILS. */
export const DEFAULT_INTERNAL_FREE_CHECKS = 2000;
/** Lifetime free checks for an account created on or after GRILL_LIFETIME_FREE_CUTOFF. */
export const DEFAULT_LIFETIME_FREE_CHECKS = 5;
/**
 * Extra reference checks of dollar room on a lifetime router key, so one long grill
 * can finish. Same headroom a prepaid balance leaves on the key.
 */
export const LIFETIME_KEY_HEADROOM_CHECKS = 3;
/** Per-person dollar safety cap, in dollars, for an address on that same list. Not shown. */
export const DEFAULT_INTERNAL_PERSON_CAP_USD = 50;
export const CAP_COUNTER_TTL_SECONDS = 40 * 24 * 60 * 60;

// Each says what happened and when it starts again. With top-ups off, neither offers a way
// to get more: a directory reads that as a sale. With GRILL_TOPUPS=on, the person's own
// monthly stop names the account page and still names no price, plan, or subscription.
export const SERVICE_CAP_TEXT =
  "Grill has hit this month's limit for everyone, so this one didn't run. Nothing to do. Grill is paused for everyone until next month on the 1st at 00:00 UTC. Nothing was charged to you.";
export const USER_CAP_TEXT =
  "You've hit this month's limit on your account, so this one didn't run. It resets next month on the 1st at 00:00 UTC. Nothing was charged to you. Wait until then.";

/** Prepaid check packs on the account page. Off unless this is exactly `on`. */
export function topupsEnabled(env = {}) {
  return String(env.GRILL_TOPUPS ?? "").trim() === "on";
}

/** Off-session pack charges. Off unless this is exactly `on`. The account checkbox defaults to off. */
export function autoTopupEnabled(env = {}) {
  return String(env.GRILL_AUTO_TOPUP ?? "").trim() === "on";
}

/** What pricing and the account page say about a later pack charge. Depends on the flag above. */
export function autoChargeNote(env = {}) {
  if (!autoTopupEnabled(env)) return "Nothing is charged automatically.";
  return "If automatic add is on, another pack is charged to your saved card when you run out, up to your monthly ceiling. You can turn it off on your account page.";
}

export const AUTO_TOPUP_CEILINGS_CENTS = Object.freeze([1000, 2000, 5000]);
export const DEFAULT_AUTO_TOPUP_CEILING_CENTS = 2000;

export function autoTopupCeilingCents(account) {
  const n = Number(account?.autoTopupCeilingCents);
  return AUTO_TOPUP_CEILINGS_CENTS.includes(n) ? n : DEFAULT_AUTO_TOPUP_CEILING_CENTS;
}

export function autoTopupSpentKey(accountId, month) {
  return `grill:autotopup:spent:${accountId}:${month}`;
}

export function autoTopupLockKey(accountId) {
  return `grill:autotopup:lock:${accountId}`;
}

export function autoTopupAttemptKey(accountId, month) {
  return `grill:autotopup:attempt:${accountId}:${month}`;
}

export function topupPaymentKey(paymentIntentId) {
  return `grill:topup:pi:${paymentIntentId}`;
}

/** The in-chat stop when an automatic add was attempted and the card did not pay. No price. */
export function autoTopupFailedText(origin = "", env = {}, account = null) {
  const base = accountPageUrl(origin);
  const lead = `You've run out of checks, so this one didn't run. The automatic top-up didn't go through. Add checks at ${base}.`;
  if (usesLifetimeFreeChecks(env, account)) return lead;
  return `${lead} Free checks start again on the 1st.`;
}

export const DEFAULT_TOPUP_CHECKS = 100;
export const DEFAULT_TOPUP_PRICE_CENTS = 500;

function wholeIn(value, min, max) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** Checks in one pack. GRILL_TOPUP_CHECKS overrides the default. A bad value keeps it. */
export function topupChecks(env = {}) {
  return wholeIn(env.GRILL_TOPUP_CHECKS, 1, 10_000) ?? DEFAULT_TOPUP_CHECKS;
}

/** Free checks each UTC month. GRILL_FREE_CHECKS overrides the default. A bad value keeps it. */
export function freeMonthlyChecks(env = {}) {
  return wholeIn(env.GRILL_FREE_CHECKS, 0, 100_000) ?? DEFAULT_FREE_CHECKS;
}

/** Lifetime free checks. GRILL_LIFETIME_FREE_CHECKS overrides the default. A bad value keeps 5. */
export function lifetimeFreeChecks(env = {}) {
  return wholeIn(env.GRILL_LIFETIME_FREE_CHECKS, 0, 100_000) ?? DEFAULT_LIFETIME_FREE_CHECKS;
}

/**
 * Milliseconds of GRILL_LIFETIME_FREE_CUTOFF, or null when the switch is off.
 * Unset, empty, or not a parseable time leaves every account on the monthly allowance.
 */
export function lifetimeCutoffMs(env = {}) {
  const raw = typeof env?.GRILL_LIFETIME_FREE_CUTOFF === "string" ? env.GRILL_LIFETIME_FREE_CUTOFF.trim() : "";
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/** The person the per-person cap and the free-check counter are keyed to. */
export function capPerson(account) {
  return account.human || account.email || account.id;
}

/**
 * Account ids on GRILL_INTERNAL_EMAILS. Emails stay with internalEmails, so the
 * outside counters and this allowance read the same addresses. "on" and "none"
 * are not ids. The cap is keyed by id only when the account has no email.
 */
function listedAccountIds(env = {}) {
  const raw = typeof env?.GRILL_INTERNAL_EMAILS === "string" ? env.GRILL_INTERNAL_EMAILS : "";
  const ids = new Set();
  for (const part of raw.split(/[,\n]/)) {
    const token = part.trim().toLowerCase();
    if (!token || token.includes("@") || token === "on" || token === "none") continue;
    ids.add(token);
  }
  return ids;
}

/**
 * Set a once-mark and add one to a counter, atomically: the counter goes up only when the mark was
 * not already set. One script, so a call that never ran can be retried, and one whose reply was
 * lost after it ran cannot count twice. The increment runs before the mark is set: a script does
 * not roll back a write made before an error, so a failed increment leaves no mark and a later
 * call can still count. KEYS[1] is the mark, KEYS[2] the counter, KEYS[3] the account the mark
 * belongs to. With no account (deleted, or deleted while this call was in flight) nothing is
 * written: account deletion removes the account before its marks, so a mark can never be left
 * behind with no TTL after the account is gone. Returns the new count, or 0 when the mark was
 * already set or the account is gone.
 */
export const COUNT_ONCE_SCRIPT =
  "if redis.call('EXISTS', KEYS[3]) == 0 then return 0 end if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end local n = redis.call('INCR', KEYS[2]) redis.call('SET', KEYS[1], '1') return n";

/**
 * Whether this account gets the higher allowance. The list is GRILL_INTERNAL_EMAILS,
 * read by the same function the outside counters use. A match is the cap person's
 * email or the account's own email, compared in lower case. An account id matches
 * when that id is what the cap is keyed by.
 */
export function isInternalAccount(account, env = {}) {
  if (!account || typeof account !== "object") return false;
  const list = internalEmails(env);
  const person = String(capPerson(account) || "").trim().toLowerCase();
  const own = String(account.email || "").trim().toLowerCase();
  if (list) {
    if (person.includes("@") && list.has(person)) return true;
    if (own.includes("@") && list.has(own)) return true;
  }
  const ids = listedAccountIds(env);
  if (!ids.size) return false;
  const id = String(account.id || "").trim().toLowerCase();
  if (id && ids.has(id)) return true;
  if (person && !person.includes("@") && ids.has(person)) return true;
  return false;
}

/** Free checks for one account. GRILL_INTERNAL_FREE_CHECKS overrides the higher default. */
export function internalFreeChecks(env = {}) {
  return wholeIn(env.GRILL_INTERNAL_FREE_CHECKS, 0, 100_000) ?? DEFAULT_INTERNAL_FREE_CHECKS;
}

/**
 * The createdAt that decides the allowance. An agent shares the key holder's time
 * (`allowanceCreatedAt`). Missing, blank, or unparseable means grandfathered.
 */
function governingCreatedMs(account) {
  if (!account || typeof account !== "object") return null;
  const raw = account.capFrom ? account.allowanceCreatedAt : account.createdAt;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/** A shared key whose holder time is missing, blank, or not a time. */
function holderTimeUnknown(account) {
  if (!account?.capFrom) return false;
  const raw = account.allowanceCreatedAt;
  if (typeof raw !== "string" || !raw.trim()) return true;
  return !Number.isFinite(Date.parse(raw));
}

/**
 * True when this account gets a lifetime free allowance.
 * Internal addresses stay on the monthly internal allowance.
 * A founding number stays on the monthly allowance.
 * No cutoff, a bad cutoff, a missing createdAt, or a time before the cutoff: false.
 * A shared key with no usable holder time keeps the reset mode it already has.
 */
export function usesLifetimeFreeChecks(env = {}, account = null) {
  if (isInternalAccount(account, env)) return false;
  const cutoff = lifetimeCutoffMs(env);
  if (cutoff == null) return false;
  if (foundingEntitled(Number(account?.foundingNumber))) return false;
  // An agent shares someone else's key. A blank or broken holder time must not
  // flip a lifetime key (no monthly reset) back to monthly, or the other way.
  if (holderTimeUnknown(account)) return account.keyReset === "lifetime";
  const created = governingCreatedMs(account);
  if (created == null) return false;
  return created >= cutoff;
}

export function freeChecksFor(env = {}, account = null) {
  if (isInternalAccount(account, env)) return internalFreeChecks(env);
  if (usesLifetimeFreeChecks(env, account)) return lifetimeFreeChecks(env);
  return freeMonthlyChecks(env);
}

/** Dollar safety cap for one account. The service-wide cap is separate and still applies. */
export function personCapUsd(env = {}, account = null) {
  if (!isInternalAccount(account, env)) return userMonthlyCapUsd(env);
  return capFromEnv(env.GRILL_INTERNAL_PERSON_CAP_USD, DEFAULT_INTERNAL_PERSON_CAP_USD);
}

/** What the person pays, in cents. GRILL_TOPUP_PRICE_CENTS overrides it. Shown on the account page and /pricing. Not in chat. */
export function topupPriceCents(env = {}) {
  return wholeIn(env.GRILL_TOPUP_PRICE_CENTS, 50, 100_000) ?? DEFAULT_TOPUP_PRICE_CENTS;
}

/**
 * Internal dollar budget added to the per-person cap and the router key for one pack.
 * GRILL_TOPUP_BUDGET_USD overrides it. This is not a price and is not shown to the person.
 * The default covers one pack of checks at the typical grill the caps already use.
 */
export function topupBudgetUsd(env = {}) {
  const raw = env.GRILL_TOPUP_BUDGET_USD;
  if (raw != null && String(raw).trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0 && n <= 100) return Math.round(n * 100) / 100;
  }
  return Math.round(topupChecks(env) * TYPICAL_GRILL_USD * 100) / 100;
}

/** Stripe price id for the pack, or "" when checkout is not configured. */
export function topupPriceId(env = {}) {
  const v = typeof env.GRILL_TOPUP_PRICE_ID === "string" ? env.GRILL_TOPUP_PRICE_ID.trim() : "";
  return /^price_[A-Za-z0-9]{8,80}$/.test(v) ? v : "";
}

export function topupPack(env = {}) {
  return {
    checks: topupChecks(env),
    priceCents: topupPriceCents(env),
    budgetUsd: topupBudgetUsd(env),
    priceId: topupPriceId(env),
  };
}

/** Account page for this host, or the public site when the origin is not a plain https host. */
export function accountPageUrl(origin = "") {
  const base = /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(String(origin || "")) ? String(origin).replace(/\/$/, "") : PUBLIC_SITE_ORIGIN;
  return `${base}/account`;
}

/** The in-chat stop when free checks are used up and top-ups are on. No price. A lifetime allowance does not mention the 1st. */
export function userAllowanceUsedText(origin = "", env = {}, allowance, account = null) {
  const url = accountPageUrl(origin);
  if (usesLifetimeFreeChecks(env, account)) {
    const n = allowance == null ? lifetimeFreeChecks(env) : Math.max(0, Math.floor(Number(allowance) || 0));
    return `You've used your ${n} free checks, so this one didn't run. Add checks at ${url}.`;
  }
  const n = allowance == null ? freeMonthlyChecks(env) : Math.max(0, Math.floor(Number(allowance) || 0));
  return `You've used this month's ${n} free checks, so this one didn't run. It resets next month on the 1st at 00:00 UTC. Add checks at ${url}.`;
}

/** Top-ups are off, and a lifetime allowance is used up. No price, and no claim that it resets. */
export function lifetimeAllowanceStoppedText(origin = "", env = {}, allowance) {
  const n = allowance == null ? lifetimeFreeChecks(env) : Math.max(0, Math.floor(Number(allowance) || 0));
  return `You've used your ${n} free checks, so this one didn't run. Nothing was charged to you.`;
}

/** Prepaid checks are gone. They do not come back on a date. Monthly free checks still do. Lifetime ones do not. */
export function topupExhaustedText(origin = "", env = {}, account = null) {
  const url = accountPageUrl(origin);
  const lead = `Your prepaid balance is used up, so this one didn't run. A prepaid balance does not reset on a clock.`;
  if (usesLifetimeFreeChecks(env, account)) return `${lead} Add checks at ${url}.`;
  return `${lead} Free checks reset next month on the 1st at 00:00 UTC. Add checks at ${url}.`;
}

/**
 * The router key has nothing left. With top-ups off that is the monthly limit.
 * With top-ups on, a balance that was bought and is now empty is the prepaid stop.
 */
export function keyAllowanceText({ env = {}, origin = "", topupPresent = false, topupChecks = 0, topupBudgetMicros = 0, allowance, account = null } = {}) {
  if (!topupsEnabled(env)) {
    if (usesLifetimeFreeChecks(env, account)) return lifetimeAllowanceStoppedText(origin, env, allowance);
    return OUT_OF_CREDIT;
  }
  const checks = Math.max(0, Number(topupChecks) || 0);
  if (topupPresent && !(checks > 0)) return topupExhaustedText(origin, env, account);
  return userAllowanceUsedText(origin, env, allowance, account);
}

/** The OpenRouter key for a hosted account stays finite. */
export const MAX_HOSTED_KEY_LIMIT_USD = 200;

/**
 * Router-key cap: the free monthly allowance, plus prepaid budget still left.
 * Checks left count as budget at the reference cost, and any checks left leave room for one
 * long grill. Never above MAX_HOSTED_KEY_LIMIT_USD. `usageUsd` keeps the limit above this
 * month's use so the router does not stop a grill the prepaid balance still covers.
 */
export function keyLimitWithTopup(env = {}, budgetUsd = 0, checks = 0, usageUsd = 0, freeUsd) {
  const free = freeUsd == null || !Number.isFinite(Number(freeUsd)) ? userMonthlyCapUsd(env) : Math.round(Number(freeUsd) * 100) / 100;
  if (!topupsEnabled(env)) return free;
  const unit = checkUnitUsd(env);
  const count = Math.max(0, Number(checks) || 0);
  const fromBudget = Math.max(0, Number(budgetUsd) || 0);
  let extra = Math.max(fromBudget, count * unit);
  if (count > 0) extra = Math.max(extra, unit * 3);
  let limit = free + extra;
  const usage = Math.max(0, Number(usageUsd) || 0);
  if (count > 0 && usage >= limit) limit = usage + unit;
  return Math.round(Math.min(limit, MAX_HOSTED_KEY_LIMIT_USD) * 100) / 100;
}

/**
 * How much of a charge still fits in this month's free allowance.
 * `beforeMicros` is the person's counter before this charge. The rest is prepaid budget.
 */
export function splitCharge(beforeMicros, chargeMicros, freeCapMicros) {
  const before = Math.max(0, Number(beforeMicros) || 0);
  const charge = Math.max(0, Number(chargeMicros) || 0);
  const freeRoom = Math.max(0, (Number(freeCapMicros) || 0) - before);
  const freePart = Math.min(charge, freeRoom);
  return { freePart, paidPart: charge - freePart };
}

/** Free checks are used first. What does not fit is prepaid. */
export function splitChecks(used, draw, allowance) {
  const before = Math.max(0, Math.floor(Number(used) || 0));
  const n = Math.max(0, Math.floor(Number(draw) || 0));
  const room = Math.max(0, Math.floor(Number(allowance) || 0) - before);
  const freePart = Math.min(n, room);
  return { freePart, paidPart: n - freePart };
}

/** Split a dollar charge in the same proportion as the checks it drew. */
export function splitChargeByChecks(chargeMicros, freeChecks, paidChecks) {
  const free = Math.max(0, Math.floor(Number(freeChecks) || 0));
  const paid = Math.max(0, Math.floor(Number(paidChecks) || 0));
  const charge = Math.max(0, Math.floor(Number(chargeMicros) || 0));
  const total = free + paid;
  if (paid <= 0 || total <= 0) return { freePart: charge, paidPart: 0 };
  if (free <= 0) return { freePart: 0, paidPart: charge };
  const freePart = Math.min(charge, Math.round((charge * free) / total));
  return { freePart, paidPart: charge - freePart };
}

export function hostedAccountKey(id) {
  return `grill:hosted:acct:${id}`;
}

/** Month spend counters for the caps, in micro-dollars. The person key is a hash of the email, never the email. */
export function serviceSpendKey(month) {
  return `grill:hosted:capspend:all:${month}`;
}

/** Pack price credited this UTC month, in micro-dollars. Raises the service cap. Not a person. */
export function serviceRevenueKey(month) {
  return `grill:hosted:topuprev:${month}`;
}

export function personSpendKey(email, month) {
  const hash = createHash("sha256").update(String(email || "").trim().toLowerCase()).digest("hex");
  return `grill:hosted:capspend:person:${hash}:${month}`;
}

/**
 * Free checks used. A monthly key includes the UTC month, so it resets on the 1st.
 * A lifetime key does not include a month and is not given a TTL. The person is a hash.
 */
export function freeChecksKey(person, month, options = {}) {
  const hash = createHash("sha256").update(String(person || "").trim().toLowerCase()).digest("hex");
  if (options?.lifetime === true) return `grill:hosted:freechecks:${hash}:life`;
  return `grill:hosted:freechecks:${hash}:${month}`;
}

/** The free-check counter for this account: lifetime, or this UTC month. */
export function freeChecksCounterKey(env, account, person, month) {
  return freeChecksKey(person, month, { lifetime: usesLifetimeFreeChecks(env, account) });
}

/** Prepaid checks and internal budget left. Not month-scoped: unused checks carry over. The person is a hash. */
export function topupBalanceKey(person) {
  const hash = createHash("sha256").update(String(person || "").trim().toLowerCase()).digest("hex");
  return `grill:hosted:topup:${hash}`;
}

export function topupEventKey(eventId) {
  return `grill:topup:evt:${eventId}`;
}

export function topupSessionKey(sessionId) {
  return `grill:topup:session:${sessionId}`;
}

function capFromEnv(value, fallback) {
  const n = Number(value);
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 10_000) {
    return Math.round(n * 100) / 100;
  }
  return fallback;
}

export function monthlyCapUsd(env = {}) {
  return capFromEnv(env.GRILL_MONTHLY_CAP_USD, DEFAULT_MONTHLY_CAP_USD);
}

export function userMonthlyCapUsd(env = {}) {
  return capFromEnv(env.GRILL_USER_MONTHLY_CAP_USD, DEFAULT_USER_MONTHLY_CAP_USD);
}

/** The allowance, without how many are left. Pages that are not the account use this. */
export function freeChecksOffer(env = {}, account = null) {
  if (account && usesLifetimeFreeChecks(env, account)) return `Free: ${lifetimeFreeChecks(env)} checks, once. They do not reset.`;
  if (account) return `Free: ${freeChecksFor(env, account)} checks a month, resets on the 1st.`;
  if (lifetimeCutoffMs(env) != null) return `Free for a new account: ${lifetimeFreeChecks(env)} checks, once. They do not reset.`;
  return `Free: ${freeMonthlyChecks(env)} checks a month, resets on the 1st.`;
}

/** The allowance line /account shows. A count of checks, not a dollar amount. */
export function allowanceLine(remainingChecks, env = {}, account = null) {
  const left = Math.max(0, Math.floor(Number(remainingChecks) || 0));
  if (usesLifetimeFreeChecks(env, account)) {
    return `Free: ${freeChecksFor(env, account)} checks, once. They do not reset. ${left} left.`;
  }
  const offer = `Free: ${freeChecksFor(env, account)} checks a month, resets on the 1st`;
  return `${offer}. ${left} left this month.`;
}

/** The short line under the balance on /account. */
export function checksResetLine(env = {}, account = null, prepaid = 0) {
  const paid = Math.max(0, Math.floor(Number(prepaid) || 0)) > 0;
  if (usesLifetimeFreeChecks(env, account)) {
    return paid ? "Free checks do not reset. Prepaid checks carry over." : "Free checks do not reset.";
  }
  return paid ? "Free checks reset on the 1st. Prepaid checks carry over." : "Free checks reset on the 1st.";
}

/** The "How checks work" sentence. The account page can name a pack. Chat does not use this. */
export function howChecksLead({ env = {}, account = null, checks = 0, auto = false } = {}) {
  const left = Math.max(0, Math.floor(Number(checks) || 0));
  const free = usesLifetimeFreeChecks(env, account)
    ? "The free checks do not reset."
    : "The free monthly allowance still resets on the 1st.";
  const charge = auto ? autoChargeNote(env) : "Nothing is charged later on its own.";
  return `Prepaid checks left: ${left}. Unused checks carry over. ${free} ${charge}`;
}

/** The quiet pack line on /account. `price` is already a label such as "$5". */
export function moreChecksSummary(allowance, packChecks, price, env = {}, account = null) {
  const n = Math.max(0, Math.floor(Number(allowance) || 0));
  const pack = Math.max(0, Math.floor(Number(packChecks) || 0));
  if (usesLifetimeFreeChecks(env, account)) return `Need more than ${n} free checks? Add ${pack} checks for ${price}`;
  return `Need more than ${n} a month? Add ${pack} checks for ${price}`;
}

/** What /redeem promises a new account. With the cutoff unset, this is the monthly allowance. */
export function inviteAllowanceClause(env = {}) {
  if (lifetimeCutoffMs(env) != null) return `${lifetimeFreeChecks(env)} free checks. They do not reset`;
  return `${freeMonthlyChecks(env)} checks a month, reset on the 1st`;
}

/** Shown on /account when the router key has nothing left. Lifetime copy does not say it resets. */
export function accountKeyStoppedLine(env = {}, account = null) {
  if (!usesLifetimeFreeChecks(env, account)) return OUT_OF_CREDIT;
  return "The free allowance on this account is used up. It does not reset.";
}

/** "2026-10" in UTC. */
export function isoMonth(ms = Date.now()) {
  return new Date(ms).toISOString().slice(0, 7);
}

/** The UTC calendar month before `ms`, as "2026-09". */
export function previousIsoMonth(ms = Date.now()) {
  const date = new Date(ms);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

/** Day of the UTC month, 1–31. */
export function utcDayOfMonth(ms = Date.now()) {
  return new Date(ms).getUTCDate();
}

/** How many days that UTC month has. */
export function utcDaysInMonth(ms = Date.now()) {
  const date = new Date(ms);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

/**
 * Month-end cost at the pace so far: spend to date, times days in the month,
 * divided by the UTC day of the month. Day 1 uses that day's spend as the pace.
 */
export function projectMonthEndMicros(spentMicros, nowMs = Date.now()) {
  const spent = Math.max(0, Math.floor(Number(spentMicros) || 0));
  const day = utcDayOfMonth(nowMs);
  const days = utcDaysInMonth(nowMs);
  if (day < 1 || days < 1) return spent;
  return Math.round((spent * days) / day);
}

/** Cost as a plain number with two decimals. Chat copy does not use a currency mark. */
export function formatCostAmount(micros) {
  const n = Math.max(0, Number(micros) || 0) / 1_000_000;
  return (Math.round(n * 100) / 100).toFixed(2);
}

export const USAGE_NO_ACCOUNT_TEXT =
  'No Grill usage yet. Say "grill this" and the decision to run a first grill.';

export const USAGE_SCOPE_LINE =
  "This is Grill's own usage and AI cost, not anything else on your model-provider bill.";

/**
 * Short usage reply for the signed-in caller. Counts and cost come from the same
 * counters the daily stops and the monthly caps already read.
 */
export function usageReportText({
  today = 0,
  thisMonth = 0,
  lastMonth = 0,
  spentMicros = 0,
  capMicros = 0,
  projectedMicros = 0,
  freeUsed = 0,
  freeAllowance = 0,
  lifetime = false,
  prepaidChecks = 0,
} = {}) {
  const spent = Math.max(0, Math.floor(Number(spentMicros) || 0));
  const cap = Math.max(0, Math.floor(Number(capMicros) || 0));
  const left = Math.max(0, cap - spent);
  const allowance = Math.max(0, Math.floor(Number(freeAllowance) || 0));
  const used = Math.max(0, Math.floor(Number(freeUsed) || 0));
  const freeLeft = Math.max(0, allowance - used);
  const prepaid = Math.max(0, Math.floor(Number(prepaidChecks) || 0));
  const lines = [
    "Your Grill usage (UTC):",
    `Grills today: ${Math.max(0, Math.floor(Number(today) || 0))}. This month: ${Math.max(0, Math.floor(Number(thisMonth) || 0))}. Last month: ${Math.max(0, Math.floor(Number(lastMonth) || 0))}.`,
    `Grill AI cost this month: ${formatCostAmount(spent)} of your ${formatCostAmount(cap)} monthly limit. ${formatCostAmount(left)} left.`,
    `At this pace, month-end cost is about ${formatCostAmount(projectedMicros)}.`,
  ];
  if (lifetime) lines.push(`Free checks left: ${freeLeft} of ${allowance}. They do not reset.`);
  else lines.push(`Free checks left this month: ${freeLeft} of ${allowance}.`);
  if (prepaid > 0) lines.push(`Prepaid checks left: ${prepaid}.`);
  lines.push(USAGE_SCOPE_LINE);
  return lines.join("\n");
}

export function toMicros(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 1_000_000);
}

/**
 * The cost to count for one finished grill. When the judge reports no cost we
 * count a typical grill rather than zero, so a missing number can't slip past the cap.
 */
export function chargeableUsd(costUsd) {
  const n = Number(costUsd);
  return Number.isFinite(n) && n > 0 ? n : TYPICAL_GRILL_USD;
}

/** Reference cost of one check. GRILL_CHECK_UNIT_USD overrides it. A bad value keeps $0.03. */
export function checkUnitUsd(env = {}) {
  const raw = env.GRILL_CHECK_UNIT_USD;
  if (raw != null && String(raw).trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0 && n <= 10) return Math.round(n * 1_000_000) / 1_000_000;
  }
  return TYPICAL_GRILL_USD;
}

/**
 * Dollar ceiling for the free part of a router key.
 * A monthly account keeps the per-person safety cap, and the key resets each month.
 * A lifetime account gets the reference cost of its free checks plus room for one long
 * grill. That amount does not reset, and it is never above the safety cap.
 */
export function freeKeyUsd(env = {}, account = null) {
  if (!usesLifetimeFreeChecks(env, account)) return personCapUsd(env, account);
  const checks = lifetimeFreeChecks(env) + LIFETIME_KEY_HEADROOM_CHECKS;
  const budget = Math.round(checks * checkUnitUsd(env) * 100) / 100;
  return Math.min(budget, personCapUsd(env, account));
}

/**
 * Checks one grill draws from a prepaid balance. A normal grill ($0.03) is 1.
 * An unreported cost uses the same fallback, so it is also 1.
 */
export function checksForCost(costUsd, env = {}) {
  const unitMicros = toMicros(checkUnitUsd(env));
  const costMicros = toMicros(chargeableUsd(costUsd));
  if (unitMicros <= 0) return 1;
  return Math.max(1, Math.ceil(costMicros / unitMicros));
}

/**
 * How one grill is split between this month's free checks and a prepaid balance.
 * Free checks are used first. A draw that still fits does not touch prepaid.
 * `draw` is 0 when the run is not a completed grill: no checks move, and the
 * dollar safety cap still splits the charge. With top-ups off there is no
 * prepaid pool, so the whole dollar charge is counted and only the free checks
 * that fit are consumed. When the free dollar share does not fit in the safety
 * cap, and top-ups are on, the grill is prepaid so the cap still holds.
 */
export function allotGrill({
  usedChecks = 0,
  draw = 0,
  allowance = 0,
  beforeMicros = 0,
  chargeMicros = 0,
  freeCapMicros = 0,
  topups = false,
} = {}) {
  const n = Math.max(0, Math.floor(Number(draw) || 0));
  const charge = Math.max(0, Math.floor(Number(chargeMicros) || 0));
  const before = Math.max(0, Math.floor(Number(beforeMicros) || 0));
  const room = Math.max(0, Math.floor(Number(freeCapMicros) || 0) - before);
  if (n === 0) {
    if (!topups) return { freeChecks: 0, paidChecks: 0, freeMicros: charge, paidMicros: 0 };
    const split = splitCharge(before, charge, freeCapMicros);
    return { freeChecks: 0, paidChecks: 0, freeMicros: split.freePart, paidMicros: split.paidPart };
  }
  const { freePart: freeFit, paidPart: paidFit } = splitChecks(usedChecks, n, allowance);
  if (!topups) return { freeChecks: freeFit, paidChecks: 0, freeMicros: charge, paidMicros: 0 };
  const dollars = splitChargeByChecks(charge, freeFit, paidFit);
  if (dollars.freePart > room) return { freeChecks: 0, paidChecks: n, freeMicros: 0, paidMicros: charge };
  return { freeChecks: freeFit, paidChecks: paidFit, freeMicros: dollars.freePart, paidMicros: dollars.paidPart };
}

/**
 * A completed grill is one the judge actually judged. A run that exits with no
 * recognisable verdict, including after its own retries, is not a check.
 */
export function completedGrill(parsed) {
  const verdict = typeof parsed?.verdict === "string" ? parsed.verdict.trim().toLowerCase() : "";
  return VERDICTS.includes(verdict);
}

/** Completed checks for one account in a UTC month. The daily and monthly stops read this. The account page does not. */
export function monthlyCheckKey(accountId, month) {
  return `grill:hosted:checks:${accountId}:${month}`;
}

/** Completed checks for one account on a UTC day. The daily limit reads this, not attempts. */
export function dailyCheckKey(accountId, day) {
  return `grill:hosted:day:${accountId}:${day}`;
}

/**
 * GRILL_PRO_DAILY_LIMIT. A blank value, or anything that is not a whole number, stays at 100.
 * A whole number below the free cap is raised to that cap.
 */
export function proDailyLimit(env = {}) {
  const raw = env?.GRILL_PRO_DAILY_LIMIT;
  if (raw == null) return DEFAULT_PRO_DAILY_LIMIT;
  const text = String(raw).trim();
  if (!/^[0-9]+$/.test(text)) return DEFAULT_PRO_DAILY_LIMIT;
  const n = Number(text);
  if (!Number.isSafeInteger(n)) return DEFAULT_PRO_DAILY_LIMIT;
  return Math.max(DAILY_GRILL_LIMIT, n);
}

/**
 * What a person reads when the daily cap stops a grill. The reset is 00:00 UTC for everyone.
 * `prepaid` is the higher cap that a remaining prepaid balance unlocks. `paid` is an active
 * row in the Pro store: the sentence also says where this month's check allowance stands.
 * With top-ups on, and no prepaid balance, the person can add checks. Neither names a plan.
 */
export function dailyLimitMessage({ limit, monthlyChecks = 0, paid = false, prepaid = false, topups = false, origin = "" } = {}) {
  const n = Math.max(0, Math.floor(Number(limit) || 0));
  const kind = prepaid ? "higher daily limit" : "daily limit";
  const head = `You've hit today's ${kind} of ${n} checks on this account, so this one didn't run. It resets at 00:00 UTC.`;
  if (paid) {
    const used = Math.max(0, Math.floor(Number(monthlyChecks) || 0));
    return `${head} Wait until then. You've used ${used} of this month's ${MONTHLY_CHECK_ALLOWANCE} checks. That allowance resets next month on the 1st at 00:00 UTC.`;
  }
  if (prepaid) return `${head} Wait until then.`;
  if (topups) return `${head} Add checks at ${accountPageUrl(origin)} for the higher daily limit, or wait until 00:00 UTC.`;
  return `${head} Wait until then.`;
}

/** The UTC-month check allowance is used up. It is a count, not a price. */
export function monthlyCheckLimitMessage({ count = MONTHLY_CHECK_ALLOWANCE } = {}) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return `You've hit this month's limit of ${MONTHLY_CHECK_ALLOWANCE} checks (you've used ${n}), so this one didn't run. It resets next month on the 1st at 00:00 UTC. Wait until then.`;
}

/**
 * A higher daily limit that is no longer active (a trial or other higher limit that ended).
 * The person is on the ordinary daily limit. With top-ups on they can add checks. No plan name.
 */
export function higherDailyEndedMessage({ limit = DAILY_GRILL_LIMIT, topups = false, origin = "" } = {}) {
  const n = Math.max(0, Math.floor(Number(limit) || DAILY_GRILL_LIMIT));
  const head = `The higher daily limit on this account has ended, so you've hit today's limit of ${n} checks. It resets at 00:00 UTC.`;
  if (topups) return `${head} Add checks at ${accountPageUrl(origin)} for the higher daily limit, or wait until 00:00 UTC.`;
  return `${head} Wait until then.`;
}

/**
 * The cap for this account. `lookup` runs only once `used` is already at the free cap,
 * so a grill under that cap does not read the Pro store. `lookup` receives the email
 * and returns true when that email has an active subscription there.
 */
export async function resolveDailyLimit({ used = 0, email = "", env = {}, lookup } = {}) {
  const count = Math.max(0, Math.floor(Number(used) || 0));
  if (count < DAILY_GRILL_LIMIT) return { limit: DAILY_GRILL_LIMIT, paid: false };
  const address = String(email ?? "").trim();
  if (!address || typeof lookup !== "function") return { limit: DAILY_GRILL_LIMIT, paid: false };
  let paid = false;
  try {
    paid = Boolean(await lookup(address));
  } catch {
    paid = false;
  }
  return { limit: paid ? proDailyLimit(env) : DAILY_GRILL_LIMIT, paid };
}

/** The email the Pro store indexes, or "" when it would not store this address. */
function proStoreEmail(raw) {
  const email = String(raw ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "";
  return email;
}

/** Redis key for a Pro account id. Same prefix as the Pro store. */
export function proAccountKey(id) {
  const clean = String(id ?? "").trim();
  if (!clean) return "";
  return `grill:acct:${clean}`;
}

/** Redis key from an email to a Pro account id. Same hash the Pro store writes. */
export function proEmailIndexKey(email) {
  const normalized = proStoreEmail(email);
  if (!normalized) return "";
  return `grill:email:${createHash("sha256").update(normalized).digest("hex")}`;
}

/**
 * The Pro-store status for this email: "active", "canceled", "none", or "" when there is no row.
 * `command` is one Redis command. Two reads: the email index, then the account row.
 * A missing row or a store error is "".
 */
export async function proSubscriptionStatus(email, command) {
  const index = proEmailIndexKey(email);
  if (!index || typeof command !== "function") return "";
  try {
    const id = await command(["GET", index]);
    if (typeof id !== "string" || !id.trim()) return "";
    const accountKey = proAccountKey(id);
    if (!accountKey) return "";
    const raw = await command(["GET", accountKey]);
    if (typeof raw !== "string" || !raw) return "";
    const row = JSON.parse(raw);
    return typeof row?.subscription === "string" ? row.subscription : "";
  } catch {
    return "";
  }
}

/**
 * Whether this email has an active subscription in the Pro store.
 * A missing row, any other status, or a store error is not active.
 */
export async function lookupActivePro(email, command) {
  return (await proSubscriptionStatus(email, command)) === "active";
}

/** One count per run. A second compose of the same run does not add another check. */
export function checkOnceKey(runId) {
  return `grill:hosted:counted:${runId}`;
}

/**
 * A short-lived lock so an automatic retry of the same decision is the same run.
 * Empty when there is no server secret: nothing derived from the decision is stored.
 */
export function runFingerprint(accountId, subject, env = {}) {
  const salt = String(env.GRILL_METRICS_SALT || env.GRILL_RECORD_KEY || "").trim();
  if (!salt || !accountId) return "";
  const body = `${accountId}\n${String(subject || "").trim()}`;
  return createHmac("sha256", salt).update(body).digest("hex").slice(0, 32);
}

export function runLockKey(accountId, fingerprint) {
  return `grill:hosted:run:${accountId}:${fingerprint}`;
}

/**
 * Which cap, if any, stops the next grill. `serviceMicros` and `userMicros` are the
 * month's counters. A grill is allowed while the spend so far is under the cap, so
 * one grill can finish a little over; the next one is stopped.
 */
export function capBlock({ serviceMicros = 0, userMicros = 0, env = {}, topupChecks = 0, topupBudgetMicros = 0, topupPresent = false, origin = "", revenueMicros = 0, freeChecksUsed = 0, account = null } = {}) {
  const revenue = Math.max(0, Math.floor(Number(revenueMicros) || 0));
  const serviceFull = (Number(serviceMicros) || 0) >= toMicros(monthlyCapUsd(env)) + revenue;
  const spend = Number(userMicros) || 0;
  const free = toMicros(personCapUsd(env, account));
  const checks = Math.max(0, Number(topupChecks) || 0);
  const allowance = freeChecksFor(env, account);
  const checksFull = Math.max(0, Math.floor(Number(freeChecksUsed) || 0)) >= allowance;
  const lifetime = usesLifetimeFreeChecks(env, account);
  // A prepaid check balance is not stopped by the free checks or either dollar cap.
  if (topupsEnabled(env) && checks > 0) return null;
  if (serviceFull) return { text: SERVICE_CAP_TEXT, which: "service" };
  if (spend >= free || checksFull) {
    if (!topupsEnabled(env)) {
      if (lifetime && checksFull) return { text: lifetimeAllowanceStoppedText(origin, env, allowance), which: "user" };
      return { text: USER_CAP_TEXT, which: "user" };
    }
    if (topupPresent) return { text: topupExhaustedText(origin, env, account), which: "topup" };
    // The dollar safety cap can fill before a lifetime allowance does. That cap still resets.
    if (lifetime && !checksFull) return { text: USER_CAP_TEXT, which: "user" };
    return { text: userAllowanceUsedText(origin, env, allowance, account), which: "user" };
  }
  return null;
}

// ── Plain-language failures ──────────────────────────────────────────────────
// What the person sees when something breaks. No codes, no stack traces. The short
// reference at the end is only so support can find the server log line.

function ref(requestId) {
  return requestId ? ` (reference ${requestId})` : "";
}

/** For a judge run that ended without a verdict, read from the judge's own error lines. */
export function judgeFailureText(stderr = "", requestId = "", opts = {}) {
  const s = String(stderr || "");
  if (/correlated verdict|excluded company/i.test(s)) {
    return "The only judge available was from the same company that wrote this, so Grill held back the verdict. Try again in a few minutes.";
  }
  if (/\b402\b|insufficient credits|key limit exceeded/i.test(s)) return keyAllowanceText(opts);
  if (/looks like .*(key|token)|Nothing was sent/i.test(s)) {
    return "This write-up seems to contain a password, key or token, so Grill didn't send it. Take that out and try again.";
  }
  if (/(?:\b|_)429\b|rate.?limit/i.test(s)) {
    return `The judge service is busy right now and turned the request away. Try again in a minute or two.${ref(requestId)}`;
  }
  if (/abandon|deadline|timed? ?out|timeout/i.test(s)) {
    return `The judge took too long and Grill stopped waiting. Try again; a shorter write-up usually helps.${ref(requestId)}`;
  }
  if (/transport|ECONN|ENOTFOUND|fetch failed|network|(?:\b|_)50[0-9]\b/i.test(s)) {
    return `Grill couldn't reach the judge service just now. Try again in a minute.${ref(requestId)}`;
  }
  return `The judge didn't send back a verdict this time. Try again; if it keeps happening, write to support@grillyour.ai${ref(requestId)}.`;
}

/** For a failure inside Grill's own server, by the internal code that was logged. */
export function serviceFailureText(code = "", requestId = "") {
  switch (code) {
    case "store":
      return `Grill's storage didn't answer just now. Try again in a minute; if it keeps happening, write to support@grillyour.ai${ref(requestId)}.`;
    case "clerk":
    case "jwks":
      return `Grill couldn't check your sign-in just now. Try again in a minute; if it keeps happening, reconnect Grill in your chat app's settings${ref(requestId)}.`;
    case "starter-key":
      return `Grill couldn't finish setting up your account just now. Try again in a few minutes; if it keeps happening, write to support@grillyour.ai${ref(requestId)}.`;
    case "key-encryption":
    case "record-key":
      return `Grill isn't fully set up on the server right now, so it can't run this. We've logged it; write to support@grillyour.ai if you need it sooner${ref(requestId)}.`;
    case "clerk-delete":
      return `Grill couldn't finish deleting your sign-in. Your records are untouched. Try again in a minute, or write to support@grillyour.ai${ref(requestId)}.`;
    default:
      return `Something on Grill's side broke while handling this. Try again in a minute; if it keeps happening, write to support@grillyour.ai${ref(requestId)}.`;
  }
}

/**
 * One optional line after the verdict, only for a call worth looking back on.
 * A quick take, a burst, a check, and a one-off life choice get nothing.
 */
export function lookbackOffer(text, { thin = false, burst = false, now = new Date() } = {}) {
  if (thin || burst) return "";
  const source = String(text || "");
  if (/\b(is this|review this|rewrite this|what is the|who has the higher)\b/i.test(source)) return "";
  const anchor = now instanceof Date ? now : new Date(now);
  const today = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate()));
  const named = reviewDateFor(source, anchor);
  const fallback = isoDate(addDays(today, REVIEW_DAYS));
  const ship = /\b(ship|shipping|launch|deploy|beta)\b/i.test(source);
  const money = /\b(price|prices|pricing|spend|budget|invoice)\b/i.test(source) || /\$\d/.test(source);
  const forecast = /\bforecast\b|\bpredict\b/i.test(source);
  const weekly = /\b(captain|gameweek|game week|waiver|slate|start\/sit)\b/i.test(source);
  const hire = /\b(hire|hiring|vendor|contractor|payroll)\b/i.test(source);
  const life = /\b(apartment|lease|wedding|sabbatical|doctor|medical)\b/i.test(source);
  const encouraged = ship || money || weekly || ((forecast || hire) && named !== fallback);
  if (!encouraged || (life && !ship && !money && !weekly)) return "";
  const day = formatDay(named);
  return day ? `Look back on ${day}. One tap when it is due.` : "";
}

export function formatDay(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return "";
  return `${Number(match[3])} ${month}`;
}

/** The same day, with the year, for a record page. */
export function formatDayYear(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!match) return "";
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return "";
  return `${Number(match[3])} ${month} ${match[1]}`;
}

/** Public site for links a person can open. There is no separate host setting; this is the default. */
export const PUBLIC_SITE_ORIGIN = "https://grillyour.ai";

/** Funnel counts. Integers only. The weekly report reads the same strings. No decision text. */
export const FUNNEL_KEYS = Object.freeze({
  grills: "grill:metric:funnel_grills",
  choices: "grill:metric:funnel_choices",
  lookbacksSet: "grill:metric:funnel_lookbacks_set",
  lookbacksDone: "grill:metric:funnel_lookbacks_done",
  choicesWithin24h: "grill:metric:funnel_choices:within24h",
});

/**
 * Gap between a /start load and a grill. Integers only. A retry counts again.
 * Not a person, and not a list of them.
 */
export const MCP_CONNECT_KEY = "grill:metric:mcp_connect";
export const MCP_SIGNED_IN_KEY = "grill:metric:mcp_signed_in";
/** Per-UTC-day signed-in MCP funnel. Integers only. About 120 days, then they expire. */
export const MCP_DAY_TTL_SECONDS = 120 * 24 * 60 * 60;
export const MCP_DAY_STAGES = Object.freeze([
  "initialize",
  "tools_list",
  "tools_call",
  "new_account",
  "initialize_no_account",
  "tools_list_no_account",
]);
/** Day and stage only. An unknown stage or a day that is not YYYY-MM-DD mints no key. */
export function mcpDayKey(day, stage) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  if (!MCP_DAY_STAGES.includes(stage)) return "";
  return `grill:metric:mcp:day:${day}:${stage}`;
}
/** An initialize is a short JSON-RPC message. A larger body is not counted, and it is not read. */
export const MCP_CONNECT_BODY_MAX = 8192;

/**
 * Streamable HTTP requires both types. A scanner that only asks for JSON,
 * or that sends no Accept header, does not match.
 */
export function acceptsMcpStream(header) {
  const types = String(header || "")
    .toLowerCase()
    .split(",")
    .map((part) => part.split(";")[0].trim());
  return types.includes("application/json") && types.includes("text/event-stream");
}

/** True when the body is one JSON-RPC initialize. The body is not kept. */
export function isMcpInitialize(raw) {
  if (typeof raw !== "string" || raw.length === 0 || Buffer.byteLength(raw) > MCP_CONNECT_BODY_MAX) return false;
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return false;
  }
  return Boolean(msg) && typeof msg === "object" && !Array.isArray(msg) && msg.method === "initialize";
}

/** Saved line in chat. Points at Your grills. No confidence nag, and nothing about what is left this month. */
export function savedConfirmation(review) {
  const day = formatDay(review);
  const where = `Your grills: ${PUBLIC_SITE_ORIGIN}/decisions`;
  return day ? `Saved. Look-back ${day}. ${where}` : `Saved. ${where}`;
}

export function isoDay(ms = Date.now()) {
  const date = new Date(ms);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Stored look-back text with the optional `note:` line taken off. Display and counting only. */
export function lookbackBody(happened) {
  const lines = String(happened || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^note:/i.test(line));
  const body = lines.join("\n").trim();
  // A one-line save can glue the note onto the answer: "happened: Mixed. note: ..."
  if (/\b(?:came_true|happened):/i.test(body)) return body.replace(/\s+note:\s*.+$/i, "").trim();
  return body;
}

/** A note saved with no Held up, Didn't, Mixed, or chat answer. */
export function lookbackNoteOnly(row) {
  const happened = String(row?.lookback?.happened || "").trim();
  return Boolean(happened) && !lookbackBody(happened);
}

/** A look-back is done only when an answer has words. A blank note, or a note on its own, is not a look-back. */
export function hasLookback(row) {
  return Boolean(lookbackBody(row?.lookback?.happened));
}

/** An early result that still needs a confirm or an update on the look-back day. */
export function unconfirmedEarly(row) {
  return hasLookback(row) && row?.lookback?.early === true && row?.lookback?.confirmed !== true;
}

/** Recorded before the review day, or still waiting for that confirm. It does not count until then. */
export function earlyRead(row, now = Date.now()) {
  if (!hasLookback(row)) return false;
  if (unconfirmedEarly(row)) return true;
  const review = String(row?.review || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(review) && review > isoDay(now);
}

/** The short card title. A stored brief wins. Otherwise the first clause of the saved title. */
export function recordBrief(row) {
  const stored = String(row?.brief || "").trim();
  if (stored) return briefTitle(stored);
  return briefTitle(row?.title || parseRecords(row?.block || "")[0]?.title || "");
}

/** Display words for a stored page pick. Old "Dropped it" records stay readable. */
export function shownChoice(row) {
  if (row?.noLookback === true) return "No look-back needed";
  const decided = String(parseRecords(row?.block || "")[0]?.decided || row?.decided || "").trim();
  if (/^dropped it\.?$/i.test(decided)) return "Not doing it";
  return decided;
}

/**
 * The person's own choice, and a stored reason when one exists.
 * Reason comes from the decided line itself, a stored changed line, or an after mark.
 * Nothing is invented.
 */
export function statedChoiceLine(row) {
  if (!row || row.noLookback === true) return "";
  const parsed = parseRecords(row?.block || "")[0] || {};
  const raw = String(parsed.decided || row.decided || "").trim();
  const decided = parseDecided(raw);
  let choice = decided.text || shownChoice(row);
  if (/^dropped it\.?$/i.test(choice)) choice = "Not doing it";
  if (!choice) return "";
  const because = choice.match(/^(.*?)(?:,?\s+because\s+)(.+)$/i);
  if (because) return `You: ${because[1].replace(/[.,;:]+$/, "")}, because ${because[2]}`;
  const changed = String(parsed.changed || row.changed || "").replace(/\s+/g, " ").trim();
  if (changed) return `You: ${choice}, because ${changed}`;
  if (decided.after) return `You: ${choice}, because after ${decided.after}`;
  return `You: ${choice}`;
}

/**
 * A stored look-back note, including one that was saved as a single line
 * (`came_true: no happened: ...`). Display only. Nothing here is stored.
 */
function oneLineHappened(collapsed) {
  const happened = String(collapsed || "").match(/\bhappened:\s*(.+)$/i)?.[1]?.trim() || "";
  // A one-line save can put happened: first, so a later came_true: is not part of the sentence.
  return happened.replace(/\s+\b(?:came_true|note|title|falsifier_fired|goal_met|guardrails_held|surprise):.*$/i, "").trim();
}

function readStoredOutcome(note) {
  const raw = String(note || "");
  const collapsed = raw.replace(/\s+/g, " ").trim();
  const oneLine = !raw.includes("\n");
  if (oneLine && /\b(?:came_true|happened):/i.test(collapsed)) {
    const came = collapsed.match(/\bcame_true:\s*(\S+)/i)?.[1] || "";
    const happened = oneLineHappened(collapsed);
    if (came || happened) return parseOutcomes(`came_true: ${came}\nhappened: ${happened}`)[0] || null;
  }
  const lined = parseOutcomes(raw)[0];
  if (lined?.happened || (lined?.cameTrue && raw.includes("\n"))) return lined;
  const came = collapsed.match(/\bcame_true:\s*(\S+)/i)?.[1] || "";
  const happened = oneLineHappened(collapsed);
  if (!came && !happened) return lined || null;
  return parseOutcomes(`came_true: ${came}\nhappened: ${happened}`)[0] || lined || null;
}

function plainHappened(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^happened:\s*/i, "")
    .replace(/\s+\b(?:came_true|note):.*$/i, "")
    .trim();
}

function mixedAnswer(body, outcome) {
  const collapsed = String(body || "").replace(/\s+/g, " ").trim();
  if (/^(?:happened:\s*)?mixed\.?$/i.test(collapsed)) return true;
  if (/^mixed\.?$/i.test(plainHappened(outcome?.happened || ""))) return true;
  return /\bcame_true:\s*mixed\b/i.test(collapsed);
}

function rawCameTrue(body) {
  return String(body || "").match(/\bcame_true:\s*(\S+)/i)?.[1]?.toLowerCase() || "";
}

function stripStoredLabels(text) {
  return String(text || "")
    .replace(/\b(?:came_true|happened|note):\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The stored look-back in plain words. Never returns the stored labels
 * `happened:`, `note:`, or `came_true:`.
 */
export function plainLookbackText(happened) {
  const body = lookbackBody(happened);
  if (!body) return "";
  const outcome = readStoredOutcome(body);
  const extra = stripStoredLabels(plainHappened(outcome?.happened || ""));
  const came = rawCameTrue(body);
  if (came === "yes" || came === "y" || came === "true" || (!came && outcome?.cameTrue === "yes")) {
    return extra ? `It came true. ${extra}` : "It came true.";
  }
  if (came === "no" || came === "n" || came === "false" || (!came && outcome?.cameTrue === "no")) {
    return extra ? `It did not come true. ${extra}` : "It did not come true.";
  }
  if (mixedAnswer(body, outcome)) {
    const rest = extra && !/^mixed\.?$/i.test(extra) ? extra : "";
    return rest ? `It was mixed. ${rest}` : "It was mixed.";
  }
  if (extra) return extra;
  return stripStoredLabels(body);
}

/** The first answer is dated Answered. A later overwrite of that look-back is dated Changed. */
export function lookbackWhenLabel(row) {
  if (!hasLookback(row)) return "";
  const at = String(row?.lookback?.at || "");
  const day = formatDayYear(at.slice(0, 10));
  if (!day) return "";
  const first = String(row?.lookbackFirstAt || "");
  if (first && at && at > first) return `Changed ${day}.`;
  return `Answered ${day}.`;
}

/** Plain look-back status for one saved record. Worked out when the page renders. */
export function lookbackStatus(row, now = Date.now()) {
  if (hasLookback(row)) {
    return { state: "done", text: plainLookbackText(row.lookback.happened) };
  }
  const review = String(row?.review || "");
  const today = isoDay(now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(review) && review <= today) {
    return { state: "due", text: `Due for a look-back since ${formatDayYear(review)}. Not looked back.` };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(review)) {
    return { state: "waiting", text: `Look back on ${formatDayYear(review)}. Not yet.` };
  }
  return { state: "none", text: "No look-back date." };
}

/** Categories a person can filter. Order is the keyword order: first match wins. */
export const DECISION_TYPES = Object.freeze([
  { id: "fantasy", label: "Fantasy sports" },
  { id: "product", label: "Product/code" },
  { id: "money", label: "Money" },
  { id: "work", label: "Work" },
  { id: "personal", label: "Personal" },
  { id: "other", label: "Other" },
]);

const DECISION_TYPE_RULES = Object.freeze([
  ["fantasy", [/\bfantasy\b/i, /\bwaiver wire\b/i, /\bsleeper\b/i, /\bdynasty league\b/i, /\bredraft\b/i, /\bppr\b/i, /\bstart\/sit\b/i]],
  ["product", [/\b(ship|shipping|launch|feature|bug|api|deploy|repo|roadmap|beta|refactor|codebase|github)\b/i, /\bpull request\b/i, /\bproduct\b/i, /\bcode\b/i]],
  ["money", [/\$\d/, /\b(budget|salary|invoice|mortgage|rent|invest|investment|revenue|fundraising|fundraise|equity|pricing|price|profit|wage|tuition|debt|loan|runway)\b/i, /\bseed round\b/i]],
  ["work", [/\b(hire|hiring|contractor|employee|manager|promotion|resign|resignation|layoff|career|coworker|boss|office)\b/i, /\bjob\b/i]],
  ["personal", [/\b(family|health|doctor|wedding|relationship|vacation|apartment|marriage|therapy)\b/i, /\b(kid|kids|child|children|friend)\b/i]],
]);

function textType(text) {
  const value = String(text || "");
  for (const [id, patterns] of DECISION_TYPE_RULES) {
    if (patterns.some((pattern) => pattern.test(value))) return id;
  }
  return "other";
}

/**
 * A category for one saved record, from the words already stored.
 * The title wins. The rest of the record is used only when the title matches nothing.
 * No model call, and nothing is stored.
 */
export function decisionType(row) {
  const parsed = parseRecords(row?.block || "")[0] || {};
  const fromTitle = textType(`${row?.title || ""}\n${parsed.title || ""}`);
  if (fromTitle !== "other") return fromTitle;
  return textType([row?.decided, parsed.decided, parsed.prediction, parsed.goal, parsed.guardrails, row?.block].join("\n"));
}

export function decisionTypeLabel(id) {
  return DECISION_TYPES.find((item) => item.id === id)?.label || "Other";
}

/** A type query, or "" when it is not one of the categories. */
export function decisionTypeId(value) {
  const id = String(value || "").trim().toLowerCase();
  return DECISION_TYPES.some((item) => item.id === id) ? id : "";
}

/**
 * Counts for the takeaways block. Worked out from the records on the page.
 * A verdict held up when a solid call came true, or a doubted call did not.
 * Nothing here is stored.
 */
export function decisionTakeaways(rows, { waiting = 0, now = Date.now(), filtered = false } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const counted = list.filter((row) => row?.noLookback !== true);
  const count = counted.length;
  const looked = counted.filter((row) => hasLookback(row) && !earlyRead(row, now)).length;
  const today = isoDay(now);
    const dueOpen = counted.filter((row) => {
    const review = String(row?.review || "");
    return /^\d{4}-\d{2}-\d{2}$/.test(review) && review <= today && (!hasLookback(row) || unconfirmedEarly(row));
  }).length;
  let scored = 0;
  let held = 0;
  for (const row of counted) {
    if (earlyRead(row, now)) continue;
    const note = String(row?.lookback?.happened || "").replace(/\s+/g, " ").trim();
    if (!note) continue;
    const outcome = readStoredOutcome(note);
    const came = outcome?.cameTrue;
    if (came !== "yes" && came !== "no") continue;
    const verdict = plainVerdict(parseRecords(row?.block || "")[0]?.verdict || row?.verdict || "");
    const doubt = verdict === "shaky" || verdict === "doesn't hold up";
    const allowed = verdict === "solid" || verdict === "solid if";
    if (!doubt && !allowed) continue;
    scored += 1;
    if ((doubt && came === "no") || (allowed && came === "yes")) held += 1;
  }
  const withConfidence = counted.filter((row) => confidenceValue(parseRecords(row?.block || "")[0]?.confidence) != null).length;
  const nudges = [];
  if (!filtered && waiting > 0) nudges.push("Log your choice after a grill so it counts.");
  else if (count > 0 && withConfidence * 2 < count) nudges.push("Add how sure you were. A rough percent is enough.");
  return { count, looked, dueOpen, scored, held, nudges };
}

/** Where a saved grill came from. Claude Code sits with Claude. Anything else known is Other. */
export const DECISION_SOURCES = Object.freeze([
  { id: "claude", label: "Claude" },
  { id: "chatgpt", label: "ChatGPT" },
  { id: "cursor", label: "Cursor" },
  { id: "grok", label: "Grok Bot" },
  { id: "other", label: "Other" },
  { id: "unknown", label: "Unknown" },
]);

export function decisionSource(row) {
  const parsed = parseRecords(row?.block || "")[0] || {};
  const raw = String(row?.sourceApp || parsed.source_app || "").trim().toLowerCase();
  if (!raw || raw === "unknown") return "unknown";
  if (raw === "claude" || raw === "claude-code") return "claude";
  if (raw === "chatgpt") return "chatgpt";
  if (raw === "cursor") return "cursor";
  if (raw === "grok") return "grok";
  return "other";
}

export function decisionSourceId(value) {
  const id = String(value || "").trim().toLowerCase();
  return DECISION_SOURCES.some((item) => item.id === id) ? id : "";
}

export function decisionSourceLabel(id) {
  return DECISION_SOURCES.find((item) => item.id === id)?.label || "Unknown";
}

/** due when the review day has come and there is no look-back. closed when a look-back counts. An early read stays open. */
export function decisionGroup(row, now = Date.now()) {
  if (hasLookback(row) && !earlyRead(row, now)) return "closed";
  const review = String(row?.review || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(review) && review <= isoDay(now)) return "due";
  return "open";
}

function tappedOutcome(row) {
  const status = lookbackStatus(row);
  if (status.text.startsWith("It came true.")) return "Held up";
  if (status.text.startsWith("It did not come true.")) return "Didn't";
  if (status.text.startsWith("It was mixed.")) return "Mixed";
  return status.state === "done" ? status.text : "";
}

/** Short outcome for a list row. */
export function outcomeLine(row, now = Date.now()) {
  const tapped = tappedOutcome(row);
  if (earlyRead(row, now) && tapped) return `Early: ${tapped}`;
  if (decisionGroup(row, now) === "due") return "Due";
  if (tapped) return tapped;
  if (lookbackStatus(row, now).state === "waiting") {
    const day = formatDay(row?.review);
    return day ? `Look back ${day}` : "Not yet";
  }
  return "";
}

export function outcomeNoteText(happened) {
  const lined = String(happened || "").match(/^note:\s*(.+)$/im);
  if (lined) return lined[1].replace(/\s+/g, " ").trim();
  const glued = String(happened || "").replace(/\s+/g, " ").trim();
  if (!/\b(?:came_true|happened):/i.test(glued)) return "";
  const match = glued.match(/\snote:\s*(.+)$/i);
  return match ? match[1].trim() : "";
}

/** One line for three or more decisions in view. The held-up clause waits for three looked-back records. */
export function scorecardLine(rows, { type = "", source = "" } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length < 3) return "";
  const summary = decisionTakeaways(list);
  const pct = Math.round((summary.looked / summary.count) * 100);
  const scope =
    type && source
      ? `${decisionTypeLabel(type)} from ${decisionSourceLabel(source)} · `
      : type
        ? `${decisionTypeLabel(type)} · `
        : source
          ? `${decisionSourceLabel(source)} · `
          : "";
  let line = `${scope}${summary.count} decisions · ${pct}% looked back`;
  if (summary.looked >= 3 && summary.scored > 0) line += ` · verdict held up in ${summary.held} of ${summary.scored}`;
  return line;
}

/** The look-back day on the row, or the same field inside the saved block. */
function reviewDay(row) {
  const direct = String(row?.review || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(direct)) return direct;
  const parsed = String(parseRecords(row?.block || "")[0]?.review || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(parsed) ? parsed : "";
}

/**
 * What the list says until a look-back counts. Nothing saved: no line.
 * Decisions with no look-back date: the count only, and no invented day.
 */
export function firstLookbackLine(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((row) => row?.noLookback !== true);
  if (!list.length) return "";
  const noun = list.length === 1 ? "decision" : "decisions";
  const head = `${list.length} ${noun}.`;
  const dates = list.map(reviewDay).filter(Boolean).sort();
  const day = dates.length ? formatDay(dates[0]) : "";
  if (!day) return head;
  return `${head} Your first look-back is on ${day}: we'll ask how it turned out.`;
}

export const LOOKBACK_HOW =
  "A look-back is due 14 days after you choose. Say “look back” in your chat and say what happened.";

/** How long a grill waits for a stated choice before its draft is deleted. */
export const PENDING_KEEP_DAYS = 14;

/** Counts only. No title, verdict, or account id. */
export const WAITING_METRIC_KEYS = Object.freeze({
  created: "grill:metric:waiting:created",
  page: "grill:metric:waiting:page",
  confirmed_page: "grill:metric:waiting:confirmed_page",
  confirmed_chat: "grill:metric:waiting:confirmed_chat",
  deleted_not_decision: "grill:metric:waiting:deleted_not_decision",
  no_lookback: "grill:metric:waiting:no_lookback",
  expired: "grill:metric:waiting:expired",
  stakes_override: "grill:metric:waiting:stakes_override",
});

export const STAKES_TIERS = Object.freeze(["high", "normal", "low"]);
export const DUE_LEAD_MAX = 3;
export const SNOOZE_DAYS = 14;
export const CHOICE_OPEN_PROMPT = "What did you decide, and what happened?";

/**
 * /decisions, when a grill has a verdict and no stated choice yet.
 */
export function waitingGrillLine(count) {
  const n = Math.floor(Number(count) || 0);
  if (n < 1) return "";
  return n === 1 ? "1 grill is waiting for your call." : `${n} grills are waiting for your call.`;
}

/** Days left before a waiting draft hits PENDING_KEEP_DAYS. */
export function waitingDaysLeft(createdAt, now = Date.now()) {
  const created = Date.parse(createdAt);
  const at = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(created) || !Number.isFinite(at)) return PENDING_KEEP_DAYS;
  const elapsed = Math.floor((at - created) / (24 * 60 * 60 * 1000));
  return Math.max(0, PENDING_KEEP_DAYS - elapsed);
}

export function waitingDaysLeftLine(days) {
  const n = Math.max(0, Math.floor(Number(days) || 0));
  if (n <= 0) return "expires today";
  return n === 1 ? "1 day left" : `${n} days left`;
}

/**
 * Stakes for a saved decision. `row.impact` is ignored: that tap is whether the grill
 * changed the call, not how much the decision itself matters.
 * Uncertain records stay "normal". "low" needs a clear cue or an owner tap.
 */
export function classifyStakes({ big = false, text = "", impact: _impact, now = new Date() } = {}) {
  if (big === true) return "high";
  const source = String(text || "");
  const money = /\b(price|prices|pricing|spend|budget|invoice|money)\b/i.test(source) || /\$\d/.test(source);
  const launch = /\b(ship|shipping|launch|deploy|beta)\b/i.test(source);
  const hire = /\b(hire|hiring|fire|firing|fired|vendor|contractor|payroll)\b/i.test(source);
  const forecast = /\bforecast\b|\bpredict\b/i.test(source);
  const anchor = now instanceof Date ? now : new Date(now);
  const today = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate()));
  const named = reviewDateFor(source, anchor);
  const fallback = isoDate(addDays(today, REVIEW_DAYS));
  if (money || launch || hire || (forecast && named !== fallback)) return "high";
  if (/\b(low[- ]stakes|not a big deal|trivial|minor tweak)\b/i.test(source)) return "low";
  return "normal";
}

export function stakesOf(row, now = new Date()) {
  const stored = String(row?.stakes || "").trim().toLowerCase();
  if (STAKES_TIERS.includes(stored)) return stored;
  const parsed = parseRecords(row?.block || "")[0] || {};
  const text = [row?.title, parsed.title, parsed.decided, parsed.prediction, parsed.goal, row?.decided].filter(Boolean).join("\n");
  return classifyStakes({ big: row?.big === true, text, now });
}

export function stakesTextFor(row, extra = "") {
  const parsed = parseRecords(row?.block || "")[0] || {};
  return [row?.title, parsed.title, parsed.decided, parsed.prediction, parsed.goal, extra].filter(Boolean).join("\n");
}
export const WAITING_GRILL_HOW = `In a chat where Grill is connected, tell your AI what you chose, for example “I’m going ahead”. It is saved here with a look-back date. A waiting grill is deleted after ${PENDING_KEEP_DAYS} days.`;

/** What the records switch and Delete all do to a waiting grill, said on the page next to each. */
export const RECORDS_OFF_DELETES_WAITING = "A grill still waiting for your call is deleted.";
export const RECORDS_OFF_NOTE = `Turning records off leaves the decisions already saved until you delete them. ${RECORDS_OFF_DELETES_WAITING}`;
export const DELETE_ALL_ALSO_WAITING = "It also removes any grill still waiting for your call.";

/** A judge kind that flags a source, a fact, or a figure. The flag is not proof it was wrong. */
export const FLAG_KINDS = Object.freeze(["unsupported-claim", "evidence-mismatch", "wrong-cost-model"]);

/** Up to two kinds, in the same order as the stored challenge lines. An unknown kind is blank. */
export function challengeKindList(challenges) {
  const list = Array.isArray(challenges) ? challenges.slice(0, 2) : [];
  return list.map((row) => {
    const kind = String(row && typeof row === "object" ? row.kind : "").trim().toLowerCase();
    return CHALLENGE_KINDS.includes(kind) ? kind : "";
  });
}

function impactTap(row) {
  return row?.impact === "changed" || row?.impact === "kept" ? row.impact : "";
}

function statedChange(row) {
  const parsed = parseRecords(row?.block || "")[0] || {};
  const decided = parseDecided(parsed.decided || row?.decided || "");
  const supersedes = String(parsed.supersedes || row?.supersedes || "").trim();
  return Boolean(decided.after) || Boolean(supersedes);
}

function flaggedKind(row) {
  const list = Array.isArray(row?.challengeKinds) ? row.challengeKinds : [];
  return list.some((kind) => FLAG_KINDS.includes(String(kind || "").trim().toLowerCase()));
}

/**
 * How often a grill changed the call. A Yes tap, an after mark, or a supersedes line counts.
 * A doesn't-hold verdict counts only after Yes. A No tap is kept, and stays out of the lines.
 * A source, fact, or figure kind is flagged, and is never a change.
 */
export function grillImpact(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const summary = { count: list.length, changed: 0, doubted: 0, unknown: 0, kept: 0, flagged: 0 };
  for (const row of list) {
    const tap = impactTap(row);
    const parsed = parseRecords(row?.block || "")[0] || {};
    const verdict = plainVerdict(parsed.verdict || row?.verdict || "");
    if (tap === "kept") summary.kept += 1;
    else if (tap === "changed" || statedChange(row)) summary.changed += 1;
    else if (verdict === "doesn't hold up") summary.doubted += 1;
    else summary.unknown += 1;
    if (flaggedKind(row)) summary.flagged += 1;
  }
  return summary;
}

/**
 * One quiet line under the impact headline. A zero count is left out.
 * Unknown means the impact tap is still unconfirmed. Called out is a doesn't-hold verdict
 * that is not yet a confirmed change. Flagged is a source, fact, or figure kind, and is not proof.
 */
export function impactDetailLine({ unknown = 0, doubted = 0, flagged = 0 } = {}) {
  const parts = [];
  if (unknown) parts.push(`${unknown} unknown (impact not confirmed)`);
  if (doubted) parts.push(`${doubted} called out (not a confirmed change)`);
  if (flagged) parts.push(`${flagged} flagged (not proof)`);
  return parts.join(" · ");
}

/** The impact block. Empty when there is no saved grill. A No tap adds no line. */
export function impactLines(rows) {
  const summary = grillImpact(rows);
  if (!summary.count) return [];
  const lines = [
    summary.changed
      ? `${summary.changed} of ${summary.count} ${summary.count === 1 ? "grill" : "grills"} changed the call.`
      : "No grill is marked as changing a call yet.",
  ];
  const detail = impactDetailLine(summary);
  if (detail) lines.push(detail);
  return lines;
}

export function encryptString(plain, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("key");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString("base64url");
}

export function decryptString(blob, key) {
  const buf = Buffer.from(String(blob), "base64url");
  if (buf.length < 29) throw new Error("cipher");
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf8");
}

export function keyFromEnv(env, name) {
  const raw = typeof env?.[name] === "string" ? env[name].trim() : "";
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

export function newJobCredential() {
  const id = randomBytes(16).toString("hex");
  const key = randomBytes(32);
  return { id, key, jobId: `g1.${id}.${key.toString("base64url")}` };
}

export function parseJobCredential(jobId) {
  const match = /^g1\.([0-9a-f]{32})\.([A-Za-z0-9_-]+)$/.exec(String(jobId || "").trim());
  if (!match) return null;
  const key = Buffer.from(match[2], "base64url");
  if (key.length !== 32) return null;
  return { id: match[1], key, jobId: String(jobId).trim() };
}

export function topChallengeLines(report, n = 3) {
  const re = /^### (\d+)\. ([^\n]+)\n+(?:> [^\n]*\n+)?([^\n]+)/gm;
  const out = [];
  let match;
  while ((match = re.exec(String(report || ""))) && out.length < n) {
    const line = `${match[1]}. ${match[2].trim()} — ${match[3].trim()}`;
    out.push(line);
  }
  return out;
}

export function recordFence(text) {
  const match = String(text || "").match(/```grill-record\n[\s\S]*?\n```/);
  return match ? match[0] : "";
}

export function linkChains(records) {
  const list = (records || []).map((row) => ({ ...row, replacesId: null, replacedByIds: [] }));
  const byStamp = new Map();
  const byId = new Map();
  const stampOf = (row) => `${row.date || ""} ${row.title || ""}`.trim().toLowerCase().replace(/[.!?]+$/, "");
  for (const row of list) {
    const stamp = stampOf(row);
    if (stamp) byStamp.set(stamp, row);
    if (row.id) byId.set(row.id, row);
  }
  const link = (row, prev) => {
    if (!prev || prev.id === row.id || row.replacesId) return;
    row.replacesId = prev.id;
    if (!prev.replacedByIds.includes(row.id)) prev.replacedByIds.push(row.id);
  };
  for (const row of list) {
    const needle = String(row.supersedes || "").trim().toLowerCase().replace(/[.!?]+$/, "");
    if (needle) link(row, byStamp.get(needle));
    const revisesId = String(row.revisesId || "").trim();
    if (revisesId) link(row, byId.get(revisesId));
  }
  return list;
}

/** Latest item in each revision chain. Earlier versions stay on the chain, folded under it. */
export function latestInChain(records) {
  return linkChains(records).filter((row) => !row.replacedByIds.length);
}

/** How many earlier versions sit under this item. */
export function earlierVersionCount(records, id) {
  const ids = chainIds(records, id);
  return Math.max(0, ids.length - 1);
}

export function earlierVersionsLine(count) {
  const n = Math.floor(Number(count) || 0);
  if (n <= 0) return "";
  return n === 1 ? "1 earlier version" : `${n} earlier versions`;
}

/** True when a stated choice landed within 24 hours of the grill. */
export function choiceWithin24h(createdAt, now = Date.now()) {
  const started = Date.parse(createdAt || "");
  const at = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(started) || !Number.isFinite(at) || at < started) return false;
  return at - started <= 24 * 60 * 60 * 1000;
}

export function chainIds(records, id) {
  const linked = linkChains(records);
  const byId = new Map(linked.map((row) => [row.id, row]));
  const seen = new Set();
  const stack = [id];
  while (stack.length) {
    const current = stack.pop();
    if (!current || seen.has(current) || !byId.has(current)) continue;
    seen.add(current);
    const row = byId.get(current);
    if (row.replacesId) stack.push(row.replacesId);
    for (const child of row.replacedByIds) stack.push(child);
  }
  return [...seen];
}

export function recordsForLookBack(saved, { records = "", now = Date.now() } = {}) {
  const paste = String(records || "");
  const parsed = parseRecords(paste);
  if (parsed.length) return { mode: "pasted", text: paste, parsed };
  const named = paste.trim();
  if (!named) {
    const due = dueForLookBack(saved, now);
    return { mode: "due", text: due.map((row) => row.block).join("\n\n"), rows: due };
  }
  const needle = named.toLowerCase();
  const rows = (saved || []).filter((row) => {
    const title = String(row.title || "").toLowerCase();
    return title && (needle.includes(title) || title.includes(needle));
  });
  return { mode: "named", text: rows.map((row) => row.block).join("\n\n"), rows };
}

// A look-back answered in chat.
// With one saved decision in view, one answer is that decision's answer. With two or more,
// the chat names each one, and an answer is saved only on the decision it names.

/** How many decisions one chat reply names. The page lists the rest. */
export const LOOKBACK_LIST_MAX = 5;

const LOOKBACK_NOTE_MAX = 2000;

function squash(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** A name without its case, spacing, closing full stop or cut-off mark, so two spellings of one title match. */
function nameKey(text) {
  return squash(text)
    .replace(/[….\s]+$/u, "")
    .toLowerCase();
}

/** How the chat names one saved decision: its title as the list shows it, and the day its look-back falls due. */
export function lookbackLabel(row) {
  const title = recordBrief(row);
  const day = formatDay(row?.review);
  return day ? `${title} (due ${day})` : title;
}

/**
 * The saved decisions a name points at. A name is a title, the label the chat showed, or a
 * date and a title. Only an exact match counts, so an answer never lands on a near miss.
 */
export function rowsNamed(rows, name) {
  const needle = nameKey(name);
  if (!needle) return [];
  return (rows || []).filter((row) => {
    const title = String(row?.title || "");
    if (!title.trim()) return false;
    return [title, shortDecision(title), recordBrief(row), lookbackLabel(row), `${row?.date || ""} ${title}`, `${row?.date || ""} ${recordBrief(row)}`].some((form) => nameKey(form) === needle);
  });
}

/**
 * The saved decisions one look-back call is about. Pasted records point at the saved
 * decisions with the same date and title. With nothing pasted they are the ones that are due,
 * or the ones a name matched. A name that fits a saved decision exactly wins over a loose match.
 */
export function lookBackTargets(saved, picked, name = "") {
  if (picked?.mode === "pasted") {
    const pasted = picked.parsed || [];
    return (saved || []).filter((row) => pasted.some((item) => item.date === row.date && item.title === row.title));
  }
  const rows = picked?.rows || [];
  if (picked?.mode !== "named") return rows;
  const exact = rowsNamed(saved, name);
  return exact.length ? exact : rows;
}

/** An answer split at its `title:` lines. Lines above the first title belong to no decision. */
export function titledAnswers(happened) {
  const answers = [];
  let current = null;
  for (const raw of String(happened || "").split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*]\s*/, "");
    const title = line.match(/^title\s*:\s*(.*)$/i);
    if (title) {
      current = { title: squash(title[1]), lines: [] };
      answers.push(current);
    } else if (current && line) current.lines.push(line);
  }
  return answers.filter((answer) => answer.title).map((answer) => ({ title: answer.title, text: answer.lines.join("\n") }));
}

/**
 * Which saved decisions an answer is saved on, and with which words.
 * One decision in view: the whole answer is its answer.
 * Two or more: a decision gets an answer only when the answer names it on a `title:` line,
 * and it gets only the lines under that title. An answer that names none is saved nowhere.
 * `unmatched` lists titles that fit no single decision in view.
 */
export function lookbackSaves(targets, happened) {
  const rows = targets || [];
  const whole = squash(happened).slice(0, LOOKBACK_NOTE_MAX);
  if (!whole || !rows.length) return { saves: [], unmatched: [] };
  if (rows.length === 1) return { saves: [{ row: rows[0], happened: whole, lines: String(happened) }], unmatched: [] };
  const saves = [];
  const unmatched = [];
  for (const answer of titledAnswers(happened)) {
    const named = rowsNamed(rows, answer.title);
    const words = squash(answer.text).slice(0, LOOKBACK_NOTE_MAX);
    if (named.length !== 1) unmatched.push(answer.title);
    else if (words && !saves.some((save) => save.row === named[0])) saves.push({ row: named[0], happened: words, lines: answer.text });
  }
  return { saves, unmatched };
}

/**
 * Write a look-back onto a saved record. `lookback.at` is the time of this edit, as it always
 * was, or the time already there when `keepAt` is set (a note keeps the time of the tap).
 * `lookbackFirstAt` is the time the record first got a look-back answer, from a chat
 * answer or a tap. A note on its own is not a look-back. It is set once and never moved:
 * a later edit, a second tap and a cleared note all leave it alone. Returns true only on that first time.
 */
export function setLookback(row, happened, now = Date.now(), { keepAt = false } = {}) {
  const when = new Date(now).toISOString();
  const before = row.lookback || null;
  const previousDone = Boolean(lookbackBody(before?.happened));
  const previousNoteOnly = Boolean(String(before?.happened || "").trim()) && !previousDone;
  // A record looked back before this field existed: the time it carries is the only one known.
  if (!row.lookbackFirstAt && previousDone) row.lookbackFirstAt = before.at || when;
  const words = String(happened || "");
  row.lookback = words.trim() ? { at: keepAt && before?.at ? before.at : when, happened: words } : null;
  if (row.lookback && before) {
    if (before.early === true) row.lookback.early = true;
    if (before.confirmed === true) row.lookback.confirmed = true;
  }
  if (!hasLookback(row)) return false;
  // A note on its own never counted as the first answer. The first real answer owns that time.
  if (previousNoteOnly || !row.lookbackFirstAt) {
    const first = !row.lookbackFirstAt;
    row.lookbackFirstAt = when;
    return first;
  }
  return false;
}

function lookbackLine(row) {
  return `${lookbackLabel(row)}: ${lookbackPromptFor(row)}`;
}

function lookbackLines(rows, { rank = false, now = Date.now() } = {}) {
  const ranked = rank ? rankDueLookbacks(rows, now) : null;
  const list = ranked && ranked.due.length ? [...ranked.lead, ...ranked.overflow] : [...(rows || [])];
  const lines = list.slice(0, LOOKBACK_LIST_MAX).map(lookbackLine);
  const more = list.length - lines.length;
  if (more > 0) lines.push(`${more} more ${more === 1 ? "is" : "are"} on ${PUBLIC_SITE_ORIGIN}/decisions`);
  return lines;
}

export const LOOKBACK_ASK_WHICH = "Say which one, and what happened.";
export const LOOKBACK_NOT_NAMED = "Nothing was saved. That answer did not name one of these decisions. Which one is it about?";
/** What the one-decision reply ends with when the answer was saved. */
export const LOOKBACK_SAVED = "Saved with your decision record.";

/** Several saved decisions are in view and nothing was said yet: one line each, by name. */
export function lookbackAskText(rows, now = Date.now()) {
  return [...lookbackLines(rows, { rank: true, now }), LOOKBACK_ASK_WHICH].join("\n");
}

/** An answer came in for several decisions and named none of them. Nothing is saved on a guess. */
export function lookbackWhichText(rows) {
  return [LOOKBACK_NOT_NAMED, ...lookbackLines(rows)].join("\n");
}

// The reading is written for the paste route, which stores nothing and says so. When an answer
// was saved, those words would be false, so they are taken out before the reply says "Saved".
const PASTE_STORES_NOTHING = "Nothing is stored. This reading stays in the chat.\n\n";
const PASTE_NOT_SCORED = "Nothing is stored. Those notes did not say whether each call came true, so nothing was scored.";
const NOT_SCORED = "Those notes did not say whether each call came true, so nothing was scored.";

function readingForSaved(reading, pasted) {
  const text = String(reading || "").replace(PASTE_STORES_NOTHING, "");
  if (text.includes(PASTE_NOT_SCORED)) return pasted ? text.replace(PASTE_NOT_SCORED, NOT_SCORED).trim() : `## Look back\n\n${NOT_SCORED}`;
  return (pasted ? text : text.split("\nStill to answer:")[0]).trim();
}

/**
 * The reply after an answer was saved on the one saved decision in view. It is the paste
 * route's reading, sentence for sentence, without that route's words about storing nothing.
 * The answer was stored, so the reply must not say otherwise. Nothing else is changed.
 */
export function lookbackSavedOneText(reading) {
  const text = String(reading || "").replace(PASTE_STORES_NOTHING, "").replace(PASTE_NOT_SCORED, NOT_SCORED);
  return `${text}\n\n${LOOKBACK_SAVED}`;
}

/**
 * The reply after an answer was saved while several saved decisions were in view. It says
 * which decisions the answer went on, which named titles fit none, and what is still open.
 */
export function lookbackSavedText({ reading = "", saved = [], unmatched = [], remaining = [], pasted = false } = {}) {
  const lines = [];
  const body = readingForSaved(reading, pasted);
  if (body) lines.push(body, "");
  lines.push("Saved with your decision record:", ...saved.map((row) => shortDecision(row?.title)));
  if (unmatched.length) {
    const names = unmatched.map((title) => `"${squash(title).slice(0, 120)}"`).join(", ");
    lines.push("", `Nothing was saved for ${names}. That title matches no single decision here.`);
  }
  if (remaining.length) lines.push("", "Still to answer:", ...lookbackLines(remaining));
  return lines.join("\n");
}

/**
 * What only the hosted grill tool says, after the text it shares with the installed tool.
 * Each sentence is here once. The shared text already covers the layers, deepen, the
 * first-use line and the scope rule, so this does not say them again.
 */
const HOSTED_GRILL_TAIL =
  "The judge is always picked by openrouter/auto, excluding only the company that wrote the write-up, when Grill can tell which that is. It never falls back to this chat's own model, for speed or cost, and it never pins a model. If the result is a job id, call grill_result with that job id right now, before you reply to the person, and keep calling until the verdict arrives. The first time, Grill asks whether to keep decision records before anything is sent: show that one question and the paragraph under it, and call again with keep_records true or false only after they answer Yes or No. A follow: line is a job id for you. Never show it.";

// The installed tool's description assumes Claude wrote the subject unless a setting says
// otherwise, and it describes a judge model named in settings. Neither is true of Grill in
// chat: the author comes from the app that connected, and there is no judge model setting.
// These are the installed sentences that hostedTools() swaps out. scripts/platformPolicy.test.mjs fails if
// one of them stops matching, so a change to the installed text cannot leave it in place here.
export const LOCAL_ONLY_OPENING =
  "Send a decision, plan or forecast to an outside AI judge: a model from a different company when Grill can tell which wrote it (Claude, unless set otherwise).";
export const HOSTED_OPENING =
  "Send a decision, plan or forecast to an outside AI judge. The judge is from a different company than the one whose model wrote it, when Grill can tell which that is. When it cannot, the verdict says so.";
export const LOCAL_ONLY_JUDGE_SETTING =
  "If Grill's settings name a judge model, that model is used, and it must be from a different company than the assistant that wrote the subject. A same-company pin is refused. Leave it blank to use Grill's default. ";

// The installed sentence forbids any disclaimer. An assistant's own rules may require one, so
// Grill in chat forbids it in Grill's text only, as HOSTED_INSTRUCTIONS already does.
export const LOCAL_ONLY_NO_ADDITIONS = "Do not add a fact list, a confidence question, a record, or a disclaimer.";
export const HOSTED_NO_ADDITIONS =
  "Do not add a fact list, a confidence question, or a record. Do not add a disclaimer to Grill's text.";

/**
 * Hosted chat only. OWN_PLAN_RULE sits far down a long tool description and near the end of
 * the initialize instructions, so a host can miss it and repeat Grill's closing line as a
 * menu. This sentence is placed near the top of both hosted surfaces. The installed local
 * tool does not use it.
 */
export const HOSTED_OWN_PLAN_HANDOFF =
  "If the subject is a plan or recommendation you wrote and the verdict is Shaky or Doesn't hold up: show Grill's text as written, including its closing line once, then after the run note add your own updated recommendation as one clear call (keep it, change it to X, or drop it), labelled as yours, then your What Grill changed section. If you then revise and grill again, still give that updated call first. Revising your own plan is not starting the decision. The closing line is there for the user to use if they want more; do not repeat it back to the user as a menu.";

// The installed grill description forbids adding a required question. Hosted chat keeps that
// ban, and names the one exception the handoff above requires after the run note.
export const LOCAL_ONLY_REQUIRED_QUESTION = "Do not add a required question.";
export const HOSTED_REQUIRED_QUESTION =
  "Do not add a required question, except your own updated recommendation and What Grill changed section after the run note when the rule above applies.";

/**
 * The quality check is a second place the write-up goes, and it is on unless the call turns
 * it off. The assistant is told here, in the tool description a reviewer reads.
 */
export const HOSTED_CHECK_DISCLOSURE =
  "By default a quality check by TypeSafe (a model called Jev) also gets the masked write-up and the judge's verdict and challenges. Pass quality_check: false only if the person asks to skip it.";

/**
 * Grill's text is relayed as written. What the assistant's own rules require is not
 * Grill's to forbid, so the rule covers Grill's text and says where the rest goes.
 */
export const OWN_DISCLOSURE_RULE =
  "Do not add a disclosure of your own to Grill's text. Anything your own rules require, say it separately, after the run note.";

/**
 * What the assistant reads from grill_look_back. A Grill account can read saved records, so
 * nothing has to be pasted. When several are due the result names them, and the assistant
 * passes back the one title the person picks, so an answer is saved on that record only.
 */
export const HOSTED_LOOK_BACK_DESCRIPTION =
  "Score decision records against what actually happened. If they have not said what happened, ask. With no records argument, read this account's saved records that are due. When several are due, the result lists them by title: ask which one they mean, then call again with that title in records and what happened in happened. With view changes, read all saved records and show where their calls changed after a challenge. With view waiting, list this account's waiting grills so the person can tidy them: brief title, date, verdict, source app, and id. When they chose to keep records, a look-back answer is saved on the one record in view, or, when several are, only on the record it names. The judge's verdict is not revised.";
export const HOSTED_LOOK_BACK_RECORDS =
  "Optional. Omit it to read the saved decisions that are due. Or the title of one saved decision, as the result listed it. Or one or more decision record blocks the person pasted.";

/** What the assistant reads from grill_result. The next step, if the job is still running, is another call. */
const HOSTED_RESULT_DESCRIPTION =
  "Collect a grill that returned a job id, or a later layer of one. This call waits up to 45 seconds. If it is still running, call grill_result again right now with the same job id, before you reply to the person. detail is brief, more, options, full, deepen, or provenance. Call detail deepen only when the person asks to deepen or go bigger. Call detail provenance only to write a lasting record of the grill, such as an audit log: put that one line in the record, not in the chat reply, unless the person asks which model judged. Call detail persona only when the person asks for a persona sim, and relay the prompt as written. Do not write a layer yourself.";

/**
 * One line for an agent's written audit record: which model judged, which company was
 * excluded, and when. The time joins it to the account's spend log, which keeps the same
 * model. It is for the record, not the chat note.
 *
 * `decorrelated` is a routing check: the judge came from a different company than the
 * declared author. It does not measure whether their errors differ. With no author declared
 * there was nothing to check against, so the line says `not verified`, never `yes`.
 */
export function provenanceLine(parsed, at) {
  const served = typeof parsed?.servedModel === "string" && parsed.servedModel.trim() ? parsed.servedModel.trim() : "unattributable";
  const author = typeof parsed?.declaredAuthor === "string" && parsed.declaredAuthor.trim() ? parsed.declaredAuthor.trim() : "anthropic";
  const excluded = author === "none" ? "none" : author;
  const decorrelated = parsed?.decorrelated !== true ? "no" : author === "none" ? "not verified" : "yes";
  const when = at instanceof Date && !Number.isNaN(at.getTime()) ? at.toISOString().replace(/\.\d{3}Z$/, "Z") : "unknown";
  return `Judge: ${served} · excluded: ${excluded} · decorrelated: ${decorrelated} · at: ${when}`;
}

/** What grill_result says when a job id has no stored result and nothing is running for it. */
export const NO_JOB_TEXT =
  "No result for that job id: the grill ended without one, or it finished more than 15 minutes ago. Call grill again with the same write-up. Do not ask the person for a job id.";

/** The tool result while a hosted job is still running. The next step is another grill_result call. */
export function hostedStillRunningText(jobId) {
  const id = String(jobId);
  return `Still grilling (job ${id}). Before you reply to the person, call grill_result again right now with job_id "${id}". Do not ask the person to check. That call waits up to 45 seconds, then returns the report or this same line.`;
}

/** Same clerk / show-first text as the local server, plus the hosted account fields. */
export function hostedTools() {
  const [grill, result, look, feedback] = buildGrillTools({ checkOn: true });
  const localDisclosure =
    /The first time you use Grill with this person, say once\b.*?Do not mention a score, a balance, or a quote check\. /;
  const hostedDisclosure =
    `${OWN_DISCLOSURE_RULE} If the result starts with the outside-judge sentence, show it once. Later results leave it off. Every result ends with a two-line run note (models and time, then privacy), after the closing line. Show it as written. Never drop the run note. Never put it before the verdict. ${INDEPENDENCE_RELAY} ${HOSTED_CHECK_DISCLOSURE} Do not mention a Jev score or a quote check. `;
  // Hosted hints are set here, not copied from the local tools. A local look-back stores
  // nothing, and a local grill does not write an account. OpenAI's review reads all three,
  // and the MCP defaults (read-only false, destructive true, open-world true) are wrong for
  // a tool that only reads. grill reaches the judge and only adds. grill_result only reads
  // a stored layer. grill_look_back can overwrite a saved look-back. grill_decided can replace a record.
  return [
    {
      ...grill,
      description: `${grill.description
        .replace(LOCAL_ONLY_OPENING, HOSTED_OPENING)
        .replace(`${HOSTED_OPENING} `, `${HOSTED_OPENING} ${HOSTED_OWN_PLAN_HANDOFF} `)
        .replace(localDisclosure, hostedDisclosure)
        .replace(LOCAL_ONLY_NO_ADDITIONS, HOSTED_NO_ADDITIONS)
        .replace(LOCAL_ONLY_REQUIRED_QUESTION, HOSTED_REQUIRED_QUESTION)
        .replace(LOCAL_ONLY_JUDGE_SETTING, "")} ${HOSTED_GRILL_TAIL}`,
      annotations: { title: "Grill a decision", readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      inputSchema: {
        ...grill.inputSchema,
        properties: {
          ...grill.inputSchema.properties,
          author: {
            ...grill.inputSchema.properties.author,
            description:
              "Optional. The model family that wrote the subject, for example openai, anthropic, google or x-ai. That family is excluded from judging. Set it to your own family when you know it.",
          },
          quality_check: {
            ...grill.inputSchema.properties.quality_check,
            description: "Optional. false skips the TypeSafe quality check for this grill only, when the person asks.",
          },
          keep_records: {
            type: "boolean",
            description:
              "Only after the person answers. true keeps decision records on their Grill account. false does not. Omit it until they have answered, so nothing is sent first.",
          },
          supersedes: {
            type: "string",
            description:
              "Only when the person says this choice replaced an earlier one. The earlier record's date and title, in their words. Omit it on a re-run.",
          },
          changed: {
            type: "string",
            description:
              "Only together with supersedes, in their words: evidence, goals, context, or reweighed, then a few words. Never invent it.",
          },
        },
      },
    },
    {
      ...result,
      description: HOSTED_RESULT_DESCRIPTION,
      annotations: { title: "Collect a grill", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      inputSchema: {
        ...result.inputSchema,
        properties: {
          ...result.inputSchema.properties,
          detail: {
            ...result.inputSchema.properties.detail,
            enum: [...result.inputSchema.properties.detail.enum, "provenance", "persona"],
            description: `${result.inputSchema.properties.detail.description} provenance is one line naming the judge model, for a written record only. persona returns a ready-to-paste persona sim prompt, only when the person asks for one.`,
          },
        },
      },
    },
    {
      ...look,
      description: HOSTED_LOOK_BACK_DESCRIPTION,
      annotations: { title: "Look back", readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      inputSchema: {
        type: "object",
        properties: {
          ...look.inputSchema.properties,
          records: { ...look.inputSchema.properties.records, description: HOSTED_LOOK_BACK_RECORDS },
          view: {
            ...look.inputSchema.properties.view,
            enum: ["score", "changes", "waiting"],
            description:
              "Optional. score is the usual look-back. changes is for 'what has Grill done for me?'. waiting lists this account's waiting grills, for 'tidy my waiting grills': brief title, date, verdict, source app, and id. Relay it as written.",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "grill_decided",
      title: "Add what you decided",
      description:
        "Save a decision record after the person states a choice, including a quick take. Pass their words as decided. Confidence is optional: omit it if they did not say a percent, and do not ask. Omit record_ref to use the latest grill they have not answered. Never invent the choice. If they never answer, do not call this. pick is only when they chose one of the four quick picks, or no look-back needed to tidy a waiting grill. not sure yet saves nothing. no look-back needed keeps the waiting grill, with no choice and no look-back, and never deletes it. Name that grill by id or brief title in record_ref, or several in record_refs. If a title matches more than one, nothing changes and the matches are listed.",
      inputSchema: {
        type: "object",
        properties: {
          record_ref: {
            type: "string",
            description: "Optional. A saved record's date and title, its brief title, or its id. For no look-back needed, the waiting grill's id or brief title. Omit it to save the latest grill they have not answered.",
          },
          record_refs: {
            type: "array",
            items: { type: "string" },
            description: "Optional. Several waiting grill ids or brief titles, only with pick no look-back needed. If any title matches more than one, nothing changes.",
          },
          decided: { type: "string", description: "What they chose, in their words. Omit it only for pick no look-back needed or not sure yet." },
          confidence: {
            type: "string",
            description: "Optional. How sure they are, only if that same reply said so, such as 70%. Omit it when they did not, and do not ask.",
          },
          prediction: {
            type: "string",
            description: "Only if they stated a prediction and it is not already in the decision. Do not invent one.",
          },
          proposed_by: {
            type: "string",
            enum: ["ai", "me"],
            description:
              "Optional. ai when an assistant first recommended the call that was grilled, me when it was the person's own. Set it only when they have already said which. Omit it otherwise.",
          },
          after: {
            type: "string",
            description: "Optional. Only when they changed the call because of a challenge: the challenge number, such as 2, or falsifier. Omit it when the call went ahead as stated.",
          },
          pick: {
            type: "string",
            enum: [...QUICK_PICKS, "no look-back needed"],
            description:
              "Only when they chose one of the four quick picks: going ahead, changing it, dropping it, or not sure yet. Or no look-back needed, to tidy one or more waiting grills. Set decided from what they already said. not sure yet saves nothing. no look-back needed does not need decided. Omit pick otherwise.",
          },
        },
        additionalProperties: false,
      },
      annotations: { title: "Add what you decided", readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
      ...feedback,
      annotations: { title: "Tell Grill how this grill was", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "grill_usage",
      title: "See your Grill usage",
      description:
        "Read this account's own Grill usage: grills today, this calendar month and last calendar month, Grill AI cost this month against the monthly limit, what remains, and a month-end figure from the pace so far. Call this when they ask how many grills they have run, what they are spending on Grill, how close they are to their limit, or what a month is likely to cost. No inputs. This is Grill's own usage and AI cost, not anything else on their model-provider bill. Read-only. Does not start a grill.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { title: "See your Grill usage", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
  ];
}

/**
 * ChatGPT's MCP client sends this name on initialize. Tool calls may omit it and
 * send the User-Agent `openai-mcp/1.0.0 (ChatGPT)` instead. sourceAppFromClient
 * maps the name and that agent to sourceApp chatgpt. The OAuth redirect does too.
 */
export const CHATGPT_MCP_CLIENT_NAME = "openai-mcp";

/** What grill_decided says for the pick that saves nothing. One short sentence. */
export const PICK_UNSURE_TEXT = "Nothing saved. We can leave it there.";

/** One short footer for an account that already keeps records. Not a question. */
export const YOUR_GRILLS_FOOTER = `Your saved grills: ${PUBLIC_SITE_ORIGIN}/decisions`;

/** Footer after a verdict. Waiting drafts add a count; zero waiting keeps the plain link. */
export function yourGrillsFooter(waiting = 0) {
  const n = Math.floor(Number(waiting) || 0);
  if (n < 1) return YOUR_GRILLS_FOOTER;
  const count = n === 1 ? "1 waiting for your call" : `${n} waiting for your call`;
  return `Your saved grills: ${count} · ${PUBLIC_SITE_ORIGIN}/decisions`;
}

/**
 * After the run note, only when this account already keeps records. Off, unset,
 * or any other value leaves the text unchanged. The line is not stored on the
 * decision and it does not ask the person to save a choice.
 */
export function withYourGrillsFooter(text, records, waiting = 0) {
  const body = String(text ?? "");
  const footer = yourGrillsFooter(waiting);
  if (records !== "keep" || !body.trim() || body.includes(footer) || body.includes(YOUR_GRILLS_FOOTER)) return body;
  return `${body.replace(/\s+$/, "")}\n\n${footer}\n`;
}

export const HOSTED_INSTRUCTIONS = [
  "Grill sends the decision as the person stated it to an outside judge picked by openrouter/auto.",
  HOSTED_OWN_PLAN_HANDOFF,
  "Exclude only the company that wrote the write-up. Never use this chat's own model as the judge, and never pin a model, including for speed or cost.",
  "Do not rewrite the decision, do not add your own case against, and do not wait for an OK.",
  "Ask at most one short question, and only if the decision is truly unclear, such as what the goal is.",
  "The first time, grill asks whether to keep decision records before anything is sent. Relay that one question and the paragraph under it, and call again with keep_records true or false only after they answer.",
  `If the result starts with the outside-judge sentence, show that one line once, and do not repeat it later. ${OWN_DISCLOSURE_RULE} Every result ends with a two-line run note (models and time, then privacy), after the closing line. Show it as written. Never drop the run note. Never put it before the verdict. ${INDEPENDENCE_RELAY}`,
  "If grill returns a job id, call grill_result right now with that job id, before you reply to the person, and keep calling until the note arrives. Do not ask the person to check, and do not ask them for a job id.",
  "If three grills are still running, wait about 2 minutes and call grill again yourself. Do not ask the person for a job id.",
  "Relay layer 1 as written. It is at most 50 words, plus one line of at most 25 words after the verdict: The question that would change this. Never put that line before the verdict. Do not add a required question, a fact list, a confidence question, or a line of your own, except your own updated recommendation and What Grill changed section after the run note when the rule above applies. It already ends with the next-step line. When that line includes Going ahead, changing it, not doing it, or skip?, ask it once, as optional. Never recommend an answer. Skip means do not call grill_decided. Do not ask it again on a revision of a grill they already answered, or later in the same revision chain.",
  "When the note has a line that starts with Look back on, show that one line after the verdict. It is optional. Do not add one when it is not there. Never on a quick or bulk grill.",
  "When they say more, why, or what else, call grill_result with detail more. When they say options, help me decide, or they are stuck, call grill_result with detail options. When they say full report, call grill_result with detail full. Call grill_result with detail deepen only when the person asks to deepen or go bigger. Do not call it on a quick or bulk grill, and do not ask them to. Pass job_id if you have one. A follow: line is a job id for you. Never show it. Do not write a layer yourself.",
  "Never present an answer as Grill's, or label it a Grill verdict, unless grill or grill_result returned it in this conversation; if the tool isn't available or fails, say Grill didn't run instead of imitating it.",
  "Do not add a model name of your own, and do not show a record, a Jev score, a quote check, or format rules. Do not add a disclaimer to Grill's text.",
  "Call grill_result with detail provenance only when you are writing a lasting record of the grill, such as an audit log. Put that one line in the record, not in your reply, unless the person asks which model judged.",
  "When the result includes the optional persona sim line, show that one line as written, after the run note. Do not add one when it is not there. When they say persona sim, call grill_result with detail persona and relay the prompt as written. Do not write a persona sim prompt yourself.",
  "When the result includes the Your saved grills line, show that one line as written, after the run note. Do not add one when it is not there.",
  "The verdict never becomes the decision. If they ask whether they should do it, hand the choice back and name the cheap test.",
  "When they state a choice, such as do it, yes, keep it, delay, going ahead, changing it, or not doing it, call grill_decided with their words. Confidence is optional. Omit it if they did not say a percent, and do not ask. Relay the confirmation as written, and sometimes one more line saying earlier calls are due for a look-back. If they never answer, or they skip, do not call it, and there is no record and no look-back.",
  "Add supersedes and changed only when they say the choice changed, in their words. A re-run with nothing changed leaves those off.",
  "When they say look back, call grill_look_back and relay what it returns. With a Grill account it can read saved records, so they do not have to paste. When it lists several decisions, ask which one they mean, then call it again with that title in records and what happened in happened.",
  "When they ask to tidy waiting grills, call grill_look_back with view waiting and relay the list. To mark one or more as no look-back needed, call grill_decided with pick no look-back needed and the id or brief title. If a title matches more than one, change nothing and list the matches. Never delete a grill this way.",
  "When they ask what Grill has done for them, call grill_look_back with view changes and relay it as written.",
  "When they ask how many grills they have run, what they are spending on Grill, how close they are to their limit, or what a month is likely to cost, call grill_usage and relay what it returns.",
  FEEDBACK_POINTER,
  SCOPE_GUARD,
  OWN_PLAN_RULE,
  SOLID_LOOP_RULE,
  SESSION_TALLY_RULE,
].join(" ");

/** A tiny Redis used by tests. Production talks to Upstash over fetch instead. */
export function createMemoryRedis() {
  const strings = new Map();
  const sets = new Map();
  const zsets = new Map();
  const lists = new Map();
  const hashes = new Map();
  const expiry = new Map();
  const live = (key) => {
    const exp = expiry.get(key);
    if (exp && Date.now() > exp) {
      strings.delete(key);
      sets.delete(key);
      zsets.delete(key);
      lists.delete(key);
      hashes.delete(key);
      expiry.delete(key);
      return false;
    }
    return true;
  };
  return {
    command(args) {
      const op = String(args[0] || "").toUpperCase();
      const key = args[1] === undefined ? "" : String(args[1]);
      if (key) live(key);
      switch (op) {
        case "EVAL": {
          const script = args[1];
          const nkeys = String(args[2]);
          if (script === COUNT_ONCE_SCRIPT && nkeys === "3") {
            const [mark, counter, owner] = [String(args[3]), String(args[4]), String(args[5])];
            live(mark);
            live(counter);
            live(owner);
            // Mirrors the script step by step: EXISTS the account, EXISTS the mark, INCR (which errors
            // on a counter that is not an integer, as Redis does, before anything is written), then
            // SET the mark.
            if (!strings.has(owner)) return 0;
            if (strings.has(mark)) return 0;
            const was = strings.has(counter) ? strings.get(counter) : "0";
            if (!/^-?\d+$/.test(was)) throw new Error("ERR value is not an integer or out of range");
            const next = Number(was) + 1;
            strings.set(counter, String(next));
            strings.set(mark, "1");
            return next;
          }
          if (script === TOUCH_REVIEW_KEY_SCRIPT && nkeys === "2") {
            const recordKey = String(args[3]);
            const indexKey = String(args[4]);
            const hash = String(args[5]);
            const lastUsed = String(args[6]);
            live(recordKey);
            live(indexKey);
            if (!strings.has(recordKey)) return 0;
            if (!sets.get(indexKey)?.has(hash)) return 0;
            let row;
            try {
              row = JSON.parse(strings.get(recordKey));
            } catch {
              return 0;
            }
            if (!row || row.hash !== hash) return 0;
            row.lastUsedAt = lastUsed;
            const encoded = JSON.stringify(row);
            strings.set(recordKey, encoded);
            return encoded;
          }
          if (script === RESERVE_RUNNING_SCRIPT && nkeys === "1") {
            const runningKey = String(args[3]);
            const limit = Number(args[4]);
            const jobId = String(args[5]);
            const ttl = Number(args[6]);
            live(runningKey);
            if ((sets.get(runningKey)?.size || 0) >= limit) return 0;
            const set = sets.get(runningKey) || new Set();
            set.add(jobId);
            sets.set(runningKey, set);
            if (Number.isFinite(ttl) && ttl > 0) expiry.set(runningKey, Date.now() + ttl * 1000);
            return 1;
          }
          if (script === RESERVE_CHECKS_SCRIPT && nkeys === "2") {
            const dayKey = String(args[3]);
            const monthKey = String(args[4]);
            const dayLimit = Number(args[5]);
            const monthLimit = Number(args[6]);
            const dayTtl = Number(args[7]);
            const monthTtl = Number(args[8]);
            live(dayKey);
            live(monthKey);
            const day = Number(strings.get(dayKey) || 0);
            const month = Number(strings.get(monthKey) || 0);
            if (day >= dayLimit) return 0;
            if (monthLimit > 0 && month >= monthLimit) return 0;
            strings.set(dayKey, String(day + 1));
            strings.set(monthKey, String(month + 1));
            if (dayTtl > 0) expiry.set(dayKey, Date.now() + dayTtl * 1000);
            if (monthTtl > 0) expiry.set(monthKey, Date.now() + monthTtl * 1000);
            return 1;
          }
          if (script === RELEASE_CHECKS_SCRIPT && nkeys === "2") {
            const dayKey = String(args[3]);
            const monthKey = String(args[4]);
            live(dayKey);
            live(monthKey);
            const day = Number(strings.get(dayKey) || 0);
            const month = Number(strings.get(monthKey) || 0);
            if (day > 0) strings.set(dayKey, String(day - 1));
            if (month > 0) strings.set(monthKey, String(month - 1));
            return 1;
          }
          throw new Error("memory redis: unsupported EVAL script");
        }
        case "GET":
          return strings.has(key) ? strings.get(key) : null;
        case "EXISTS": {
          let n = 0;
          for (const k of args.slice(1).map(String)) {
            live(k);
            if (strings.has(k) || sets.has(k) || zsets.has(k) || lists.has(k) || hashes.has(k)) n += 1;
          }
          return n;
        }
        case "SET": {
          const nx = args.some((value, index) => index > 2 && String(value).toUpperCase() === "NX");
          if (nx && strings.has(key)) return null;
          strings.set(key, String(args[2]));
          const ex = args.findIndex((value, index) => index > 2 && String(value).toUpperCase() === "EX");
          if (ex >= 0) expiry.set(key, Date.now() + Number(args[ex + 1]) * 1000);
          return "OK";
        }
        case "DEL": {
          const had = strings.delete(key) || sets.delete(key) || zsets.delete(key) || lists.delete(key) || hashes.delete(key);
          expiry.delete(key);
          return had ? 1 : 0;
        }
        case "INCR": {
          const next = (Number(strings.get(key)) || 0) + 1;
          strings.set(key, String(next));
          return next;
        }
        case "INCRBY": {
          const next = (Number(strings.get(key)) || 0) + Number(args[2]);
          strings.set(key, String(next));
          return next;
        }
        case "RPUSH": {
          const list = lists.get(key) || [];
          for (const value of args.slice(2)) list.push(String(value));
          lists.set(key, list);
          return list.length;
        }
        case "LTRIM": {
          const list = lists.get(key) || [];
          const len = list.length;
          let start = Number(args[2]);
          let stop = Number(args[3]);
          if (start < 0) start = Math.max(0, len + start);
          if (stop < 0) stop = len + stop;
          lists.set(key, list.slice(start, stop + 1));
          return "OK";
        }
        case "LRANGE": {
          const list = lists.get(key) || [];
          const len = list.length;
          let start = Number(args[2]);
          let stop = Number(args[3]);
          if (start < 0) start = Math.max(0, len + start);
          if (stop < 0) stop = len + stop;
          return list.slice(start, stop + 1);
        }
        case "LINDEX": {
          const list = lists.get(key) || [];
          const at = Number(args[2]);
          return list[at < 0 ? list.length + at : at] ?? null;
        }
        case "HINCRBY": {
          const hash = hashes.get(key) || new Map();
          const next = (Number(hash.get(String(args[2]))) || 0) + Number(args[3]);
          hash.set(String(args[2]), String(next));
          hashes.set(key, hash);
          return next;
        }
        case "HSET": {
          const hash = hashes.get(key) || new Map();
          const added = hash.has(String(args[2])) ? 0 : 1;
          hash.set(String(args[2]), String(args[3]));
          hashes.set(key, hash);
          return added;
        }
        case "HSETNX": {
          const hash = hashes.get(key) || new Map();
          if (hash.has(String(args[2]))) return 0;
          hash.set(String(args[2]), String(args[3]));
          hashes.set(key, hash);
          return 1;
        }
        case "HGET":
          return hashes.get(key)?.get(String(args[2])) ?? null;
        case "HDEL":
          return hashes.get(key)?.delete(String(args[2])) ? 1 : 0;
        case "HGETALL": {
          // The same shape Upstash answers with: field, value, field, value.
          const flat = [];
          for (const [field, value] of hashes.get(key) || []) flat.push(field, value);
          return flat;
        }
        case "EXPIRE": {
          const nx = args.slice(3).some((part) => String(part).toUpperCase() === "NX");
          if (nx && expiry.has(key)) return 0;
          expiry.set(key, Date.now() + Number(args[2]) * 1000);
          return 1;
        }
        case "TTL": {
          if (!strings.has(key) && !sets.has(key) && !zsets.has(key) && !lists.has(key) && !hashes.has(key)) return -2;
          const exp = expiry.get(key);
          if (!exp) return -1;
          return Math.max(0, Math.ceil((exp - Date.now()) / 1000));
        }
        case "SADD": {
          const set = sets.get(key) || new Set();
          set.add(String(args[2]));
          sets.set(key, set);
          return 1;
        }
        case "SREM": {
          const set = sets.get(key);
          if (!set) return 0;
          return set.delete(String(args[2])) ? 1 : 0;
        }
        case "PFADD": {
          // Exact stand-in for a HyperLogLog in tests: a set of members, read back only as a count.
          const set = sets.get(key) || new Set();
          const before = set.size;
          for (const value of args.slice(2)) set.add(String(value));
          sets.set(key, set);
          return set.size > before ? 1 : 0;
        }
        case "PFCOUNT": {
          const union = new Set();
          for (const name of args.slice(1)) {
            live(String(name));
            for (const value of sets.get(String(name)) || []) union.add(value);
          }
          return union.size;
        }
        case "SCARD":
          return sets.get(key)?.size || 0;
        case "SMEMBERS":
          return [...(sets.get(key) || [])];
        case "SCAN": {
          const cursor = String(args[1] ?? "0");
          if (cursor !== "0") return ["0", []];
          const matchAt = args.findIndex((value, index) => index > 1 && String(value).toUpperCase() === "MATCH");
          const match = matchAt >= 0 ? String(args[matchAt + 1]) : "*";
          const pattern = new RegExp(`^${match.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
          const keys = [];
          for (const name of strings.keys()) {
            if (!live(name)) continue;
            if (pattern.test(name)) keys.push(name);
          }
          return ["0", keys];
        }
        case "SISMEMBER":
          return sets.get(key)?.has(String(args[2])) ? 1 : 0;
        case "ZADD": {
          const member = String(args[3]);
          const list = (zsets.get(key) || []).filter((row) => row.member !== member);
          list.push({ score: Number(args[2]), member });
          list.sort((a, b) => a.score - b.score);
          zsets.set(key, list);
          return 1;
        }
        case "ZRANGE":
          return (zsets.get(key) || []).map((row) => row.member);
        case "ZREM": {
          const list = zsets.get(key) || [];
          const next = list.filter((row) => row.member !== String(args[2]));
          zsets.set(key, next);
          return list.length - next.length;
        }
        default:
          throw new Error(`redis ${op}`);
      }
    },
  };
}

/**
 * "Your habits" on /decisions: how the person answers grills, counted from what the account
 * already holds (saved records and undecided drafts). Shown only to that person. Nothing here
 * is stored, logged or counted for the operator; it is recomputed on each page load.
 */
export function decisionHabits({ records = [], waiting = 0, now = Date.now() } = {}) {
  const today = new Date(now).toISOString().slice(0, 10);
  const decided = records.length;
  const withConfidence = records.filter((row) => {
    const parsed = parseRecords(row.block || "")[0];
    return parsed && confidenceValue(parsed.confidence) != null;
  }).length;
  const changedCourse = records.filter((row) => String(row.supersedes || "").trim()).length;
  const due = records.filter((row) => row.review && row.review <= today).length;
  const lookedBack = records.filter(hasLookback).length;
  let prompt = "";
  if (waiting > decided) prompt = "Most of your grills end without a choice. One line saying what you chose, after the verdict, is what makes a look-back possible.";
  else if (decided && withConfidence * 2 < decided) prompt = "You rarely say how sure you are. A rough percent makes a look-back show whether your confidence matches what happens.";
  else if (due > lookedBack) prompt = `${due - lookedBack} look-back${due - lookedBack === 1 ? " is" : "s are"} due. Say "look back" in your chat.`;
  return { decided, waiting, withConfidence, changedCourse, due, lookedBack, prompt };
}

/**
 * Saved records whose look-back date has come and that have no look-back yet, oldest date first.
 * A reminder points only at these. A record already looked back is done.
 */
export function dueForLookBack(rows, now = Date.now()) {
  const today = isoDay(now);
  return latestInChain(rows || [])
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(String(row?.review || "")) && row.review <= today && (!hasLookback(row) || unconfirmedEarly(row)))
    .sort((a, b) => (a.review < b.review ? -1 : a.review > b.review ? 1 : 0));
}

/** Due look-backs that a reminder may push. Low-stakes records stay on /decisions and stay out of the push. */
export function dueForNudge(rows, now = Date.now()) {
  return dueForLookBack(rows, now).filter((row) => stakesOf(row, now) !== "low");
}

/**
 * Lead with at most three due decisions, high-stakes first. If fewer than three
 * high-stakes rows are due, fill the lead from the remaining due rows so the page
 * still shows work instead of collapsing every normal-stakes look-back.
 */
export function rankDueLookbacks(rows, now = Date.now()) {
  const due = dueForLookBack(rows, now);
  const high = due.filter((row) => stakesOf(row, now) === "high");
  const rest = due.filter((row) => stakesOf(row, now) !== "high");
  const lead = [...high, ...rest].slice(0, DUE_LEAD_MAX);
  const leadIds = new Set(lead.map((row) => row.id));
  return {
    lead,
    overflow: due.filter((row) => !leadIds.has(row.id)),
    due,
  };
}

/** This week holds at most three cards. At most two of those slots can be pinned. */
export const THIS_WEEK_MAX = 3;
export const THIS_WEEK_PIN_MAX = 2;

/**
 * A week is a UTC ISO week: Monday 00:00 UTC through the next Monday.
 * "Not this week" stores the next Monday as skipUntil. The card stays out while
 * today's UTC day is strictly before that date, and it can return on that Monday.
 */
export function nextWeekStartDay(now = Date.now()) {
  const date = new Date(typeof now === "number" ? now : Date.parse(now));
  const weekday = date.getUTCDay();
  const daysUntilMonday = weekday === 0 ? 1 : 8 - weekday;
  return isoDay(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + daysUntilMonday));
}

export function skippedThisWeek(row, now = Date.now()) {
  const until = String(row?.skipUntil || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return false;
  return isoDay(now) < until;
}

const VERDICT_WEAKNESS = Object.freeze({
  "doesn't hold up": 0,
  "doesnt hold up": 0,
  shaky: 1,
  "solid if": 2,
  "quick take": 3,
  solid: 4,
});

/** Weaker verdicts sort first. An unknown verdict sorts after solid. */
export function verdictWeakness(verdict) {
  const key = String(verdict || "").trim().toLowerCase();
  return Object.hasOwn(VERDICT_WEAKNESS, key) ? VERDICT_WEAKNESS[key] : 5;
}

function stakesRank(row, now) {
  const stakes = stakesOf(row, now);
  if (stakes === "high") return 0;
  if (stakes === "low") return 2;
  return 1;
}

function recencyMs(row) {
  const created = Date.parse(row?.createdAt || "");
  if (Number.isFinite(created)) return created;
  const day = String(row?.date || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return Date.parse(`${day}T00:00:00Z`);
  return 0;
}

/** Waiting grills: stakes, then weaker verdicts, then most recent. */
export function rankWaitingGrills(drafts, now = Date.now()) {
  return [...(drafts || [])].sort((a, b) => {
    const stakes = stakesRank(a, now) - stakesRank(b, now);
    if (stakes) return stakes;
    const verdict = verdictWeakness(a?.verdict) - verdictWeakness(b?.verdict);
    if (verdict) return verdict;
    return recencyMs(b) - recencyMs(a);
  });
}

function dueAfterSkip(records, now) {
  const open = (records || []).filter((row) => !skippedThisWeek(row, now));
  const due = dueForLookBack(open, now);
  const high = due.filter((row) => stakesOf(row, now) === "high");
  const rest = due.filter((row) => stakesOf(row, now) !== "high");
  return [...high, ...rest];
}

/**
 * This week's cards. Pinned due look-backs and pinned waiting grills take slots
 * first, at most two. Remaining slots fill with due look-backs in the existing
 * stakes ranking, then waiting grills. A skipped card stays out until skipUntil.
 */
export function rankThisWeek({ records = [], drafts = [], now = Date.now() } = {}) {
  const due = dueAfterSkip(records, now);
  const waiting = rankWaitingGrills(
    (drafts || []).filter((row) => !skippedThisWeek(row, now)),
    now,
  );
  const dueIds = new Set(due.map((row) => row.id));
  const pinned = [...due.filter((row) => row.pinned === true), ...waiting.filter((row) => row.pinned === true)].slice(0, THIS_WEEK_PIN_MAX);
  const pinnedIds = new Set(pinned.map((row) => row.id));
  const cards = [];
  for (const row of pinned) cards.push({ row, kind: dueIds.has(row.id) ? "due" : "waiting" });
  for (const row of due) {
    if (cards.length >= THIS_WEEK_MAX) break;
    if (pinnedIds.has(row.id)) continue;
    cards.push({ row, kind: "due" });
  }
  for (const row of waiting) {
    if (cards.length >= THIS_WEEK_MAX) break;
    if (pinnedIds.has(row.id)) continue;
    cards.push({ row, kind: "waiting" });
  }
  return { cards: cards.slice(0, THIS_WEEK_MAX), due, waiting };
}

export function pinnedThisWeekCount({ records = [], drafts = [], now = Date.now() } = {}) {
  const due = dueAfterSkip(records, now);
  const waiting = (drafts || []).filter((row) => !skippedThisWeek(row, now));
  return [...due, ...waiting].filter((row) => row.pinned === true).length;
}

function titleKey(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Group only exact duplicate titles and linked revisions. Near matches stay apart.
 * Each item is { id, title, kind, replacesId, replacedByIds }.
 */
export function groupExactAndLinked(items) {
  const list = (items || []).map((item) => ({ ...item }));
  const parent = new Map(list.map((item) => [item.id, item.id]));
  const find = (id) => {
    let current = id;
    while (parent.get(current) && parent.get(current) !== current) current = parent.get(current);
    return current;
  };
  const union = (a, b) => {
    const left = find(a);
    const right = find(b);
    if (left && right && left !== right) parent.set(right, left);
  };
  const byId = new Map(list.map((item) => [item.id, item]));
  for (const item of list) {
    if (item.replacesId && byId.has(item.replacesId)) union(item.id, item.replacesId);
    for (const child of item.replacedByIds || []) {
      if (byId.has(child)) union(item.id, child);
    }
  }
  const byTitle = new Map();
  for (const item of list) {
    const key = titleKey(item.title);
    if (!key) continue;
    if (!byTitle.has(key)) byTitle.set(key, item.id);
    else union(item.id, byTitle.get(key));
  }
  const groups = [];
  const index = new Map();
  for (const item of list) {
    const root = find(item.id);
    if (!index.has(root)) {
      index.set(root, groups.length);
      groups.push([]);
    }
    groups[index.get(root)].push(item);
  }
  return groups;
}

function firstChallengeText(item) {
  const list = Array.isArray(item?.challenges) ? item.challenges : [];
  const first = String(list[0] || "").replace(/\s+/g, " ").trim();
  return first.replace(/^\d+\.\s*/, "");
}

function storedFalsifier(item) {
  const parsed = parseRecords(item?.block || "")[0] || {};
  return String(item?.falsifier || parsed.falsifier || "").replace(/\s+/g, " ").trim();
}

/** Ready prompt from stored fields only. No model call. */
export function digInPrompt(item) {
  const parsed = parseRecords(item?.block || "")[0] || {};
  const decision = String(item?.title || parsed.title || "").replace(/\s+/g, " ").trim();
  const verdict = String(item?.verdict || parsed.verdict || "").replace(/\s+/g, " ").trim();
  const cheap = storedFalsifier(item);
  const challenge = firstChallengeText(item);
  const choice = statedChoiceLine(item);
  return [
    `Decision: ${decision}`,
    choice,
    `Verdict: ${verdict}`,
    `Cheap test: ${cheap}`,
    `First challenge: ${challenge}`,
    "What has happened since I made this call? Help me check whether it was right.",
    "Finish with one line: Win so far / Miss so far / Mixed, plus a one-line note, and offer to log it to Grill.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What to check now, from stored state only. */
export function checkNowLine(item, now = Date.now()) {
  if (item?.waiting === true || item?.kind === "waiting") return "Say what you chose.";
  if (item?.noLookback === true) return "No look-back needed.";
  const group = decisionGroup(item, now);
  if (group === "due") return storedFalsifier(item) || "Did this hold up?";
  if (group === "closed") return "Look-back recorded.";
  const review = String(item?.review || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(review) ? `Look back on ${review}.` : storedFalsifier(item) || "Say what you chose.";
}

export function sourceAppLine(item) {
  const raw = String(item?.sourceApp || parseRecords(item?.block || "")[0]?.source_app || "").trim();
  if (!raw || raw.toLowerCase() === "unknown") return "Unknown";
  return raw;
}

/** One waiting grill, for the chat list. Own-account fields only. */
export function waitingListLine(draft) {
  const brief = recordBrief(draft) || String(draft?.title || "Untitled").trim() || "Untitled";
  const day = String(draft?.date || "").trim();
  const verdict = String(draft?.verdict || "").trim() || "no verdict";
  const app = sourceAppLine(draft);
  const id = String(draft?.id || "").trim();
  const folded = earlierVersionsLine(draft?.earlierCount);
  return `${brief} · ${day} · ${verdict} · ${app} · ${id}${folded ? ` · ${folded}` : ""}`;
}

export function lookbackPromptFor(row) {
  if (row?.choiceOpen) return CHOICE_OPEN_PROMPT;
  return lookBackPrompt(parseRecords(row?.block || "")[0] || {});
}

/** The one reminder line grill_decided can add. A count only: no titles in the chat line. */
export function dueReminderLine(count) {
  const n = Math.floor(Number(count) || 0);
  if (n < 1) return "";
  return `${n} earlier call${n === 1 ? " is" : "s are"} due for a look-back. Say "look back" when you're ready.`;
}

/** The calendar link's secret. 32 random bytes, base64url, 43 characters. Shown once, stored only as a hash. */
export function newCalendarToken() {
  return randomBytes(32).toString("base64url");
}

export function calendarTokenShape(token) {
  return /^[A-Za-z0-9_-]{43}$/.test(String(token || ""));
}

export function calendarTokenHash(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export const CALENDAR_EVENT_TITLE = "Grill look-back due";

/** RFC 5545 TEXT: escape backslash, semicolon, comma and line breaks. */
function icsText(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** RFC 5545 folding: lines longer than 75 octets continue on the next line after one space. */
function icsFold(line) {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const out = [];
  let chunk = "";
  let size = 0;
  for (const char of line) {
    const width = Buffer.byteLength(char, "utf8");
    const limit = out.length ? 74 : 75;
    if (size + width > limit) {
      out.push(chunk);
      chunk = "";
      size = 0;
    }
    chunk += char;
    size += width;
  }
  out.push(chunk);
  return out.join("\r\n ");
}

function icsDate(iso) {
  return String(iso).replace(/-/g, "");
}

function icsStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/**
 * The private calendar feed: one all-day event per saved record that has a look-back date
 * and no look-back yet. Titles appear only when the person switched them on. Nothing else
 * from the record is written: no verdict, no prediction, no choice.
 */
export function calendarFeed({ rows = [], origin = "https://grillyour.ai", titles = false, now = Date.now() } = {}) {
  const stamp = icsStamp(now);
  const link = `${String(origin).replace(/\/$/, "")}/decisions`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Grill//Look-back reminders//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Grill look-backs",
    "X-PUBLISHED-TTL:PT6H",
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
  ];
  const waiting = latestInChain(rows || []).filter(
    (row) => /^\d{4}-\d{2}-\d{2}$/.test(String(row?.review || "")) && (!hasLookback(row) || unconfirmedEarly(row)) && row.id && stakesOf(row, now) !== "low",
  );
  for (const row of waiting) {
    const end = new Date(Date.parse(`${row.review}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const summary = titles && row.title ? `${CALENDAR_EVENT_TITLE}: ${row.title}` : CALENDAR_EVENT_TITLE;
    const uid = `${String(row.id).replace(/[^A-Za-z0-9_-]/g, "")}@grillyour.ai`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(row.review)}`,
      `DTEND;VALUE=DATE:${icsDate(end)}`,
      `SUMMARY:${icsText(summary)}`,
      `DESCRIPTION:${icsText(`Say "look back" in your chat, or open ${link}`)}`,
      `URL:${link}`,
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsText(CALENDAR_EVENT_TITLE)}`,
      "TRIGGER;RELATED=START:PT9H",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(icsFold).join("\r\n")}\r\n`;
}

// Persona sim recommendation (owner decision, 2026-12-15).
// When a grilled decision rests on a forecast of how people will react, Grill adds one
// optional line after the run note. The line points to a ready-to-paste prompt that the
// person runs in their own AI. Nothing here calls a model, stores decision text, or spends
// the judge budget. The judge prompt is not involved.
// Detection is a strict keyword rule built for low false positives, not full coverage:
// the text must name a customer group, use a reaction word, and name an offer or change.
// Off with GRILL_PERSONA_SIM=off (also false, 0, no).

const OFF_VALUES = new Set(["false", "0", "off", "no"]);

export function personaSimEnabled(env = process.env) {
  const value = typeof env?.GRILL_PERSONA_SIM === "string" ? env.GRILL_PERSONA_SIM.trim().toLowerCase() : "";
  return !OFF_VALUES.has(value);
}

const PEOPLE =
  /\b(customers?|users?|clients?|subscribers?|visitors?|prospects?|buyers?|shoppers?|readers?|audience|guests?|sign-?ups?)\b/i;
const REACTION =
  /\b(react|reacts|reaction to|respond|response to|adopt|adoption|convert|converts|conversion|churn|unsubscribe|unsubscribed|uptake|retention|willingness to pay|will (customers|users|people|they|buyers|subscribers)|(customers|users|people|buyers|subscribers) will|whether (customers|users|people|they|buyers|subscribers))\b/i;
const OFFER =
  /\b(pric(e|es|ing)|raise|raising|increase|increasing|discount|offer|launch(es|ing)?|free tier|plan|tier|shipping|fee|subject line|copy|layout|page|onboarding|feature|email|packag(e|ing)|trial)\b/i;

/** True when the decision text looks like a forecast of how customers or users will react. */
export function restsOnPeopleForecast(text) {
  const source = String(text || "");
  return PEOPLE.test(source) && REACTION.test(source) && OFFER.test(source);
}

export const PERSONA_SIM_LINE =
  "Optional: this decision rests on how people will react. Say 'persona sim' for a prompt to run in your own AI.";

/** The one line to add, or "" when it does not apply. */
export function personaSimLine(subject, { thin = false, env = process.env } = {}) {
  if (!personaSimEnabled(env)) return "";
  if (thin) return "";
  return restsOnPeopleForecast(subject) ? PERSONA_SIM_LINE : "";
}

/** Adds the line at the end of the verdict text, after the run note. */
export function withPersonaSimLine(text, subject, opts = {}) {
  const body = String(text ?? "");
  const line = personaSimLine(subject, opts);
  if (!line || !body.trim() || body.includes(PERSONA_SIM_LINE)) return body;
  return `${body.replace(/\s+$/, "")}\n\n${line}\n`;
}

const PERSONA_WORDS = new Set(["persona", "persona sim", "personas", "persona simulator", "personasim"]);

/** True when grill_result was asked for the persona sim prompt. */
export function isPersonaDetail(value) {
  return PERSONA_WORDS.has(String(value || "").trim().toLowerCase());
}

export const PERSONA_SIM_PROMPT = [
  "Persona sim prompt. Paste the text below into your own AI, then add your decision under it.",
  "",
  "Run a persona sim on the decision below. Treat the result as directional, not a substitute for real people.",
  "",
  "1. Build 8 to 12 personas of the people this decision affects. Give each a role, situation, current workaround and main objection. Use what the decision says, and label anything you assume.",
  "2. For each option, ask each persona what they would do next and why, in 1 to 3 sentences, and what, if anything, put them off. Ask for their own words. Do not ask for a score.",
  "3. Group the reasons into themes. Give each theme a short quote and name which kinds of persona raised it.",
  "4. Say which option the reactions favor, where the personas disagree, and what is worth checking with real people before deciding.",
  "Personas tend to raise more objections than people do, and many personas act like one or two answers. Treat a theme as a lead to check with 2 or 3 real people, not as a vote count.",
  "",
  "Decision:",
].join("\n");
