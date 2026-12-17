// Lifetime free checks are off unless GRILL_LIFETIME_FREE_CUTOFF is a parseable time.
// Before that time, or with no createdAt, an account keeps 100 free checks a month.
// On or after it, a new account gets 5 free checks once. Internal addresses stay monthly.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleAccount, handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { foundingMemberKey } from "../api/_founding.mjs";
import { applyTopupEvent } from "../api/_topup.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import {
  CLAUDE_WEB_REDIRECT,
  accountKeyStoppedLine,
  allowanceLine,
  capBlock,
  checksResetLine,
  createMemoryRedis,
  freeChecksFor,
  freeChecksKey,
  freeKeyUsd,
  freeMonthlyChecks,
  hostedAccountKey,
  howChecksLead,
  isoMonth,
  keyLimitWithTopup,
  lifetimeAllowanceStoppedText,
  lifetimeFreeChecks,
  moreChecksSummary,
  personCapUsd,
  topupBalanceKey,
  topupBudgetUsd,
  topupExhaustedText,
  toMicros,
  userAllowanceUsedText,
  usesLifetimeFreeChecks,
} from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const RESOURCE = "https://mcp.example/mcp";
const ACCOUNT = "https://grillyour.ai/account";
const CUTOFF = "2020-01-01T00:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";
const PRICE = "price_testpack1";
const CHAT_BANNED = /\bPro\b|(?<!un)subscri|\$|\b\d+(?:\.\d+)?\s?(?:usd|dollars?)\b/i;
const RESET = /1st|next month/i;

const PAST = { id: "user_old", email: "old@example.com", createdAt: "2019-06-01T00:00:00.000Z" };
const NEW = { id: "user_new", email: "new@example.com", createdAt: "2026-06-01T00:00:00.000Z" };
const INTERNAL = { id: "g_owner", email: "owner@grill.example", createdAt: "2026-06-01T00:00:00.000Z" };
const LIST = { GRILL_INTERNAL_EMAILS: "owner@grill.example" };

let privateKey;
let jwk;
before(async () => {
  ({ privateKey, jwk } = await testSigningKey());
});

function signJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createSign("RSA-SHA256").update(`${header}.${body}`).sign(privateKey).toString("base64url");
  return `${header}.${body}.${sig}`;
}

function on(extra = {}) {
  return { GRILL_LIFETIME_FREE_CUTOFF: CUTOFF, ...extra };
}

function assertChat(text) {
  assert.doesNotMatch(text, CHAT_BANNED);
  assert.doesNotMatch(text, RESET);
}

