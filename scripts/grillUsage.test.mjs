// grill_usage: own-account counts and cost, no-account, month boundary, projection.
import { createHash, createSign, randomBytes } from "node:crypto";
import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import {
  USAGE_NO_ACCOUNT_TEXT,
  USAGE_SCOPE_LINE,
  createMemoryRedis,
  dailyCheckKey,
  formatCostAmount,
  freeChecksKey,
  hostedAccountKey,
  hostedTools,
  isoDay,
  isoMonth,
  monthlyCheckKey,
  personSpendKey,
  previousIsoMonth,
  projectMonthEndMicros,
  toMicros,
  usageReportText,
  utcDayOfMonth,
  utcDaysInMonth,
} from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const RESOURCE = "https://mcp.example/mcp";
const USER_KEY = "sk-or-v1-hosted-user-key-never-shown-0001";
const MGMT_KEY = "sk-or-v1-management-do-not-leak-9999";
const OTHER_EMAIL = "other@example.com";
const OTHER_SPEND = 4_440_000;
const OTHER_GRILLS = 77;

let privateKey;
let jwk;
before(async () => {
  ({ privateKey, jwk } = await testSigningKey());
});

function signJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  return `${data}.${createSign("RSA-SHA256").update(data).sign(privateKey).toString("base64url")}`;
}

function claims(extra = {}) {
  return {
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...extra,
  };
}

function identKeyFor(env, sub) {
  const ns = createHash("sha256").update(env.CLERK_ISSUER.replace(/\/$/, "")).digest("hex").slice(0, 16);
  return `grill:hosted:ident:${ns}:${sub}`;
}

function personIndex(email) {
  return `grill:hosted:person:${createHash("sha256").update(String(email).trim().toLowerCase()).digest("hex")}`;
}

function world() {
  const memory = createMemoryRedis();
  const writes = [];
  const fetches = [];
  const env = {
    GRILL_HOSTED: "on",
    GRILL_OPEN_SIGNUP: "on",
    CLERK_ISSUER: "https://clerk.example.test",
    CLERK_JWKS_URL: "https://clerk.example.test/jwks.json",
    CLERK_SECRET_KEY: "sk_test_clerk",
    OPENROUTER_MANAGEMENT_KEY: MGMT_KEY,
    GRILL_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GRILL_RECORD_KEY: randomBytes(32).toString("base64"),
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    fetches.push(`${init.method || "GET"} ${u}`);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      const id = decodeURIComponent(u.split("/").pop());
      const address = id === "user_other" ? OTHER_EMAIL : "invitee@example.com";
      return Response.json({
        id,
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: address, verification: { status: "verified" } }],
      });
    }
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  const redis = async (args) => {
    writes.push(args.map((part) => String(part)));
    return memory.command(args);
  };
  return { env, fetch: fetchImpl, redis, writes, fetches, memory };
}

function seedAccount(ctx, { id, email, sub }) {
  ctx.memory.command(["SET", identKeyFor(ctx.env, sub), id]);
  ctx.memory.command(["SET", personIndex(email), id]);
  ctx.memory.command([
    "SET",
    hostedAccountKey(id),
    JSON.stringify({
      id,
      email,
      human: email,
      records: null,
      keyCipher: "cipher",
      keyHash: "hash",
      spend: [],
      createdAt: "2026-11-01T00:00:00.000Z",
    }),
  ]);
}

function seedUsage(ctx, { id, email, now, today, thisMonth, lastMonth, spentUsd, freeUsed }) {
  const month = isoMonth(now);
  const last = previousIsoMonth(now);
  ctx.memory.command(["SET", dailyCheckKey(id, isoDay(now)), String(today)]);
  ctx.memory.command(["SET", monthlyCheckKey(id, month), String(thisMonth)]);
  ctx.memory.command(["SET", monthlyCheckKey(id, last), String(lastMonth)]);
  ctx.memory.command(["SET", personSpendKey(email, month), String(toMicros(spentUsd))]);
  ctx.memory.command(["SET", freeChecksKey(email, month), String(freeUsed)]);
}

