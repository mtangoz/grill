// A chat app calls /mcp from its own servers, so grill_ref never rides on tools/call.
// These tests pin the short-lived bridge: a signed-in browser request that still has the
// cookie stores only a valid label, and a later server-to-server call picks it up once.
import { createSign, randomBytes } from "node:crypto";
import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleDecisions, handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { handleHome } from "../api/_home.mjs";
import { handleStart, refCookieValue } from "../api/_start.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import { createMemoryRedis } from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const RESOURCE = "https://mcp.example/mcp";
const PENDING_TTL = 7 * 24 * 60 * 60;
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

function sessionJwt() {
  return signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
}

function mcpToken() {
  return signJwt({
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
}

function world() {
  const memory = createMemoryRedis();
  const writes = [];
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
    if (u.startsWith("https://api.clerk.com/v1/clients/handshake_payload")) {
      return Response.json({ directives: [`__session=${sessionJwt()}; Path=/; Secure; SameSite=Lax`] });
    }
    if (u === "https://openrouter.ai/api/v1/keys" && init.method === "POST") {
      return Response.json({ key: "sk-or-v1-hosted-user-key-never-shown-0001", data: { hash: "hash_hosted_1", limit: 1, limit_reset: null } });
    }
    if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
      return Response.json({ data: { hash: "hash_hosted_1", limit: 1, usage: 0, usage_monthly: 0, disabled: false } });
    }
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  return {
    env,
    fetch: fetchImpl,
    memory,
    writes,
    redis: async (args) => {
      writes.push(args.map((part) => String(part)));
      return memory.command(args);
    },
  };
}

function pendingKeys(ctx) {
  return ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:refpending:*"])[1];
}

function pendingValue(ctx) {
  const keys = pendingKeys(ctx);
  return keys.length === 1 ? ctx.memory.command(["GET", keys[0]]) : keys.length === 0 ? null : keys;
}

function accountRow(ctx) {
  const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1];
  return keys.length === 1 ? JSON.parse(ctx.memory.command(["GET", keys[0]])) : null;
}

function signedRef(ctx, label = "askgrill") {
  return `grill_ref=${refCookieValue(label, Math.floor(Date.now() / 1000) - 60, ctx.env)}`;
}

async function finishHandshake(ctx, extraCookie) {
  const start = await handleDecisions(
    new Request("https://grillyour.ai/decisions", { headers: { cookie: `__client_uat=1760000000; ${extraCookie}` } }),
    ctx,
  );
  assert.equal(start.status, 307);
  const back = new URL(new URL(start.headers.get("location")).searchParams.get("redirect_url"));
  const state = back.searchParams.get("__grill_hs");
  const hs = start.headers.getSetCookie().find((c) => c.startsWith("__Host-grill_hs="))?.split(";")[0];
  back.searchParams.set("__clerk_handshake_nonce", "nonce-pending-ref");
  const done = await handleDecisions(
    new Request(back, { headers: { cookie: `${hs}; ${extraCookie}` } }),
    ctx,
  );
  assert.equal(done.status, 303);
  return done;
}