describe("the cutoff switch", () => {
  it("stays off when the cutoff is unset, empty, or not a time", () => {
    for (const env of [{}, { GRILL_LIFETIME_FREE_CUTOFF: "" }, { GRILL_LIFETIME_FREE_CUTOFF: "   " }, { GRILL_LIFETIME_FREE_CUTOFF: "tomorrow" }, { GRILL_LIFETIME_FREE_CUTOFF: "on" }]) {
      assert.equal(usesLifetimeFreeChecks(env, NEW), false);
      assert.equal(freeChecksFor(env, NEW), 100);
      assert.equal(freeMonthlyChecks(env), 100);
      assert.equal(allowanceLine(97, env, NEW), "Free: 100 checks a month, resets on the 1st. 97 left this month.");
      assert.equal(capBlock({ serviceMicros: 0, userMicros: 0, env: { ...env, GRILL_TOPUPS: "on" }, freeChecksUsed: 100, origin: "https://grillyour.ai", account: NEW }).text, userAllowanceUsedText("https://grillyour.ai"));
    }
  });

  it("grandfathers a pre-cutoff account and an account with no usable createdAt", () => {
    const env = on();
    assert.equal(usesLifetimeFreeChecks(env, PAST), false);
    assert.equal(freeChecksFor(env, PAST), 100);
    assert.equal(usesLifetimeFreeChecks(env, { id: "user_blank", email: "blank@example.com" }), false);
    assert.equal(usesLifetimeFreeChecks(env, { id: "user_blank", email: "blank@example.com", createdAt: "" }), false);
    assert.equal(usesLifetimeFreeChecks(env, { id: "user_blank", email: "blank@example.com", createdAt: "not-a-time" }), false);
    assert.equal(freeChecksFor(env, { email: "blank@example.com" }), 100);
    assert.equal(allowanceLine(40, env, PAST), "Free: 100 checks a month, resets on the 1st. 40 left this month.");
    assert.match(userAllowanceUsedText(ACCOUNT, env, 100, PAST), /this month's 100 free checks/);
    assert.match(userAllowanceUsedText(ACCOUNT, env, 100, PAST), /1st/);
    const oneMsBefore = { ...NEW, createdAt: "2019-12-31T23:59:59.999Z" };
    assert.equal(usesLifetimeFreeChecks({ GRILL_LIFETIME_FREE_CUTOFF: "2020-01-01T00:00:00.000Z" }, oneMsBefore), false);
  });

  it("gives an account created on or after the cutoff 5 lifetime checks, and honors a count override", () => {
    const env = on();
    const atCutoff = { ...NEW, createdAt: CUTOFF };
    assert.equal(usesLifetimeFreeChecks(env, NEW), true);
    assert.equal(usesLifetimeFreeChecks(env, atCutoff), true);
    assert.equal(freeChecksFor(env, NEW), 5);
    assert.equal(lifetimeFreeChecks({}), 5);
    assert.equal(lifetimeFreeChecks({ GRILL_LIFETIME_FREE_CHECKS: "7" }), 7);
    assert.equal(lifetimeFreeChecks({ GRILL_LIFETIME_FREE_CHECKS: "nope" }), 5);
    assert.equal(lifetimeFreeChecks({ GRILL_LIFETIME_FREE_CHECKS: "0" }), 0);
    assert.equal(freeChecksFor(on({ GRILL_LIFETIME_FREE_CHECKS: "7" }), NEW), 7);
    assert.equal(freeChecksFor(on({ GRILL_FREE_CHECKS: "40" }), NEW), 5, "the monthly override does not change a lifetime account");
    assert.equal(freeChecksFor(on({ GRILL_FREE_CHECKS: "40" }), PAST), 40);
    const november = freeChecksKey(NEW.email, "2026-11", { lifetime: true });
    const december = freeChecksKey(NEW.email, "2026-12", { lifetime: true });
    assert.equal(november, december);
    assert.equal(november.endsWith(":life"), true);
    assert.notEqual(freeChecksKey(NEW.email, "2026-11"), freeChecksKey(NEW.email, "2026-12"));
    assert.equal(allowanceLine(4, env, NEW), "Free: 5 checks, once. They do not reset. 4 left.");
    assert.equal(checksResetLine(env, NEW, 0), "Free checks do not reset.");
    assert.equal(checksResetLine(env, NEW, 3), "Free checks do not reset. Prepaid checks carry over.");
    assert.equal(checksResetLine(env, PAST, 0), "Free checks reset on the 1st.");
  });

  it("leaves an internal account on its monthly allowance", () => {
    const env = on(LIST);
    assert.equal(usesLifetimeFreeChecks(env, INTERNAL), false);
    assert.equal(freeChecksFor(env, INTERNAL), 2000);
    assert.equal(personCapUsd(env, INTERNAL), 50);
    assert.equal(freeKeyUsd(env, INTERNAL), 50);
    assert.equal(allowanceLine(1850, env, INTERNAL), "Free: 2000 checks a month, resets on the 1st. 1850 left this month.");
    assert.equal(capBlock({ serviceMicros: 0, userMicros: 0, env, freeChecksUsed: 5, account: INTERNAL }), null);
    const stopped = capBlock({ serviceMicros: 0, userMicros: 0, env: { ...env, GRILL_TOPUPS: "on" }, freeChecksUsed: 2000, origin: "https://grillyour.ai", account: INTERNAL });
    assert.match(stopped.text, /this month's 2000 free checks/);
    assert.match(stopped.text, /1st/);
  });

  it("keeps an agent on the key holder's allowance, not the agent's own createdAt", () => {
    const env = on();
    const agent = {
      id: "user_agent",
      email: "agent@inbox.example",
      human: "old@example.com",
      createdAt: "2026-06-01T00:00:00.000Z",
      capFrom: "user_old",
      allowanceCreatedAt: "2019-06-01T00:00:00.000Z",
    };
    assert.equal(usesLifetimeFreeChecks(env, agent), false);
    assert.equal(freeChecksFor(env, agent), 100);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: undefined }), false);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: undefined, keyReset: "lifetime" }), true);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: undefined, keyReset: "monthly" }), false);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: "" }), false);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: "", keyReset: "lifetime" }), true);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: "not-a-time", keyReset: "lifetime" }), true);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: "not-a-time", keyReset: "monthly" }), false);
    assert.equal(freeChecksFor(env, { ...agent, allowanceCreatedAt: "", keyReset: "lifetime" }), 5);
    assert.equal(usesLifetimeFreeChecks(env, { ...agent, allowanceCreatedAt: "2026-06-01T00:00:00.000Z" }), true);
    assert.equal(freeChecksFor(env, { ...agent, allowanceCreatedAt: "2026-06-01T00:00:00.000Z" }), 5);
  });

  it("keeps a founding number on the monthly allowance even when createdAt is after the cutoff", () => {
    const env = on();
    const founder = { ...NEW, foundingNumber: 7 };
    assert.equal(usesLifetimeFreeChecks(env, founder), false);
    assert.equal(freeChecksFor(env, founder), 100);
    assert.equal(freeKeyUsd(env, founder), 5);
    assert.equal(allowanceLine(90, env, founder), "Free: 100 checks a month, resets on the 1st. 90 left this month.");
    assert.equal(usesLifetimeFreeChecks(env, { ...NEW, foundingNumber: 0 }), true);
    assert.equal(usesLifetimeFreeChecks(env, { ...NEW, foundingNumber: 101 }), true);
    assert.equal(usesLifetimeFreeChecks(env, { ...PAST, foundingNumber: 1 }), false);
  });
});