async function postMcp(ctx, body, { token, now } = {}) {
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
  const res = await handleMcp(new Request(RESOURCE, { method: "POST", headers, body: JSON.stringify(body) }), {
    ...ctx,
    now,
  });
  return { res, json: await res.json() };
}

function textOf(json) {
  return json?.result?.content?.[0]?.text || "";
}

function usageCall(id = 1) {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name: "grill_usage", arguments: {} } };
}

function accountWrites(writes) {
  return writes.filter((args) => {
    const cmd = String(args[0] || "").toUpperCase();
    const key = String(args[1] || "");
    if (!["SET", "SETNX", "SADD", "HSET", "INCR", "INCRBY", "RPUSH"].includes(cmd)) return false;
    return /grill:hosted:(acct|ident|person|email|spendlog|checks|day|capspend|freechecks):/.test(key);
  });
}

describe("grill_usage math", () => {
  it("uses UTC calendar months, including a year boundary", () => {
    const jan = Date.parse("2026-01-01T00:00:00.000Z");
    const dec = Date.parse("2026-12-31T23:59:59.000Z");
    assert.equal(isoMonth(jan), "2026-01");
    assert.equal(previousIsoMonth(jan), "2025-12");
    assert.equal(previousIsoMonth(dec), "2026-11");
    assert.equal(utcDayOfMonth(Date.parse("2026-02-10T12:00:00.000Z")), 10);
    assert.equal(utcDaysInMonth(Date.parse("2026-02-10T12:00:00.000Z")), 28);
    assert.equal(utcDaysInMonth(Date.parse("2024-02-10T12:00:00.000Z")), 29);
    assert.equal(utcDaysInMonth(Date.parse("2026-12-01T00:00:00.000Z")), 31);
  });

  it("projects month-end cost from month-to-date pace", () => {
    const day10 = Date.parse("2026-12-10T15:00:00.000Z");
    assert.equal(projectMonthEndMicros(toMicros(0.1), day10), toMicros(0.31));
    const day1 = Date.parse("2026-12-01T00:00:00.000Z");
    assert.equal(projectMonthEndMicros(toMicros(0.06), day1), toMicros(1.86));
    const lastDay = Date.parse("2026-12-31T23:00:00.000Z");
    assert.equal(projectMonthEndMicros(toMicros(0.42), lastDay), toMicros(0.42));
    assert.equal(projectMonthEndMicros(0, day10), 0);
    assert.equal(formatCostAmount(toMicros(0.1)), "0.10");
  });

  it("keeps the reply to this account's Grill usage and cost", () => {
    const text = usageReportText({
      today: 2,
      thisMonth: 14,
      lastMonth: 9,
      spentMicros: toMicros(0.42),
      capMicros: toMicros(5),
      projectedMicros: toMicros(1.3),
      freeUsed: 14,
      freeAllowance: 100,
    });
    assert.match(text, /Grills today: 2\. This month: 14\. Last month: 9\./);
    assert.match(text, /Grill AI cost this month: 0\.42 of your 5\.00 monthly limit\. 4\.58 left\./);
    assert.match(text, /month-end cost is about 1\.30/);
    assert.match(text, /Free checks left this month: 86 of 100/);
    assert.equal(text.includes(USAGE_SCOPE_LINE), true);
    assert.doesNotMatch(text, /\$|usd|dollars?|credit|upgrade|\bPro\b/i);
    const tool = hostedTools().find((item) => item.name === "grill_usage");
    assert.match(tool.description, /how many grills they have run/);
    assert.match(tool.description, /what they are spending on Grill/);
    assert.match(tool.description, /how close they are to their limit/);
    assert.equal(tool.annotations.readOnlyHint, true);
  });
});