async function mcpCall(ctx, fake, name, args) {
  const deps = fake
    ? { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL }
    : {};
  const res = await handleMcp(
    new Request(RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${mcpToken()}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    { ...ctx, ...deps },
  );
  return res.json();
}

describe("pending grill_ref across browser sign-in and server-to-server tools/call", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  it("stores a valid label from the sign-in callback and attributes the later cookieless grill", async () => {
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await finishHandshake(ctx, signedRef(ctx));
      assert.equal(accountRow(ctx), null, "the callback itself does not create the account");
      assert.equal(pendingValue(ctx), "askgrill");
      const stored = pendingKeys(ctx)[0];
      assert.equal(stored.includes("user_invitee"), false, "the key is a hash, not the raw sign-in id");
      assert.equal(ctx.writes.some((args) => args.join(" ").includes("user_invitee") && args[1]?.startsWith("grill:hosted:refpending:")), false);

      const unknown = await mcpCall(ctx, fake, "no_such_tool", {});
      assert.match(unknown.result?.content?.[0]?.text || "", /no tool called/);
      const created = accountRow(ctx);
      assert.equal(created.ref, "askgrill");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(pendingValue(ctx), null, "the pending label is consumed");

      const grilled = await mcpCall(ctx, fake, "grill", {
        subject: "Decision: hire a contractor\nI'm 60% sure.",
        keep_records: false,
        quality_check: false,
      });
      assert.equal(grilled.result?.isError, false, grilled.result?.content?.[0]?.text || "");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
    } finally {
      await fake.close();
    }
  });

  it("picks up a pending label on the first grill when the account was created with no ref", async () => {
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await mcpCall(ctx, fake, "no_such_tool", {});
      assert.equal(accountRow(ctx).ref, undefined);
      await finishHandshake(ctx, signedRef(ctx));
      assert.equal(pendingValue(ctx), "askgrill");
      const grilled = await mcpCall(ctx, fake, "grill", {
        subject: "Decision: hire a contractor\nI'm 60% sure.",
        keep_records: false,
        quality_check: false,
      });
      assert.equal(grilled.result?.isError, false, grilled.result?.content?.[0]?.text || "");
      assert.equal(ctx.memory.command(["GET", "grill:hosted:ref:" + accountRow(ctx).id]) || accountRow(ctx).ref, "askgrill");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1");
      assert.equal(pendingValue(ctx), null);
    } finally {
      await fake.close();
    }
  });

  it("stashes the label /start just set when a signed-in visit had no grill_ref yet", async () => {
    const ctx = world();
    const done = await finishHandshake(ctx, "");
    const pageCookie = done.headers.getSetCookie().find((c) => c.startsWith("__Host-grill_page="))?.split(";")[0];
    assert.ok(pageCookie);
    const start = await handleStart(
      new Request("https://grillyour.ai/start/?ref=askgrill", {
        headers: { cookie: pageCookie, "user-agent": "Mozilla/5.0" },
      }),
      ctx,
    );
    assert.equal(start.status, 200);
    assert.match(start.headers.get("set-cookie") || "", /grill_ref=askgrill/);
    assert.equal(pendingValue(ctx), "askgrill");
    await mcpCall(ctx, null, "no_such_tool", {});
    assert.equal(accountRow(ctx).ref, "askgrill");
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
  });

  it("stores a valid label from a signed-in homepage visit that still holds grill_ref", async () => {
    const ctx = world();
    const done = await finishHandshake(ctx, "");
    const pageCookie = done.headers.getSetCookie().find((c) => c.startsWith("__Host-grill_page="))?.split(";")[0];
    const home = await handleHome(
      new Request("https://grillyour.ai/?ref=askgrill", {
        headers: { cookie: `${pageCookie}; ${signedRef(ctx)}`, "user-agent": "Mozilla/5.0" },
      }),
      { ...ctx, homePage: () => Buffer.from("<html></html>") },
    );
    assert.equal(home.status, 200);
    assert.equal(pendingValue(ctx), "askgrill");
    await mcpCall(ctx, null, "no_such_tool", {});
    assert.equal(accountRow(ctx).ref, "askgrill");
  });

  it("attributes a pending label when the first cookieless call is grill", async () => {
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await finishHandshake(ctx, signedRef(ctx));
      const grilled = await mcpCall(ctx, fake, "grill", {
        subject: "Decision: hire a contractor\nI'm 60% sure.",
        keep_records: false,
        quality_check: false,
      });
      assert.equal(grilled.result?.isError, false, grilled.result?.content?.[0]?.text || "");
      assert.equal(accountRow(ctx).ref, "askgrill");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1");
      assert.equal(pendingValue(ctx), null);
    } finally {
      await fake.close();
    }
  });

  it("keeps the pending label when the first account save fails", async () => {
    const ctx = world();
    await finishHandshake(ctx, signedRef(ctx));
    assert.equal(pendingValue(ctx), "askgrill");
    const plain = ctx.redis;
    let failed = false;
    ctx.redis = async (args) => {
      if (!failed && args[0] === "SET" && String(args[1]).startsWith("grill:hosted:acct:")) {
        failed = true;
        throw new Error("store down");
      }
      return plain(args);
    };
    await mcpCall(ctx, null, "no_such_tool", {}).catch(() => {});
    ctx.redis = plain;
    assert.equal(failed, true);
    assert.equal(accountRow(ctx), null);
    assert.equal(pendingValue(ctx), "askgrill", "the label stays for the retry");
    await mcpCall(ctx, null, "no_such_tool", {});
    assert.equal(accountRow(ctx).ref, "askgrill");
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
  });

  it("stores a valid label from a signed-in /start visit that still holds grill_ref", async () => {
    const ctx = world();
    const done = await finishHandshake(ctx, "");
    const pageCookie = done.headers.getSetCookie().find((c) => c.startsWith("__Host-grill_page="))?.split(";")[0];
    assert.ok(pageCookie);
    assert.equal(accountRow(ctx), null);
    const start = await handleStart(
      new Request("https://grillyour.ai/start/", {
        headers: { cookie: `${pageCookie}; ${signedRef(ctx)}`, "user-agent": "Mozilla/5.0" },
      }),
      ctx,
    );
    assert.equal(start.status, 200);
    assert.equal(pendingValue(ctx), "askgrill");
    await mcpCall(ctx, null, "no_such_tool", {});
    assert.equal(accountRow(ctx).ref, "askgrill");
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
  });

  it("ignores an invalid or unrecognized grill_ref and stores nothing", async () => {
    const ctx = world();
    for (const bad of ["grill_ref=not a ref", "grill_ref=friend@example.com", "grill_ref=", "grill_ref=THIS LABEL IS TOO LONG FOR THE ALLOWLIST RULE!!!!"]) {
      resetHostedCaches();
      await finishHandshake(ctx, bad);
      assert.equal(pendingKeys(ctx).length, 0, bad);
    }
    await mcpCall(ctx, null, "no_such_tool", {});
    assert.equal(accountRow(ctx).ref, undefined);
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null);
  });

  it("keeps the pending key on a bounded TTL and does not count twice", async () => {
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await finishHandshake(ctx, signedRef(ctx));
      const key = pendingKeys(ctx)[0];
      const ttl = ctx.memory.command(["TTL", key]);
      assert.ok(ttl > 0 && ttl <= PENDING_TTL, `ttl ${ttl}`);
      const set = ctx.writes.find((args) => args[0] === "SET" && args[1] === key);
      assert.ok(set, "pending ref is written with SET");
      assert.equal(set.includes("EX"), true);
      assert.equal(set[set.indexOf("EX") + 1], String(PENDING_TTL));
      assert.equal(set.includes("NX"), true);

      await mcpCall(ctx, fake, "no_such_tool", {});
      await mcpCall(ctx, fake, "grill", {
        subject: "Decision: hire a contractor\nI'm 60% sure.",
        keep_records: false,
        quality_check: false,
      });
      await mcpCall(ctx, fake, "grill", {
        subject: "Decision: hire a second contractor\nI'm 60% sure.",
        keep_records: false,
        quality_check: false,
      });
      await finishHandshake(ctx, signedRef(ctx, "home"));
      assert.equal(pendingValue(ctx), "home", "a later signed-in visit may hold a new pending label");
      await mcpCall(ctx, fake, "no_such_tool", {});
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:home"]), null);
      assert.equal(pendingValue(ctx), null);
    } finally {
      await fake.close();
    }
  });

  it("does not keep a pending label after the TTL", async () => {
    const ctx = world();
    await finishHandshake(ctx, signedRef(ctx));
    const key = pendingKeys(ctx)[0];
    assert.ok(key);
    ctx.memory.command(["EXPIRE", key, "0"]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(ctx.memory.command(["GET", key]), null);
    await mcpCall(ctx, null, "no_such_tool", {});
    assert.equal(accountRow(ctx).ref, undefined);
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null);
  });
});