describe("lifetime stop copy", () => {
  const env = on({ GRILL_TOPUPS: "on" });

  it("says the 5 free checks are used up and points at the account page, with no monthly reset", () => {
    const text = userAllowanceUsedText(ACCOUNT, env, 5, NEW);
    assert.equal(text, `You've used your 5 free checks, so this one didn't run. Add checks at ${ACCOUNT}.`);
    assertChat(text);
    assert.match(text, /free checks/);
    assert.match(text, new RegExp(ACCOUNT.replaceAll(".", "\\.")));
    const stopped = capBlock({ serviceMicros: 0, userMicros: 0, env, freeChecksUsed: 5, origin: "https://grillyour.ai", account: NEW });
    assert.equal(stopped.text, text);
    assert.equal(capBlock({ serviceMicros: 0, userMicros: 0, env, freeChecksUsed: 4, topupChecks: 0, account: NEW }), null);
    assert.equal(capBlock({ serviceMicros: 0, userMicros: 0, env, freeChecksUsed: 5, topupChecks: 10, account: NEW }), null, "prepaid checks unblock");
  });

  it("does not say free checks reset when a prepaid balance runs out", () => {
    const text = topupExhaustedText(ACCOUNT, env, NEW);
    assert.equal(text, `Your prepaid balance is used up, so this one didn't run. A prepaid balance does not reset on a clock. Add checks at ${ACCOUNT}.`);
    assertChat(text);
    assert.match(text, /prepaid balance is used up/);
    const stopped = capBlock({
      serviceMicros: 0,
      userMicros: 0,
      env,
      freeChecksUsed: 5,
      topupPresent: true,
      topupChecks: 0,
      origin: "https://grillyour.ai",
      account: NEW,
    });
    assert.equal(stopped.text, text);
    const monthly = topupExhaustedText(ACCOUNT, env, PAST);
    assert.match(monthly, /Free checks reset next month on the 1st/);
  });

  it("does not offer a pack, a price, or a reset when top-ups are off", () => {
    const text = lifetimeAllowanceStoppedText(ACCOUNT, on(), 5);
    assert.equal(text, "You've used your 5 free checks, so this one didn't run. Nothing was charged to you.");
    assertChat(text);
    assert.doesNotMatch(text, /add checks/i);
    const stopped = capBlock({ serviceMicros: 0, userMicros: 0, env: on(), freeChecksUsed: 5, origin: "https://grillyour.ai", account: NEW });
    assert.equal(stopped.text, text);
  });

  it("keeps prices off the chat strings and on the account page only", () => {
    const summary = moreChecksSummary(5, 100, "$5", on(), NEW);
    assert.equal(summary, "Need more than 5 free checks? Add 100 checks for $5");
    assert.match(howChecksLead({ env: on(), account: NEW, checks: 2, auto: false }), /The free checks do not reset\./);
    assert.match(howChecksLead({ env: on(), account: PAST, checks: 2, auto: false }), /resets on the 1st/);
    assert.equal(accountKeyStoppedLine(on(), NEW), "The free allowance on this account is used up. It does not reset.");
    assert.match(accountKeyStoppedLine(on(), PAST), /1st/);
    assert.equal(freeKeyUsd(on(), NEW), 0.24);
    assert.equal(freeKeyUsd(on(), PAST), 5);
    const raised = keyLimitWithTopup(on({ GRILL_TOPUPS: "on" }), topupBudgetUsd({}), 100, 0.2, freeKeyUsd(on(), NEW));
    assert.ok(raised > freeKeyUsd(on(), NEW), "a pack raises the key above the lifetime free cap");
  });
});

