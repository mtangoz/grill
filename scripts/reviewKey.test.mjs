// Account CI keys and POST /api/review. Clerk, Redis and OpenRouter are faked.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describeError, handleAccount, handleMcp, handleReview, resetHostedCaches } from "../api/_hosted.mjs";
import { ACCOUNT_KEY_LIMIT, RELEASE_CHECKS_SCRIPT, RESERVE_CHECKS_SCRIPT, REVIEW_BODY_MAX, TOUCH_REVIEW_KEY_SCRIPT } from "./accountKeyCore.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import { createMemoryRedis, dailyCheckKey, isoDay, isoMonth, monthlyCheckKey, personSpendKey, serviceSpendKey } from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PEPPER = "pepper-for-tests-0123456789";
const NOW = Date.parse("2026-12-15T15:00:00Z");
const SECRET = "sk-or-v1-0123456789abcdef0123456789abcdef";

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

function world({ pepper = PEPPER } = {}) {
  const memory = createMemoryRedis();
  const env = {
    GRILL_HOSTED: "on",
    CLERK_ISSUER: "https://clerk.example.test",
    CLERK_JWKS_URL: "https://clerk.example.test/jwks.json",
    CLERK_SECRET_KEY: "sk_test_clerk",
    OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-do-not-leak-9999",
    GRILL_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GRILL_RECORD_KEY: randomBytes(32).toString("base64"),
    GRILL_ACCOUNT_KEY_PEPPER: pepper,
    GRILL_HOSTED_ALLOWLIST: "invitee@example.com",
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      if (init.method === "DELETE") return new Response("{}", { status: 200 });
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
      if (init.method === "DELETE") return new Response("{}", { status: 200 });
      return Response.json({ data: { hash: "hash_hosted_1", limit: 1, usage: 0, usage_monthly: 0, disabled: false } });
    }
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory, now: NOW };
}

function cookiePair(res, name) {
  const lines = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  const line = lines.find((item) => item.startsWith(`${name}=`));
  return line ? line.split(";")[0] : "";
}

async function accountPage(ctx, cookie) {
  const res = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie } }), ctx);
  return { res, html: await res.text() };
}

async function createKey(ctx) {
  const res = await handleAccount(
    new Request("https://grillyour.ai/account", {
      method: "POST",
      headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
      body: "action=create-key",
    }),
    ctx,
  );
  assert.equal(res.status, 303, await res.clone().text());
  const pair = cookiePair(res, "__Host-grill_newkey");
  assert.ok(pair.startsWith("__Host-grill_newkey="), pair);
  const packed = decodeURIComponent(pair.slice("__Host-grill_newkey=".length));
  const key = JSON.parse(Buffer.from(packed, "base64url").toString("utf8")).key;
  assert.match(key, /^grill_/);
  const shown = await accountPage(ctx, `__session=${session()}; ${pair}`);
  assert.equal(shown.html.includes(key), true);
  assert.match(shown.html, /shown only once/);
  const again = await accountPage(ctx, `__session=${session()}`);
  assert.equal(again.html.includes(key), false);
  assert.match(again.html, new RegExp(key.slice(0, 12)));
  return { key, html: again.html };
}

function reviewRecords(ctx) {
  const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:reviewkey:*"])[1];
  return keys.filter((key) => /^grill:hosted:reviewkey:[a-f0-9]{64}$/.test(key));
}

function accountId(ctx) {
  const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1];
  assert.equal(keys.length, 1);
  return keys[0].slice("grill:hosted:acct:".length);
}

