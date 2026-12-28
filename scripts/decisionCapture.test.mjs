// Waiting-draft confirmation, capture source, stakes, and ranked look-backs.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleDecisions, handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import {
  CHOICE_OPEN_PROMPT,
  CLAUDE_WEB_REDIRECT,
  classifyStakes,
  createMemoryRedis,
  dueForNudge,
  PENDING_KEEP_DAYS,
  rankDueLookbacks,
  stakesOf,
  WAITING_METRIC_KEYS,
  waitingDaysLeft,
  yourGrillsFooter,
} from "./hostedCore.mjs";
import { recordBlock } from "./reflection.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RESOURCE = "https://mcp.example/mcp";
const JAN = Date.parse("2026-01-01T15:00:00Z");
const FEB = Date.parse("2026-02-01T15:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
let privateKey;
let jwk;

before(async () => {
  ({ privateKey, jwk } = await testSigningKey());
});

function signJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  const sig = createSign("RSA-SHA256").update(data).sign(privateKey).toString("base64url");
  return `${data}.${sig}`;
}

function session() {
  return signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
}

function world() {
  const memory = createMemoryRedis();
  const env = {
    GRILL_HOSTED: "on",
    CLERK_ISSUER: "https://clerk.example.test",
    CLERK_JWKS_URL: "https://clerk.example.test/jwks.json",
    CLERK_SECRET_KEY: "sk_test_clerk",
    OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-do-not-leak-9999",
    GRILL_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GRILL_RECORD_KEY: randomBytes(32).toString("base64"),
    GRILL_HOSTED_ALLOWLIST: "invitee@example.com",
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      return Response.json({
        id: decodeURIComponent(u.split("/").pop()),
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: "invitee@example.com", verification: { status: "verified" } }],
      });
    }
    if (u === "https://openrouter.ai/api/v1/keys" && init.method === "POST") {
      return Response.json({ key: "sk-or-v1-hosted-user-key-never-shown-0001", data: { hash: "hash_hosted_1", limit: 1, limit_reset: null } });
    }
    if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
      return Response.json({ data: { hash: "hash_hosted_1", limit: 1, usage: 0, usage_monthly: 0, disabled: false } });
    }
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory };
}

function cookieHeader() {
  return `__session=${session()}`;
}

async function getPage(ctx, path, { now } = {}) {
  const res = await handleDecisions(new Request(`https://grillyour.ai${path}`, { headers: { cookie: cookieHeader() } }), { ...ctx, now });
  return { res, html: await res.text() };
}

async function postForm(ctx, body, now) {
  return handleDecisions(
    new Request("https://grillyour.ai/decisions", {
      method: "POST",
      headers: { cookie: cookieHeader(), "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
    { ...ctx, now },
  );
}

async function chat(ctx, fake, name, args, now) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const res = await handleMcp(new Request(RESOURCE, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body }), { ...ctx, ...deps });
  const json = await res.json();
  return { text: json.result?.content?.[0]?.text || "", isError: json.result?.isError === true };
}

async function grillOnly(ctx, fake, title, now, extra = {}) {
  const grilled = await chat(ctx, fake, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false, ...extra }, now);
  assert.equal(grilled.isError, false, grilled.text);
  return grilled;
}

async function exportedRows(ctx, now) {
  return JSON.parse((await getPage(ctx, "/decisions?export=json", { now })).html);
}

function metric(ctx, key) {
  return ctx.memory.command(["GET", key]);
}

function draftIdFrom(html) {
  return html.match(/name="action" value="waiting">\s*<input type="hidden" name="id" value="([^"]+)"/)?.[1] || "";
}

function dueRecord(id, title, review, extra = {}) {
  const block = recordBlock({
    date: "2026-01-01",
    title,
    prediction: "",
    verdict: "shaky",
    falsifier: "none named",
    confidence: "",
    review,
    decided: extra.decided || `Go with ${title}.`,
  });
  return { id, title, review, block, lookback: null, createdAt: "2026-01-01T15:00:00.000Z", ...extra };
}