function world(extra = {}) {
  const memory = createMemoryRedis();
  const router = { creates: [], patches: [], usage: 0, limit: 5 };
  const expires = [];
  const accountKeys = [];
  const env = {
    GRILL_HOSTED: "on",
    CLERK_ISSUER: "https://clerk.example.test",
    CLERK_JWKS_URL: "https://clerk.example.test/jwks.json",
    CLERK_SECRET_KEY: "sk_test_clerk",
    OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-made-up-0000",
    GRILL_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GRILL_RECORD_KEY: randomBytes(32).toString("base64"),
    GRILL_HOSTED_ALLOWLIST: "tester@example.com",
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
    STRIPE_SECRET_KEY: "sk_test_topup_made_up",
    STRIPE_WEBHOOK_SECRET: "whsec_topup_test",
    ...extra,
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      return Response.json({
        id: decodeURIComponent(u.split("/").pop()),
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: "tester@example.com", verification: { status: "verified" } }],
      });
    }
    if (u === "https://openrouter.ai/api/v1/keys" && init.method === "POST") {
      const body = JSON.parse(init.body);
      router.creates.push(body);
      router.limit = body.limit;
      return Response.json({ key: "sk-or-v1-made-up-tester-key-0001", data: { hash: "hash_tester_1", limit: body.limit, limit_reset: null } });
    }
      if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
      if (init.method === "PATCH") {
        const body = JSON.parse(init.body);
        router.patches.push(body);
        if (Number.isFinite(body.limit)) router.limit = body.limit;
        return Response.json({ data: { hash: "hash_tester_1" } });
      }
      if (router.failUsage) return new Response("no", { status: 500 });
      return Response.json({ data: { hash: "hash_tester_1", limit: router.limit, usage: router.usage, usage_monthly: router.usage, disabled: false } });
    }
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  const redis = async (args) => {
    if (String(args[0]).toUpperCase() === "EXPIRE") expires.push(String(args[1]));
    if (String(args[0]).toUpperCase() === "SET" && String(args[1]).startsWith("grill:hosted:acct:")) accountKeys.push(String(args[1]));
    return memory.command(args);
  };
  return { env, fetch: fetchImpl, redis, memory, router, expires, accountKeys };
}

