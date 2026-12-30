/**
 * Signed-out first grill at /try. Off unless GRILL_TRY=on and GRILL_TRY_OPENROUTER_KEY is set.
 * The decision is read from the form body only, sent to the same judge, and not stored.
 * Funnel counts are anonymous INCR keys under grill:metric:try:. A missed count never blocks the page.
 */
import { createHmac, randomBytes } from "node:crypto";
import { esc, page, WELCOME_HEADERS } from "./_pro.mjs";
import { clientAddress, originAllowed, startJudge } from "./_hosted.mjs";
import { stripSecrets, renderLayers } from "../scripts/judgeCore.mjs";
import { accountKeyPepper } from "../scripts/accountKeyCore.mjs";
import {
  CAP_COUNTER_TTL_SECONDS,
  isoDay,
  isoMonth,
  monthlyCapUsd,
  serviceSpendKey,
  toMicros,
} from "../scripts/hostedCore.mjs";

const BODY_MAX = 16 * 1024;
const INPUT_MAX = 2000;
const BURST_LIMIT = 10;
const BURST_WINDOW_MS = 10 * 60 * 1000;
const DAY_TTL = 2 * 24 * 60 * 60;
const BURST_TTL = 20 * 60;
const HELD_TTL = 5 * 60;
const RESERVE_MICROS = toMicros(0.15);
const DAY_CAP_MICROS = toMicros(0.5);
const MONTH_CAP_MICROS = toMicros(5);
const SERVICE_BUFFER_MICROS = toMicros(5);
const START_HREF = "/start/?ref=try";
const HONEYPOT = "website";
const PLACEHOLDER = "One or two sentences is enough.";
const TIMING_HINT = "Takes about 15 to 20 seconds.";
const LOADING_LINE = "Grilling with an independent judge (about 15 to 20 seconds)...";
const EXAMPLE_NOTE = "Example only. Not a live grill. Nothing was sent to a judge.";
const EXAMPLE_CTA = "Add Grill to ChatGPT or Claude";
const UNVERIFIED_LINE =
  "You didn't say which AI helped with this, so Grill can't promise the judge comes from a different company.";
const HANDOFF_LINE = "Next time, say 'grill this' in ChatGPT or Claude instead of pasting here.";
const BUSY_LINE = "Grill is busy right now. Wait 20 seconds and try again.";

/** Cached sample verdicts. Opening one stays on this page and never calls the judge. */
const TRY_EXAMPLES = Object.freeze([
  {
    title: "Outsource support to save 30%",
    decision: "Outsource customer support to a cheaper outside firm to save 30%.",
    verdict:
      "Shaky. It assumes the 30% saving survives handover, rework, and lost customers, and nothing checks that. Cheap test: run a two-week paid pilot on one queue and compare cost per resolved ticket.",
  },
  {
    title: "Hire a head of sales now",
    decision: "Hire a head of sales now, before next quarter starts.",
    verdict:
      "Shaky. It assumes a sales lead is the missing piece, not the offer or the pipeline, and nothing checks that. Cheap test: list the last ten lost deals and mark whether a sales hire would have changed the outcome.",
  },
  {
    title: "Rewrite the app before launch",
    decision: "Rewrite the app before launch.",
    verdict:
      "Doesn't hold up. It assumes the current app cannot ship and that a rewrite will finish before the launch date, and nothing checks either. Cheap test: write down the three defects that actually block launch, then ship the smallest slice of the current app that clears them.",
  },
]);

const TRY_STARTERS = Object.freeze([
  { label: "Hire a head of sales", text: "I'm about to hire a head of sales now because ..." },
  { label: "Rewrite the app before launch", text: "I'm about to rewrite the app before launch because ..." },
  { label: "Switch support to an outside firm", text: "I'm about to switch our support to an outside firm because ..." },
]);

const TRY_STYLE = `<style>
  details.try-example { margin: 0.55rem 0; }
  details.try-example summary { cursor: pointer; min-height: 44px; padding: 10px 0; overflow-wrap: anywhere; }
  #try-wait { margin: 0.35rem 0 0; }
  #try-submit:disabled { opacity: 0.55; cursor: default; }
  textarea, #try-form input[type="text"], input[type="text"] { font-size: 1rem; }
  #try-starters { margin: 0.35rem 0 0.55rem; }
  #try-starters[hidden] { display: none; }
  #try-starters button { margin: 0.25rem 0.35rem 0.25rem 0; }
</style>`;