describe("waiting-draft footer and stakes helpers", () => {
  it("formats the footer for 0, 1, and more than one waiting draft", () => {
    assert.equal(yourGrillsFooter(0), "Your saved grills: https://grillyour.ai/decisions");
    assert.equal(yourGrillsFooter(1), "Your saved grills: 1 waiting for your call · https://grillyour.ai/decisions");
    assert.equal(yourGrillsFooter(2), "Your saved grills: 2 waiting for your call · https://grillyour.ai/decisions");
    assert.equal(yourGrillsFooter(1).includes("?"), false);
  });

  it("classifies stakes from the big flag and cues, ignores impact, and defaults uncertain to normal", () => {
    const sun = new Date("2026-11-08T12:00:00Z");
    assert.equal(classifyStakes({ big: true, text: "Rename the folder", now: sun }), "high");
    assert.equal(classifyStakes({ text: "Price the workshop at $180", now: sun }), "high");
    assert.equal(classifyStakes({ text: "Ship the beta Friday", now: sun }), "high");
    assert.equal(classifyStakes({ text: "Hire a contractor", now: sun }), "high");
    assert.equal(classifyStakes({ text: "Forecast seats sold by Friday", now: sun }), "high");
    assert.equal(classifyStakes({ text: "Forecast 400 signups in March", now: sun }), "normal");
    assert.equal(classifyStakes({ text: "Rename the folder", now: sun }), "normal");
    assert.equal(classifyStakes({ text: "This is a trivial minor tweak, low stakes", now: sun }), "low");
    assert.equal(classifyStakes({ text: "minor tweak to pricing page before launch", now: sun }), "high");
    assert.equal(classifyStakes({ text: "Rename the folder", impact: "changed", now: sun }), "normal");
    assert.equal(stakesOf({ title: "Rename the folder", impact: "changed", block: "" }), "normal");
    assert.equal(stakesOf({ title: "Hire a contractor", impact: "kept", stakes: "low" }), "low");
    assert.equal(PENDING_KEEP_DAYS, 14);
    assert.equal(waitingDaysLeft("2026-01-01T15:00:00.000Z", JAN), 14);
    assert.equal(waitingDaysLeft("2026-01-01T15:00:00.000Z", JAN + 3 * DAY), 11);
  });

  it("ranks due look-backs with at most three high-stakes first and keeps the rest reachable", () => {
    const now = FEB;
    const rows = [
      dueRecord("h1", "Hire a contractor", "2026-01-10", { stakes: "high" }),
      dueRecord("h2", "Launch the beta", "2026-01-11", { stakes: "high" }),
      dueRecord("h3", "Price the plan", "2026-01-12", { stakes: "high" }),
      dueRecord("h4", "Cut the budget", "2026-01-13", { stakes: "high" }),
      dueRecord("n1", "Move office", "2026-01-14", { stakes: "normal" }),
      dueRecord("l1", "Rename a folder", "2026-01-15", { stakes: "low" }),
    ];
    const ranked = rankDueLookbacks(rows, now);
    assert.deepEqual(ranked.lead.map((row) => row.id), ["h1", "h2", "h3"]);
    assert.deepEqual(ranked.overflow.map((row) => row.id), ["h4", "n1", "l1"]);
    assert.deepEqual(dueForNudge(rows, now).map((row) => row.id), ["h1", "h2", "h3", "h4", "n1"]);
    const ordinary = rankDueLookbacks(
      [
        dueRecord("n1", "Move office", "2026-01-14", { stakes: "normal" }),
        dueRecord("n2", "Rename a folder", "2026-01-15", { stakes: "normal" }),
      ],
      now,
    );
    assert.deepEqual(ordinary.lead.map((row) => row.id), ["n1", "n2"]);
    assert.deepEqual(ordinary.overflow.map((row) => row.id), []);
    const mixed = rankDueLookbacks(
      [
        dueRecord("low-old", "Rename a folder", "2026-01-10", { stakes: "low" }),
        dueRecord("high", "Hire a contractor", "2026-01-12", { stakes: "high" }),
        dueRecord("n1", "Move office", "2026-01-13", { stakes: "normal" }),
        dueRecord("n2", "Paint the hall", "2026-01-14", { stakes: "normal" }),
      ],
      now,
    );
    assert.deepEqual(mixed.lead.map((row) => row.id), ["high", "n1", "n2"]);
    assert.deepEqual(mixed.overflow.map((row) => row.id), ["low-old"]);
  });
});