async function storedAccount(ctx) {
  const key = ctx.accountKeys.at(-1);
  assert.ok(key, "an account row was saved");
  return JSON.parse(await ctx.redis(["GET", key]));
}

function toolTextOf(json) {
  return json?.result?.content?.[0]?.text || "";
}

describe("hosted enforcement", () => {
  const email = "tester@example.com";

  async function grill(ctx, fake, { id = 1, now = Date.UTC(2026, 10, 20), subject = "Decision: Repaint the shed\nI'm 60% sure." } = {}) {
    const token = signJwt({ iss: "https://clerk.example.test", sub: "user_tester", aud: RESOURCE, exp: Math.floor(Date.now() / 1000) + 3600, redirect_uri: CLAUDE_WEB_REDIRECT });
    const res = await handleMcp(
      new Request(RESOURCE, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false } } }),
      }),
      { ...ctx, now, judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL },
    );
    return res.json();
  }

  it("keeps the monthly counter and a monthly key when the cutoff is unset", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world({ GRILL_TOPUPS: "on" });
      const november = Date.UTC(2026, 10, 20);
      const first = await grill(ctx, fake, { now: november });
      assert.equal(first.result.isError, false, toolTextOf(first));
      assert.equal(Number(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november))])), 1);
      assert.equal(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november), { lifetime: true })]), null);
      assert.equal(ctx.router.creates[0].limit, 5);
      assert.ok(ctx.router.patches.some((row) => row.limit_reset === "monthly"));
    } finally {
      await fake.close();
    }
  });

  it("blocks the 6th lifetime check, does not reset it next month, and unblocks with a prepaid balance", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world(on({ GRILL_TOPUPS: "on", GRILL_OPEN_SIGNUP: "on" }));
      const november = Date.UTC(2026, 10, 20);
      const december = Date.UTC(2026, 11, 1, 0, 5, 0);
      const life = freeChecksKey(email, isoMonth(november), { lifetime: true });
      const first = await grill(ctx, fake, { now: november });
      assert.equal(first.result.isError, false, toolTextOf(first));
      assert.equal(Number(await ctx.redis(["GET", life])), 1);
      assert.equal(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november))]), null);
      assert.equal(ctx.expires.includes(life), false, "the lifetime counter is not given a TTL");
      assert.equal(ctx.router.creates.length, 1);
      assert.equal(ctx.router.creates[0].limit, freeKeyUsd(ctx.env, NEW));
      assert.equal(ctx.router.creates[0].limit_reset, null);
      assert.equal(ctx.router.patches.some((row) => row.limit_reset === "monthly"), false);
      const stored = await storedAccount(ctx);
      assert.equal(stored.keyReset, "lifetime");
      assert.ok(Date.parse(stored.createdAt) >= Date.parse(CUTOFF));

      await ctx.redis(["SET", life, "5"]);
      resetHostedCaches();
      const blocked = await grill(ctx, fake, { id: 2, now: november, subject: "Decision: keep the door blue." });
      const blockedText = toolTextOf(blocked);
      assert.equal(blockedText, userAllowanceUsedText("https://mcp.example", ctx.env, 5, NEW));
      assertChat(blockedText);
      assert.match(blockedText, /https:\/\/mcp\.example\/account/);
      assert.equal(Number(await ctx.redis(["GET", life])), 5);

      resetHostedCaches();
      const later = await grill(ctx, fake, { id: 3, now: december, subject: "Decision: a new month." });
      const laterText = toolTextOf(later);
      assert.equal(laterText, blockedText, "a new month does not refill lifetime checks");
      assert.equal(Number(await ctx.redis(["GET", life])), 5);
      assert.equal(await ctx.redis(["GET", freeChecksKey(email, isoMonth(december))]), null);

      const balance = topupBalanceKey(email);
      await ctx.redis(["HSET", balance, "checks", "10"]);
      await ctx.redis(["HSET", balance, "budget_micros", String(toMicros(3))]);
      resetHostedCaches();
      const paid = await grill(ctx, fake, { id: 4, now: december, subject: "Decision: use a pack." });
      assert.equal(paid.result.isError, false, toolTextOf(paid));
      assert.equal(Number(await ctx.redis(["HGET", balance, "checks"])), 9);
      assert.equal(Number(await ctx.redis(["GET", life])), 5, "prepaid spend does not add a free check");

      await ctx.redis(["HSET", balance, "checks", "0"]);
      resetHostedCaches();
      const empty = await grill(ctx, fake, { id: 5, now: december, subject: "Decision: the pack is gone." });
      const emptyText = toolTextOf(empty);
      assert.equal(emptyText, topupExhaustedText("https://mcp.example", ctx.env, NEW));
      assertChat(emptyText);
      assert.doesNotMatch(emptyText, /free checks reset/i);

      resetHostedCaches();
      const accountPage = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_tester", exp: Math.floor(Date.now() / 1000) + 3600 })}` } }), ctx);
      const html = await accountPage.text();
      assert.match(html, /Free: 5 checks, once\. They do not reset\. 0 left\./);
      assert.match(html, /Free checks do not reset\./);
      assert.doesNotMatch(html, /left this month/);
      assert.doesNotMatch(html, /reset on the 1st/);
    } finally {
      await fake.close();
    }
  });

  it("keeps a future cutoff, and a missing createdAt, on the monthly allowance", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world({ GRILL_LIFETIME_FREE_CUTOFF: FUTURE, GRILL_TOPUPS: "on" });
      const november = Date.UTC(2026, 10, 20);
      const first = await grill(ctx, fake, { now: november });
      assert.equal(first.result.isError, false, toolTextOf(first));
      assert.equal(Number(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november))])), 1);
      assert.equal(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november), { lifetime: true })]), null);
      assert.ok(ctx.router.patches.some((row) => row.limit_reset === "monthly"));

      resetHostedCaches();
      const live = world(on({ GRILL_TOPUPS: "on", GRILL_OPEN_SIGNUP: "on" }));
      const opened = await grill(live, fake, { id: 2, now: november });
      assert.equal(opened.result.isError, false, toolTextOf(opened));
      const key = live.accountKeys.at(-1);
      const row = JSON.parse(await live.redis(["GET", key]));
      delete row.createdAt;
      await live.redis(["SET", key, JSON.stringify(row)]);
      resetHostedCaches();
      const again = await grill(live, fake, { id: 3, now: november, subject: "Decision: the timestamp is gone." });
      assert.equal(again.result.isError, false, toolTextOf(again));
      assert.equal(Number(await live.redis(["GET", freeChecksKey(email, isoMonth(november))])), 1);
      assert.equal(Number(await live.redis(["GET", freeChecksKey(email, isoMonth(november), { lifetime: true })])), 1, "the lifetime counter does not move once the account is grandfathered");
      assert.ok(live.router.patches.some((patch) => patch.limit_reset === "monthly"));
    } finally {
      await fake.close();
    }
  });

  it("credits a prepaid pack onto a lifetime account without turning the key monthly", async () => {
    const memory = createMemoryRedis();
    const router = { patches: [], limit: 0.24, usage: 0.12 };
    const env = on({
      GRILL_TOPUPS: "on",
      GRILL_TOPUP_PRICE_ID: PRICE,
      OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-made-up-0000",
    });
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith("https://openrouter.ai/api/v1/keys/") && init.method === "PATCH") {
        router.patches.push(JSON.parse(init.body));
        return Response.json({ data: { hash: "hash_tester_1" } });
      }
      if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
        return Response.json({ data: { hash: "hash_tester_1", limit: router.limit, usage: router.usage, usage_monthly: 0, disabled: false } });
      }
      throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
    };
    const account = { id: "g_account1234", email, createdAt: "2026-06-01T00:00:00.000Z", keyHash: "hash_tester_1", keyLimitUsd: 0.24, keyReset: "lifetime" };
    await memory.command(["SET", hostedAccountKey(account.id), JSON.stringify(account)]);
    const credited = await applyTopupEvent(
      {
        id: "evt_topup12345678",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_topupsession1",
            object: "checkout.session",
            mode: "payment",
            status: "complete",
            payment_status: "paid",
            currency: "usd",
            amount_total: 500,
            metadata: { grill_topup: "1", grill_account: account.id },
          },
        },
      },
      { env, fetch: fetchImpl, command: (args) => memory.command(args) },
    );
    assert.equal(credited.action, "credited");
    assert.equal(Number(await memory.command(["HGET", topupBalanceKey(email), "checks"])), 100);
    const patch = router.patches.at(-1);
    assert.equal(patch.limit_reset, null);
    assert.equal(patch.limit, keyLimitWithTopup(env, topupBudgetUsd(env), 100, router.usage, freeKeyUsd(env, account)));
    assert.ok(patch.limit > freeKeyUsd(env, account));
    const stored = JSON.parse(await memory.command(["GET", hostedAccountKey(account.id)]));
    assert.equal(stored.keyReset, "lifetime");
    assert.equal(stored.keyLimitUsd, patch.limit);
  });

  it("keeps a post-cutoff founding member on a monthly key when a pack is credited", async () => {
    const memory = createMemoryRedis();
    const router = { patches: [], usage: 0.1 };
    const founder = "founder@example.com";
    const env = on({
      GRILL_TOPUPS: "on",
      GRILL_TOPUP_PRICE_ID: PRICE,
      GRILL_OPEN_SIGNUP: "on",
      OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-made-up-0000",
    });
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith("https://openrouter.ai/api/v1/keys/") && init.method === "PATCH") {
        router.patches.push(JSON.parse(init.body));
        return Response.json({ data: { hash: "hash_founder" } });
      }
      if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
        return Response.json({ data: { hash: "hash_founder", limit: 5, usage: router.usage, usage_monthly: router.usage, disabled: false } });
      }
      throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
    };
    const account = {
      id: "g_founder1234",
      email: founder,
      createdAt: "2026-06-01T00:00:00.000Z",
      keyHash: "hash_founder",
      keyLimitUsd: 5,
      keyReset: "monthly",
    };
    await memory.command(["SET", hostedAccountKey(account.id), JSON.stringify(account)]);
    await memory.command(["SET", foundingMemberKey(founder), "4"]);
    const credited = await applyTopupEvent(
      {
        id: "evt_topupfounder1",
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_test_foundersession1",
            object: "checkout.session",
            mode: "payment",
            status: "complete",
            payment_status: "paid",
            currency: "usd",
            amount_total: 500,
            metadata: { grill_topup: "1", grill_account: account.id },
          },
        },
      },
      { env, fetch: fetchImpl, command: async (args) => memory.command(args) },
    );
    assert.equal(credited.action, "credited");
    assert.equal(router.patches.at(-1).limit_reset, "monthly");
    const stored = JSON.parse(await memory.command(["GET", hostedAccountKey(account.id)]));
    assert.equal(stored.keyReset, "monthly");
    assert.equal(stored.foundingNumber, undefined);
    assert.equal(Number(await memory.command(["HGET", topupBalanceKey(founder), "checks"])), 100);
  });

  it("does not lower a lifetime key when its spend cannot be read during a pack credit", async () => {
    const memory = createMemoryRedis();
    const router = { patches: [] };
    const env = on({
      GRILL_TOPUPS: "on",
      GRILL_TOPUP_PRICE_ID: PRICE,
      GRILL_OPEN_SIGNUP: "on",
      OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-made-up-0000",
    });
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith("https://openrouter.ai/api/v1/keys/") && init.method === "PATCH") {
        router.patches.push(JSON.parse(init.body));
        return Response.json({ data: { hash: "hash_spent" } });
      }
      if (u.startsWith("https://openrouter.ai/api/v1/keys/")) return new Response("no", { status: 500 });
      throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
    };
    const account = {
      id: "g_account1234",
      email,
      createdAt: "2026-06-01T00:00:00.000Z",
      keyHash: "hash_spent",
      keyLimitUsd: 8,
      keyReset: "lifetime",
    };
    await memory.command(["SET", hostedAccountKey(account.id), JSON.stringify(account)]);
    await assert.rejects(
      () =>
        applyTopupEvent(
          {
            id: "evt_topup12345678",
            type: "checkout.session.completed",
            data: {
              object: {
                id: "cs_test_topupsession1",
                object: "checkout.session",
                mode: "payment",
                status: "complete",
                payment_status: "paid",
                currency: "usd",
                amount_total: 500,
                metadata: { grill_topup: "1", grill_account: account.id },
              },
            },
          },
          { env, fetch: fetchImpl, command: async (args) => memory.command(args) },
        ),
      /lifetime key usage/,
    );
    assert.deepEqual(router.patches, []);
    assert.equal(Number(await memory.command(["HGET", topupBalanceKey(email), "checks"])) || 0, 0);
    const stored = JSON.parse(await memory.command(["GET", hostedAccountKey(account.id)]));
    assert.equal(stored.keyLimitUsd, 8);
    assert.equal(stored.keyReset, "lifetime");
  });

  it("does not rewrite a lifetime key cap when spend cannot be read on the account", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world(on({ GRILL_TOPUPS: "on", GRILL_OPEN_SIGNUP: "on" }));
      const november = Date.UTC(2026, 10, 20);
      const first = await grill(ctx, fake, { now: november });
      assert.equal(first.result.isError, false, toolTextOf(first));
      const key = ctx.accountKeys.at(-1);
      const row = JSON.parse(await ctx.redis(["GET", key]));
      row.keyLimitUsd = 8;
      row.keyReset = "lifetime";
      await ctx.redis(["SET", key, JSON.stringify(row)]);
      const balance = topupBalanceKey(email);
      await ctx.redis(["HSET", balance, "checks", "40"]);
      await ctx.redis(["HSET", balance, "budget_micros", String(toMicros(3))]);
      ctx.router.patches.length = 0;
      ctx.router.failUsage = true;
      ctx.router.usage = 6;
      resetHostedCaches();
      const cookie = `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_tester", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
      await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie } }), ctx);
      const lowered = keyLimitWithTopup(ctx.env, 3, 40, 0, freeKeyUsd(ctx.env, NEW));
      assert.ok(lowered < 8, "a zero-usage cap would shrink the key");
      assert.equal(ctx.router.patches.some((patch) => patch.limit === lowered || patch.limit < 8), false);
      const stored = JSON.parse(await ctx.redis(["GET", key]));
      assert.equal(stored.keyLimitUsd, 8);
      assert.equal(stored.keyReset, "lifetime");
    } finally {
      await fake.close();
    }
  });

  it("keeps a founding member who signed up after the cutoff on the monthly key", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world(on({ GRILL_TOPUPS: "on", GRILL_OPEN_SIGNUP: "on" }));
      await ctx.redis(["SET", foundingMemberKey(email), "4"]);
      const november = Date.UTC(2026, 10, 20);
      const first = await grill(ctx, fake, { now: november });
      assert.equal(first.result.isError, false, toolTextOf(first));
      assert.equal(Number(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november))])), 1);
      assert.equal(await ctx.redis(["GET", freeChecksKey(email, isoMonth(november), { lifetime: true })]), null);
      assert.equal(ctx.router.creates[0].limit, 5);
      assert.ok(ctx.router.patches.some((row) => row.limit_reset === "monthly"));
      const stored = await storedAccount(ctx);
      assert.equal(stored.keyReset, "monthly");
      assert.equal(stored.foundingNumber, undefined, "the number stays in the founding store, not a second copy");
    } finally {
      await fake.close();
    }
  });
});