describe("grill_usage on the hosted connector", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  it("returns only the caller's own counts and cost", async () => {
    const ctx = world();
    const now = Date.parse("2026-12-10T15:00:00.000Z");
    seedAccount(ctx, { id: "g_caller", email: "invitee@example.com", sub: "user_invitee" });
    seedAccount(ctx, { id: "g_other", email: OTHER_EMAIL, sub: "user_other" });
    seedUsage(ctx, {
      id: "g_caller",
      email: "invitee@example.com",
      now,
      today: 2,
      thisMonth: 14,
      lastMonth: 9,
      spentUsd: 0.42,
      freeUsed: 14,
    });
    seedUsage(ctx, {
      id: "g_other",
      email: OTHER_EMAIL,
      now,
      today: 5,
      thisMonth: OTHER_GRILLS,
      lastMonth: 3,
      spentUsd: 4.44,
      freeUsed: OTHER_GRILLS,
    });
    const token = signJwt(claims());
    const { json } = await postMcp(ctx, usageCall(), { token, now });
    const text = textOf(json);
    assert.match(text, /Grills today: 2\. This month: 14\. Last month: 9\./);
    assert.match(text, /0\.42 of your 5\.00 monthly limit/);
    assert.equal(text.includes(String(OTHER_GRILLS)), false, text);
    assert.equal(text.includes("4.44"), false, text);
    assert.equal(text.includes(OTHER_EMAIL), false, text);
    assert.equal(text.includes("g_other"), false, text);
    assert.equal(text.includes("g_caller"), false, text);
    assert.equal(text.includes(USER_KEY), false, text);
    assert.equal(text.includes(MGMT_KEY), false, text);
    assert.equal(text.includes(USAGE_SCOPE_LINE), true);
    assert.equal(
      ctx.fetches.some((row) => row.includes("openrouter.ai")),
      false,
      ctx.fetches.join("\n"),
    );
  });

  it("says there is no usage yet and does not create an account", async () => {
    const ctx = world();
    const token = signJwt(claims());
    const before = ctx.writes.length;
    const { json } = await postMcp(ctx, usageCall(), { token, now: Date.parse("2026-12-10T15:00:00.000Z") });
    const text = textOf(json);
    assert.equal(text, USAGE_NO_ACCOUNT_TEXT);
    assert.match(text, /grill this/);
    const after = ctx.writes.slice(before);
    assert.deepEqual(accountWrites(after), []);
    assert.equal(ctx.memory.command(["GET", identKeyFor(ctx.env, "user_invitee")]), null);
    assert.equal(ctx.memory.command(["GET", personIndex("invitee@example.com")]), null);
    assert.equal(
      ctx.fetches.some((row) => row.includes("openrouter.ai")),
      false,
      ctx.fetches.join("\n"),
    );
  });

  it("reads last month's count across a UTC month boundary", async () => {
    const ctx = world();
    seedAccount(ctx, { id: "g_caller", email: "invitee@example.com", sub: "user_invitee" });
    const november = Date.parse("2026-11-30T23:00:00.000Z");
    const december = Date.parse("2026-12-01T00:30:00.000Z");
    seedUsage(ctx, {
      id: "g_caller",
      email: "invitee@example.com",
      now: november,
      today: 4,
      thisMonth: 11,
      lastMonth: 6,
      spentUsd: 0.33,
      freeUsed: 11,
    });
    ctx.memory.command(["SET", monthlyCheckKey("g_caller", "2026-12"), "1"]);
    ctx.memory.command(["SET", dailyCheckKey("g_caller", "2026-12-01"), "1"]);
    ctx.memory.command(["SET", personSpendKey("invitee@example.com", "2026-12"), String(toMicros(0.03))]);
    ctx.memory.command(["SET", freeChecksKey("invitee@example.com", "2026-12"), "1"]);
    const token = signJwt(claims());
    const endOfNovember = textOf((await postMcp(ctx, usageCall(1), { token, now: november })).json);
    assert.match(endOfNovember, /Grills today: 4\. This month: 11\. Last month: 6\./);
    assert.match(endOfNovember, /0\.33 of your 5\.00 monthly limit/);
    const startOfDecember = textOf((await postMcp(ctx, usageCall(2), { token, now: december })).json);
    assert.match(startOfDecember, /Grills today: 1\. This month: 1\. Last month: 11\./);
    assert.match(startOfDecember, /0\.03 of your 5\.00 monthly limit/);
    assert.match(startOfDecember, /month-end cost is about 0\.93/);
  });
});