describe("waiting drafts on /decisions", () => {
  it("lists each live draft and confirms, changes, drops, or deletes it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.created), "1");
      const listed = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(listed.html, /Hire contractor/);
      assert.match(listed.html, /Shaky/);
      assert.match(listed.html, /1 Jan 2026/);
      assert.match(listed.html, /14 days left/);
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.page), "1");
      const id = draftIdFrom(listed.html);
      assert.ok(id, listed.html);

      const going = await postForm(ctx, `action=waiting&id=${encodeURIComponent(id)}&value=going-ahead`, JAN);
      assert.equal(going.status, 303);
      let rows = await exportedRows(ctx, JAN);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].capture_source, "page");
      assert.match(rows[0].block, /decided: Going ahead/);
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.confirmed_page), "1");

      await grillOnly(ctx, fake, "Move office", JAN);
      const changedPage = await getPage(ctx, "/decisions", { now: JAN });
      const changedId = draftIdFrom(changedPage.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(changedId)}&value=changed&decided=${encodeURIComponent("Stay put.")}`, JAN);
      rows = await exportedRows(ctx, JAN);
      const changed = rows.find((row) => row.block.includes("Move office"));
      assert.equal(changed.capture_source, "page");
      assert.match(changed.block, /decided: Stay put/);
      assert.equal(changed.choice_open, false);

      await grillOnly(ctx, fake, "Rename a folder", JAN);
      const blankPage = await getPage(ctx, "/decisions", { now: JAN });
      const blankId = draftIdFrom(blankPage.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(blankId)}&value=changed&decided=`, JAN);
      rows = await exportedRows(ctx, JAN);
      const blank = rows.find((row) => row.block.includes("Rename a folder"));
      assert.equal(blank.choice_open, true);
      assert.equal(blank.capture_source, "page");
      assert.doesNotMatch(blank.block, /decided:/);
      const asked = await chat(ctx, fake, "grill_look_back", { records: "Rename a folder" }, JAN);
      assert.match(asked.text, new RegExp(CHOICE_OPEN_PROMPT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

      await grillOnly(ctx, fake, "Cut prices", JAN);
      const dropPage = await getPage(ctx, "/decisions", { now: JAN });
      const dropId = draftIdFrom(dropPage.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(dropId)}&value=dropped`, JAN);
      rows = await exportedRows(ctx, JAN);
      const dropped = rows.find((row) => row.block.includes("Cut prices"));
      assert.match(dropped.block, /decided: Dropped it/);
      assert.equal(dropped.capture_source, "page");

      await grillOnly(ctx, fake, "Try a new logo", JAN);
      const delPage = await getPage(ctx, "/decisions", { now: JAN });
      const delId = draftIdFrom(delPage.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(delId)}&value=not-decision`, JAN);
      const afterDelete = await getPage(ctx, "/decisions", { now: JAN });
      assert.equal(afterDelete.html.includes("Try a new logo"), false);
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.deleted_not_decision), "1");
      rows = await exportedRows(ctx, JAN);
      assert.equal(rows.some((row) => row.block.includes("Try a new logo")), false);
    } finally {
      await fake.close();
    }
  });

  it("confirming or deleting one waiting draft leaves the other draft in place", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      await grillOnly(ctx, fake, "Move office", JAN);
      const listed = await getPage(ctx, "/decisions", { now: JAN });
      const ids = [...listed.html.matchAll(/name="action" value="waiting">\s*<input type="hidden" name="id" value="([^"]+)"/g)].map((match) => match[1]);
      assert.equal(new Set(ids).size, 2, listed.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(ids[0])}&value=going-ahead`, JAN);
      const afterOne = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(afterOne.html, /1 grill is waiting for your call/);
      const left = draftIdFrom(afterOne.html);
      assert.ok(left);
      assert.notEqual(left, ids[0]);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent("missing-draft")}&value=not-decision`, JAN);
      const still = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(still.html, /1 grill is waiting for your call/);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(left)}&value=not-decision`, JAN);
      const none = await getPage(ctx, "/decisions", { now: JAN });
      assert.equal(none.html.includes('id="waiting"'), false);
      const rows = await exportedRows(ctx, JAN);
      assert.equal(rows.length, 1);
    } finally {
      await fake.close();
    }
  });

  it("records chat capture separately from page capture, and counts an expired draft", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      const saved = await chat(ctx, fake, "grill_decided", { decided: "Hire the contractor." }, JAN);
      assert.match(saved.text, /^Saved\./);
      const rows = await exportedRows(ctx, JAN);
      assert.equal(rows[0].capture_source, "chat");
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.confirmed_chat), "1");

      await grillOnly(ctx, fake, "Move office", JAN);
      const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:pending:*"])[1];
      assert.equal(keys.length, 1);
      ctx.memory.command(["DEL", keys[0]]);
      await getPage(ctx, "/decisions", { now: JAN });
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.expired), "1");
    } finally {
      await fake.close();
    }
  });

  it("adds the waiting count to the footer after a verdict", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const first = await grillOnly(ctx, fake, "Hire contractor", JAN);
      assert.ok(first.text.includes(yourGrillsFooter(1)), first.text);
      const second = await grillOnly(ctx, fake, "Move office", JAN);
      assert.ok(second.text.includes(yourGrillsFooter(2)), second.text);
      assert.equal(yourGrillsFooter(0), "Your saved grills: https://grillyour.ai/decisions");
    } finally {
      await fake.close();
    }
  });
});

describe("stakes and ranked look-backs on /decisions", () => {
  it("lets the owner change stakes in one tap and logs the override", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Rename a folder", JAN);
      await chat(ctx, fake, "grill_decided", { decided: "Rename it." }, JAN);
      const [row] = await exportedRows(ctx, JAN);
      assert.equal(row.stakes, "normal");
      const tap = await postForm(ctx, `action=stakes&id=${encodeURIComponent(row.id)}&value=low`, JAN);
      assert.equal(tap.status, 303);
      const [updated] = await exportedRows(ctx, JAN);
      assert.equal(updated.stakes, "low");
      assert.equal(metric(ctx, WAITING_METRIC_KEYS.stakes_override), "1");
      const page = await getPage(ctx, `/decisions?id=${encodeURIComponent(row.id)}`, { now: JAN });
      assert.match(page.html, /Low stakes/);
    } finally {
      await fake.close();
    }
  });

  it("stores the big flag on the draft and defaults that record to high stakes", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Rename a folder", JAN, { big: true });
      await chat(ctx, fake, "grill_decided", { decided: "Rename it." }, JAN);
      const [row] = await exportedRows(ctx, JAN);
      assert.equal(row.stakes, "high");
    } finally {
      await fake.close();
    }
  });

  it("leads with high-stakes due look-backs, snoozes, and can close the rest", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      for (const title of ["Hire a contractor", "Launch the beta", "Price the plan", "Cut the budget", "Move office"]) {
        await grillOnly(ctx, fake, title, JAN);
        await chat(ctx, fake, "grill_decided", { decided: `Go with ${title}.` }, JAN);
      }
      await grillOnly(ctx, fake, "Rename a folder", JAN);
      await chat(ctx, fake, "grill_decided", { decided: "Rename it." }, JAN);
      const saved = await exportedRows(ctx, JAN);
      const low = saved.find((row) => row.block.includes("Rename a folder"));
      await postForm(ctx, `action=stakes&id=${encodeURIComponent(low.id)}&value=low`, JAN);

      const due = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(due.html, /due for a look-back/);
      assert.match(due.html, /Other due look-backs/);
      assert.match(due.html, /Close the rest as not worth a look-back/);
      assert.match(due.html, /Not yet, ask me later/);
      assert.match(due.html, /Held up/);
      const lead = due.html.slice(due.html.indexOf('id="due"'), due.html.indexOf("Other due look-backs"));
      assert.match(lead, /Hire a contractor|Launch the beta|Price the plan|Cut the budget/);
      assert.equal((lead.match(/class="record-title"/g) || []).length, 3);
      const overflow = due.html.slice(due.html.indexOf("Other due look-backs"));
      assert.match(overflow, /Move office/);
      assert.match(overflow, /Rename a folder/);

      const hire = saved.find((row) => row.block.includes("Hire a contractor"));
      await postForm(ctx, `action=snooze&id=${encodeURIComponent(hire.id)}`, FEB);
      const afterSnooze = await exportedRows(ctx, FEB);
      const snoozed = afterSnooze.find((row) => row.id === hire.id);
      assert.equal(snoozed.block.includes("review: 2026-02-15"), true, snoozed.block);
      const snoozedPage = await getPage(ctx, "/decisions", { now: FEB });
      const dueAfter = snoozedPage.html.slice(snoozedPage.html.indexOf('id="due"'), snoozedPage.html.indexOf('id="open"') === -1 ? undefined : snoozedPage.html.indexOf('id="open"'));
      assert.equal(dueAfter.includes("Hire a contractor"), false);

      const beforeClose = await exportedRows(ctx, FEB);
      const closePage = await getPage(ctx, "/decisions", { now: FEB });
      const overflowIds = [...closePage.html.matchAll(/name="action" value="close-rest">([\s\S]*?)<button/g)][0]?.[1] || "";
      const closeIds = [...overflowIds.matchAll(/name="id" value="([^"]+)"/g)].map((match) => match[1]);
      assert.ok(closeIds.length >= 1, closePage.html);
      await postForm(ctx, `action=close-rest&${closeIds.map((id) => `id=${encodeURIComponent(id)}`).join("&")}`, FEB);
      const afterClose = await exportedRows(ctx, FEB);
      assert.equal(afterClose.length, beforeClose.length, "close-rest keeps the records saved");
      const closedLow = afterClose.find((row) => row.id === low.id);
      const closedOffice = afterClose.find((row) => row.block.includes("Move office"));
      const keptHire = afterClose.find((row) => row.id === hire.id);
      assert.match(closedLow.block, /review: \n/);
      assert.match(closedOffice.block, /review: \n/);
      assert.equal(keptHire.block.includes("review: 2026-02-15"), true, keptHire.block);
      const stillDue = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(stillDue.html, /Rename a folder/);
      assert.match(stillDue.html, /id="due"/);
      const dueSection = stillDue.html.slice(stillDue.html.indexOf('id="due"'), stillDue.html.indexOf('id="open"') === -1 ? stillDue.html.length : stillDue.html.indexOf('id="open"'));
      assert.equal(dueSection.includes("Rename a folder"), false);
      assert.equal(dueSection.includes("Move office"), false);
      assert.match(dueSection, /Launch the beta|Price the plan|Cut the budget/);
    } finally {
      await fake.close();
    }
  });

  it("keeps a low-stakes due record on the page and out of the chat nudge", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Rename a folder", JAN);
      await chat(ctx, fake, "grill_decided", { decided: "Rename it." }, JAN);
      const [row] = await exportedRows(ctx, JAN);
      await postForm(ctx, `action=stakes&id=${encodeURIComponent(row.id)}&value=low`, JAN);
      await grillOnly(ctx, fake, "Move office", JAN);
      const second = await chat(ctx, fake, "grill_decided", { decided: "Move." }, FEB);
      assert.equal(second.text.includes("due for a look-back"), false, second.text);
      const page = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(page.html, /Rename a folder/);
      assert.match(page.html, /due for a look-back/);
    } finally {
      await fake.close();
    }
  });
});

describe("Monday impact digest stays untouched", () => {
  it("does not change scripts/impactDigest.mjs", () => {
    const source = readFileSync(join(ROOT, "scripts/impactDigest.mjs"), "utf8");
    assert.match(source, /export function digestForAccount/);
    assert.match(source, /export function newlyDueLookbacks/);
    assert.equal(source.includes("stakes"), false);
    assert.equal(source.includes("waiting draft"), false);
    assert.equal(source.includes("Not yet, ask me later"), false);
  });
});