async function postReview(ctx, key, body, extra = {}) {
  return handleReview(
    new Request("https://grillyour.ai/api/review", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { ...ctx, ...extra },
  );
}

describe("CI keys on the account page", () => {
  it("shows pull request setup under the CI key, from the action example", async () => {
    resetHostedCaches();
    const page = await accountPage(world(), `__session=${session()}`);
    const start = page.html.indexOf('id="ci-keys"');
    const end = page.html.indexOf('id="account-details"');
    assert.ok(start > 0 && end > start);
    const section = page.html.slice(start, end);
    const example = readFileSync(join(ROOT, "pr-review/example.yml"), "utf8").trim();
    const step = example.split("\n").filter((line) => line.includes("pr-review@<sha>") || line.includes("grill-key")).join("\n");
    assert.equal(step.split("\n").length, 2);
    const shown = step.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
    assert.ok(section.includes(shown), "the step on the page is the example.yml step");
    assert.match(section, /Create a key/);
    assert.match(section, /GitHub Actions secret <code>GRILL_KEY<\/code>/);
    assert.match(section, /mtangoz\/grill\/pr-review@&lt;sha&gt;/);
    assert.match(section, /grill-key/);
    assert.match(section, /https:\/\/github\.com\/mtangoz\/grill\/blob\/main\/pr-review\/README\.md/);
    assert.match(section, /Pin a full commit SHA in place of <code>&lt;sha&gt;<\/code>\. Do not use <code>@main<\/code>/);
    assert.doesNotMatch(section, /[\u2013\u2014]/);
    assert.doesNotMatch(section, /\bPro\b/);
    assert.doesNotMatch(section, /subscri/i);
    assert.doesNotMatch(section, /[$€£]\s?\d/);
    assert.doesNotMatch(section, /openrouter/i);
    assert.doesNotMatch(section, /usage limit/i);
    assert.doesNotMatch(section, /checks? (left|a month|count)/i);
  });

  it("shows the full key once, lists the prefix, and revokes immediately", async () => {
    resetHostedCaches();
    const ctx = world();
    const first = await createKey(ctx);
    const stored = reviewRecords(ctx);
    assert.equal(stored.length, 1);
    const raw = ctx.memory.command(["GET", stored[0]]);
    assert.equal(raw.includes(first.key), false);
    assert.equal(raw.includes(first.key.slice(12)), false);
    const row = JSON.parse(raw);
    assert.equal(row.prefix, first.key.slice(0, 12));
    assert.match(row.createdAt, /^2026-12-15T/);
    assert.equal(row.lastUsedAt, "");
    const id = first.html.match(/name="value" value="([a-f0-9]{16})"/)[1];
    const revoked = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
        body: `action=revoke-key&value=${id}`,
      }),
      ctx,
    );
    assert.equal(revoked.status, 303);
    assert.match(revoked.headers.get("location"), /saved=key-revoked/);
    assert.equal(ctx.memory.command(["GET", stored[0]]), null);
    const page = await accountPage(ctx, `__session=${session()}`);
    assert.match(page.html, /No keys yet/);
    assert.equal(page.html.includes(first.key.slice(0, 12)), false);
  });

  it("stops at the key limit and refuses to create one when the pepper is missing", async () => {
    resetHostedCaches();
    const ctx = world();
    for (let i = 0; i < ACCOUNT_KEY_LIMIT; i += 1) await createKey(ctx);
    const extra = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
        body: "action=create-key",
      }),
      ctx,
    );
    assert.equal(extra.status, 303);
    assert.match(extra.headers.get("location"), /notice=keys-full/);
    assert.equal(reviewRecords(ctx).length, ACCOUNT_KEY_LIMIT);
    const bare = world({ pepper: "" });
    const missed = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
        body: "action=create-key",
      }),
      bare,
    );
    assert.match(missed.headers.get("location"), /notice=keys-unready/);
    assert.equal(reviewRecords(bare).length, 0);
  });

  it("deletes CI keys with the account", async () => {
    resetHostedCaches();
    const ctx = world();
    await createKey(ctx);
    assert.equal(reviewRecords(ctx).length, 1);
    const id = accountId(ctx);
    const gone = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
        body: "action=delete-account&confirm=delete",
      }),
      ctx,
    );
    assert.equal(gone.status, 303);
    assert.equal(reviewRecords(ctx).length, 0);
    assert.deepEqual(ctx.memory.command(["SMEMBERS", `grill:hosted:reviewkey:of:${id}`]), []);
  });
});