/** Inline submit script. CSP already allows unsafe-inline, matching other hosted pages. */
const TRY_SCRIPT = `<script>
(function(){
  var form=document.getElementById("try-form");
  var box=document.getElementById("decision");
  var btn=document.getElementById("try-submit");
  var wait=document.getElementById("try-wait");
  var starters=document.getElementById("try-starters");
  if(!form||!box||!btn||!wait)return;
  function reset(){btn.disabled=false;wait.hidden=true;}
  form.addEventListener("submit",function(){
    if(!String(box.value||"").trim())return;
    btn.disabled=true;
    wait.hidden=false;
  });
  window.addEventListener("pageshow",reset);
  if(!starters)return;
  starters.hidden=false;
  starters.addEventListener("click",function(ev){
    var t=ev.target;
    if(!t||!t.getAttribute)return;
    var fill=t.getAttribute("data-starter");
    if(!fill)return;
    box.value=fill;
    box.focus();
    if(box.setSelectionRange)box.setSelectionRange(fill.length,fill.length);
    try{
      var pending=fetch("/try?event=starter",{method:"GET",keepalive:true,cache:"no-store"});
      if(pending&&pending.catch)pending.catch(function(){});
    }catch(e){}
  });
})();
</script>`;

const TRY_EVENTS = Object.freeze([
  "view",
  "from_home",
  "from_start",
  "starter",
  "submit",
  "verdict",
  "cap_hit",
  "already_used",
  "timeout",
  "error",
]);

/** /try needs connect-src so the starter beacon can reach this same handler. Other welcome pages keep WELCOME_HEADERS. */
const TRY_HEADERS = {
  ...WELCOME_HEADERS,
  "Content-Security-Policy": String(WELCOME_HEADERS["Content-Security-Policy"]).replace(
    "script-src 'unsafe-inline'",
    "script-src 'unsafe-inline'; connect-src 'self'",
  ),
};

export function tryMetricKey(event) {
  return TRY_EVENTS.includes(event) ? `grill:metric:try:${event}` : "";
}

/** home or start, else "". Case and surrounding space do not matter. Unknown values mint no key. */
export function tryFromEvent(raw) {
  const label = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (label === "home") return "from_home";
  if (label === "start") return "from_start";
  return "";
}

function tryEnabled(env) {
  const key = typeof env?.GRILL_TRY_OPENROUTER_KEY === "string" ? env.GRILL_TRY_OPENROUTER_KEY.trim() : "";
  return env?.GRILL_TRY === "on" && key.length > 0;
}

function tryKey(env) {
  return String(env.GRILL_TRY_OPENROUTER_KEY || "").trim();
}

function nowOf(deps) {
  return typeof deps.now === "number" ? deps.now : Date.now();
}

function requestId() {
  return randomBytes(4).toString("hex");
}

function logTry(id, code) {
  console.error(`[grill-try] ${id} ${code}`);
}