describe("POST /api/review", () => {
  it("runs the unpinned judge, counts the check, and does not store the write-up", async () => {
    resetHostedCaches();
    const usable = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
    const fake = await startFakeOpenRouter({
      chat: (body) => {
        const excluded = body?.plugins?.[0]?.excluded_models || [];
        const model = excluded.some((item) => String(item).startsWith("openai")) ? "google/gemini-2.5-pro" : "openai/gpt-5.6-sol";
        return { text: JSON.stringify({ ...usable, model }) };
      },
    });
    try {
      const ctx = world();
      const { key } = await createKey(ctx);
      const canary = "CANARY-REVIEW-WRITEUP-9f3a";
      const res = await postReview(ctx, key, { subject: `Ship the change. ${canary}`, question: "Should this merge?", author: "openai" }, {
        judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL,
        judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL,
      });
      const json = await res.json();
      assert.equal(res.status, 200, JSON.stringify(json));
      assert.equal(typeof json.verdict, "string");
      assert.ok(json.verdict);
      assert.equal(fake.seen.chat.length, 1);
      assert.equal(fake.seen.decisions.length, 0);
      assert.equal(fake.seen.chat[0].body.model, "openrouter/auto");
      assert.ok(fake.seen.chat[0].body.plugins[0].excluded_models.some((item) => String(item).startsWith("openai")));
      assert.equal(json.servedModel, "google/gemini-2.5-pro");
      assert.equal(json.declaredAuthor, "openai");
      const sent = JSON.stringify(fake.seen.chat[0]);
      assert.equal(sent.includes(key), false);
      assert.equal(sent.includes(canary), true);
      const id = accountId(ctx);
      assert.equal(ctx.memory.command(["GET", monthlyCheckKey(id, isoMonth(NOW))]), "1");
      const log = ctx.memory.command(["LINDEX", `grill:hosted:spendlog:${id}`, "0"]);
      assert.equal(String(log).includes(canary), false);
      assert.equal(String(log).includes(key), false);
      const stored = JSON.parse(ctx.memory.command(["GET", reviewRecords(ctx)[0]]));
      assert.match(stored.lastUsedAt, /^2026-12-15T/);
      const pending = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:pending:*"])[1];
      assert.equal(pending.length, 0);
      assert.equal(JSON.stringify(json).includes(key), false);
    } finally {
      await fake.close();
    }
  });

  it("rejects a revoked key, a wrong pepper, a session token, and a key sent to /mcp", async () => {
    resetHostedCaches();
    const ctx = world();
    const { key, html } = await createKey(ctx);
    const id = html.match(/name="value" value="([a-f0-9]{16})"/)[1];
    await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
        body: `action=revoke-key&value=${id}`,
      }),
      ctx,
    );
    const revoked = await postReview(ctx, key, { subject: "Ship it.", author: "none" });
    assert.equal(revoked.status, 401);
    assert.match(await revoked.json().then((body) => body.error), /didn't work/);

    const other = world({ pepper: "a-different-pepper-value" });
    const minted = (await createKey(other)).key;
    other.env.GRILL_ACCOUNT_KEY_PEPPER = `${PEPPER}-other-value`;
    const wrongPepper = await postReview(other, minted, { subject: "Ship it.", author: "none" });
    assert.equal(wrongPepper.status, 401);

    const sessionOnly = await handleReview(
      new Request("https://grillyour.ai/api/review", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, authorization: `Bearer ${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", aud: "https://mcp.example/mcp", exp: Math.floor(Date.now() / 1000) + 3600 })}`, "content-type": "application/json" },
        body: JSON.stringify({ subject: "Ship it." }),
      }),
      ctx,
    );
    assert.equal(sessionOnly.status, 401);

    const lines = [];
    const warn = console.warn;
    console.warn = (...args) => lines.push(args.join(" "));
    let mcp;
    try {
      mcp = await handleMcp(
        new Request("https://grillyour.ai/mcp", {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
        ctx,
      );
    } finally {
      console.warn = warn;
    }
    assert.equal(mcp.status, 401);
    const mcpBody = await mcp.text();
    assert.equal(mcpBody.includes(key), false);
    assert.equal(lines.join("\n").includes(key), false);
    const logged = describeError(new Error(`leaked ${key} in a failure`));
    assert.equal(logged.includes(key), false);
    assert.match(logged, /grill_<redacted>/);
  });

  it("stops before the judge when the service cap is reached, the body is too big, or the key is in the URL", async () => {
    resetHostedCaches();
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const { key } = await createKey(ctx);
      ctx.memory.command(["SET", serviceSpendKey(isoMonth(NOW)), "20000000"]);
      const capped = await postReview(ctx, key, { subject: "Ship it.", author: "openai" }, {
        judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL,
      });
      const cappedBody = await capped.json();
      assert.equal(capped.status, 429);
      assert.match(cappedBody.error, /over its limit/);
      assert.doesNotMatch(cappedBody.error, /\$|\b20\b|\b100\b/);
      assert.equal(fake.seen.chat.length, 0);

      const huge = await handleReview(
        new Request("https://grillyour.ai/api/review", {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: `{"subject":"${"x".repeat(REVIEW_BODY_MAX)}"}`,
        }),
        ctx,
      );
      assert.equal(huge.status, 413);
      assert.equal(fake.seen.chat.length, 0);

      const inUrl = await handleReview(
        new Request(`https://grillyour.ai/api/review?access_token=${key}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ subject: "Ship it." }),
        }),
        ctx,
      );
      assert.equal(inUrl.status, 400);
      assert.equal((await inUrl.json()).error.includes(key), false);
      const encoded = await handleReview(
        new Request("https://grillyour.ai/api/review?access_token=grill%5Fabcdefghij0123456789", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ subject: "Ship it." }),
        }),
        ctx,
      );
      assert.equal(encoded.status, 400);
      assert.equal(fake.seen.chat.length, 0);
    } finally {
      await fake.close();
    }
  });

  it("strips a secret-shaped string before anything is sent", async () => {
    resetHostedCaches();
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const { key } = await createKey(ctx);
      const res = await postReview(ctx, key, { subject: `Ship it with ${SECRET} in the diff.`, author: "none" }, {
        judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL,
        judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL,
      });
      const json = await res.json();
      assert.equal(res.status, 200, JSON.stringify(json));
      const sent = JSON.stringify(fake.seen);
      assert.equal(sent.includes(SECRET), false);
      assert.match(sent, /\[redacted\]/);
      assert.equal(JSON.stringify(json).includes(SECRET), false);
    } finally {
      await fake.close();
    }
  });

  it("does not bring a revoked key back when the revoke lands between the read and the last-used write", async () => {
    resetHostedCaches();
    const ctx = world();
    const { key } = await createKey(ctx);
    const record = reviewRecords(ctx)[0];
    const hash = record.slice("grill:hosted:reviewkey:".length);
    const index = `grill:hosted:reviewkey:of:${accountId(ctx)}`;
    let armed = true;
    const redis = async (args) => {
      const op = String(args[0] || "").toUpperCase();
      if (armed && op === "GET" && String(args[1]) === record) {
        const value = ctx.memory.command(args);
        ctx.memory.command(["DEL", record]);
        ctx.memory.command(["SREM", index, hash]);
        armed = false;
        return value;
      }
      if (op === "EVAL" && args[1] === TOUCH_REVIEW_KEY_SCRIPT) {
        const wrote = ctx.memory.command(args);
        assert.equal(wrote, 0);
        assert.equal(ctx.memory.command(["GET", record]), null);
        return wrote;
      }
      return ctx.memory.command(args);
    };
    const res = await handleReview(
      new Request("https://grillyour.ai/api/review", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ subject: "Ship it.", author: "none" }),
      }),
      { ...ctx, redis },
    );
    assert.equal(res.status, 401);
    assert.equal(ctx.memory.command(["GET", record]), null);
    assert.equal(ctx.memory.command(["SISMEMBER", index, hash]), 0);
    const again = await postReview(ctx, key, { subject: "Ship it.", author: "none" });
    assert.equal(again.status, 401);
    assert.equal(ctx.memory.command(["GET", record]), null);
  });

  it("counts a typical cost when the judge fails, and gives the check slot back", async () => {
    resetHostedCaches();
    const fake = await startFakeOpenRouter({ chat: () => ({ stall: true }) });
    try {
      const ctx = world();
      const { key } = await createKey(ctx);
      const id = accountId(ctx);
      const res = await postReview(ctx, key, { subject: "Ship the change.", author: "none" }, {
        judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL,
        judgeDeadlineMs: 200,
      });
      assert.equal(res.status, 502);
      const spend = Number(ctx.memory.command(["GET", personSpendKey("invitee@example.com", isoMonth(NOW))])) || 0;
      assert.ok(spend > 0, `spend ${spend}`);
      const day = ctx.memory.command(["GET", dailyCheckKey(id, isoDay(NOW))]);
      assert.ok(day == null || Number(day) === 0, `day ${day}`);
      assert.equal(ctx.memory.command(["SCARD", `grill:hosted:running:${id}`]) || 0, 0);
    } finally {
      await fake.close();
    }
  });

  it("turns away a bad key before reading the body, and stops a burst from one address", async () => {
    resetHostedCaches();
    const ctx = world();
    const headers = {
      authorization: "Bearer nope",
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.9",
    };
    const once = await handleReview(
      new Request("https://grillyour.ai/api/review", { method: "POST", headers, body: "not-json" }),
      ctx,
    );
    assert.equal(once.status, 401);
    for (let i = 0; i < 59; i += 1) {
      const res = await handleReview(
        new Request("https://grillyour.ai/api/review", { method: "POST", headers, body: "not-json" }),
        ctx,
      );
      assert.equal(res.status, 401);
    }
    const blocked = await handleReview(
      new Request("https://grillyour.ai/api/review", { method: "POST", headers, body: "not-json" }),
      ctx,
    );
    assert.equal(blocked.status, 429);
    const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:reviewfail:*"])[1];
    assert.ok(keys.length > 0);
    assert.equal(keys.join(" ").includes("203.0.113.9"), false);
  });

  it("reads the Vercel address first, and does not rate-limit a request with no address", async () => {
    resetHostedCaches();
    const ctx = world();
    const both = {
      authorization: "Bearer nope",
      "content-type": "application/json",
      "x-vercel-forwarded-for": "203.0.113.1",
      "x-forwarded-for": "198.51.100.8",
      "x-real-ip": "192.0.2.4",
    };
    for (let i = 0; i < 60; i += 1) {
      const res = await handleReview(
        new Request("https://grillyour.ai/api/review", { method: "POST", headers: both, body: "not-json" }),
        ctx,
      );
      assert.equal(res.status, 401);
    }
    const locked = await handleReview(
      new Request("https://grillyour.ai/api/review", { method: "POST", headers: both, body: "not-json" }),
      ctx,
    );
    assert.equal(locked.status, 429);
    const otherProxy = await handleReview(
      new Request("https://grillyour.ai/api/review", {
        method: "POST",
        headers: { authorization: "Bearer nope", "content-type": "application/json", "x-forwarded-for": "198.51.100.8" },
        body: "not-json",
      }),
      ctx,
    );
    assert.equal(otherProxy.status, 401);
    for (let i = 0; i < 70; i += 1) {
      const res = await handleReview(
        new Request("https://grillyour.ai/api/review", {
          method: "POST",
          headers: { authorization: "Bearer nope", "content-type": "application/json" },
          body: "not-json",
        }),
        ctx,
      );
      assert.equal(res.status, 401);
    }
  });

  it("releases the running slot when the check reservation throws", async () => {
    resetHostedCaches();
    const ctx = world();
    const { key } = await createKey(ctx);
    const id = accountId(ctx);
    const redis = async (args) => {
      if (args[1] === RESERVE_CHECKS_SCRIPT) throw new Error("checks failed");
      return ctx.memory.command(args);
    };
    const res = await handleReview(
      new Request("https://grillyour.ai/api/review", {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ subject: "Ship it.", author: "none" }),
      }),
      { ...ctx, redis },
    );
    assert.equal(res.status, 503);
    assert.equal(ctx.memory.command(["SCARD", `grill:hosted:running:${id}`]) || 0, 0);
  });

  it("gives the check back to the day it was reserved on, even after midnight", async () => {
    resetHostedCaches();
    const fake = await startFakeOpenRouter({ chat: () => ({ stall: true }) });
    try {
      const ctx = world();
      const { key } = await createKey(ctx);
      const id = accountId(ctx);
      const reservedDay = dailyCheckKey(id, isoDay(NOW));
      const nextDay = dailyCheckKey(id, "2026-12-16");
      let releasedDay = "";
      const redis = async (args) => {
        if (args[1] === RESERVE_CHECKS_SCRIPT) ctx.now = Date.parse("2026-12-16T01:00:00Z");
        if (args[1] === RELEASE_CHECKS_SCRIPT) releasedDay = String(args[3]);
        return ctx.memory.command(args);
      };
      const res = await handleReview(
        new Request("https://grillyour.ai/api/review", {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({ subject: "Ship the change.", author: "none" }),
        }),
        { ...ctx, redis, judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDeadlineMs: 200 },
      );
      assert.equal(res.status, 502);
      assert.equal(releasedDay, reservedDay);
      assert.notEqual(releasedDay, nextDay);
      const left = ctx.memory.command(["GET", reservedDay]);
      assert.ok(left == null || Number(left) === 0, `reserved day ${left}`);
      assert.equal(ctx.memory.command(["GET", nextDay]), null);
    } finally {
      await fake.close();
    }
  });

  it("does not release the check slot a second time when the first release throws", async () => {
    resetHostedCaches();
    const fake = await startFakeOpenRouter({ chat: () => ({ stall: true }) });
    try {
      const ctx = world();
      const { key } = await createKey(ctx);
      const id = accountId(ctx);
      let releases = 0;
      const redis = async (args) => {
        if (args[1] === RELEASE_CHECKS_SCRIPT) {
          releases += 1;
          const result = ctx.memory.command(args);
          if (releases === 1) throw new Error("release failed");
          return result;
        }
        return ctx.memory.command(args);
      };
      const res = await handleReview(
        new Request("https://grillyour.ai/api/review", {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({ subject: "Ship the change.", author: "none" }),
        }),
        { ...ctx, redis, judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDeadlineMs: 200 },
      );
      assert.equal(res.status, 503);
      assert.equal(releases, 1);
      const day = ctx.memory.command(["GET", dailyCheckKey(id, isoDay(NOW))]);
      assert.ok(day == null || Number(day) === 0, `day ${day}`);
    } finally {
      await fake.close();
    }
  });
});

describe("the one-time CI key cookie", () => {
  it("shows the key only for the account that created it, and clears the cookie on every account response", async () => {
    resetHostedCaches();
    const ctx = world();
    const made = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" },
        body: "action=create-key",
      }),
      ctx,
    );
    const pair = cookiePair(made, "__Host-grill_newkey");
    assert.ok(pair);
    assert.equal(made.headers.getSetCookie().some((line) => line.startsWith("__Host-grill_newkey=") && /Max-Age=0/.test(line)), false);
    const other = Buffer.from(JSON.stringify({ id: "someone-else", key: `grill_${"b".repeat(43)}` }), "utf8").toString("base64url");
    const foreign = await accountPage(ctx, `__session=${session()}; __Host-grill_newkey=${other}`);
    assert.equal(foreign.html.includes(`grill_${"b".repeat(43)}`), false);
    assert.ok(foreign.res.headers.getSetCookie().some((line) => /__Host-grill_newkey=;/.test(line) && /Max-Age=0/.test(line)));
    const confirm = await handleAccount(
      new Request("https://grillyour.ai/account?confirm=delete", { headers: { cookie: `__session=${session()}; ${pair}` } }),
      ctx,
    );
    assert.ok(confirm.headers.getSetCookie().some((line) => /__Host-grill_newkey=;/.test(line) && /Max-Age=0/.test(line)));
    const deleted = await handleAccount(new Request("https://grillyour.ai/account?deleted=1", { headers: { cookie: pair } }), ctx);
    assert.ok(deleted.headers.getSetCookie().some((line) => /Max-Age=0/.test(line)));
    const signedOut = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: pair } }), ctx);
    assert.equal(signedOut.status, 302);
    assert.ok(signedOut.headers.getSetCookie().some((line) => /__Host-grill_newkey=;/.test(line) && /Max-Age=0/.test(line)));
  });
});