function notFound() {
  return new Response("not found", {
    status: 404,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

function html(status, body) {
  return new Response(body, { status, headers: TRY_HEADERS });
}

function noContent() {
  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

/** A beacon names one event. Only "starter" is counted. Any ?event= skips the page and the view count. */
async function countBeacon(request, deps) {
  const params = new URL(request.url).searchParams;
  if (!params.has("event")) return null;
  if (request.method === "GET" || request.method === "POST") {
    if (params.get("event") === "starter") await countTry(deps, "starter");
  }
  return noContent();
}

function text(status, body) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

async function redis(deps, args) {
  if (typeof deps.redis === "function") return deps.redis(args);
  const url = deps.env.UPSTASH_REDIS_REST_URL;
  const token = deps.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("store");
  const res = await deps.fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    redirect: "error",
  });
  if (!res.ok) throw new Error("store");
  const body = await res.json().catch(() => null);
  if (!body || typeof body !== "object" || !("result" in body)) throw new Error("store");
  return body.result;
}

/** One anonymous count. A missing store or a failed INCR is ignored. */
async function countTry(deps, event) {
  const key = tryMetricKey(event);
  if (!key) return;
  try {
    await redis(deps, ["INCR", key]);
  } catch {
    // The page still loads, and a POST still runs. A missed counter is not a blocked try.
  }
}

function addressHash(request, env) {
  const pepper = accountKeyPepper(env);
  if (!pepper) return "";
  const address = clientAddress(request) || "unknown";
  return createHmac("sha256", pepper).update(address).digest("hex");
}

function dayCountKey(day, hash) {
  return `grill:hosted:tryday:${day}:${hash}`;
}

function burstKey(hash, now) {
  return `grill:hosted:tryburst:${hash}:${Math.floor(now / BURST_WINDOW_MS)}`;
}

function daySpendKey(day) {
  return `grill:hosted:tryspend:day:${day}`;
}

function monthSpendKey(month) {
  return `grill:hosted:tryspend:month:${month}`;
}

function heldKey(day) {
  return `grill:hosted:tryspend:held:${day}`;
}

function startButton() {
  return `<p><a class="button" href="${START_HREF}">${esc(EXAMPLE_CTA)}</a></p>`;
}

function keptDecision(decision) {
  if (!String(decision || "").trim()) return "";
  return `<label for="kept-decision">What you sent</label>
    <textarea id="kept-decision" readonly>${esc(decision)}</textarea>`;
}

function renderExamples() {
  const items = TRY_EXAMPLES.map(
    (example) => `<details class="try-example" name="try-example">
      <summary>${esc(example.title)}</summary>
      <p class="small">${esc(EXAMPLE_NOTE)}</p>
      <p>${esc(example.decision)}</p>
      <h2>Example verdict</h2>
      <pre class="config">${esc(example.verdict)}</pre>
      <p><a class="button" href="${START_HREF}">${esc(EXAMPLE_CTA)}</a></p>
    </details>`,
  ).join("\n");
  return `<p>Nothing to hand? See an example verdict:</p>
    ${items}`;
}

function renderStarters() {
  const buttons = TRY_STARTERS.map(
    (starter) =>
      `<button type="button" data-starter="${esc(starter.text)}">${esc(starter.label)}</button>`,
  ).join("\n      ");
  return `<p class="row" id="try-starters" hidden>Start from
      ${buttons}
    </p>`;
}

function tryForm(decision) {
  return `<form method="post" action="/try" id="try-form">
      <label for="decision">What are you deciding?</label>
      ${renderStarters()}
      <textarea id="decision" name="decision" placeholder="${esc(PLACEHOLDER)}">${esc(decision)}</textarea>
      <p hidden><label for="${HONEYPOT}">Website</label><input id="${HONEYPOT}" name="${HONEYPOT}" type="text" tabindex="-1" autocomplete="off"></p>
      <p class="row"><button type="submit" id="try-submit">Grill this</button></p>
      <p class="small" id="try-wait" hidden aria-live="polite">${esc(LOADING_LINE)}</p>
      <p class="small">${esc(TIMING_HINT)}</p>
    </form>`;
}

function renderTry({
  decision = "",
  note = "",
  verdict = "",
  reason = "",
  cheapTest = "",
  usedUp = false,
  alreadyUsed = false,
  timedOut = false,
  locked = false,
} = {}) {
  const message = note ? `<p>${esc(note)}</p>` : "";
  const cap = usedUp ? `<p>Today's free tries are used up.</p>` : "";
  const timeout = timedOut
    ? `<p>Today's free try timed out. <a href="${START_HREF}">Connect Grill to your AI</a></p>`
    : "";
  const showVerdict = Boolean(verdict || reason);
  const blocked = usedUp || alreadyUsed;
  const showForm = !showVerdict && !locked && !blocked;
  const result = showVerdict
    ? `<h2>Verdict: ${esc(verdict || "none")}</h2>
    ${reason ? `<p>${esc(reason)}</p>` : ""}
    ${cheapTest ? `<p>Cheap test: ${esc(cheapTest)}</p>` : ""}
    <p class="small">${esc(UNVERIFIED_LINE)}</p>
    <p>${esc(HANDOFF_LINE)}</p>
    ${startButton()}`
    : "";
  const kept = !showForm && !showVerdict ? keptDecision(decision) : "";
  const help = blocked ? `${startButton()}${renderExamples()}` : "";
  const form = showForm ? tryForm(decision) : "";
  const examples = showForm ? renderExamples() : "";
  const script = showForm ? TRY_SCRIPT : "";
  return page(
    "Try Grill · Grill",
    `${TRY_STYLE}
    <h1>Try one grill</h1>
    <p>No sign-in is needed. The decision is sent to the judge and not stored. <a href="/privacy/">Privacy</a></p>
    ${message}${cap}${timeout}${result}${kept}${help}
    ${form}
    ${examples}
    ${script}`,
  );
}

async function readBody(request) {
  if (request.method === "GET" || request.method === "HEAD") return "";
  return request.text();
}

async function incrBy(deps, key, by) {
  const raw = await redis(deps, by === 1 ? ["INCR", key] : ["INCRBY", key, String(by)]);
  const next = Number(raw);
  if (!Number.isFinite(next)) throw new Error("store");
  return next;
}

async function incrExpire(deps, key, by, ttl) {
  const next = await incrBy(deps, key, by);
  await redis(deps, ["EXPIRE", key, String(ttl)]);
  return next;
}

async function readCount(deps, key) {
  const raw = await redis(deps, ["GET", key]);
  if (raw == null || raw === "") return 0;
  if (!/^-?\d+$/.test(String(raw))) throw new Error("store");
  return Number(raw);
}

function verdictText(outcome, subject) {
  const parsed = outcome?.parsed;
  if (parsed && typeof parsed === "object") {
    const reason = typeof parsed.verdictReason === "string" ? parsed.verdictReason.trim() : "";
    const label = typeof parsed.verdict === "string" ? parsed.verdict.trim() : "";
    if (reason || label) return [label, reason].filter(Boolean).join(". ");
    const brief = String(renderLayers(parsed, { subject }).brief || "").trim();
    if (brief) return brief;
  }
  return String(outcome?.report || "").trim();
}

function tryVerdictLabel(parsed) {
  const raw = typeof parsed?.verdict === "string" ? parsed.verdict.trim() : "";
  if (raw === "holds-with-conditions") return "solid if";
  if (raw === "holds") return "solid";
  if (raw === "refuted") return "doesn't hold up";
  return raw;
}

function tryCheapTest(parsed) {
  const rows = Array.isArray(parsed?.challenges) ? parsed.challenges : [];
  for (const row of rows) {
    const test = typeof row?.falsifier === "string" ? row.falsifier.trim() : "";
    if (test) return test;
  }
  return "";
}

function verdictParts(outcome, subject) {
  const parsed = outcome?.parsed;
  if (parsed && typeof parsed === "object") {
    const label = tryVerdictLabel(parsed);
    const reason = typeof parsed.verdictReason === "string" ? parsed.verdictReason.trim() : "";
    const cheapTest = tryCheapTest(parsed);
    if (label || reason) return { verdict: label, reason, cheapTest };
  }
  const fallback = verdictText(outcome, subject);
  return { verdict: "", reason: fallback, cheapTest: "" };
}

/**
 * Reuse the hosted origin check, and also refuse a POST whose Sec-Fetch-Site is another site.
 * WELCOME_HEADERS sets Referrer-Policy: no-referrer, so Chromium sends Origin: null on this
 * form POST. Allow that only when Sec-Fetch-Site is same-origin.
 */
function tryOriginAllowed(request) {
  const fetchSite = String(request.headers.get("sec-fetch-site") || "")
    .trim()
    .toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  const origin = String(request.headers.get("origin") || "")
    .trim()
    .toLowerCase();
  if (origin === "null" && fetchSite === "same-origin") return true;
  return originAllowed(request);
}

function timedOut(outcome) {
  return /timed out|took too long/i.test(String(outcome?.stderr || ""));
}

async function runJudge({ subject, apiKey, deps }) {
  if (typeof deps.judge === "function") {
    return deps.judge({ subject, apiKey, check: false, author: "none" });
  }
  const job = startJudge({ subject, author: "none", check: false, apiKey, deps });
  return job.promise;
}

function postedFrom(raw) {
  const form = new URLSearchParams(raw);
  return typeof form.get("decision") === "string" ? form.get("decision") : "";
}

export async function handleTry(request, deps) {
  const id = requestId();
  deps = { ...deps, requestId: id };
  if (!tryEnabled(deps.env)) return notFound();
  if (request.method !== "GET" && request.method !== "POST" && request.method !== "HEAD") {
    return text(405, "That request isn't supported.");
  }
  const beacon = await countBeacon(request, deps);
  if (beacon) return beacon;
  if (request.method === "GET" || request.method === "HEAD") {
    if (request.method === "GET") {
      await countTry(deps, "view");
      const from = tryFromEvent(new URL(request.url).searchParams.get("from"));
      if (from) await countTry(deps, from);
    }
    return html(200, renderTry());
  }

  let posted = "";
  const fail = (note, status = 200, extra = {}) => html(status, renderTry({ note, decision: posted, ...extra }));
  const closed = () => fail("Grill could not run the judge just now.");

  try {
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > BODY_MAX) {
      logTry(id, "too-big");
      return text(413, "That request is too big. Nothing was sent.");
    }

    const hash = addressHash(request, deps.env);
    if (!hash) {
      logTry(id, "no-pepper");
      return closed();
    }

    if (!tryOriginAllowed(request)) {
      logTry(id, "origin");
      return fail("That request isn't supported.");
    }

    const now = nowOf(deps);
    let burst;
    try {
      burst = await incrExpire(deps, burstKey(hash, now), 1, BURST_TTL);
    } catch {
      logTry(id, "store");
      return closed();
    }
    if (burst > BURST_LIMIT) {
      logTry(id, "burst");
      await countTry(deps, "cap_hit");
      const rawBurst = await readBody(request);
      if (Buffer.byteLength(rawBurst) > BODY_MAX) {
        logTry(id, "too-big");
        return text(413, "That request is too big. Nothing was sent.");
      }
      posted = postedFrom(rawBurst);
      return fail("Too many tries. Wait a few minutes.");
    }

    const raw = await readBody(request);
    if (Buffer.byteLength(raw) > BODY_MAX) {
      logTry(id, "too-big");
      return text(413, "That request is too big. Nothing was sent.");
    }

    const form = new URLSearchParams(raw);
    if (String(form.get(HONEYPOT) || "").trim()) {
      logTry(id, "honeypot");
      return html(200, renderTry());
    }

    posted = typeof form.get("decision") === "string" ? form.get("decision") : "";
    if (!posted.trim()) {
      logTry(id, "empty");
      return fail("There's no decision to grill.");
    }
    if (posted.length > INPUT_MAX) {
      logTry(id, "too-long");
      return fail("That decision is over 2,000 characters. Shorten it, then try again.");
    }
    const cleaned = stripSecrets(posted);
    if (cleaned.secrets.length || cleaned.stripped) {
      logTry(id, "secret");
      posted = "";
      return fail("This write-up seems to contain a password, key or token, so Grill didn't send it.");
    }

    await countTry(deps, "submit");

    const day = isoDay(now);
    const month = isoMonth(now);
    const usedKey = dayCountKey(day, hash);
    let claimed;
    try {
      claimed = await redis(deps, ["SET", usedKey, "1", "NX", "EX", String(DAY_TTL)]);
    } catch {
      logTry(id, "store");
      return closed();
    }
    if (claimed !== "OK") {
      logTry(id, "day-used");
      await countTry(deps, "already_used");
      return fail("This network already used today's try.", 200, { alreadyUsed: true });
    }

    const releaseDay = async () => {
      try {
        await redis(deps, ["DEL", usedKey]);
      } catch {
        // Fail closed already happened, or the store is gone. The day key still expires.
      }
    };

    const serviceKey = serviceSpendKey(month);
    let serviceMicros;
    try {
      const rawSpend = await redis(deps, ["GET", serviceKey]);
      if (rawSpend != null && rawSpend !== "" && !/^-?\d+$/.test(String(rawSpend))) {
        await releaseDay();
        logTry(id, "store");
        return closed();
      }
      serviceMicros = Number(rawSpend) || 0;
    } catch {
      await releaseDay();
      logTry(id, "store");
      return closed();
    }
    const capMicros = toMicros(monthlyCapUsd(deps.env));
    if (capMicros - serviceMicros <= SERVICE_BUFFER_MICROS) {
      await releaseDay();
      logTry(id, "service-cap");
      await countTry(deps, "cap_hit");
      return html(200, renderTry({ usedUp: true, decision: posted }));
    }

    const dayKey = daySpendKey(day);
    const monthKey = monthSpendKey(month);
    const holdKey = heldKey(day);
    let dayReserved = false;
    let monthReserved = false;
    let held = false;
    const undoHeld = async () => {
      if (monthReserved) {
        await redis(deps, ["INCRBY", monthKey, String(-RESERVE_MICROS)]).catch(() => {});
        monthReserved = false;
      }
      if (dayReserved) {
        await redis(deps, ["INCRBY", dayKey, String(-RESERVE_MICROS)]).catch(() => {});
        dayReserved = false;
      }
      if (held) {
        await redis(deps, ["INCRBY", holdKey, "-1"]).catch(() => {});
        held = false;
      }
    };
    const releaseHold = async () => {
      if (!held) return;
      await redis(deps, ["INCRBY", holdKey, "-1"]).catch(() => {});
      held = false;
    };
    const blockedByBudget = async () => {
      const dayNow = await readCount(deps, dayKey);
      const monthNow = await readCount(deps, monthKey);
      const heldNow = await readCount(deps, holdKey);
      const reserved = Math.max(0, heldNow) * RESERVE_MICROS;
      const realizedDay = dayNow - reserved;
      const realizedMonth = monthNow - reserved;
      return realizedDay + RESERVE_MICROS > DAY_CAP_MICROS || realizedMonth + RESERVE_MICROS > MONTH_CAP_MICROS;
    };
    try {
      await incrExpire(deps, holdKey, 1, HELD_TTL);
      held = true;
      const daySpend = await incrBy(deps, dayKey, RESERVE_MICROS);
      dayReserved = true;
      await redis(deps, ["EXPIRE", dayKey, String(DAY_TTL)]);
      if (daySpend > DAY_CAP_MICROS) {
        await undoHeld();
        await releaseDay();
        let budgetGone = true;
        try {
          budgetGone = await blockedByBudget();
        } catch {
          budgetGone = true;
        }
        if (!budgetGone) {
          logTry(id, "busy");
          return fail(BUSY_LINE);
        }
        logTry(id, "day-cap");
        await countTry(deps, "cap_hit");
        return html(200, renderTry({ usedUp: true, decision: posted }));
      }
      const monthSpend = await incrBy(deps, monthKey, RESERVE_MICROS);
      monthReserved = true;
      await redis(deps, ["EXPIRE", monthKey, String(CAP_COUNTER_TTL_SECONDS)]);
      if (monthSpend > MONTH_CAP_MICROS) {
        await undoHeld();
        await releaseDay();
        let budgetGone = true;
        try {
          budgetGone = await blockedByBudget();
        } catch {
          budgetGone = true;
        }
        if (!budgetGone) {
          logTry(id, "busy");
          return fail(BUSY_LINE);
        }
        logTry(id, "month-cap");
        await countTry(deps, "cap_hit");
        return html(200, renderTry({ usedUp: true, decision: posted }));
      }
    } catch {
      await undoHeld();
      await releaseDay();
      logTry(id, "store");
      return closed();
    }

    let outcome;
    try {
      outcome = await runJudge({ subject: cleaned.text, apiKey: tryKey(deps.env), deps });
    } catch {
      try {
        await incrExpire(deps, serviceKey, RESERVE_MICROS, CAP_COUNTER_TTL_SECONDS);
      } catch {
        logTry(id, "store-adjust");
      }
      await releaseHold();
      logTry(id, "judge-error");
      await countTry(deps, "error");
      return fail("Grill could not run the judge just now.", 200, { locked: true });
    }

    const reported = Number(outcome?.parsed?.costUsd);
    const hasCost = Number.isFinite(reported) && reported > 0;
    const failed = !outcome || outcome.code !== 0 || timedOut(outcome) || !verdictText(outcome, cleaned.text);
    const charged = failed || !hasCost ? RESERVE_MICROS : toMicros(reported);
    const delta = charged - RESERVE_MICROS;
    try {
      if (delta !== 0) {
        await redis(deps, ["INCRBY", dayKey, String(delta)]);
        await redis(deps, ["INCRBY", monthKey, String(delta)]);
      }
      await incrExpire(deps, serviceKey, charged, CAP_COUNTER_TTL_SECONDS);
    } catch {
      logTry(id, "store-adjust");
    }
    await releaseHold();

    if (timedOut(outcome)) {
      logTry(id, "timeout");
      await countTry(deps, "timeout");
      return html(200, renderTry({ timedOut: true, decision: posted, locked: true }));
    }
    const parts = verdictParts(outcome, cleaned.text);
    if (!outcome || outcome.code !== 0 || !verdictText(outcome, cleaned.text)) {
      logTry(id, "judge-exit");
      await countTry(deps, "error");
      return fail("The judge didn't send back a verdict.", 200, { locked: true });
    }
    logTry(id, "ok");
    await countTry(deps, "verdict");
    return html(200, renderTry({ verdict: parts.verdict, reason: parts.reason, cheapTest: parts.cheapTest }));
  } catch (error) {
    logTry(id, "error");
    return closed();
  }
}
