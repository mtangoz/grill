// Hosted Grill, behind GRILL_HOSTED. No network: Clerk, Redis and OpenRouter are faked.
import { createHash, createSign, randomBytes } from "node:crypto";
import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeKeys, activeMember, AUTH_METADATA_CACHE_MS, changesForAccount, describeError, handleAccount, handleAuthorizationServer, handleCalendar, handleDecisions, handleJudge, handleMcp, handleProtectedResource, resetHostedCaches } from "../api/_hosted.mjs";
import { esc } from "../api/_pro.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import {
  CLAUDE_CODE_CLIENT_ID,
  CLAUDE_WEB_REDIRECT,
  CONSENT_TEXT,
  DATA_FLOW_URL,
  EMAIL_CLAIMED_TEXT,
  RECORDS_NOTE,
  RECORDS_QUESTION,
  inviteOnlyText,
  OUT_OF_CREDIT,
  SERVICE_CAP_TEXT,
  USER_CAP_TEXT,
  allowlistAllows,
  authorForJudge,
  capBlock,
  dailyCheckKey,
  proAccountKey,
  proEmailIndexKey,
  isoDay,
  isoMonth,
  monthlyCheckKey,
  judgeFailureText,
  monthlyCapUsd,
  serviceFailureText,
  userMonthlyCapUsd,
  chainIds,
  createMemoryRedis,
  decisionHabits,
  decryptString,
  encryptString,
  keyFromEnv,
  linkChains,
  savedConfirmation,
  ONCE_DISCLOSURE,
  ONCE_DISCLOSURE_UNVERIFIED,
  INDEPENDENCE_NOT_VERIFIED,
  JUDGE_PAGE_UNVERIFIED_LINE,
  HOSTED_INSTRUCTIONS,
  HOSTED_JUDGE_ATTEMPT_MS,
  HOSTED_JUDGE_DEADLINE_MS,
  NO_JOB_TEXT,
  parseJobCredential,
  judgeCompanyName,
  companyLabel,
  hostedTools,
  independenceLine,
  onceDisclosureFor,
  provenanceLine,
  sourceAppFromClient,
  wwwAuthenticate,
  MCP_CONNECT_KEY,
  MCP_SIGNED_IN_KEY,
  mcpDayKey,
  HOSTED_LOOK_BACK_DESCRIPTION,
  HOSTED_LOOK_BACK_RECORDS,
  CHATGPT_MCP_CLIENT_NAME,
  PICK_UNSURE_TEXT,
  YOUR_GRILLS_FOOTER,
  yourGrillsFooter,
} from "./hostedCore.mjs";
import { RUN_PRIVACY_LINE, countWords } from "./judgeCore.mjs";
import {
  AUTHOR_VENDORS,
  INDEPENDENCE_RELAY,
  ONCE_DISCLOSURE as LOCAL_DISCLOSURE,
  ONCE_DISCLOSURE_UNVERIFIED as LOCAL_DISCLOSURE_UNVERIFIED,
} from "../server/index.mjs";
import { testSigningKey } from "./testSigningKey.mjs";
import { lookBack, parseRecords, recordBlock, sourceAppLabel } from "./reflection.mjs";
import { readFeedbackRecords } from "./feedbackCore.mjs";
import { FIRST_CHOICE_LIVE_KEY, OUTSIDE_KEYS, OUTSIDE_LIVE_KEY, OUTSIDE_SEEN_KEY, SEEN_STALE_DAYS, hashFields } from "./outsideLoopCore.mjs";
import { outsideLoopLines } from "./outside-loop.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ANTHROPIC = readFileSync(join(ROOT, "scripts/fixtures/anthropic-served-response.json"), "utf8");
const USER_KEY = "sk-or-v1-hosted-user-key-never-shown-0001";
const MGMT_KEY = "sk-or-v1-management-do-not-leak-9999";
const CANARY = "CANARY-HOSTED-WRITEUP-9f3a";
const RESOURCE = "https://mcp.example/mcp";

let privateKey;
let jwk;
before(async () => {
  ({ privateKey, jwk } = await testSigningKey());
});

function signJwt(payload, { tamper = false } = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  let sig = createSign("RSA-SHA256").update(data).sign(privateKey).toString("base64url");
  if (tamper) sig = `${sig.slice(0, -4)}${sig.endsWith("aaaa") ? "bbbb" : "aaaa"}`;
  return `${data}.${sig}`;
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

function baseEnv() {
  return {
    GRILL_HOSTED: "on",
    CLERK_ISSUER: "https://clerk.example.test",
    CLERK_JWKS_URL: "https://clerk.example.test/jwks.json",
    CLERK_SECRET_KEY: "sk_test_clerk",
    OPENROUTER_MANAGEMENT_KEY: MGMT_KEY,
    GRILL_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GRILL_RECORD_KEY: randomBytes(32).toString("base64"),
    GRILL_HOSTED_ALLOWLIST: "invitee@example.com",
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
  };
}

function world({ email = "invitee@example.com", sub = "user_invitee" } = {}) {
  const memory = createMemoryRedis();
  const writes = [];
  const management = { creates: [], removed: [], deleted: false, usage: 0 };
  const env = baseEnv();
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      if (init.method === "DELETE") {
        management.deleted = true;
        management.removedUsers = (management.removedUsers || 0) + 1;
        management.deletedUser = decodeURIComponent(u.split("/").pop());
        return new Response("{}", { status: 200 });
      }
      if (management.deleted) return new Response("{}", { status: 404 });
      const id = decodeURIComponent(u.split("/").pop());
      const address = id === "user_other" ? "other@example.com" : id === "user_second" ? email : email;
      return Response.json({
        id,
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: address, verification: { status: "verified" } }],
      });
    }
    if (u === "https://openrouter.ai/api/v1/keys" && init.method === "POST") {
      management.creates.push(JSON.parse(init.body));
      return Response.json({ key: USER_KEY, data: { hash: "hash_hosted_1", limit: 1, limit_reset: null } });
    }
    if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
      if (init.method === "DELETE") {
        management.removed.push(u);
        return new Response("{}", { status: 200 });
      }
      return Response.json({
        data: { hash: "hash_hosted_1", limit: 1, usage: management.usage, usage_monthly: management.usage, disabled: false },
      });
    }
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  const redis = async (args) => {
    writes.push(args.map((part) => String(part)));
    return memory.command(args);
  };
  return { env, fetch: fetchImpl, redis, writes, management, memory, sub };
}

/** The provider ID's link to a Grill person ID, as the server stores it. */
function identKeyFor(env, sub) {
  const ns = createHash("sha256").update(env.CLERK_ISSUER.replace(/\/$/, "")).digest("hex").slice(0, 16);
  return `grill:hosted:ident:${ns}:${sub}`;
}

/** The Grill person ID a signed-in provider ID resolved to. */
function personOf(ctx, sub = "user_invitee") {
  return ctx.memory.command(["GET", identKeyFor(ctx.env, sub)]);
}

function textOf(json) {
  return json?.result?.content?.[0]?.text || "";
}

function judgeDeps(fake, extra = {}) {
  return { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, ...extra };
}

async function postMcp(ctx, body, { token, url = RESOURCE, accept, deps = {}, userAgent } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (accept) headers.accept = accept;
  if (userAgent) headers["user-agent"] = userAgent;
  const res = await handleMcp(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }), { ...ctx, ...deps });
  const type = res.headers.get("content-type") || "";
  if (type.includes("application/json")) return { res, json: await res.json(), raw: "" };
  const raw = await res.text();
  return { res, json: null, raw };
}

describe("hosted Grill", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  it("counts distinct active people per day, week and month without storing who they are", async () => {
    const ctx = world();
    const now = Date.parse("2026-10-11T12:00:00Z");
    const call = (id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "no_such_tool", arguments: {} } });
    const token = signJwt(claims());
    await postMcp(ctx, call(1), { token, deps: { now } });
    await postMcp(ctx, call(2), { token, deps: { now } });
    const keys = activeKeys(now);
    assert.deepEqual(keys, {
      day: "grill:hosted:active:day:2026-10-11",
      week: "grill:hosted:active:week:2026-W41",
      month: "grill:hosted:active:month:2026-10",
    });
    for (const key of Object.values(keys)) assert.equal(ctx.memory.command(["PFCOUNT", key]), 1);
    const member = activeMember("invitee@example.com", ctx.env);
    assert.match(member, /^[0-9a-f]{32}$/);
    const pfadds = ctx.writes.filter((args) => args[0] === "PFADD");
    assert.ok(pfadds.length >= 3);
    for (const args of pfadds) {
      assert.equal(args[2], member);
      assert.ok(!args.join(" ").includes("invitee@example.com"));
      assert.ok(!args.join(" ").includes("user_invitee"));
    }
    assert.notEqual(member, activeMember("invitee@example.com", { GRILL_METRICS_SALT: "another-salt" }));
    assert.equal(activeMember("invitee@example.com", {}), "");
  });

  it("still answers a tool call when the active count can't be written", async () => {
    const ctx = world();
    const redis = ctx.redis;
    ctx.redis = async (args) => {
      if (args[0] === "PFADD") throw new Error("boom");
      return redis(args);
    };
    const out = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims()) });
    assert.match(textOf(out.json), /no tool called/);
  });

  it("files a new account under a Grill ID, not the sign-in provider's ID", async () => {
    const ctx = world();
    await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims()) });
    const id = personOf(ctx);
    assert.match(id, /^g_[0-9a-f-]{36}$/);
    assert.ok(ctx.memory.command(["GET", `grill:hosted:acct:${id}`]));
    assert.equal(ctx.memory.command(["GET", "grill:hosted:acct:user_invitee"]), null);
  });

  it("keeps an account made before Grill IDs under its old ID, so nothing moves", async () => {
    const ctx = world();
    const legacy = { id: "user_invitee", email: "invitee@example.com", records: "keep", spend: [], createdAt: "2026-10-01T00:00:00Z" };
    ctx.memory.command(["SET", "grill:hosted:acct:user_invitee", JSON.stringify(legacy)]);
    await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims()) });
    assert.equal(personOf(ctx), "user_invitee");
    assert.equal(JSON.parse(ctx.memory.command(["GET", "grill:hosted:acct:user_invitee"])).records, "keep");
  });

  it("after a switch to a new sign-in provider, the same verified email finds the same records", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const deps = judgeDeps(fake);
      const keep = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: keep this one.", keep_records: true, quality_check: false } } };
      await postMcp(ctx, keep, { token: signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT })), deps });
      const decided = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_decided", arguments: { decided: "do it" } } };
      await postMcp(ctx, decided, { token: signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT })), deps });
      const before = personOf(ctx);
      const records = ctx.memory.command(["ZRANGE", `grill:hosted:records:${before}`, "0", "-1"]);
      assert.equal(records.length, 1);
      // A new provider: another issuer, another user ID, the same verified email.
      resetHostedCaches();
      ctx.env.CLERK_ISSUER = "https://clerk.other.test";
      const moved = signJwt(claims({ iss: "https://clerk.other.test", sub: "user_elsewhere", redirect_uri: CLAUDE_WEB_REDIRECT }));
      await postMcp(ctx, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: moved, deps });
      assert.equal(personOf(ctx, "user_elsewhere"), before);
      assert.deepEqual(ctx.memory.command(["ZRANGE", `grill:hosted:records:${before}`, "0", "-1"]), records);
      assert.equal(ctx.management.creates.length, 1);
      const session = signJwt({ iss: "https://clerk.other.test", sub: "user_elsewhere", exp: Math.floor(Date.now() / 1000) + 3600 });
      await handleAccount(
        new Request("https://grillyour.ai/account", {
          method: "POST",
          headers: { cookie: `__session=${session}`, "content-type": "application/x-www-form-urlencoded" },
          body: "action=delete-account&confirm=delete",
        }),
        ctx,
      );
      assert.equal(personOf(ctx, "user_elsewhere"), null);
      ctx.env.CLERK_ISSUER = "https://clerk.example.test";
      assert.equal(personOf(ctx, "user_invitee"), null, "the earlier provider's link goes too");
    } finally {
      await fake.close();
    }
  });

  it("with records off, a stated choice gets a plain answer, not an error", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const deps = judgeDeps(fake);
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const skip = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: skip the record.", keep_records: false, quality_check: false } } };
      await postMcp(ctx, skip, { token, deps });
      const decided = { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_decided", arguments: { decided: "do it" } } };
      const { json } = await postMcp(ctx, decided, { token, deps });
      const result = json.result;
      assert.notEqual(result.isError, true);
      assert.equal(
        result.content[0].text,
        "Decision records are off for this account, so Grill did not keep that choice. To keep choices for a look-back, turn records on at https://grillyour.ai/account.",
      );
      assert.equal(ctx.memory.command(["ZRANGE", `grill:hosted:records:${personOf(ctx)}`, "0", "-1"]).length, 0);
    } finally {
      await fake.close();
    }
  });

  it("an account made before Grill IDs is found again after the switch, through its starter-credit claim", async () => {
    const ctx = world();
    const emailHash = createHash("sha256").update("invitee@example.com").digest("hex");
    const legacy = { id: "user_devinstance", email: "invitee@example.com", records: "keep", spend: [], createdAt: "2026-10-01T00:00:00Z" };
    ctx.memory.command(["SET", "grill:hosted:acct:user_devinstance", JSON.stringify(legacy)]);
    ctx.memory.command(["SET", `grill:hosted:email:${emailHash}`, "user_devinstance"]);
    await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims({ sub: "user_production" })) });
    assert.equal(personOf(ctx, "user_production"), "user_devinstance");
    assert.equal(ctx.memory.command(["GET", `grill:hosted:person:${emailHash}`]), "user_devinstance");
    assert.equal(JSON.parse(ctx.memory.command(["GET", "grill:hosted:acct:user_devinstance"])).records, "keep");
    assert.equal(ctx.memory.command(["GET", `grill:hosted:email:${emailHash}`]), "user_devinstance");
  });

  it("a starter-credit claim held by an agent for its owner doesn't link the owner into the agent's account", async () => {
    const ctx = world();
    const emailHash = createHash("sha256").update("invitee@example.com").digest("hex");
    const agent = { id: "user_agent", email: "agent@inbox.example", human: "invitee@example.com", spend: [], createdAt: "2026-10-01T00:00:00Z" };
    ctx.memory.command(["SET", "grill:hosted:acct:user_agent", JSON.stringify(agent)]);
    ctx.memory.command(["SET", `grill:hosted:email:${emailHash}`, "user_agent"]);
    await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims()) });
    assert.notEqual(personOf(ctx), "user_agent");
  });

  it("tells a person whose email is already set up on another sign-in, in one plain sentence, and runs no judge", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const emailHash = createHash("sha256").update("invitee@example.com").digest("hex");
      const agent = { id: "user_agent", email: "agent@inbox.example", human: "invitee@example.com", spend: [], createdAt: "2026-10-01T00:00:00Z" };
      ctx.memory.command(["SET", "grill:hosted:acct:user_agent", JSON.stringify(agent)]);
      ctx.memory.command(["SET", `grill:hosted:email:${emailHash}`, "user_agent"]);
      const { json } = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: a second sign-in.", keep_records: false, quality_check: false } } },
        { token: signJwt(claims()), deps: { ...judgeDeps(fake), waitMs: 20_000 } },
      );
      assert.equal(textOf(json), EMAIL_CLAIMED_TEXT);
      assert.equal(
        textOf(json),
        "This email is already set up with Grill on another sign-in. Sign in with that one instead, or write to support@grillyour.ai if you've lost it.",
      );
      assert.equal(json.result.isError, true);
      assert.equal(fake.seen.chat.length, 0);
      assert.equal(ctx.management.creates.length, 0, "no second key is made");
    } finally {
      await fake.close();
    }
  });

  it("an unverified email never links to someone else's records", async () => {
    const ctx = world();
    await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims()) });
    const fetchVerified = ctx.fetch;
    ctx.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/v1/users/user_unverified")) {
        return Response.json({
          id: "user_unverified",
          primary_email_address_id: "idn_1",
          email_addresses: [{ id: "idn_1", email_address: "invitee@example.com", verification: { status: "unverified" } }],
        });
      }
      return fetchVerified(url, init);
    };
    const out = await postMcp(ctx, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "no_such_tool", arguments: {} } }, { token: signJwt(claims({ sub: "user_unverified" })) });
    assert.match(textOf(out.json), /verified email/);
    assert.equal(personOf(ctx, "user_unverified"), null);
  });

  it("a changed email moves the link, so the old address can't reach this account", async () => {
    const ctx = world();
    const call = (id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "no_such_tool", arguments: {} } });
    await postMcp(ctx, call(1), { token: signJwt(claims()) });
    const me = personOf(ctx);
    const hash = (email) => createHash("sha256").update(email).digest("hex");
    assert.equal(ctx.memory.command(["GET", `grill:hosted:person:${hash("invitee@example.com")}`]), me);
    resetHostedCaches();
    ctx.env.GRILL_HOSTED_ALLOWLIST = "invitee@example.com,renamed@example.com";
    const fetchOld = ctx.fetch;
    ctx.fetch = async (url, init = {}) => {
      if (String(url).endsWith("/v1/users/user_invitee") && !init.method) {
        return Response.json({
          id: "user_invitee",
          primary_email_address_id: "idn_1",
          email_addresses: [{ id: "idn_1", email_address: "renamed@example.com", verification: { status: "verified" } }],
        });
      }
      return fetchOld(url, init);
    };
    await postMcp(ctx, call(2), { token: signJwt(claims()) });
    assert.equal(personOf(ctx), me);
    assert.equal(ctx.memory.command(["GET", `grill:hosted:person:${hash("invitee@example.com")}`]), null);
    assert.equal(ctx.memory.command(["GET", `grill:hosted:person:${hash("renamed@example.com")}`]), me);
  });

  it("stays dark until GRILL_HOSTED=on", async () => {
    const env = { ...baseEnv(), GRILL_HOSTED: "" };
    const deps = { env, fetch: async () => { throw new Error("should not fetch"); }, redis: async () => { throw new Error("should not store"); } };
    for (const call of [
      handleMcp(new Request(RESOURCE, { method: "POST", body: "{}" }), deps),
      handleProtectedResource(new Request("https://mcp.example/.well-known/oauth-protected-resource"), deps),
      handleAuthorizationServer(new Request("https://mcp.example/.well-known/oauth-authorization-server"), deps),
      handleAuthorizationServer(new Request("https://mcp.example/.well-known/openid-configuration/mcp"), deps),
      handleDecisions(new Request("https://grillyour.ai/decisions"), deps),
      handleAccount(new Request("https://grillyour.ai/account"), deps),
    ]) {
      const res = await call;
      assert.equal(res.status, 404);
    }
  });

  it("answers 401 with the protected-resource header, and publishes the metadata", async () => {
    const ctx = world();
    const res = await handleMcp(new Request(RESOURCE, { method: "POST", body: "{}" }), ctx);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("www-authenticate"), wwwAuthenticate("https://mcp.example"));
    const meta = await handleProtectedResource(new Request("https://mcp.example/.well-known/oauth-protected-resource/mcp"), ctx);
    assert.equal(meta.status, 200);
    const body = await meta.json();
    assert.equal(body.resource, RESOURCE);
    assert.deepEqual(body.authorization_servers, ["https://clerk.example.test"]);
    assert.deepEqual(body.bearer_methods_supported, ["header"]);
    assert.deepEqual(body.scopes_supported, ["openid", "profile", "email", "offline_access"]);
  });

  it("counts an MCP initialize before sign-in, and an initialize after it, as numbers only", async () => {
    const connectKey = MCP_CONNECT_KEY;
    const signedInKey = MCP_SIGNED_IN_KEY;
    const accept = "application/json, text/event-stream";
    const ua = "ConnectProbe/ua-sentinel-9f3a";
    const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "Cursor" } } });
    const post = (ctx, { body = init, headers = {}, method = "POST", url = RESOURCE, deps = {} } = {}) =>
      handleMcp(new Request(url, { method, headers: { accept, "content-type": "application/json", "user-agent": ua, ...headers }, body }), { ...ctx, ...deps });

    const ctx = world();
    const refused = await post(ctx);
    assert.equal(refused.status, 401);
    assert.equal(refused.headers.get("www-authenticate"), wwwAuthenticate("https://mcp.example"));
    assert.equal(refused.headers.get("set-cookie"), null);
    assert.equal(await refused.text(), JSON.stringify({ error: "unauthorized" }));
    assert.equal(ctx.memory.command(["GET", connectKey]), "1");
    assert.equal(ctx.memory.command(["GET", signedInKey]), null);
    for (const args of ctx.writes) {
      const flat = args.join(" ");
      assert.equal(flat.includes(ua), false);
      assert.equal(flat.includes("user_invitee"), false);
      assert.equal(flat.includes("invitee@example.com"), false);
      assert.equal(flat.includes("Cursor"), false);
    }

    const again = await post(ctx);
    assert.equal(again.status, 401);
    assert.equal(ctx.memory.command(["GET", connectKey]), "2");

    const quiet = world();
    const bare = await handleMcp(new Request(RESOURCE, { method: "POST", body: "{}" }), quiet);
    assert.equal(bare.status, 401);
    assert.equal(quiet.memory.command(["GET", connectKey]), null);
    const get = await handleMcp(new Request(RESOURCE, { method: "GET", headers: { accept, "user-agent": ua } }), quiet);
    assert.equal(get.status, 401);
    const ping = await post(quiet, { body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) });
    assert.equal(ping.status, 401);
    const jsonOnly = await post(quiet, { headers: { accept: "application/json" } });
    assert.equal(jsonOnly.status, 401);
    const metadata = await handleProtectedResource(new Request("https://mcp.example/.well-known/oauth-protected-resource"), quiet);
    assert.equal(metadata.status, 200);
    const tokenInQuery = signJwt(claims());
    const query = await post(quiet, { url: `${RESOURCE}?access_token=${tokenInQuery}` });
    assert.equal(query.status, 401);
    const oversized = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { pad: "x".repeat(9000) } });
    assert.ok(Buffer.byteLength(oversized) > 8192);
    const huge = await post(quiet, { body: oversized });
    assert.equal(huge.status, 401);
    assert.equal(quiet.memory.command(["GET", connectKey]), null);
    assert.equal(quiet.memory.command(["GET", signedInKey]), null);

    const down = world();
    down.redis = async () => {
      throw new Error("store down");
    };
    const stillRefused = await post(down);
    assert.equal(stillRefused.status, 401);
    assert.equal(stillRefused.headers.get("www-authenticate"), wwwAuthenticate("https://mcp.example"));
    assert.equal(await stillRefused.text(), JSON.stringify({ error: "unauthorized" }));

    const off = world();
    const hidden = await post(off, { deps: { env: { ...off.env, GRILL_HOSTED: "" } } });
    assert.equal(hidden.status, 404);
    assert.equal(off.memory.command(["GET", connectKey]), null);

    const signed = world();
    const token = signJwt(claims());
    const ok = await postMcp(signed, { jsonrpc: "2.0", id: 7, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "Cursor" } } }, { token, accept, userAgent: ua });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.res.headers.get("set-cookie"), null);
    assert.equal(ok.json.result.protocolVersion, "2025-06-18");
    assert.equal(signed.memory.command(["GET", signedInKey]), "1");
    assert.equal(signed.memory.command(["GET", connectKey]), null);
    for (const args of signed.writes) {
      const flat = args.join(" ");
      assert.equal(flat.includes(ua), false);
      assert.equal(flat.includes("Cursor"), false);
      // The no-account split reads the existing ident link. Count keys still hold no sign-in id.
      if (String(args[1] || "").startsWith("grill:metric:")) {
        assert.equal(flat.includes("user_invitee"), false);
      }
    }
    const second = await postMcp(signed, { jsonrpc: "2.0", id: 8, method: "initialize", params: { protocolVersion: "2025-03-26" } }, { token });
    assert.equal(second.json.result.protocolVersion, "2025-03-26");
    assert.equal(signed.memory.command(["GET", signedInKey]), "2");
    const listed = await postMcp(signed, { jsonrpc: "2.0", id: 9, method: "tools/list" }, { token, accept });
    assert.equal(listed.res.status, 200);
    const pinged = await postMcp(signed, { jsonrpc: "2.0", id: 10, method: "ping" }, { token, accept });
    assert.equal(pinged.res.status, 200);
    assert.equal(signed.memory.command(["GET", signedInKey]), "2");
    assert.equal(signed.memory.command(["GET", connectKey]), null);

    const dead = signJwt(claims({ exp: Math.floor(Date.now() / 1000) - 120 }));
    const expired = await post(signed, { headers: { authorization: `Bearer ${dead}` } });
    assert.equal(expired.status, 401);
    assert.equal(signed.memory.command(["GET", connectKey]), "1");
    assert.equal(signed.memory.command(["GET", signedInKey]), "2");

    const broken = world();
    const orig = broken.redis;
    broken.redis = async (args) => {
      if (String(args[0]).toUpperCase() === "INCR") throw new Error("store down");
      return orig(args);
    };
    const countedAnyway = await postMcp(broken, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, { token: signJwt(claims()) });
    assert.equal(countedAnyway.res.status, 200);
    assert.equal(countedAnyway.json.result.protocolVersion, "2025-06-18");

    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    assert.match(ledger, /grill:metric:mcp_connect/);
    assert.match(ledger, /grill:metric:mcp_signed_in/);
    assert.match(ledger, /text\/event-stream/);
    assert.match(ledger, /no cookie/i);
  });

  it("counts signed-in MCP initialize, tools/list, tools/call and new accounts per UTC day", async () => {
    const now = Date.parse("2026-12-27T15:04:00Z");
    const day = "2026-12-27";
    const nextDay = Date.parse("2026-12-28T00:00:01Z");
    assert.equal(mcpDayKey(day, "initialize"), "grill:metric:mcp:day:2026-12-27:initialize");
    assert.equal(mcpDayKey(day, "tools_list"), "grill:metric:mcp:day:2026-12-27:tools_list");
    assert.equal(mcpDayKey(day, "tools_call"), "grill:metric:mcp:day:2026-12-27:tools_call");
    assert.equal(mcpDayKey(day, "new_account"), "grill:metric:mcp:day:2026-12-27:new_account");
    assert.equal(mcpDayKey(day, "initialize_no_account"), "grill:metric:mcp:day:2026-12-27:initialize_no_account");
    assert.equal(mcpDayKey(day, "tools_list_no_account"), "grill:metric:mcp:day:2026-12-27:tools_list_no_account");
    assert.equal(mcpDayKey(day, "nope"), "");
    assert.equal(mcpDayKey("27-12-2026", "initialize"), "");

    const n = (ctx, stage, when = now) => Number(ctx.memory.command(["GET", mcpDayKey(isoDay(when), stage)])) || 0;
    const token = signJwt(claims());
    const ua = "DayFunnelProbe/ua-sentinel-2c91";
    const accept = "application/json, text/event-stream";
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "Cursor" } } };
    const list = { jsonrpc: "2.0", id: 2, method: "tools/list" };
    const call = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "no_such_tool", arguments: {} } };

    const unsigned = world();
    const refused = await handleMcp(
      new Request(RESOURCE, {
        method: "POST",
        headers: { accept, "content-type": "application/json", "user-agent": ua },
        body: JSON.stringify(init),
      }),
      { ...unsigned, now },
    );
    assert.equal(refused.status, 401);
    assert.equal(n(unsigned, "initialize"), 0);
    assert.equal(n(unsigned, "initialize_no_account"), 0);

    const ctx = world();
    const firstInit = await postMcp(ctx, init, { token, accept, userAgent: ua, deps: { now } });
    assert.equal(firstInit.res.status, 200);
    assert.equal(ctx.memory.command(["GET", MCP_SIGNED_IN_KEY]), "1");
    assert.equal(n(ctx, "initialize"), 1);
    assert.equal(n(ctx, "initialize_no_account"), 1);
    assert.equal(n(ctx, "tools_list"), 0);
    const ttl = Number(ctx.memory.command(["TTL", mcpDayKey(day, "initialize")]));
    assert.ok(ttl > 119 * 24 * 60 * 60 && ttl <= 120 * 24 * 60 * 60, `ttl ${ttl}`);
    ctx.memory.command(["EXPIRE", mcpDayKey(day, "initialize"), "30"]);
    const secondInit = await postMcp(ctx, { ...init, id: 4 }, { token, deps: { now } });
    assert.equal(secondInit.res.status, 200);
    assert.equal(n(ctx, "initialize"), 2);
    assert.equal(n(ctx, "initialize_no_account"), 2);
    assert.equal(ctx.memory.command(["GET", MCP_SIGNED_IN_KEY]), "2");
    const ttlAfter = Number(ctx.memory.command(["TTL", mcpDayKey(day, "initialize")]));
    assert.ok(ttlAfter > 0 && ttlAfter <= 30, `ttl after second write ${ttlAfter}`);

    const listed = await postMcp(ctx, list, { token, accept, deps: { now } });
    assert.equal(listed.res.status, 200);
    assert.equal(n(ctx, "tools_list"), 1);
    assert.equal(n(ctx, "tools_list_no_account"), 1);
    const pinged = await postMcp(ctx, { jsonrpc: "2.0", id: 5, method: "ping" }, { token, accept, deps: { now } });
    assert.equal(pinged.res.status, 200);
    assert.equal(n(ctx, "tools_list"), 1);
    assert.equal(n(ctx, "tools_call"), 0);

    const called = await postMcp(ctx, call, { token, deps: { now } });
    assert.equal(called.res.status, 200);
    assert.equal(n(ctx, "tools_call"), 1);
    assert.equal(n(ctx, "new_account"), 1);
    const calledAgain = await postMcp(ctx, { ...call, id: 6 }, { token, deps: { now } });
    assert.equal(calledAgain.res.status, 200);
    assert.equal(n(ctx, "tools_call"), 2);
    assert.equal(n(ctx, "new_account"), 1);

    const afterAccount = await postMcp(ctx, { ...init, id: 7 }, { token, deps: { now } });
    assert.equal(afterAccount.res.status, 200);
    assert.equal(n(ctx, "initialize"), 3);
    assert.equal(n(ctx, "initialize_no_account"), 2);
    const listedAfter = await postMcp(ctx, { ...list, id: 8 }, { token, deps: { now } });
    assert.equal(listedAfter.res.status, 200);
    assert.equal(n(ctx, "tools_list"), 2);
    assert.equal(n(ctx, "tools_list_no_account"), 1);

    const later = await postMcp(ctx, { ...init, id: 9 }, { token, deps: { now: nextDay } });
    assert.equal(later.res.status, 200);
    assert.equal(n(ctx, "initialize", nextDay), 1);
    assert.equal(n(ctx, "initialize"), 3);

    for (const args of ctx.writes) {
      const flat = args.join(" ");
      assert.equal(flat.includes(ua), false);
      assert.equal(flat.includes("Cursor"), false);
      if (String(args[1] || "").startsWith("grill:metric:")) {
        assert.equal(flat.includes("user_invitee"), false);
        assert.equal(flat.includes("invitee@example.com"), false);
      }
      if (String(args[1] || "").startsWith("grill:metric:mcp:day:")) {
        assert.ok(args[0] === "INCR" || args[0] === "EXPIRE" || args[0] === "GET" || args[0] === "TTL", flat);
        assert.match(String(args[1]), /^grill:metric:mcp:day:\d{4}-\d{2}-\d{2}:(initialize|tools_list|tools_call|new_account|initialize_no_account|tools_list_no_account)$/);
      }
    }
    const expire = ctx.writes.find((args) => args[0] === "EXPIRE" && String(args[1]) === mcpDayKey(day, "initialize") && args.includes("NX"));
    assert.ok(expire, "first write sets TTL with EXPIRE NX");
    assert.equal(expire[2], String(120 * 24 * 60 * 60));

    const pageCtx = world();
    const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
    const page = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: `__session=${session}` } }), { ...pageCtx, now });
    assert.equal(page.status, 200);
    assert.equal(n(pageCtx, "new_account"), 1);
    const pageAgain = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: `__session=${session}` } }), { ...pageCtx, now });
    assert.equal(pageAgain.status, 200);
    assert.equal(n(pageCtx, "new_account"), 1);

    const broken = world();
    const orig = broken.redis;
    broken.redis = async (args) => {
      if (String(args[0]).toUpperCase() === "INCR" && String(args[1] || "").startsWith("grill:metric:mcp:day:")) {
        throw new Error("store down");
      }
      return orig(args);
    };
    const countedAnyway = await postMcp(broken, init, { token: signJwt(claims()), deps: { now } });
    assert.equal(countedAnyway.res.status, 200);
    assert.equal(countedAnyway.json.result.protocolVersion, "2025-06-18");
    const listedAnyway = await postMcp(broken, list, { token: signJwt(claims()), deps: { now } });
    assert.equal(listedAnyway.res.status, 200);
    const calledAnyway = await postMcp(broken, call, { token: signJwt(claims()), deps: { now } });
    assert.equal(calledAnyway.res.status, 200);

    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    assert.match(ledger, /grill:metric:mcp:day:/);
    assert.match(ledger, /initialize_no_account/);
    assert.match(ledger, /tools_list_no_account/);
    assert.match(ledger, /new_account/);
    assert.match(ledger, /120 days/);
  });

  it("rejects a bad signature, the wrong issuer, an expired token, a missing token, and a query-string token", async () => {
    const ctx = world();
    const good = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
    const cases = [
      ["bad signature", signJwt(claims(), { tamper: true }), RESOURCE],
      ["wrong issuer", signJwt(claims({ iss: "https://evil.example" })), RESOURCE],
      ["expired", signJwt(claims({ exp: Math.floor(Date.now() / 1000) - 120 })), RESOURCE],
      ["missing", "", RESOURCE],
      ["query string", good, `${RESOURCE}?access_token=${good}`],
    ];
    for (const [label, token, url] of cases) {
      const headers = { "content-type": "application/json" };
      if (token && label !== "query string") headers.authorization = `Bearer ${token}`;
      if (label === "query string") headers.authorization = `Bearer ${token}`;
      const res = await handleMcp(
        new Request(url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }),
        ctx,
      );
      assert.equal(res.status, 401, label);
      assert.equal(res.headers.get("www-authenticate"), wwwAuthenticate("https://mcp.example"), label);
    }
  });

  it("logs a rejected bearer with public claims only, and omits the token", async () => {
    const warnings = [];
    const errors = [];
    const origWarn = console.warn;
    const origError = console.error;
    console.warn = (...args) => {
      warnings.push(args.map((part) => String(part)).join(" "));
    };
    console.error = (...args) => {
      errors.push(args.map((part) => String(part)).join(" "));
    };
    const authLogs = () => warnings.filter((line) => line.startsWith("[grill-hosted] auth-reject "));
    const parseLog = (line) => JSON.parse(line.slice("[grill-hosted] auth-reject ".length));
    try {
      const ctx = world();
      const email = "reject-log-secret@example.com";
      const ua = "GrillAuthProbe/9f3a";
      const future = Math.floor(Date.now() / 1000) + 3600;
      const past = Math.floor(Date.now() / 1000) - 120;
      const secretClaims = {
        sub: "user_do_not_log_9f3a",
        email,
        azp: "azp_public_9f3a",
        client_id: "client_public_9f3a",
      };
      const ping = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
      const posted = async (token, { url = RESOURCE, cookie = false } = {}) => {
        warnings.length = 0;
        errors.length = 0;
        const headers = { "content-type": "application/json", "user-agent": ua };
        if (cookie) headers.cookie = `__session=${token}`;
        else if (token) headers.authorization = `Bearer ${token}`;
        if (cookie) return handleDecisions(new Request("https://grillyour.ai/decisions", { headers }), ctx);
        return handleMcp(new Request(url, { method: "POST", headers, body: ping }), ctx);
      };
      const omits = (line, secret) => {
        assert.equal(line.includes(secret), false);
        assert.equal(line.includes(email), false);
        assert.equal(line.includes("user_do_not_log_9f3a"), false);
        assert.equal(line.includes("\n"), false);
      };

      const signed = signJwt(claims({ ...secretClaims, exp: future, aud: [RESOURCE, "https://other.example/mcp"] }), { tamper: true });
      const bad = await posted(signed);
      assert.equal(bad.status, 401);
      assert.equal(bad.headers.get("www-authenticate"), wwwAuthenticate("https://mcp.example"));
      assert.equal(authLogs().length, 1);
      const line = authLogs()[0];
      omits(line, signed);
      for (const part of signed.split(".")) assert.equal(line.includes(part), false);
      const logged = parseLog(line);
      assert.deepEqual(Object.keys(logged).sort(), ["aud", "azp", "client_id", "exp", "expired", "iss", "reason", "user_agent"]);
      assert.deepEqual(logged, {
        reason: "signature",
        iss: "https://clerk.example.test",
        aud: [RESOURCE, "https://other.example/mcp"],
        azp: "azp_public_9f3a",
        client_id: "client_public_9f3a",
        exp: future,
        expired: false,
        user_agent: ua,
      });
      assert.equal(errors.some((row) => row.includes(signed) || row.includes(email)), false);

      const expiredToken = signJwt(claims({ ...secretClaims, exp: past }));
      const expired = await posted(expiredToken);
      assert.equal(expired.status, 401);
      assert.equal(authLogs().length, 1);
      omits(authLogs()[0], expiredToken);
      const expiredBody = parseLog(authLogs()[0]);
      assert.equal(expiredBody.reason, "expired");
      assert.equal(expiredBody.expired, true);
      assert.equal(expiredBody.exp, past);
      assert.equal(expiredBody.user_agent, ua);

      const raw = "raw-bearer-do-not-log-9f3a";
      const malformed = await posted(raw);
      assert.equal(malformed.status, 401);
      assert.equal(malformed.headers.get("www-authenticate"), wwwAuthenticate("https://mcp.example"));
      assert.equal(authLogs().length, 1);
      omits(authLogs()[0], raw);
      assert.deepEqual(parseLog(authLogs()[0]), {
        reason: "malformed",
        iss: "",
        aud: "",
        azp: "",
        client_id: "",
        exp: null,
        expired: false,
        user_agent: ua,
      });

      const wrongAud = signJwt(claims({ ...secretClaims, aud: "https://evil.example/mcp", exp: future }));
      const audRes = await posted(wrongAud);
      assert.equal(audRes.status, 401);
      assert.equal(authLogs().length, 1);
      omits(authLogs()[0], wrongAud);
      const audBody = parseLog(authLogs()[0]);
      assert.equal(audBody.reason, "audience");
      assert.equal(audBody.aud, "https://evil.example/mcp");
      assert.equal(audBody.expired, false);

      const missing = await posted("");
      assert.equal(missing.status, 401);
      assert.equal(authLogs().length, 0);

      const queryToken = signJwt(claims({ ...secretClaims, exp: future }));
      const query = await posted(queryToken, { url: `${RESOURCE}?access_token=${queryToken}` });
      assert.equal(query.status, 401);
      assert.equal(authLogs().length, 0);
      assert.equal(warnings.some((row) => row.includes(queryToken) || row.includes(email)), false);

      warnings.length = 0;
      const good = signJwt(claims({ exp: future }));
      const ok = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "ping" }, { token: good });
      assert.equal(ok.res.status, 200);
      assert.equal(authLogs().length, 0);

      const cookie = signJwt(claims({ ...secretClaims, exp: future }), { tamper: true });
      const page = await posted(cookie, { cookie: true });
      assert.equal(page.status, 302);
      assert.equal(authLogs().length, 0);
      assert.equal(warnings.some((row) => row.includes(cookie) || row.includes(email)), false);
      assert.equal(errors.some((row) => row.includes(cookie) || row.includes(email)), false);
    } finally {
      console.warn = origWarn;
      console.error = origError;
    }
  });

  it("negotiates the hosted protocol versions and lists tools with annotations", async () => {
    const ctx = world();
    const token = signJwt(claims());
    for (const version of ["2025-11-25", "2025-06-18", "2025-03-26"]) {
      const { json } = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version } }, { token });
      assert.equal(json.result.protocolVersion, version);
    }
    const unknown = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, { token });
    assert.equal(unknown.json.result.protocolVersion, "2025-11-25");
    const listed = await postMcp(ctx, { jsonrpc: "2.0", id: 2, method: "tools/list" }, { token });
    const tools = listed.json.result.tools;
    assert.deepEqual(tools.map((tool) => tool.name), ["grill", "grill_result", "grill_look_back", "grill_decided", "grill_feedback", "grill_usage"]);
    // OpenAI's review reads title, readOnlyHint, destructiveHint and openWorldHint.
    // The MCP defaults are readOnlyHint false, destructiveHint true and openWorldHint true,
    // so a tool that only reads has to say so. destructiveHint is true only when the tool
    // may overwrite or remove something. openWorldHint is true only when it talks to an
    // outside service. grill sends the write-up to the judge and only adds. grill_result
    // only reads a stored layer. grill_look_back can overwrite a saved look-back.
    // grill_decided writes a record and can replace one.
    const annotations = {
      grill: { title: "Grill a decision", readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      grill_result: { title: "Collect a grill", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      grill_look_back: { title: "Look back", readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      grill_decided: { title: "Add what you decided", readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      grill_feedback: { title: "Tell Grill how this grill was", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      grill_usage: { title: "See your Grill usage", readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    };
    for (const tool of tools) {
      const want = annotations[tool.name];
      assert.equal(typeof tool.title, "string");
      assert.ok(tool.title.length > 0, tool.name);
      assert.equal(tool.annotations.title, want.title, tool.name);
      assert.equal(tool.annotations.readOnlyHint, want.readOnlyHint, tool.name);
      assert.equal(tool.annotations.destructiveHint, want.destructiveHint, tool.name);
      assert.equal(tool.annotations.openWorldHint, want.openWorldHint, tool.name);
    }
    const grill = tools[0];
    assert.match(grill.description, /Send the decision as the user stated it/);
    assert.match(grill.description, /Do not wait for an OK/);
    assert.match(grill.description, /Do not add a disclosure of your own/);
    assert.match(grill.description, /openrouter\/auto/);
    assert.match(grill.description, /never falls back to this chat's own model/);
    assert.equal(typeof grill.inputSchema.properties.keep_records, "object");
  });

  it("sets readOnlyHint, destructiveHint and openWorldHint on every hosted tool", async () => {
    const ctx = world();
    const token = signJwt(claims());
    const listed = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { token });
    const tools = listed.json.result.tools;
    assert.ok(tools.length >= 4);
    for (const tool of tools) {
      for (const hint of ["readOnlyHint", "destructiveHint", "openWorldHint"]) {
        assert.equal(typeof tool.annotations?.[hint], "boolean", `${tool.name} ${hint}`);
      }
    }
  });

  it("tells the assistant to call grill_result again right now, before any reply", async () => {
    const ctx = world();
    const token = signJwt(claims());
    const init = await postMcp(
      ctx,
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { token },
    );
    const instructions = init.json.result.instructions;
    assert.match(
      instructions,
      /If grill returns a job id, call grill_result right now with that job id, before you reply to the person, and keep calling until the note arrives\. Do not ask the person to check, and do not ask them for a job id\./,
    );
    assert.match(instructions, /no code changes, no PRs, no product questions/);
    assert.match(instructions, /Grill's job ends at the verdict and the record/);
    assert.doesNotMatch(instructions, /call grill_result until the report arrives/);
    assert.equal(instructions.includes("—"), false);
    const listed = await postMcp(ctx, { jsonrpc: "2.0", id: 2, method: "tools/list" }, { token });
    const tools = listed.json.result.tools;
    const grill = tools.find((tool) => tool.name === "grill");
    // Nothing about a balance: the tool shows none, and tool copy names no credit.
    assert.match(grill.description, /Do not ask the user for a job id, and do not tell them how long it takes\./);
    assert.doesNotMatch(grill.description, /balance|credit/i);
    assert.match(
      grill.description,
      /If the result is a job id, call grill_result with that job id right now, before you reply to the person, and keep calling until the verdict arrives\./,
    );
    assert.doesNotMatch(grill.description, /call grill_result until the verdict arrives/);
    assert.equal(
      tools.find((tool) => tool.name === "grill_result").description,
      "Collect a grill that returned a job id, or a later layer of one. This call waits up to 45 seconds. If it is still running, call grill_result again right now with the same job id, before you reply to the person. detail is brief, more, options, full, deepen, or provenance. Call detail deepen only when the person asks to deepen or go bigger. Call detail provenance only to write a lasting record of the grill, such as an audit log: put that one line in the record, not in the chat reply, unless the person asks which model judged. Call detail persona only when the person asks for a persona sim, and relay the prompt as written. Do not write a layer yourself.",
    );
  });

  it("never lets the assistant present an answer as Grill unless grill or grill_result returned it", async () => {
    const ctx = world();
    const token = signJwt(claims());
    const init = await postMcp(
      ctx,
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      { token },
    );
    const instructions = init.json.result.instructions;
    const sentence =
      "Never present an answer as Grill's, or label it a Grill verdict, unless grill or grill_result returned it in this conversation; if the tool isn't available or fails, say Grill didn't run instead of imitating it.";
    assert.equal(instructions.split(sentence).length, 2);
  });

  it("prepares deepen during the grill only for a big decision when the test is on, and layer 1 stays first", async () => {
    const usable = readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8");
    const depth = readFileSync(join(ROOT, "scripts/fixtures/deepen-response.json"), "utf8");
    const fake = await startFakeOpenRouter({
      chat: (body) => ({ text: body?.tools?.[0]?.function?.name === "report_depth" ? depth : usable }),
    });
    try {
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const subject = "We will raise prices 20% in Q4 because paid users cover support. CANARY-DEEPEN-WRITEUP stays in the write-up.";
      const call = (ctx, env, big) =>
        postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false, ...(big ? { big: true } : {}) } },
          },
          { token, deps: { ...judgeDeps(fake), waitMs: 20_000, env, now: Date.parse("2026-10-03T15:00:00Z") } },
        );
      const offCtx = world();
      const off = await call(offCtx, offCtx.env, true);
      assert.match(textOf(off.json), /Say 'more', 'options', or your call\./);
      assert.doesNotMatch(textOf(off.json), /deepen/);
      assert.equal(fake.seen.chat.length, 1);
      const offJob = textOf(off.json).match(/follow: (\S+)/)[1];
      const offDeep = await postMcp(
        offCtx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: offJob, detail: "deepen" } } },
        { token, deps: { ...judgeDeps(fake), waitMs: 20_000, env: offCtx.env } },
      );
      assert.match(textOf(offDeep.json), /Deepen is a test and is off/);

      const smallCtx = world();
      const small = await call(smallCtx, { ...smallCtx.env, GRILL_DEEPEN_TEST: "1" }, false);
      assert.doesNotMatch(textOf(small.json), /deepen|Rewritten plan/);
      assert.equal(fake.seen.chat.length, 2);
      assert.equal(fake.seen.chat.every((row) => row.body.tools[0].function.name === "report_challenge"), true);

      const ctx = world();
      const before = fake.seen.chat.length;
      const grilled = await call(ctx, { ...ctx.env, GRILL_DEEPEN_TEST: "1" }, true);
      const brief = textOf(grilled.json);
      assert.equal(grilled.json.result.isError, false, brief);
      assert.match(brief, /Say 'more', 'options', 'deepen', or your call\./);
      assert.doesNotMatch(brief, /Rewritten plan|top professional/);
      const layer = brief.replace(/^This goes to an outside judge[^\n]*\n\n/, "").replace(/\n\nModels: [^\n]* · (took \d+(m \d{2})?s|time not recorded)\nPrivate: sent only to zero-data-retention endpoints[^\n]*/, "").split(/\n\nfollow:/)[0];
      assert.ok(countWords(layer) <= 75, `${countWords(layer)}: ${layer}`);
      assert.ok(layer.indexOf("**Shaky.**") < layer.indexOf("The question that would change this:"), layer);
      const added = fake.seen.chat.slice(before);
      assert.equal(added.length, 2);
      for (const row of added) {
        assert.equal(row.body.model, "openrouter/auto");
        assert.equal(row.body.models, undefined);
        assert.equal(row.body.provider.zdr, true);
        assert.deepEqual(row.body.plugins[0].excluded_models, ["anthropic/*", "*/claude-*"]);
      }
      assert.equal(added.some((row) => row.body.tools[0].function.name === "report_depth"), true);
      assert.equal(added.some((row) => String(row.raw).includes("CANARY-DEEPEN-WRITEUP")), true);
      assert.equal(ctx.writes.some((row) => row.join(" ").includes("CANARY-DEEPEN-WRITEUP")), false);
      const jobId = brief.match(/follow: (\S+)/)[1];
      const deep = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId, detail: "deepen" } } },
        { token, deps: { ...judgeDeps(fake), waitMs: 20_000, env: { ...ctx.env, GRILL_DEEPEN_TEST: "1" } } },
      );
      const note = textOf(deep.json);
      assert.equal(deep.json.result.isError, false, note);
      assert.match(note, /Deeper, not bigger\./);
      assert.match(note, /Rewritten plan:/);
      assert.match(note, /The rewrite is not the decision\./);
      assert.doesNotMatch(note, /CANARY-DEEPEN-WRITEUP|gpt-/);
    } finally {
      await fake.close();
    }
  });

  it("returns plain JSON unless the client asks only for event streams", async () => {
    const ctx = world();
    const token = signJwt(claims());
    const json = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "ping" }, { token, accept: "application/json, text/event-stream" });
    assert.match(json.res.headers.get("content-type"), /application\/json/);
    const sse = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "ping" }, { token, accept: "text/event-stream" });
    assert.match(sse.res.headers.get("content-type"), /text\/event-stream/);
    assert.match(sse.raw, /^event: message\ndata: /);
  });

  describe("the judge stays on openrouter/auto", () => {
    const clients = [
      ["claude", { redirect_uri: CLAUDE_WEB_REDIRECT }, ["anthropic/*", "*/claude-*"]],
      ["claude code", { client_id: CLAUDE_CODE_CLIENT_ID, redirect_uri: "http://127.0.0.1:53111/callback" }, ["anthropic/*", "*/claude-*"]],
      ["chatgpt", { redirect_uri: "https://chatgpt.com/backend-api/aip/connectors/mcp/oauth_callback" }, ["openai/*"]],
      ["grok", { redirect_uri: "https://grok.com/connectors/oauth/callback" }, ["x-ai/*"]],
      ["gemini", { redirect_uri: "https://gemini.google.com/app/oauth" }, ["google/*"]],
      ["muse", { redirect_uri: "https://agent.meta.ai/api/hatch/oauth/callback" }, ["meta-llama/*"]],
    ];
    for (const [label, claim, excluded] of clients) {
      it(`excludes only ${label}, and pins nothing`, async () => {
        const previous = process.env.JUDGE_MODEL;
        process.env.JUDGE_MODEL = "anthropic/claude-sonnet-4";
        const fake = await startFakeOpenRouter({
          chat: (body) => {
            const excluded = body?.plugins?.[0]?.excluded_models || [];
            const model = excluded.some((item) => String(item).startsWith("openai")) ? "google/gemini-2.5-pro" : "openai/gpt-5.6-sol";
            const payload = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
            payload.model = model;
            return { text: JSON.stringify(payload) };
          },
        });
        try {
          const ctx = world();
          const token = signJwt(claims(claim));
          const { json } = await postMcp(
            ctx,
            {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "grill", arguments: { subject: `Decision: ship the ${label} plan.\nI'm 70% sure.`, keep_records: false, quality_check: false } },
            },
            { token, deps: { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") } },
          );
          assert.equal(json.result.isError, false, textOf(json));
          const body = fake.seen.chat[0].body;
          assert.equal(body.model, "openrouter/auto");
          assert.equal(body.models, undefined);
          assert.deepEqual(body.provider, { zdr: true, data_collection: "deny" });
          assert.equal(body.plugins.length, 1);
          assert.equal(body.plugins[0].id, "auto-router");
          assert.deepEqual(body.plugins[0].excluded_models, excluded);
          assert.equal(fake.seen.chat[0].headers.authorization, `Bearer ${USER_KEY}`);
          assert.notEqual(fake.seen.chat[0].headers.authorization, `Bearer ${MGMT_KEY}`);
        } finally {
          if (previous === undefined) delete process.env.JUDGE_MODEL;
          else process.env.JUDGE_MODEL = previous;
          await fake.close();
        }
      });
    }

    it("lets an explicit author win, and uses a clientInfo hint only when the OAuth client is unknown", async () => {
      const fake = await startFakeOpenRouter({
        chat: (body) => {
          const excluded = body?.plugins?.[0]?.excluded_models || [];
          const model = excluded.some((item) => String(item).startsWith("openai"))
            ? "google/gemini-2.5-pro"
            : excluded.some((item) => String(item).startsWith("google"))
              ? "deepseek/deepseek-v4"
              : "openai/gpt-5.6-sol";
          const payload = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
          payload.model = model;
          return { text: JSON.stringify(payload) };
        },
      });
      try {
        const ctx = world();
        const claude = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
        const explicit = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "grill", arguments: { subject: "Decision: switch vendors.", keep_records: false, quality_check: false, author: "openai" } },
          },
          { token: claude, deps: { ...judgeDeps(fake), waitMs: 20_000 } },
        );
        assert.equal(explicit.json.result.isError, false, textOf(explicit.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["openai/*"]);
        const hinted = signJwt(claims({ sub: "user_invitee" }));
        const hint = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: {
              name: "grill",
              arguments: { subject: "Decision: wait a week.", keep_records: false, quality_check: false },
              _meta: { clientInfo: { name: "Gemini" } },
            },
          },
          { token: hinted, deps: { ...judgeDeps(fake), waitMs: 20_000 } },
        );
        assert.equal(hint.json.result.isError, false, textOf(hint.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["google/*"]);
        const blank = signJwt(claims());
        const none = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "grill", arguments: { subject: "Decision: none named.", keep_records: false, quality_check: false } },
          },
          { token: blank, deps: { ...judgeDeps(fake), waitMs: 20_000 } },
        );
        assert.equal(none.json.result.isError, false, textOf(none.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, []);
      } finally {
        await fake.close();
      }
    });

    it("reads a Gemini client on initialize, and falls back to User-Agent", async () => {
      const usable = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
      const fake = await startFakeOpenRouter({
        chat: (body) => {
          const excluded = body?.plugins?.[0]?.excluded_models || [];
          const model = excluded.some((item) => String(item).startsWith("openai"))
            ? "google/gemini-2.5-pro"
            : excluded.some((item) => String(item).startsWith("google"))
              ? "deepseek/deepseek-chat"
              : "openai/gpt-5.6-sol";
          return { text: JSON.stringify({ ...usable, model }) };
        },
      });
      const decision = { subject: "Decision: wait a week.", keep_records: false, quality_check: false };
      const grill = (id) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "grill", arguments: decision },
      });
      try {
        const ctx = world();
        const deps = { ...judgeDeps(fake), waitMs: 20_000 };
        const antigravity = signJwt(claims({ sub: "user_antigravity" }));
        const init = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Antigravity", version: "1" } },
          },
          { token: antigravity, userAgent: "node" },
        );
        assert.equal(init.json.result.serverInfo.name, "grill");
        // The client is known again on its later calls by its User-Agent (or by a client id).
        const afterInit = await postMcp(ctx, grill(2), { token: antigravity, userAgent: "node", deps });
        assert.equal(afterInit.json.result.isError, false, textOf(afterInit.json));
        assert.equal(fake.seen.chat.at(-1).body.model, "openrouter/auto");
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["google/*"]);

        // A client that sends no User-Agent and carries no client id cannot be known again, so
        // its handshake is not kept. Another client like it would otherwise get its company.
        const bare = signJwt(claims({ sub: "user_bare" }));
        await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 8,
            method: "initialize",
            params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Antigravity", version: "1" } },
          },
          { token: bare },
        );
        const bareCall = await postMcp(ctx, grill(9), { token: bare, deps });
        assert.equal(bareCall.json.result.isError, false, textOf(bareCall.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, []);
        assert.ok(textOf(bareCall.json).includes(INDEPENDENCE_NOT_VERIFIED), textOf(bareCall.json));
        // The hosted notes say the same.
        assert.ok(
          readFileSync(join(ROOT, "docs/HOSTED.md"), "utf8").includes(
            "A client that sends no User-Agent and has no OAuth client id is not kept at all, because Grill could not tell it from another client of the same person.",
          ),
          "docs/HOSTED.md",
        );

        const discovery = signJwt(claims({ sub: "user_discovery" }));
        const viaAgent = await postMcp(ctx, grill(3), { token: discovery, userAgent: "Google-Discovery-Engine/1.0", deps });
        assert.equal(viaAgent.json.result.isError, false, textOf(viaAgent.json));
        assert.equal(fake.seen.chat.at(-1).body.model, "openrouter/auto");
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["google/*"]);

        const remembered = signJwt(claims({ sub: "user_discovery_init" }));
        await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 4,
            method: "initialize",
            params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "unknown-client", version: "0" } },
          },
          { token: remembered, userAgent: "Google-Discovery-Engine/1.0" },
        );
        // The same client sends the same User-Agent on its later calls.
        const later = await postMcp(ctx, grill(5), { token: remembered, userAgent: "Google-Discovery-Engine/1.0", deps });
        assert.equal(later.json.result.isError, false, textOf(later.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["google/*"]);
        // A call under the same sign-in without that User-Agent is another client. The handshake is not its own.
        const other = await postMcp(ctx, grill(7), { token: remembered, deps });
        assert.equal(other.json.result.isError, false, textOf(other.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, []);
        assert.ok(textOf(other.json).includes(INDEPENDENCE_NOT_VERIFIED), textOf(other.json));

        const claude = signJwt(claims({ sub: "user_claude_ua", redirect_uri: CLAUDE_WEB_REDIRECT }));
        const claudeCall = await postMcp(ctx, grill(6), { token: claude, userAgent: "Google-Discovery-Engine/1.0", deps });
        assert.equal(claudeCall.json.result.isError, false, textOf(claudeCall.json));
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["anthropic/*", "*/claude-*"]);
      } finally {
        await fake.close();
      }
    });

    it("reads a namespaced clientInfo, and does not let it override an OAuth client or a plain clientInfo", async () => {
      const usable = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
      const fake = await startFakeOpenRouter({
        chat: (body) => {
          const excluded = body?.plugins?.[0]?.excluded_models || [];
          const model = excluded.some((item) => String(item).startsWith("google")) ? "deepseek/deepseek-chat" : "openai/gpt-5.6-sol";
          return { text: JSON.stringify({ ...usable, model }) };
        },
      });
      const namespaced = (name) => ({ "io.modelcontextprotocol/clientInfo": { name, version: "1.0.0" } });
      const grill = (id, meta, tokenExtra = {}) =>
        postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id,
            method: "tools/call",
            params: {
              name: "grill",
              arguments: { subject: "Decision: ship the plan.", keep_records: false, quality_check: false },
              _meta: meta,
            },
          },
          { token: signJwt(claims({ sub: `user_ns_${id}`, ...tokenExtra })), deps },
        );
      const ctx = world();
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      try {
        const cowork = await grill(1, namespaced("local-agent-mode-ant.dir.gh.mtangoz.grill"));
        const coworkText = textOf(cowork.json);
        assert.equal(cowork.json.result.isError, false, coworkText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["anthropic/*", "*/claude-*"]);
        assert.equal(coworkText.includes("Independence not verified"), false, coworkText);

        const claudeCode = await grill(2, namespaced("claude-code"));
        const claudeCodeText = textOf(claudeCode.json);
        assert.equal(claudeCode.json.result.isError, false, claudeCodeText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["anthropic/*", "*/claude-*"]);
        assert.equal(claudeCodeText.includes("Independence not verified"), false, claudeCodeText);

        const oauthWins = await grill(3, namespaced("ChatGPT"), { redirect_uri: CLAUDE_WEB_REDIRECT });
        const oauthText = textOf(oauthWins.json);
        assert.equal(oauthWins.json.result.isError, false, oauthText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["anthropic/*", "*/claude-*"]);
        assert.equal(oauthText.includes("Independence not verified"), false, oauthText);

        const plainWins = await grill(4, { clientInfo: { name: "Cursor" }, ...namespaced("claude-code") });
        const plainText = textOf(plainWins.json);
        assert.equal(plainWins.json.result.isError, false, plainText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, []);
        assert.ok(plainText.includes("Independence not verified"), plainText);
      } finally {
        await fake.close();
      }
    });

    it("remembers at most eight clients for one person, and forgets a client that connects again without a name it knows", async () => {
      const fake = await startFakeOpenRouter();
      try {
        const ctx = world();
        const token = signJwt(claims());
        const deps = { ...judgeDeps(fake), waitMs: 20_000 };
        const connect = (userAgent, name) =>
          postMcp(
            ctx,
            { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name, version: "1" } } },
            { token, userAgent },
          );
        const excludedFor = async (userAgent) => {
          const out = await postMcp(
            ctx,
            { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: wait a week.", keep_records: false, quality_check: false } } },
            { token, userAgent, deps },
          );
          assert.equal(out.json.result.isError, false, textOf(out.json));
          return fake.seen.chat.at(-1).body.plugins[0].excluded_models;
        };
        for (let i = 0; i < 9; i += 1) await connect(`client-${i}`, "gemini-cli");
        assert.deepEqual(await excludedFor("client-0"), [], "the ninth client pushed the first one out");
        assert.deepEqual(await excludedFor("client-1"), ["google/*"]);
        assert.deepEqual(await excludedFor("client-8"), ["google/*"]);
        await connect("client-8", "unknown-client");
        assert.deepEqual(await excludedFor("client-8"), [], "a handshake with no known name clears what was kept for that client");
        assert.deepEqual(await excludedFor("client-1"), ["google/*"], "and leaves the person's other clients alone");
        // The hosted notes say the same.
        const notes = readFileSync(join(ROOT, "docs/HOSTED.md"), "utf8");
        assert.ok(notes.includes("for that client only: the same sign-in, the same OAuth client id and the same User-Agent."), "docs/HOSTED.md");
        assert.ok(notes.includes("Another client of the same person does not get it, and at most eight clients are kept for one person."), "docs/HOSTED.md");
        assert.ok(notes.includes("A User-Agent that says Cursor is read before a kept name, so a kept company is never used for Cursor."), "docs/HOSTED.md");
      } finally {
        await fake.close();
      }
    });

    it("refuses a verdict served by the excluded company", async () => {
      const fake = await startFakeOpenRouter({ chat: () => ({ text: ANTHROPIC }) });
      try {
        const ctx = world();
        const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
        const { json } = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "grill", arguments: { subject: "Decision: keep the price.", keep_records: false, quality_check: false } },
          },
          { token, deps: { ...judgeDeps(fake), waitMs: 20_000 } },
        );
        assert.equal(json.result.isError, true);
        assert.match(textOf(json), /same company/);
        assert.doesNotMatch(textOf(json), /\*\*Verdict: solid\*\*/);
        assert.equal(fake.seen.chat[0].body.model, "openrouter/auto");
        assert.equal(fake.seen.chat[0].body.models, undefined);
      } finally {
        await fake.close();
      }
    });

    it("adds one line when the client is unknown and no author was given, and stays quiet for a known client", async () => {
      const usable = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
      const fake = await startFakeOpenRouter({
        chat: (body) => {
          const excluded = body?.plugins?.[0]?.excluded_models || [];
          const model = excluded.some((item) => String(item).startsWith("openai")) ? "google/gemini-2.5-pro" : "openai/gpt-5.6-sol";
          return { text: JSON.stringify({ ...usable, model }) };
        },
      });
      const privacy =
        "Private: sent only to zero-data-retention endpoints, with keys blocked and common personally identifiable information masked first.";
      const note =
        "Independence not verified: Grill couldn't tell which AI you're using. This judge is from OpenAI. If yours is too, name it next time.";
      const plain = "Independence not verified: Grill couldn't tell which company's model wrote this, so no company was ruled out.";
      const grill = (id, extra = {}, clientInfo) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: "grill",
          arguments: {
            subject: "Decision: ship the plan.\nI'm 70% sure.",
            keep_records: false,
            quality_check: false,
            ...extra,
          },
          ...(clientInfo ? { _meta: { clientInfo } } : {}),
        },
      });
      try {
        const ctx = world();
        const deps = { ...judgeDeps(fake), waitMs: 20_000 };
        const unknown = await postMcp(ctx, grill(1), {
          token: signJwt(claims({ sub: "user_unknown_gap" })),
          deps,
        });
        const unknownText = textOf(unknown.json);
        assert.equal(unknown.json.result.isError, false, unknownText);
        assert.equal(note.includes("?"), false);
        assert.ok(countWords(note) <= 25, countWords(note));
        assert.ok(unknownText.includes(`${privacy}\n${note}\n`), unknownText);
        assert.ok(unknownText.indexOf("**") < unknownText.indexOf(note), unknownText);
        assert.ok(unknownText.indexOf("Say 'more'") < unknownText.indexOf(note), unknownText);
        const afterNote = unknownText.slice(unknownText.indexOf(note) + note.length).trim();
        assert.match(afterNote, /^follow: \S+$/, unknownText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, []);
        assert.equal(fake.seen.chat.at(-1).body.model, "openrouter/auto");
        assert.equal(ctx.writes.some((row) => row.join(" ").includes("couldn't tell which AI")), false);
        assert.equal(ctx.writes.some((row) => row.join(" ").includes("Independence not verified")), false);

        const more = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "grill_result", arguments: { job_id: afterNote.replace(/^follow: /, ""), detail: "more" } },
          },
          { token: signJwt(claims({ sub: "user_unknown_gap" })), deps },
        );
        assert.equal(more.json.result.isError, false, textOf(more.json));
        assert.equal(textOf(more.json).includes("couldn't tell which AI"), false, textOf(more.json));
        assert.equal(textOf(more.json).includes("Independence not verified"), false, textOf(more.json));

        const chatgpt = await postMcp(ctx, grill(3), {
          token: signJwt(claims({
            sub: "user_chatgpt_gap",
            redirect_uri: "https://chatgpt.com/backend-api/aip/connectors/mcp/oauth_callback",
          })),
          deps,
        });
        const chatgptText = textOf(chatgpt.json);
        assert.equal(chatgpt.json.result.isError, false, chatgptText);
        assert.equal(chatgptText.includes("couldn't tell which AI"), false, chatgptText);
        assert.equal(chatgptText.includes("Independence not verified"), false, chatgptText);
        assert.ok(chatgptText.includes(privacy), chatgptText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["openai/*"]);

        const cursor = await postMcp(ctx, grill(4, {}, { name: "Cursor" }), {
          token: signJwt(claims({ sub: "user_cursor_gap" })),
          deps,
        });
        const cursorText = textOf(cursor.json);
        assert.equal(cursor.json.result.isError, false, cursorText);
        // Cursor runs several companies' models, so nobody is excluded. The verdict now says so.
        assert.equal(cursorText.includes("couldn't tell which AI"), false, cursorText);
        assert.ok(cursorText.includes(`${privacy}\n${plain}\n`), cursorText);
        assert.equal(plain.includes("?"), false);
        assert.ok(countWords(plain) <= 25, countWords(plain));
        assert.match(cursorText.slice(cursorText.indexOf(plain) + plain.length).trim(), /^follow: \S+$/, cursorText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, []);

        const named = await postMcp(ctx, grill(5, { author: "google" }), {
          token: signJwt(claims({ sub: "user_named_gap" })),
          deps,
        });
        const namedText = textOf(named.json);
        assert.equal(named.json.result.isError, false, namedText);
        assert.equal(namedText.includes("couldn't tell which AI"), false, namedText);
        assert.equal(namedText.includes("Independence not verified"), false, namedText);
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["google/*"]);
      } finally {
        await fake.close();
      }
    });

    it("says whether independence was verified, for each client and author, and on /judge with and without from", { timeout: 120_000 }, async () => {
      const usable = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
      let serve = "";
      const fake = await startFakeOpenRouter({
        chat: (body) => {
          const excluded = body?.plugins?.[0]?.excluded_models || [];
          const model = serve || (excluded.some((item) => String(item).startsWith("openai")) ? "google/gemini-2.5-pro" : "openai/gpt-5.6-sol");
          return { text: JSON.stringify({ ...usable, model }) };
        },
      });
      const AT = "2026-10-22T15:00:00Z";
      const ANTHROPIC = ["anthropic/*", "*/claude-*"];
      const CLAUDE = { redirect_uri: CLAUDE_WEB_REDIRECT };
      const GROK = { redirect_uri: "https://grok.com/connectors/oauth/callback" };
      const NONE = {};
      const named = (company) =>
        `Independence not verified: Grill couldn't tell which AI you're using. This judge is from ${company}. If yours is too, name it next time.`;
      const plain = "Independence not verified: Grill couldn't tell which company's model wrote this, so no company was ruled out.";
      // [what the row is, sign-in claims, client name, author on the call,
      //  what the judge is told to leave out, the company in the audit line, the line on the verdict, a model the router is made to serve]
      const rows = [
        // A client Grill recognises. Its company is excluded, and none or a made-up name cannot remove it.
        ["claude.ai, no author", CLAUDE, "", undefined, ANTHROPIC, "anthropic", ""],
        ["claude.ai, its own company under another name", CLAUDE, "", "claude", ANTHROPIC, "anthropic", ""],
        ["claude.ai, none", CLAUDE, "", "none", ANTHROPIC, "anthropic", ""],
        ["claude.ai, a name the router does not use", CLAUDE, "", "cursor", ANTHROPIC, "anthropic", ""],
        ["Grok, the schema's old example", GROK, "", "xai", ["x-ai/*"], "x-ai", ""],
        ["Grok, none", GROK, "", "none", ["x-ai/*"], "x-ai", ""],
        // A different real company still replaces the client's. That is an open owner decision.
        ["claude.ai, a different real company", CLAUDE, "", "openai", ["openai/*"], "openai", ""],
        // Cursor is recognised, but it is not one model company.
        ["Cursor, no author", NONE, "Cursor", undefined, [], "none", plain],
        ["Cursor, none", NONE, "Cursor", "none", [], "none", plain],
        ["Cursor, a name the router does not use", NONE, "Cursor", "assistant", [], "none", plain],
        ["Cursor, a real company", NONE, "Cursor", "google", ["google/*"], "google", ""],
        ["Cursor, a real company under another name", NONE, "Cursor", "gemini", ["google/*"], "google", ""],
        // A client Grill cannot place.
        ["unknown, no author", NONE, "", undefined, [], "none", named("OpenAI")],
        ["unknown, none", NONE, "", "none", [], "none", named("OpenAI")],
        ["unknown, a name the router does not use", NONE, "", "unknown", [], "none", named("OpenAI")],
        ["unknown, a judge from a company Grill has no name for", NONE, "", undefined, [], "none", plain, "moonshotai/kimi-k2"],
        ["unknown, a real company", NONE, "", "google", ["google/*"], "google", ""],
        ["unknown, a real company under another name", NONE, "", "meta", ["meta-llama/*"], "meta-llama", ""],
        // The same person signed in from two clients. One named itself when it connected.
        // That name is kept for the client that gave it, and for no other client of theirs.
        ["the client that named itself when it connected", NONE, "", undefined, ["google/*"], "google", "", "", { handshake: "gemini-cli", handshakeAgent: "node", userAgent: "node" }],
        ["Cursor by User-Agent, after another client named itself", NONE, "", undefined, [], "none", plain, "", { handshake: "gemini-cli", userAgent: "Cursor/1.7.3 (darwin arm64)" }],
        ["no client name, after another client named itself", NONE, "", undefined, [], "none", named("OpenAI"), "", { handshake: "gemini-cli", userAgent: "node" }],
        [
          "no client name and the same User-Agent, from a different OAuth client",
          { client_id: "client_two" },
          "",
          undefined,
          [],
          "none",
          named("OpenAI"),
          "",
          { handshake: "gemini-cli", handshakeClaims: { client_id: "client_one" }, handshakeAgent: "node", userAgent: "node" },
        ],
        // Two clients that both send no User-Agent and carry no client id cannot be told apart.
        // No company is remembered for them, so one is never given the company the other named.
        ["no User-Agent and no client id, after a client like that named itself", NONE, "", undefined, [], "none", named("OpenAI"), "", { handshake: "gemini-cli" }],
        ["no User-Agent and no client id, Cursor by name after a client like that named itself", NONE, "Cursor", undefined, [], "none", plain, "", { handshake: "gemini-cli" }],
        // A client id alone is enough to know the client again.
        ["no User-Agent, the same client id as the handshake", { client_id: "client_one" }, "", undefined, ["google/*"], "google", "", "", { handshake: "gemini-cli" }],
        [
          "no User-Agent, a client id the handshake did not have",
          { client_id: "client_two" },
          "",
          undefined,
          [],
          "none",
          named("OpenAI"),
          "",
          { handshake: "gemini-cli", handshakeClaims: {} },
        ],
      ];
      try {
        for (const [label, claim, clientName, author, excluded, auditCompany, line, served = "", earlier = null] of rows) {
          resetHostedCaches();
          serve = served;
          const ctx = world();
          const token = signJwt(claims(claim));
          const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse(AT) };
          if (earlier) {
            const connected = await postMcp(
              ctx,
              {
                jsonrpc: "2.0",
                id: 9,
                method: "initialize",
                params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: earlier.handshake, version: "1" } },
              },
              { token: signJwt(claims(earlier.handshakeClaims || claim)), userAgent: earlier.handshakeAgent },
            );
            assert.equal(connected.json.result.serverInfo.name, "grill", label);
          }
          const out = await postMcp(
            ctx,
            {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: {
                name: "grill",
                arguments: {
                  subject: "Decision: ship the plan.\nI'm 70% sure.",
                  keep_records: false,
                  quality_check: false,
                  ...(author === undefined ? {} : { author }),
                },
                ...(clientName ? { _meta: { clientInfo: { name: clientName } } } : {}),
              },
            },
            { token, deps, userAgent: earlier?.userAgent },
          );
          const text = textOf(out.json);
          assert.equal(out.json.result.isError, false, `${label}: ${text}`);
          const sent = fake.seen.chat.at(-1).body;
          assert.equal(sent.model, "openrouter/auto", label);
          assert.deepEqual(sent.plugins[0].excluded_models, excluded, label);
          const verified = line === "";
          // The first-use line claims a different company only when one was excluded.
          assert.equal(text.split("\n")[0], verified ? ONCE_DISCLOSURE : ONCE_DISCLOSURE_UNVERIFIED, label);
          // The line comes right after the privacy sentence, once, and only when nobody was excluded.
          const follow = text.match(/\n\nfollow: (\S+)\n$/);
          assert.ok(follow, `${label}: ${text}`);
          const shown = text.slice(0, follow.index);
          if (verified) {
            assert.ok(shown.endsWith(RUN_PRIVACY_LINE), `${label}: ${text}`);
            assert.equal(text.includes(INDEPENDENCE_NOT_VERIFIED), false, `${label}: ${text}`);
          } else {
            assert.ok(shown.endsWith(`${RUN_PRIVACY_LINE}\n${line}`), `${label}: ${text}`);
            assert.equal(text.split(INDEPENDENCE_NOT_VERIFIED).length, 2, `${label}: ${text}`);
          }
          // The audit line never says yes for a run that excluded nobody.
          const audit = await postMcp(
            ctx,
            { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: follow[1], detail: "provenance" } } },
            { token, deps: { waitMs: 50 } },
          );
          const judge = served || (excluded.includes("openai/*") ? "google/gemini-2.5-pro" : "openai/gpt-5.6-sol");
          assert.equal(
            textOf(audit.json).trim(),
            `Judge: ${judge} · excluded: ${auditCompany} · decorrelated: ${verified ? "yes" : "not verified"} · at: ${AT}`,
            label,
          );
        }

        // A value that is not a name at all is refused before anything is sent, on any client.
        for (const claim of [CLAUDE, NONE]) {
          resetHostedCaches();
          const ctx = world();
          const before = fake.seen.chat.length;
          const refused = await postMcp(
            ctx,
            {
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "grill", arguments: { subject: "Decision: ship the plan.", keep_records: false, quality_check: false, author: "Open AI!" } },
            },
            { token: signJwt(claims(claim)), deps: { ...judgeDeps(fake), waitMs: 20_000 } },
          );
          assert.equal(refused.json.result.isError, true);
          assert.match(textOf(refused.json), /author must be a lowercase model-family name/);
          assert.equal(fake.seen.chat.length, before, "no judge request for a malformed author");
        }

        // /judge: only `from` names who wrote the decision.
        const cookie = `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
        const page = async (ctx, path, body) => {
          const headers = { cookie };
          if (body) headers["content-type"] = "application/x-www-form-urlencoded";
          const res = await handleJudge(
            new Request(`https://grillyour.ai${path}`, { method: body ? "POST" : "GET", headers, body: body ? new URLSearchParams(body).toString() : undefined }),
            { ...ctx, ...judgeDeps(fake), waitMs: 20_000, now: Date.parse(AT) },
          );
          return res.text();
        };
        const decision = "Decision: keep the maple stand on Pine Street.\nI'm 60% sure.";
        // [from, what the judge is told to leave out, the company the page names]
        const pages = [
          ["", [], ""],
          ["banana", [], ""],
          ["cursor", [], ""],
          ["chatgpt", ["openai/*"], "OpenAI"],
          ["claude", ANTHROPIC, "Anthropic"],
          ["gemini", ["google/*"], "Google"],
          ["grok", ["x-ai/*"], "xAI"],
          ["muse", ["meta-llama/*"], "Meta"],
          ["meta", ["meta-llama/*"], "Meta"],
        ];
        serve = "";
        for (const [from, excluded, company] of pages) {
          resetHostedCaches();
          const ctx = world();
          const label = `/judge from=${from || "(none)"}`;
          const shown = await page(ctx, `/judge?q=${encodeURIComponent(decision)}${from ? `&from=${from}` : ""}`);
          const grilled = await page(ctx, "/judge", { q: decision, keep: "no", ...(from ? { from } : {}) });
          assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, excluded, label);
          for (const html of [shown, grilled]) {
            // One line above the button says which it is: a named company left out, or not verified.
            assert.equal(html.includes(`<p class="small">Judge: not from ${company}</p>`), company !== "", `${label}: ${html}`);
            assert.equal(html.includes(`<p class="small">${esc(JUDGE_PAGE_UNVERIFIED_LINE)}</p>`), company === "", `${label}: ${html}`);
            const lineAt = html.indexOf(company ? "Judge: not from" : esc(JUDGE_PAGE_UNVERIFIED_LINE));
            assert.ok(lineAt > 0 && lineAt < html.indexOf("<button"), label);
            assert.equal(html.includes("<script"), false, label);
          }
          const verdict = grilled.match(/<pre id="verdict" class="config">([\s\S]*?)<\/pre>/)?.[1] || "";
          assert.ok(verdict, `${label}: ${grilled}`);
          if (company) {
            assert.ok(verdict.startsWith(esc(ONCE_DISCLOSURE)), `${label}: ${verdict}`);
            assert.equal(grilled.includes(INDEPENDENCE_NOT_VERIFIED), false, `${label}: ${grilled}`);
          } else {
            assert.ok(verdict.startsWith(esc(ONCE_DISCLOSURE_UNVERIFIED)), `${label}: ${verdict}`);
            assert.equal(verdict.includes("different company"), false, `${label}: ${verdict}`);
            assert.ok(verdict.trimEnd().endsWith(esc(`${RUN_PRIVACY_LINE}\n${named("OpenAI")}`)), `${label}: ${verdict}`);
          }
        }

        // A company remembered from this person's connector belongs to another assistant.
        // A later grill over the connector still uses it. /judge does not.
        resetHostedCaches();
        const ctx = world();
        const token = signJwt(claims());
        const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse(AT) };
        await postMcp(
          ctx,
          { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gemini-cli", version: "1" } } },
          { token, userAgent: "node" },
        );
        await postMcp(
          ctx,
          { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill", arguments: { subject: decision, keep_records: false, quality_check: false } } },
          { token, deps, userAgent: "node" },
        );
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, ["google/*"], "the connector remembers the handshake");
        const viaPage = await page(ctx, "/judge", { q: decision });
        assert.deepEqual(fake.seen.chat.at(-1).body.plugins[0].excluded_models, [], "/judge with no from excludes nobody");
        assert.ok(viaPage.includes(esc(JUDGE_PAGE_UNVERIFIED_LINE)), viaPage);
        assert.ok(viaPage.includes(esc(named("OpenAI"))), viaPage);
      } finally {
        await fake.close();
      }
    });

    it("keeps the independence line when the verdict is collected later with grill_result", async () => {
      const fake = await startFakeOpenRouter();
      const backgrounds = [];
      try {
        const ctx = world();
        const token = signJwt(claims());
        const started = await postMcp(
          ctx,
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "grill", arguments: { subject: "Decision: ship the plan.\nI'm 70% sure.", keep_records: false, quality_check: false } },
          },
          { token, deps: { ...judgeDeps(fake), waitMs: 0, backgrounds } },
        );
        const waiting = textOf(started.json);
        assert.equal(waiting.includes(INDEPENDENCE_NOT_VERIFIED), false, "a job id is not a verdict");
        const jobId = waiting.match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)[1];
        await Promise.all(backgrounds);
        const collected = await postMcp(
          ctx,
          { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId } } },
          { token, deps: { waitMs: 500 } },
        );
        const text = textOf(collected.json);
        assert.equal(collected.json.result.isError, false, text);
        assert.equal(text.split("\n")[0], ONCE_DISCLOSURE_UNVERIFIED);
        assert.ok(
          text.trimEnd().endsWith(
            `${RUN_PRIVACY_LINE}\nIndependence not verified: Grill couldn't tell which AI you're using. This judge is from OpenAI. If yours is too, name it next time.`,
          ),
          text,
        );
      } finally {
        await fake.close();
      }
    });

    it("tells the assistant to show the independence line, in the instructions and in the grill tool", () => {
      assert.equal(INDEPENDENCE_RELAY, "If a line that starts with Independence not verified follows the run note, show that line as written.");
      const description = hostedTools().find((tool) => tool.name === "grill").description;
      for (const [where, text] of [["instructions", HOSTED_INSTRUCTIONS], ["grill description", description]]) {
        assert.equal(text.split(INDEPENDENCE_RELAY).length, 2, where);
        // It follows the run-note rule, so the assistant reads it as part of what to show after the verdict.
        assert.ok(text.includes(`Never drop the run note. Never put it before the verdict. ${INDEPENDENCE_RELAY}`), where);
        assert.doesNotMatch(text, /[\u2013\u2014]/, where);
      }
      assert.equal(JUDGE_PAGE_UNVERIFIED_LINE, "Independence not verified: Grill can't tell which company's model wrote this, so no company is ruled out.");
      assert.ok(countWords(JUDGE_PAGE_UNVERIFIED_LINE) <= 25, countWords(JUDGE_PAGE_UNVERIFIED_LINE));
      assert.equal(JUDGE_PAGE_UNVERIFIED_LINE.includes("\n"), false);
    });
  });

  it("leaves the unused ChatGPT choice-capture line out of hosted instructions and verdicts", async () => {
    // ChatGPT's MCP client sends this name (openai-mcp / 1.0.0). The company list already maps it.
    const CHATGPT_NAME = "openai-mcp";
    const CHATGPT_AGENT = "openai-mcp/1.0.0 (ChatGPT)";
    const PICKS = "Going ahead, changing it, dropping it, or not sure yet.";
    const hostedCore = readFileSync(join(ROOT, "scripts/hostedCore.mjs"), "utf8");
    assert.equal(hostedCore.includes("CALL_STEP_LINE"), false);
    assert.equal(hostedCore.includes("Do not show this line"), false);
    assert.equal(HOSTED_INSTRUCTIONS.includes("CALL_STEP_LINE"), false);
    assert.equal(HOSTED_INSTRUCTIONS.includes("Do not show this line"), false);
    assert.equal(HOSTED_INSTRUCTIONS.includes(PICKS), false);
    const description = hostedTools().find((tool) => tool.name === "grill").description;
    assert.equal(description.includes("Do not show this line"), false);
    assert.equal(description.includes(PICKS), false);
    assert.equal(CHATGPT_MCP_CLIENT_NAME, CHATGPT_NAME);
    assert.deepEqual(sourceAppFromClient({ clientInfo: { name: CHATGPT_NAME, version: "1.0.0" } }), { company: "openai", sourceApp: "chatgpt" });
    assert.deepEqual(sourceAppFromClient({ userAgent: CHATGPT_AGENT }), { company: "openai", sourceApp: "chatgpt" });
    const subject = "Decision: delay the shed repaint until spring.\nI'm 70% sure.";
    const usable = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8"));
    const fake = await startFakeOpenRouter({
      chat: (body) => {
        const excluded = body?.plugins?.[0]?.excluded_models || [];
        const model = excluded.some((item) => String(item).startsWith("openai")) ? "google/gemini-2.5-pro" : "openai/gpt-5.6-sol";
        return { text: JSON.stringify({ ...usable, model }) };
      },
    });
    const withoutCallStep = (text) => {
      assert.equal(text.includes("Do not show this line"), false, text);
      assert.equal(text.includes("Do not call grill_decided before they pick"), false, text);
      assert.equal(text.includes(PICKS), false, text);
      assert.equal(text.includes("assistant:"), false, text);
    };
    try {
      const ctx = world();
      const token = signJwt(claims());
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-12-08T15:00:00Z") };
      const headers = { token, userAgent: CHATGPT_AGENT, deps };
      await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: CHATGPT_NAME, version: "1.0.0" } } },
        headers,
      );
      const consent = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill", arguments: { subject, quality_check: false }, _meta: { clientInfo: { name: CHATGPT_NAME, version: "1.0.0" } } } },
        headers,
      );
      assert.match(textOf(consent.json), /Yes \/ No/);
      withoutCallStep(textOf(consent.json));
      assert.equal(fake.seen.chat.length, 0);

      const grill = (id, extra = {}, clientInfo) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: {
          name: "grill",
          arguments: { subject, keep_records: true, quality_check: false, ...extra },
          ...(clientInfo ? { _meta: { clientInfo } } : {}),
        },
      });
      const named = await postMcp(ctx, grill(3, {}, { name: CHATGPT_NAME, version: "1.0.0" }), headers);
      const namedText = textOf(named.json);
      assert.equal(named.json.result.isError, false, namedText);
      assert.ok(namedText.includes("Say 'more', 'options', or your call."), namedText);
      assert.ok(namedText.indexOf(RUN_PRIVACY_LINE) > namedText.indexOf("Say 'more'"), namedText);
      withoutCallStep(namedText);

      const saved = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "grill_decided", arguments: { decided: "delay", confidence: "70%" } } },
        headers,
      );
      assert.match(textOf(saved.json), /Saved\./);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const exported = await handleDecisions(
        new Request("https://grillyour.ai/decisions?export=text&__route=decisions", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      const record = await exported.text();
      const parsed = parseRecords(record);
      assert.equal(parsed[0].decided, "delay");
      assert.equal(parsed[0].confidence, "70%");
      assert.equal(parsed[0].source_app, "chatgpt");
      withoutCallStep(record);
      const list = await handleDecisions(
        new Request("https://grillyour.ai/decisions?__route=decisions", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      assert.equal(list.status, 200);
      const listHtml = await list.text();
      assert.match(listHtml, /Your grills/);
      withoutCallStep(listHtml);

      const oauth = await postMcp(ctx, grill(5), {
        token: signJwt(claims({ redirect_uri: "https://chatgpt.com/backend-api/aip/connectors/mcp/oauth_callback" })),
        userAgent: "node",
        deps,
      });
      const oauthText = textOf(oauth.json);
      assert.equal(oauth.json.result.isError, false, oauthText);
      withoutCallStep(oauthText);

      const claude = await postMcp(ctx, grill(6, {}, { name: "claude-ai", version: "1.0.0" }), {
        token: signJwt(claims()),
        userAgent: "claude-ai",
        deps,
      });
      const claudeText = textOf(claude.json);
      assert.equal(claude.json.result.isError, false, claudeText);
      assert.match(claudeText, /Say 'more', 'options', or your call\./);
      withoutCallStep(claudeText);

      const backgrounds = [];
      const waiting = await postMcp(ctx, grill(7, {}, { name: CHATGPT_NAME, version: "1.0.0" }), {
        ...headers,
        deps: { ...deps, waitMs: 0, backgrounds },
      });
      const waitingText = textOf(waiting.json);
      assert.match(waitingText, /Still grilling/);
      withoutCallStep(waitingText);
      const jobId = waitingText.match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)[1];
      await Promise.all(backgrounds);
      const collected = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId } } },
        { token, deps: { waitMs: 500 } },
      );
      const collectedText = textOf(collected.json);
      assert.equal(collected.json.result.isError, false, collectedText);
      withoutCallStep(collectedText);

      const page = await handleJudge(
        new Request("https://grillyour.ai/judge", {
          method: "POST",
          headers: { cookie: `__session=${session}`, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ q: subject, from: "chatgpt" }).toString(),
        }),
        { ...ctx, ...deps },
      );
      const html = await page.text();
      assert.match(html, /id="verdict"/);
      withoutCallStep(html);
    } finally {
      await fake.close();
    }
  });

  it("adds the Your grills link after the run note only when records are kept", async () => {
    assert.equal(YOUR_GRILLS_FOOTER, "Your saved grills: https://grillyour.ai/decisions");
    assert.equal(YOUR_GRILLS_FOOTER.includes("?"), false);
    assert.doesNotMatch(YOUR_GRILLS_FOOTER, /[\u2013\u2014]/);
    assert.ok(countWords(YOUR_GRILLS_FOOTER) <= 12, YOUR_GRILLS_FOOTER);
    const fake = await startFakeOpenRouter();
    try {
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const depsFor = (fakeRouter) => ({ ...judgeDeps(fakeRouter), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") });
      const grill = (keep) => ({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "grill", arguments: { subject: "Decision: delay the shed repaint until spring.", keep_records: keep, quality_check: false } },
      });

      const keepCtx = world();
      const kept = await postMcp(keepCtx, grill(true), { token, deps: depsFor(fake) });
      const keptText = textOf(kept.json);
      assert.equal(kept.json.result.isError, false, keptText);
      const waitingFooter = yourGrillsFooter(1);
      assert.equal(waitingFooter, "Your saved grills: 1 waiting for your call · https://grillyour.ai/decisions");
      assert.ok(keptText.includes(waitingFooter), keptText);
      assert.ok(keptText.indexOf(waitingFooter) > keptText.indexOf(RUN_PRIVACY_LINE), keptText);
      assert.equal(keptText.split(waitingFooter).length, 2, keptText);
      assert.equal(waitingFooter.includes("?"), false);
      assert.equal(keptText.includes(YOUR_GRILLS_FOOTER), false, keptText);

      const offCtx = world();
      const off = await postMcp(offCtx, grill(false), { token, deps: depsFor(fake) });
      const offText = textOf(off.json);
      assert.equal(off.json.result.isError, false, offText);
      assert.equal(offText.includes("https://grillyour.ai/decisions"), false, offText);
      assert.equal(offText.includes(YOUR_GRILLS_FOOTER), false, offText);
      const follow = offText.match(/follow: (\S+)/)?.[1];
      assert.ok(follow, offText);
      const collected = await postMcp(
        offCtx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: follow } } },
        { token, deps: { waitMs: 500 } },
      );
      const collectedText = textOf(collected.json);
      assert.equal(collected.json.result.isError, false, collectedText);
      assert.equal(collectedText.includes("https://grillyour.ai/decisions"), false, collectedText);
    } finally {
      await fake.close();
    }
  });

  it("asks before the first send, then keeps or skips the record", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const subject = `Decision: ${CANARY}\nI'm 70% sure.`;
      const ask = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject, quality_check: false } } },
        { token, deps: { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") } },
      );
      assert.equal(ask.json.result.isError, false);
      assert.match(textOf(ask.json), /Keep a record of your decisions on your Grill account\? Yes \/ No/);
      assert.ok(textOf(ask.json).includes(CONSENT_TEXT.split("\n")[0]));
      assert.equal(fake.seen.chat.length, 0);
      assert.equal(ctx.writes.some((row) => row.join(" ").includes(CANARY)), false);

      const kept = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill", arguments: { subject, keep_records: true, quality_check: false } } },
        { token, deps: { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") } },
      );
      assert.equal(kept.json.result.isError, false, textOf(kept.json));
      assert.match(textOf(kept.json), /This goes to an outside judge from a different company/);
      assert.match(textOf(kept.json), /Say 'more', 'options', or your call\./);
      assert.doesNotMatch(textOf(kept.json), /grill-record|about \d+ grills of credit left|Quality check/);
      const savedNow = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill_decided", arguments: { decided: "Ship it.", confidence: "70%" } } },
        { token, deps: { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") } },
      );
      assert.match(textOf(savedNow.json), /Saved\./);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const exported = await handleDecisions(
        new Request("https://grillyour.ai/decisions?export=text&__route=decisions", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      const parsed = parseRecords(await exported.text());
      assert.equal(parsed[0].source_app, "claude");
      assert.equal(parsed[0].title, CANARY);
      assert.equal(parsed[0].decided, "Ship it.");
      assert.equal(parsed[0].confidence, "70%");
      assert.equal(ctx.writes.some((row) => row.join(" ").includes(CANARY)), false);
      assert.equal(ctx.writes.some((row) => row.join(" ").includes(USER_KEY)), false);
      assert.equal(ctx.writes.some((row) => row.join(" ").includes("headline number")), false);

      const offCtx = world({ sub: "user_invitee" });
      const offToken = signJwt(claims());
      const off = await postMcp(
        offCtx,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "grill", arguments: { subject: "Decision: skip the notes.", keep_records: false, quality_check: false } },
        },
        { token: offToken, deps: { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") } },
      );
      assert.match(textOf(off.json), /Say 'more', 'options', or your call\./);
      assert.doesNotMatch(textOf(off.json), /credit left|grill-record/);
      assert.equal(offCtx.writes.some((row) => row[0] === "SET" && row[1].includes(":record:")), false);
    } finally {
      await fake.close();
    }
  });

  it("shows the note under the records question, in chat and on /judge, before anything is sent", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const subject = `Decision: ${CANARY}\nI'm 70% sure.`;
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-11-13T15:00:00Z") };
      const ask = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject } } },
        { token, deps },
      );
      const reply = textOf(ask.json);
      assert.equal(reply, CONSENT_TEXT);
      const [question, gap, note] = reply.split("\n");
      assert.equal(question, RECORDS_QUESTION);
      assert.equal(gap, "");
      assert.equal(note, RECORDS_NOTE);
      // Still one question. The note tells; it does not ask.
      assert.equal(reply.split("?").length, 2, reply);
      // The note is read before the decision goes anywhere: no judge call, and nothing written from it.
      assert.equal(fake.seen.chat.length, 0);
      assert.equal(ctx.writes.some((row) => row.join(" ").includes(CANARY)), false);

      // The same account on /judge, still unanswered: the question, the note under it, then the buttons.
      const cookie = `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
      const judgePage = async (path, body) => {
        const headers = { cookie };
        if (body) headers["content-type"] = "application/x-www-form-urlencoded";
        const res = await handleJudge(
          new Request(`https://grillyour.ai${path}`, { method: body ? "POST" : "GET", headers, body: body ? new URLSearchParams(body).toString() : undefined }),
          { ...ctx, ...deps },
        );
        return res.text();
      };
      const shown = await judgePage(`/judge?q=${encodeURIComponent(subject)}&from=claude`);
      const words = RECORDS_NOTE.slice(0, RECORDS_NOTE.length - DATA_FLOW_URL.length);
      const noteHtml = `<p class="small">${esc(words)}<a href="${DATA_FLOW_URL}">${DATA_FLOW_URL}</a></p>`;
      assert.ok(shown.includes(`<p>${esc(RECORDS_QUESTION)}</p>`), shown);
      assert.ok(shown.includes(noteHtml), shown);
      assert.ok(shown.indexOf(esc(RECORDS_QUESTION)) < shown.indexOf(noteHtml));
      assert.ok(shown.indexOf(noteHtml) < shown.indexOf('<button type="submit" name="keep" value="yes">'));
      assert.equal(shown.includes("<script"), false);
      assert.equal(fake.seen.chat.length, 0, "opening the page sends nothing");

      // Once they answer, the question and the note are not shown again.
      const grilled = await judgePage("/judge", { q: subject, keep: "no", from: "claude" });
      assert.match(grilled, /<pre id="verdict" class="config">/);
      assert.equal(fake.seen.chat.length, 1);
      assert.equal(grilled.includes(esc(RECORDS_QUESTION)), false);
      assert.equal(grilled.includes(esc(words)), false, "the note is not shown again");
      // The once-only line on this first verdict links the same page. Nothing else on it does.
      assert.ok(grilled.includes(esc(ONCE_DISCLOSURE)), "the link named Claude, so the once-only line is the full one");
      const withoutOnce = grilled.replace(esc(ONCE_DISCLOSURE), "");
      assert.equal(withoutOnce.includes(DATA_FLOW_URL), false);
      const again = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: a second one.", quality_check: false } } },
        { token, deps },
      );
      assert.equal(textOf(again.json).includes(RECORDS_QUESTION), false);
      assert.equal(textOf(again.json).includes(DATA_FLOW_URL), false);
    } finally {
      await fake.close();
    }
  });

  it("saves a quick take when the choice has no confidence", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-11T15:00:00Z") };
      const grilled = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "grill", arguments: { subject: "drop the free tier?", keep_records: true, quality_check: false } },
        },
        { token, deps },
      );
      const shown = textOf(grilled.json);
      assert.equal(grilled.json.result.isError, false, shown);
      assert.equal(LOCAL_DISCLOSURE, ONCE_DISCLOSURE);
      assert.equal(ONCE_DISCLOSURE.includes("\n"), false);
      assert.ok(countWords(ONCE_DISCLOSURE) <= 25, countWords(ONCE_DISCLOSURE));
      assert.ok(countWords(ONCE_DISCLOSURE) >= 12, countWords(ONCE_DISCLOSURE));
      assert.doesNotMatch(ONCE_DISCLOSURE, /Jev|TypeSafe|credit/i);
      assert.equal(shown.split("\n")[0], ONCE_DISCLOSURE);
      assert.match(shown, /^Quick take, on thin input:/m);
      assert.doesNotMatch(shown, /Needs facts|Jev|TypeSafe/);
      const more = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { detail: "more" } } },
        { token, deps },
      );
      assert.equal(more.json.result.isError, false, textOf(more.json));
      assert.ok(countWords(textOf(more.json)) <= 80, countWords(textOf(more.json)));
      const options = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill_result", arguments: { detail: "options" } } },
        { token, deps },
      );
      assert.equal(options.json.result.isError, false, textOf(options.json));
      assert.ok(countWords(textOf(options.json)) <= 80, countWords(textOf(options.json)));
      const saved = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "grill_decided", arguments: { decided: "do it" } } },
        { token, deps },
      );
      const confirm = textOf(saved.json).trim();
      assert.equal(saved.json.result.isError, false, confirm);
      assert.equal(confirm, "Saved. Look-back 25 Oct. Your grills: https://grillyour.ai/decisions");
      assert.match(confirm, /grills/);
      assert.match(confirm, /https:\/\/grillyour\.ai\/decisions/);
      assert.doesNotMatch(confirm, /confidence|%|grill-record|how sure/i);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const exported = await handleDecisions(
        new Request("https://grillyour.ai/decisions?export=text&__route=decisions", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      const parsed = parseRecords(await exported.text());
      assert.equal(parsed.length, 1);
      assert.equal(parsed[0].decided, "do it");
      assert.equal(parsed[0].confidence, "");
      assert.equal(parsed[0].verdict, "quick take");
    } finally {
      await fake.close();
    }
  });

  it("at the running cap, waits, then tells the assistant to retry without asking for a job id", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.memory.command(["SET", identKeyFor(ctx.env, "user_invitee"), "g_running"]);
      for (const id of ["a", "b", "c"]) ctx.memory.command(["SADD", "grill:hosted:running:g_running", id]);
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const res = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "grill", arguments: { subject: "Decision: drop the free tier? Paid users cover support.", keep_records: false, quality_check: false } },
        },
        { token, deps: { ...judgeDeps(fake), waitMs: 300 } },
      );
      assert.equal(res.json.result.isError, true);
      assert.match(textOf(res.json), /Wait about 2 minutes, then call grill again yourself/);
      assert.match(textOf(res.json), /Do not ask the person for a job id/);
      assert.doesNotMatch(textOf(res.json), /grill_result/);
      assert.equal(fake.seen.chat.length, 0);
    } finally {
      await fake.close();
    }
  });

  it("returns a job id, stores ciphertext, and deletes it on grill_result", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const fake = await startFakeOpenRouter({
      chat: () => gate.then(() => ({ text: readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8") })),
    });
    const backgrounds = [];
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const pending = postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "grill", arguments: { subject: `Decision: ${CANARY}`, keep_records: true, quality_check: false } },
        },
        { token, deps: { ...judgeDeps(fake), waitMs: 40, backgrounds, now: Date.parse("2026-10-03T15:00:00Z") } },
      );
      await new Promise((resolve) => setTimeout(resolve, 80));
      const started = await pending;
      const jobId = textOf(started.json).match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)[1];
      const still = `Still grilling (job ${jobId}). Before you reply to the person, call grill_result again right now with job_id "${jobId}". Do not ask the person to check. That call waits up to 45 seconds, then returns the report or this same line.`;
      assert.equal(textOf(started.json), still);
      assert.equal(still.includes("1–3"), false);
      assert.equal(still.includes("minute"), false);
      const stillRunning = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId } } },
        { token, deps: { waitMs: 20 } },
      );
      assert.equal(textOf(stillRunning.json), still);
      const credential = parseJobCredential(jobId);
      release();
      await Promise.all(backgrounds);
      const stored = ctx.writes.filter((row) => row[0] === "SET" && row[1].includes(":job:"));
      assert.ok(stored.length >= 1);
      assert.equal(stored.some((row) => row.join(" ").includes(CANARY) || row.join(" ").includes("headline number")), false);
      const cipher = stored.at(-1)[2];
      const opened = JSON.parse(decryptString(cipher, credential.key));
      assert.match(opened.text, /headline number|Shaky|Needs facts/);
      const collected = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId } } },
        { token, deps: { waitMs: 500 } },
      );
      assert.match(textOf(collected.json), /Say 'more', 'options', or your call\./);
      assert.doesNotMatch(textOf(collected.json), /credit left|grill-record/);
      const again = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId, detail: "more" } } },
        { token, deps: { waitMs: 50 } },
      );
      assert.equal(again.json.result.isError, false, textOf(again.json));
      assert.match(textOf(again.json), /challenge|Cheap test|flip/i);
    } finally {
      release();
      await fake.close();
    }
  });

  it("links a supersedes chain, exports, deletes, and records look-back and decided in the person's words", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-01-10T15:00:00Z") };
      const first = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "grill", arguments: { subject: "Decision: Hire contractor\nI'm 60% sure.", keep_records: true, quality_check: false } },
        },
        { token, deps },
      );
      assert.equal(first.json.result.isError, false, textOf(first.json));
      const choseFirst = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "grill_decided", arguments: { decided: "Hire the contractor.", confidence: "60%" } } },
        { token, deps },
      );
      assert.match(textOf(choseFirst.json), /Saved\./);
      const second = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "grill",
            arguments: {
              subject: "Decision: Hire in house\nI'm 55% sure.",
              keep_records: true,
              quality_check: false,
              supersedes: "2026-01-10 Hire contractor",
              changed: "evidence — the pilot failed",
            },
          },
        },
        { token, deps: { ...deps, now: Date.parse("2026-02-01T15:00:00Z") } },
      );
      assert.doesNotMatch(textOf(second.json), /supersedes:|grill-record|superseded-by:/);
      const choseSecond = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "grill_decided", arguments: { decided: "We hired in house.", confidence: "55%" } },
        },
        { token, deps: { ...deps, now: Date.parse("2026-02-01T15:00:00Z") } },
      );
      assert.match(textOf(choseSecond.json), /Saved\./);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const page = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${session}` } }), ctx);
      const html = await page.text();
      assert.match(html, /Hire contractor/);
      assert.match(html, /Hire in house/);
      const chainHref = html.match(/href="(\/decisions\?id=[^"]+)"[^>]*>Hire in house/)?.[1];
      const chainPage = await handleDecisions(new Request(`https://grillyour.ai${chainHref}`, { headers: { cookie: `__session=${session}` } }), ctx);
      assert.match(await chainPage.text(), /Replaces 10 Jan Hire contractor/);
      assert.doesNotMatch(html, /flip-flop|consistency score/i);
      assert.match(html, /A look-back is due 14 days after you choose/);
      assert.doesNotMatch(html, /\d+ decisions · \d+% looked back/);
      assert.doesNotMatch(html, /Your habits/);
      assert.doesNotMatch(html, new RegExp(USER_KEY));
      const exported = await handleDecisions(
        new Request("https://grillyour.ai/decisions?export=text&__route=decisions", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      const blocks = await exported.text();
      assert.equal(parseRecords(blocks).length, 2);
      assert.match(blocks, /source_app: claude/);
      const asJson = await handleDecisions(
        new Request("https://grillyour.ai/decisions?__route=decisions&export=json", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      const rows = JSON.parse(await asJson.text());
      assert.equal(rows.length, 2);
      const decided = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill_decided", arguments: { record_ref: "2026-02-01 Hire in house", decided: "We hired in house." } } },
        { token },
      );
      assert.match(textOf(decided.json), /Saved\./);
      const empty = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "grill_decided", arguments: { record_ref: "2026-02-01 Hire in house", decided: "   " } } },
        { token },
      );
      assert.equal(empty.json.result.isError, true);
      // Both calls are due by 1 March: the first one, and the one that replaced it. An answer
      // with no title could be about either, so it is saved on neither.
      const readJson = async () =>
        JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: `__session=${session}` } }), ctx)).text());
      const lookAt = (id, happened) =>
        postMcp(ctx, { jsonrpc: "2.0", id, method: "tools/call", params: { name: "grill_look_back", arguments: { happened } } }, { token, deps: { now: Date.parse("2026-03-01T15:00:00Z") } });
      const unnamed = await lookAt(5, "came_true: yes\nhappened: The in-house hire started.");
      assert.match(textOf(unnamed.json), /^Nothing was saved\./);
      assert.match(textOf(unnamed.json), /Hire contractor \(due 24 Jan\)/);
      assert.match(textOf(unnamed.json), /Hire in house \(due 15 Feb\)/);
      assert.equal((await readJson()).some((row) => row.lookback), false);
      const look = await lookAt(6, "title: Hire in house\ncame_true: yes\nhappened: The in-house hire started.");
      assert.match(textOf(look.json), /Look back/);
      const after = await readJson();
      assert.deepEqual(
        after.map((row) => [row.block.match(/^title: (.*)$/m)[1], row.lookback?.happened || ""]),
        [
          ["Hire contractor", ""],
          ["Hire in house", "came_true: yes happened: The in-house hire started."],
        ],
      );
      const id = after.find((row) => row.block.includes("Hire in house")).id;
      const removed = await handleDecisions(
        new Request("https://grillyour.ai/decisions", {
          method: "POST",
          headers: { cookie: `__session=${session}`, "content-type": "application/x-www-form-urlencoded" },
          body: `action=delete-chain&id=${id}&confirm=delete`,
        }),
        ctx,
      );
      assert.equal(removed.status, 303);
      const left = JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: `__session=${session}` } }), ctx)).text());
      assert.equal(left.length, 0);
    } finally {
      await fake.close();
    }
  });

  it("records who proposed a call and the challenge that changed it, and shows where calls changed", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-03T15:00:00Z") };
      const grilled = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: Switch vendor now", keep_records: true, quality_check: false } } },
        { token, deps },
      );
      assert.equal(grilled.json.result.isError, false, textOf(grilled.json));
      const chose = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "grill_decided", arguments: { decided: "Trial two weeks first.", proposed_by: "ai", after: "1" } },
        },
        { token, deps },
      );
      assert.match(textOf(chose.json), /Saved\./);
      const changes = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill_look_back", arguments: { view: "changes" } } },
        { token, deps },
      );
      const text = textOf(changes.json);
      assert.match(text, /## What changed/);
      assert.match(text, /Read from the records you chose to keep/);
      assert.match(text, /\*\*Switch vendor now\*\* \(AI suggestion\)\. Before: "Switch vendor now", as brought to the grill\. After: "Trial two weeks first\.", after challenge 1\./);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const exported = await handleDecisions(
        new Request("https://grillyour.ai/decisions?export=text&__route=decisions", { headers: { cookie: `__session=${session}` } }),
        ctx,
      );
      const [parsed] = parseRecords(await exported.text());
      assert.equal(parsed.proposed_by, "ai");
      assert.equal(parsed.decided, "Trial two weeks first. | after challenge 1");
      const html = await (await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${session}` } }), ctx)).text();
      assert.match(html, /1 of 1 grill changed the call/);
      const impactSection = html.slice(html.indexOf('<section id="impact">'), html.indexOf("</section>", html.indexOf('<section id="impact">')));
      assert.match(impactSection, /<strong>Switch vendor now<\/strong> \(AI suggestion\)/, "change examples sit in the impact block");
      assert.equal(html.includes("<h2>Where your calls changed</h2>"), false, "no second changes section");
      const href = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      const detail = await (await handleDecisions(new Request(`https://grillyour.ai${href}`, { headers: { cookie: `__session=${session}` } }), ctx)).text();
      assert.match(detail, /You marked this as changed after a challenge/);
      assert.match(detail, />Held up</);
      assert.doesNotMatch(html, /saved you|streak/i);
    } finally {
      await fake.close();
    }
  });

  it("creates one starter key, hides it, and says so when credit is gone", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: first.", keep_records: false, quality_check: false } } },
        { token, deps },
      );
      await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: second.", keep_records: false, quality_check: false } } },
        { token, deps },
      );
      assert.equal(ctx.management.creates.length, 1);
      assert.equal(ctx.management.creates[0].name.includes("@"), false);
      assert.equal(ctx.management.creates[0].name.includes("invitee"), false);
      assert.equal(ctx.management.creates[0].limit, 5);
      const secondUser = signJwt(claims({ sub: "user_second", redirect_uri: CLAUDE_WEB_REDIRECT }));
      const shared = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: same email.", keep_records: false, quality_check: false } } },
        { token: secondUser, deps },
      );
      // Same verified email, another sign-in ID: the same person, still one starter key.
      assert.notEqual(textOf(shared.json), EMAIL_CLAIMED_TEXT);
      assert.doesNotMatch(textOf(shared.json), /already set up with Grill on another sign-in/);
      assert.equal(personOf(ctx, "user_second"), personOf(ctx));
      assert.equal(ctx.management.creates.length, 1);
      resetHostedCaches();
      ctx.management.usage = 1;
      const before = fake.seen.chat.length;
      const empty = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: no credit.", keep_records: false, quality_check: false } } },
        { token, deps },
      );
      assert.equal(textOf(empty.json), OUT_OF_CREDIT);
      assert.equal(fake.seen.chat.length, before);
      assert.equal(JSON.stringify(empty.json).includes(USER_KEY), false);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: `__session=${session}` } }), ctx);
      const html = await account.text();
      assert.equal(html.includes(USER_KEY), false);
      // The account page shows the same sentence the tool returned, and it no longer says "credit".
      assert.ok(html.includes(esc(OUT_OF_CREDIT)), "the account page shows the limit sentence");
      assert.match(OUT_OF_CREDIT, /^You've hit this month's limit on the key for your account, so this one didn't run\./);
      assert.doesNotMatch(html, /grill credit/i);
      const gone = await handleAccount(
        new Request("https://grillyour.ai/account", {
          method: "POST",
          headers: { cookie: `__session=${session}`, "content-type": "application/x-www-form-urlencoded" },
          body: "action=delete-account&confirm=delete",
        }),
        ctx,
      );
      assert.equal(gone.status, 303);
      assert.match(gone.headers.get("location"), /\/account\?deleted=1$/);
      assert.match(await (await handleAccount(new Request(gone.headers.get("location")), ctx)).text(), /account is deleted/);
      assert.equal(ctx.management.removed.length, 1);
      assert.equal(ctx.management.removedUsers, 1);
      assert.equal(ctx.management.deletedUser, "user_invitee");
      assert.equal(personOf(ctx), null);
      const emailHash = createHash("sha256").update("invitee@example.com").digest("hex");
      assert.equal(ctx.memory.command(["GET", `grill:hosted:person:${emailHash}`]), null);
    } finally {
      await fake.close();
    }
  });

  it("stops people who are not on the allowlist before a grill", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world({ email: "other@example.com" });
      const token = signJwt(claims({ sub: "user_other", redirect_uri: CLAUDE_WEB_REDIRECT }));
      const { json } = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: not invited.", keep_records: true, quality_check: false } } },
        { token, deps: { ...judgeDeps(fake), waitMs: 20_000 } },
      );
      assert.equal(textOf(json), inviteOnlyText("https://mcp.example"));
      assert.match(textOf(json), /https:\/\/mcp\.example\/redeem/);
      assert.equal(fake.seen.chat.length, 0);
      assert.equal(ctx.management.creates.length, 0);
    } finally {
      await fake.close();
    }
  });
});

const AGENT_TOKEN = "tok_agent_owner_lookup_do_not_log";
const OWNER_EMAIL = "owner.person@example.com";
const AGENTID_USERINFO = "https://auth.agentid.com/v0/userinfo";

function clerkPerson({ id, email, agent = false, verified = true }) {
  return {
    id,
    primary_email_address_id: "idn_1",
    email_addresses: [{ id: "idn_1", email_address: email, verification: { status: verified ? "verified" : "unverified" } }],
    external_accounts: agent ? [{ provider: "oauth_agentid", verification: { strategy: "oauth_agentid", status: "verified" } }] : [],
  };
}

function tokenPayload(token = AGENT_TOKEN, scopes = ["openid", "email", "profile", "owner_email"]) {
  return { data: [{ object: "oauth_access_token", provider: "oauth_agentid", token, scopes }], total_count: 1 };
}

function agentCtx(users, { tokens = {}, userinfo = Response.json({}) } = {}) {
  const ctx = world();
  ctx.env.GRILL_HOSTED_ALLOWLIST = OWNER_EMAIL;
  const calls = [];
  const inner = ctx.fetch;
  ctx.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = init.method || "GET";
    calls.push(u);
    if (u.includes("/oauth_access_tokens/oauth_agentid")) {
      const id = decodeURIComponent(new URL(u).pathname.split("/")[3]);
      const spec = tokens[id];
      if (spec instanceof Response) return spec;
      if (spec) return Response.json(spec);
      return Response.json({ data: [], total_count: 0 });
    }
    if (u === AGENTID_USERINFO) {
      if (typeof userinfo === "function") return userinfo(init);
      return userinfo;
    }
    if (u.startsWith("https://api.clerk.com/v1/users/") && method === "GET") {
      const id = decodeURIComponent(new URL(u).pathname.split("/")[3]);
      if (users[id]) return Response.json(users[id]);
    }
    return inner(url, init);
  };
  ctx.calls = calls;
  return ctx;
}

function askGrill(id = 1) {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name: "grill", arguments: { subject: "Decision: ask." } } };
}

function userinfoCalls(ctx) {
  return ctx.calls.filter((url) => url === AGENTID_USERINFO).length;
}

async function storedAccount(ctx, sub) {
  const id = ctx.memory.command(["GET", identKeyFor(ctx.env, sub)]);
  if (!id) return null;
  const raw = await ctx.redis(["GET", `grill:hosted:acct:${id}`]);
  return raw ? JSON.parse(raw) : null;
}

describe("AgentID owner email", () => {
  beforeEach(() => resetHostedCaches());

  it("allows an agent whose own verified email is on the list, without asking AgentID", async () => {
    const ctx = agentCtx(
      { user_invitee: clerkPerson({ id: "user_invitee", email: "invitee@example.com", agent: true }) },
      { tokens: { user_invitee: tokenPayload() }, userinfo: Response.json({ owner_email: "nope@example.com", owner_email_verified: true }) },
    );
    ctx.env.GRILL_HOSTED_ALLOWLIST = "invitee@example.com";
    const { json } = await postMcp(ctx, askGrill(), { token: signJwt(claims({ sub: "user_invitee" })) });
    assert.equal(textOf(json), CONSENT_TEXT);
    assert.equal(userinfoCalls(ctx), 0);
    assert.equal(ctx.calls.some((url) => url.includes("/oauth_access_tokens/")), false);
    assert.equal(ctx.management.creates.length, 1);
  });

  it("allows an agent when the verified owner email is on the list", async () => {
    const errors = [];
    const orig = console.error;
    console.error = (...args) => {
      errors.push(args.map((part) => String(part)).join(" "));
    };
    try {
      const ctx = agentCtx(
        { user_agent: clerkPerson({ id: "user_agent", email: "agent.one@inbox.example", agent: true }) },
        {
          tokens: { user_agent: tokenPayload() },
          userinfo: Response.json({ owner_email: `  ${OWNER_EMAIL.toUpperCase()}  `, owner_email_verified: true }),
        },
      );
      const { json } = await postMcp(ctx, askGrill(), { token: signJwt(claims({ sub: "user_agent" })) });
      assert.equal(textOf(json), CONSENT_TEXT);
      assert.equal(json.result.isError, false);
      assert.equal(userinfoCalls(ctx), 1);
      assert.equal(ctx.management.creates.length, 1);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_agent", exp: Math.floor(Date.now() / 1000) + 3600 });
      const page = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: `__session=${session}` } }), ctx);
      const html = await page.text();
      assert.equal(page.status, 200);
      assert.match(html, /agent\.one@inbox\.example/);
      assert.equal(html.includes(OWNER_EMAIL), false);
      assert.equal(html.includes(AGENT_TOKEN), false);
      assert.equal(JSON.stringify(ctx.writes).includes(AGENT_TOKEN), false);
      assert.equal(errors.some((line) => line.includes(OWNER_EMAIL) || line.includes(AGENT_TOKEN)), false);
      const row = await storedAccount(ctx, "user_agent");
      assert.equal(row.human, OWNER_EMAIL);
      assert.equal(row.email, "agent.one@inbox.example");
    } finally {
      console.error = orig;
    }
  });

  it("denies an unverified, missing, or unlisted owner email, and a missing token or scope", async () => {
    const cases = [
      ["unverified", Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: false }), tokenPayload(), 1],
      ["verified flag is not boolean true", Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: "true" }), tokenPayload(), 1],
      ["missing email", Response.json({ owner_email_verified: true }), tokenPayload(), 1],
      ["not listed", Response.json({ owner_email: "stranger@example.com", owner_email_verified: true }), tokenPayload(), 1],
      ["missing token", Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: true }), { data: [], total_count: 0 }, 0],
      ["missing scope", Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: true }), tokenPayload(AGENT_TOKEN, ["openid", "email", "profile"]), 0],
    ];
    for (const [label, userinfo, tokens, infoCalls] of cases) {
      resetHostedCaches();
      const ctx = agentCtx(
        { user_agent: clerkPerson({ id: "user_agent", email: "agent.one@inbox.example", agent: true }) },
        { tokens: { user_agent: tokens }, userinfo },
      );
      const { json } = await postMcp(ctx, askGrill(), { token: signJwt(claims({ sub: "user_agent" })) });
      assert.equal(textOf(json), inviteOnlyText("https://mcp.example"), label);
      assert.equal(json.result.isError, true, label);
      assert.equal(userinfoCalls(ctx), infoCalls, label);
      assert.equal(ctx.management.creates.length, 0, label);
      assert.equal(JSON.stringify(json).includes(AGENT_TOKEN), false, label);
      assert.equal(JSON.stringify(json).includes(OWNER_EMAIL), false, label);
    }
  });

  it("denies when the owner lookup fails, and remembers the miss", async () => {
    const down = agentCtx(
      { user_agent: clerkPerson({ id: "user_agent", email: "agent.one@inbox.example", agent: true }) },
      { tokens: { user_agent: tokenPayload() }, userinfo: () => { throw new Error("agentid down"); } },
    );
    const first = await postMcp(down, askGrill(1), { token: signJwt(claims({ sub: "user_agent" })) });
    const second = await postMcp(down, askGrill(2), { token: signJwt(claims({ sub: "user_agent" })) });
    assert.equal(textOf(first.json), inviteOnlyText("https://mcp.example"));
    assert.equal(textOf(second.json), inviteOnlyText("https://mcp.example"));
    assert.equal(userinfoCalls(down), 1);
    assert.equal(down.management.creates.length, 0);
    assert.equal(first.res.status, 200);

    resetHostedCaches();
    const clerkDown = agentCtx(
      { user_agent: clerkPerson({ id: "user_agent", email: "agent.one@inbox.example", agent: true }) },
      { tokens: { user_agent: new Response("no", { status: 502 }) }, userinfo: Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: true }) },
    );
    const denied = await postMcp(clerkDown, askGrill(), { token: signJwt(claims({ sub: "user_agent" })) });
    assert.equal(textOf(denied.json), inviteOnlyText("https://mcp.example"));
    assert.equal(userinfoCalls(clerkDown), 0);
    assert.equal(clerkDown.management.creates.length, 0);
  });

  it("remembers a verified owner so the next request does not call Clerk or AgentID again", async () => {
    const ctx = agentCtx(
      { user_agent: clerkPerson({ id: "user_agent", email: "agent.one@inbox.example", agent: true }) },
      { tokens: { user_agent: [{ token: AGENT_TOKEN, provider: "oauth_agentid", scopes: "openid email profile owner_email" }] }, userinfo: Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: true }) },
    );
    const token = signJwt(claims({ sub: "user_agent" }));
    const first = await postMcp(ctx, askGrill(1), { token });
    const tokenCalls = ctx.calls.filter((url) => url.includes("/oauth_access_tokens/")).length;
    const infoCalls = userinfoCalls(ctx);
    const second = await postMcp(ctx, askGrill(2), { token });
    assert.equal(textOf(first.json), CONSENT_TEXT);
    assert.equal(textOf(second.json), CONSENT_TEXT);
    assert.equal(tokenCalls, 1);
    assert.equal(infoCalls, 1);
    assert.equal(ctx.calls.filter((url) => url.includes("/oauth_access_tokens/")).length, 1);
    assert.equal(userinfoCalls(ctx), 1);
    const sets = ctx.writes.filter((row) => row[0] === "SET" && row[1] === "grill:hosted:owner:user_agent");
    assert.equal(sets.length, 1);
    assert.equal(sets[0][2], OWNER_EMAIL);
    assert.equal(sets[0][3], "EX");
    assert.equal(sets[0][4], "600");
    assert.equal(ctx.management.creates.length, 1);
  });

  it("lets two agents of one owner share one starter key, and a borrowing delete leaves that key", async () => {
    const users = {
      user_agent_a: clerkPerson({ id: "user_agent_a", email: "agent.a@inbox.example", agent: true }),
      user_agent_b: clerkPerson({ id: "user_agent_b", email: "agent.b@inbox.example", agent: true }),
    };
    const ctx = agentCtx(users, {
      tokens: { user_agent_a: tokenPayload(), user_agent_b: tokenPayload() },
      userinfo: () => Response.json({ owner_email: OWNER_EMAIL, owner_email_verified: true }),
    });
    const first = await postMcp(ctx, askGrill(1), { token: signJwt(claims({ sub: "user_agent_a" })) });
    const second = await postMcp(ctx, askGrill(2), { token: signJwt(claims({ sub: "user_agent_b" })) });
    assert.equal(textOf(first.json), CONSENT_TEXT);
    assert.equal(textOf(second.json), CONSENT_TEXT);
    assert.equal(ctx.management.creates.length, 1);
    const holder = await storedAccount(ctx, "user_agent_a");
    const borrower = await storedAccount(ctx, "user_agent_b");
    assert.equal(holder.human, OWNER_EMAIL);
    assert.equal(borrower.human, OWNER_EMAIL);
    assert.equal(borrower.capFrom, personOf(ctx, "user_agent_a"));
    assert.equal(borrower.keyHash, holder.keyHash);
    assert.ok(borrower.keyHash);
    const session = signJwt({ iss: "https://clerk.example.test", sub: "user_agent_b", exp: Math.floor(Date.now() / 1000) + 3600 });
    const gone = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__session=${session}`, "content-type": "application/x-www-form-urlencoded" },
        body: "action=delete-account&confirm=delete",
      }),
      ctx,
    );
    assert.equal(gone.status, 303);
    assert.match(gone.headers.get("location"), /\/account\?deleted=1$/);
    assert.match(await (await handleAccount(new Request(gone.headers.get("location")), ctx)).text(), /account is deleted/);
    assert.equal(ctx.management.removed.length, 0);
    const still = await storedAccount(ctx, "user_agent_a");
    assert.equal(still.keyHash, holder.keyHash);
    assert.equal(await storedAccount(ctx, "user_agent_b"), null);
  });
});

describe("one hosted function", () => {
  it("answers DELETE with 405 on the pages, and 404 while hosted is off", async () => {
    const ctx = world();
    for (const call of [
      handleAccount(new Request("https://grillyour.ai/account?__route=account", { method: "DELETE" }), ctx),
      handleDecisions(new Request("https://grillyour.ai/decisions?__route=decisions", { method: "DELETE" }), ctx),
      handleProtectedResource(new Request("https://mcp.example/.well-known/oauth-protected-resource?__route=prm", { method: "DELETE" }), ctx),
    ]) {
      const res = await call;
      assert.equal(res.status, 405);
      assert.equal(res.headers.get("allow"), "GET, POST");
    }
    const off = { ...ctx, env: { ...ctx.env, GRILL_HOSTED: "" } };
    const dark = await handleAccount(new Request("https://grillyour.ai/account", { method: "DELETE" }), off);
    assert.equal(dark.status, 404);
  });

  it("ignores __route on the sign-in return and on a query token", async () => {
    const ctx = world();
    const back = await handleAccount(new Request("https://grillyour.ai/account?__route=account"), ctx);
    assert.equal(back.status, 302);
    const loc = new URL(back.headers.get("location"));
    assert.equal(loc.origin, "https://accounts.example.test");
    assert.equal(loc.pathname, "/sign-in");
    assert.equal(loc.searchParams.get("redirect_url"), "https://grillyour.ai/account?from=signin");
    const token = signJwt(claims());
    const poisoned = await handleMcp(
      new Request(`${RESOURCE}?__route=mcp&access_token=${token}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      ctx,
    );
    assert.equal(poisoned.status, 401);
    const routed = await handleMcp(
      new Request(`${RESOURCE}?__route=mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      }),
      ctx,
    );
    assert.equal(routed.status, 200);
  });

  it("sends signed-out account pages to the Account Portal, and does not loop", async () => {
    const cases = [
      ["https://named-animal-12.clerk.accounts.dev", "https://named-animal-12.accounts.dev"],
      ["https://clerk.grillyour.ai/", "https://accounts.grillyour.ai"],
      ["https://foo.clerk.accountsstage.dev", "https://foo.accountsstage.dev"],
    ];
    for (const [issuer, portal] of cases) {
      const ctx = world();
      ctx.env.CLERK_ISSUER = issuer;
      const res = await handleAccount(new Request("https://grillyour.ai/account"), ctx);
      assert.equal(res.status, 302);
      const loc = new URL(res.headers.get("location"));
      assert.equal(loc.origin, portal);
      assert.equal(loc.pathname, "/sign-in");
      assert.equal(loc.searchParams.get("redirect_url"), "https://grillyour.ai/account?from=signin");
      assert.equal(loc.hostname.includes("clerk."), false);
    }

    const decisions = world();
    decisions.env.CLERK_ISSUER = "https://clerk.grillyour.ai";
    const listed = await handleDecisions(new Request("https://preview.example/decisions"), decisions);
    const listedLoc = new URL(listed.headers.get("location"));
    assert.equal(listedLoc.origin, "https://accounts.grillyour.ai");
    assert.equal(listedLoc.searchParams.get("redirect_url"), "https://preview.example/decisions?from=signin");

    const custom = world();
    custom.env.CLERK_ISSUER = "https://named-animal-12.clerk.accounts.dev";
    custom.env.CLERK_SIGN_IN_URL = "https://accounts.custom.test/enter";
    const overridden = await handleAccount(new Request("https://grillyour.ai/account"), custom);
    const overLoc = new URL(overridden.headers.get("location"));
    assert.equal(overLoc.origin, "https://accounts.custom.test");
    assert.equal(overLoc.pathname, "/enter");
    assert.equal(overLoc.searchParams.get("redirect_url"), "https://grillyour.ai/account?from=signin");

    const unknown = world();
    unknown.env.CLERK_ISSUER = "https://fapi.example.test";
    const unset = await handleAccount(new Request("https://grillyour.ai/account"), unknown);
    assert.equal(unset.status, 200);
    const unsetHtml = await unset.text();
    assert.match(unsetHtml, /Sign-in isn't set up/);
    assert.doesNotMatch(unsetHtml, /Clerk|CLERK_|allowed origins/);
    assert.match(unsetHtml, /href="\/">Back to Grill/);
    assert.equal(unset.headers.get("location"), null);

    // Back from sign-in with no session: the handshake is tried first, once.
    const returned = world();
    const first = await handleDecisions(new Request("https://grillyour.ai/decisions?from=signin"), returned);
    assert.equal(first.status, 307);
    assert.match(first.headers.get("location"), /^https:\/\/clerk\.example\.test\/v1\/client\/handshake\?/);
    // It came back with nothing: say so, and don't loop.
    const stuck = await handleDecisions(new Request("https://grillyour.ai/decisions?from=signin&__grill_hs=done"), returned);
    assert.equal(stuck.status, 200);
    const body = await stuck.text();
    assert.match(body, /no session for this site/);
    assert.doesNotMatch(body, /Clerk|CLERK_|allowed origins/);
    assert.match(body, /href="\/">Back to Grill/);
    assert.match(body, /https:\/\/accounts\.example\.test\/sign-in/);
    assert.equal(body.includes("clerk.example.test/sign-in"), false);
    assert.equal(stuck.headers.get("location"), null);

    const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
    const home = await handleAccount(
      new Request("https://grillyour.ai/account?from=signin", { headers: { cookie: `__session=${session}` } }),
      world(),
    );
    assert.equal(home.status, 200);
    const signedIn = await home.text();
    assert.match(signedIn, /Your account/);
    assert.equal(signedIn.includes("no session for this site"), false);

    const mcp = await handleMcp(new Request("https://mcp.example/mcp", { method: "POST", body: "{}" }), world());
    assert.equal(mcp.status, 401);
    assert.equal(mcp.headers.get("location"), null);
  });

  it("dispatches /api/hosted by __route, and by the public path", async () => {
    const saved = { hosted: process.env.GRILL_HOSTED, issuer: process.env.CLERK_ISSUER, fetch: globalThis.fetch };
    process.env.GRILL_HOSTED = "on";
    process.env.CLERK_ISSUER = "https://clerk.example.test";
    const metadataFetches = [];
    globalThis.fetch = async (url, init) => {
      metadataFetches.push({ url: String(url), init });
      const kind = String(url).endsWith("/openid-configuration") ? "openid-configuration" : "oauth-authorization-server";
      return Response.json({ issuer: "https://clerk.example.test", kind });
    };
    try {
      const { GET, POST, DELETE, OPTIONS } = await import("../api/hosted.js");
      const meta = await GET(new Request("https://mcp.example/api/hosted?__route=prm"));
      assert.equal(meta.status, 200);
      assert.equal((await meta.json()).resource, "https://mcp.example/mcp");

      const account = await GET(new Request("https://grillyour.ai/api/hosted?__route=account"));
      assert.equal(account.status, 302);
      assert.equal(new URL(account.headers.get("location")).origin, "https://accounts.example.test");
      assert.equal(new URL(account.headers.get("location")).searchParams.get("redirect_url"), "https://grillyour.ai/account?from=signin");

      const byPath = await GET(new Request("https://grillyour.ai/decisions"));
      assert.equal(byPath.status, 302);
      assert.equal(new URL(byPath.headers.get("location")).origin, "https://accounts.example.test");
      assert.equal(new URL(byPath.headers.get("location")).searchParams.get("redirect_url"), "https://grillyour.ai/decisions?from=signin");

      const removed = await DELETE(new Request("https://grillyour.ai/api/hosted?__route=decisions", { method: "DELETE" }));
      assert.equal(removed.status, 405);

      const mcp = await POST(new Request("https://mcp.example/api/hosted?__route=mcp", { method: "POST", body: "{}" }));
      assert.equal(mcp.status, 401);
      assert.match(mcp.headers.get("www-authenticate"), /oauth-protected-resource/);

      const unknown = await GET(new Request("https://mcp.example/api/hosted"));
      assert.equal(unknown.status, 401);

      const oauth = await GET(new Request("https://grillyour.ai/api/hosted?__route=oauth"));
      assert.equal(oauth.status, 200);
      assert.equal(oauth.headers.get("access-control-allow-origin"), "*");
      assert.deepEqual(await oauth.json(), { issuer: "https://clerk.example.test", kind: "oauth-authorization-server" });
      assert.deepEqual(metadataFetches.map((call) => call.url), ["https://clerk.example.test/.well-known/oauth-authorization-server"]);

      const oidc = await GET(new Request("https://grillyour.ai/.well-known/openid-configuration/mcp"));
      assert.equal(oidc.status, 200);
      assert.deepEqual(await oidc.json(), { issuer: "https://clerk.example.test", kind: "openid-configuration" });
      assert.equal(metadataFetches.at(-1).url, "https://clerk.example.test/.well-known/openid-configuration");

      const prmRoot = await GET(new Request("https://grillyour.ai/.well-known/oauth-protected-resource"));
      const prmPath = await GET(new Request("https://grillyour.ai/.well-known/oauth-protected-resource/mcp"));
      assert.equal(prmRoot.status, 200);
      assert.equal(prmPath.status, 200);
      const prmRootBody = await prmRoot.json();
      const prmPathBody = await prmPath.json();
      assert.equal(typeof prmRootBody.resource, "string");
      assert.ok(prmRootBody.resource.length > 0);
      assert.ok(prmRootBody.authorization_servers?.length > 0);
      assert.deepEqual(prmPathBody, prmRootBody);
      assert.equal(prmPath.headers.get("content-type"), prmRoot.headers.get("content-type"));

      const preflight = await OPTIONS(new Request("https://grillyour.ai/.well-known/oauth-authorization-server/mcp", { method: "OPTIONS" }));
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
      const otherPreflight = await OPTIONS(new Request("https://grillyour.ai/account", { method: "OPTIONS" }));
      assert.equal(otherPreflight.status, 405);

      process.env.GRILL_HOSTED = "";
      const off = await GET(new Request("https://grillyour.ai/account"));
      assert.equal(off.status, 404);
      const metadataOff = await GET(new Request("https://grillyour.ai/.well-known/oauth-authorization-server"));
      assert.equal(metadataOff.status, 404);
    } finally {
      globalThis.fetch = saved.fetch;
      if (saved.hosted === undefined) delete process.env.GRILL_HOSTED;
      else process.env.GRILL_HOSTED = saved.hosted;
      if (saved.issuer === undefined) delete process.env.CLERK_ISSUER;
      else process.env.CLERK_ISSUER = saved.issuer;
    }
  });
});

describe("authorization server metadata on the connector host", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  const oauthDoc = {
    issuer: "https://clerk.example.test",
    authorization_endpoint: "https://clerk.example.test/oauth/authorize",
    token_endpoint: "https://clerk.example.test/oauth/token",
    registration_endpoint: "https://clerk.example.test/oauth/register",
    code_challenge_methods_supported: ["S256"],
  };
  const oidcDoc = {
    issuer: "https://clerk.example.test",
    authorization_endpoint: "https://clerk.example.test/oauth/authorize",
    userinfo_endpoint: "https://clerk.example.test/oauth/userinfo",
    jwks_uri: "https://clerk.example.test/.well-known/jwks.json",
  };
  const paths = [
    ["https://grillyour.ai/.well-known/oauth-authorization-server", "https://clerk.example.test/.well-known/oauth-authorization-server", oauthDoc],
    ["https://grillyour.ai/.well-known/oauth-authorization-server/mcp", "https://clerk.example.test/.well-known/oauth-authorization-server", oauthDoc],
    ["https://grillyour.ai/.well-known/openid-configuration", "https://clerk.example.test/.well-known/openid-configuration", oidcDoc],
    ["https://grillyour.ai/.well-known/openid-configuration/mcp", "https://clerk.example.test/.well-known/openid-configuration", oidcDoc],
  ];

  function scripted(env = baseEnv()) {
    const calls = [];
    const deps = {
      env,
      now: 1_700_000_000_000,
      calls,
      fetch: async (url, init = {}) => {
        calls.push({ url: String(url), init });
        if (url === "https://clerk.example.test/.well-known/oauth-authorization-server") return Response.json(oauthDoc);
        if (url === "https://clerk.example.test/.well-known/openid-configuration") return Response.json(oidcDoc);
        throw new Error(`unexpected fetch ${url}`);
      },
    };
    return deps;
  }

  it("serves Clerk's documents as JSON with CORS, and does not rewrite them", async () => {
    const deps = scripted();
    for (const [path, upstream, doc] of paths) {
      resetHostedCaches();
      deps.calls.length = 0;
      const res = await handleAuthorizationServer(new Request(path, { headers: { authorization: "Bearer secret-token", cookie: "sid=secret" } }), deps);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get("content-type"), "application/json", path);
      assert.equal(res.headers.get("access-control-allow-origin"), "*", path);
      assert.equal(res.headers.get("cache-control"), "public, max-age=60", path);
      assert.deepEqual(await res.json(), doc, path);
      assert.equal(deps.calls.length, 1, path);
      assert.equal(deps.calls[0].url, upstream, path);
      assert.equal(deps.calls[0].init.redirect, "follow", path);
      assert.deepEqual(deps.calls[0].init.headers, { accept: "application/json" }, path);
      assert.equal(JSON.stringify(deps.calls[0].init).includes("secret"), false, path);
    }

    const prm = await handleProtectedResource(new Request("https://grillyour.ai/.well-known/oauth-protected-resource/mcp"), deps);
    assert.equal(prm.status, 200);
    assert.equal(prm.headers.get("access-control-allow-origin"), null);
    assert.equal(prm.headers.get("cache-control"), "no-store");
    assert.deepEqual(await prm.json(), {
      resource: "https://grillyour.ai/mcp",
      authorization_servers: ["https://clerk.example.test"],
      scopes_supported: ["openid", "profile", "email", "offline_access"],
      bearer_methods_supported: ["header"],
    });
    assert.equal(deps.calls.length, 1);
  });

  it("caches a good read briefly, shares the /mcp form with the root, and refetches after the window", async () => {
    const deps = scripted();
    const root = "https://grillyour.ai/.well-known/oauth-authorization-server";
    const inserted = "https://grillyour.ai/.well-known/oauth-authorization-server/mcp";
    const first = await handleAuthorizationServer(new Request(root), deps);
    assert.equal(first.status, 200);
    assert.equal(deps.calls.length, 1);
    const again = await handleAuthorizationServer(new Request(inserted), deps);
    assert.deepEqual(await again.json(), oauthDoc);
    assert.equal(deps.calls.length, 1);

    const head = await handleAuthorizationServer(new Request(root, { method: "HEAD" }), deps);
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal(head.headers.get("access-control-allow-origin"), "*");
    assert.equal(head.headers.get("content-type"), "application/json");
    assert.equal(deps.calls.length, 1);

    deps.now += AUTH_METADATA_CACHE_MS - 1;
    await handleAuthorizationServer(new Request(root), deps);
    assert.equal(deps.calls.length, 1);
    deps.now += 1;
    const expired = await handleAuthorizationServer(new Request(root), deps);
    assert.equal(expired.status, 200);
    assert.equal(deps.calls.length, 2);

    const oidc = await handleAuthorizationServer(new Request("https://grillyour.ai/.well-known/openid-configuration/mcp"), deps);
    assert.deepEqual(await oidc.json(), oidcDoc);
    assert.equal(deps.calls.at(-1).url, "https://clerk.example.test/.well-known/openid-configuration");
    assert.equal(deps.calls.length, 3);

    deps.env = { ...deps.env, CLERK_ISSUER: "https://clerk.example.test/" };
    resetHostedCaches();
    deps.calls.length = 0;
    const slash = await handleAuthorizationServer(new Request(inserted), deps);
    assert.equal(slash.status, 200);
    assert.equal(deps.calls[0].url, "https://clerk.example.test/.well-known/oauth-authorization-server");
  });

  it("redirects when Clerk cannot be read, and does not cache the miss", async () => {
    const cases = [
      ["status", async () => new Response("missing", { status: 404 })],
      ["throw", async () => { throw new Error("network"); }],
      ["text", async () => new Response("nope", { status: 200, headers: { "content-type": "text/plain" } })],
      ["array", async () => Response.json(["not", "a document"])],
    ];
    for (const [label, fetchImpl] of cases) {
      resetHostedCaches();
      const calls = [];
      const deps = {
        env: baseEnv(),
        now: 1_700_000_000_000,
        fetch: async (url, init) => {
          calls.push(String(url));
          return fetchImpl(url, init);
        },
      };
      const path = "https://grillyour.ai/.well-known/oauth-authorization-server/mcp";
      const res = await handleAuthorizationServer(new Request(path), deps);
      assert.equal(res.status, 302, label);
      assert.equal(res.headers.get("location"), "https://clerk.example.test/.well-known/oauth-authorization-server", label);
      assert.equal(res.headers.get("access-control-allow-origin"), "*", label);
      assert.equal(res.headers.get("cache-control"), "no-store", label);
      deps.fetch = async () => Response.json(oauthDoc);
      const next = await handleAuthorizationServer(new Request(path), deps);
      assert.equal(next.status, 200, label);
      assert.deepEqual(await next.json(), oauthDoc, label);
      assert.equal(calls.length, 1, label);
    }
  });

  it("answers a preflight, refuses other methods, and does not fetch without an issuer", async () => {
    const deps = scripted();
    const path = "https://grillyour.ai/.well-known/openid-configuration";
    const preflight = await handleAuthorizationServer(new Request(path, { method: "OPTIONS" }), deps);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS");
    assert.equal(deps.calls.length, 0);

    for (const method of ["POST", "DELETE"]) {
      const res = await handleAuthorizationServer(new Request(path, { method }), deps);
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get("allow"), "GET, HEAD, OPTIONS", method);
      assert.equal(res.headers.get("access-control-allow-origin"), "*", method);
    }
    assert.equal(deps.calls.length, 0);

    const missing = scripted({ ...baseEnv(), CLERK_ISSUER: "  " });
    const broken = await handleAuthorizationServer(new Request(path), missing);
    assert.equal(broken.status, 500);
    assert.match(await broken.text(), /sign-in/);
    assert.equal(missing.calls.length, 0);

    const off = scripted({ ...baseEnv(), GRILL_HOSTED: "" });
    const dark = await handleAuthorizationServer(new Request(path, { method: "OPTIONS" }), off);
    assert.equal(dark.status, 404);
    assert.equal(off.calls.length, 0);
  });
});

describe("hosted mappings and ledger pins", () => {
  it("maps each OAuth client, and does not let clientInfo override that", () => {
    const table = [
      [{ redirectUri: CLAUDE_WEB_REDIRECT, clientInfo: { name: "ChatGPT" } }, "anthropic", "claude"],
      [{ clientId: CLAUDE_CODE_CLIENT_ID, redirectUri: "http://localhost:8080/callback", clientInfo: { name: "ChatGPT" } }, "anthropic", "claude-code"],
      [{ redirectUri: "https://chatgpt.com/connector/oauth", clientInfo: { name: "Claude" } }, "openai", "chatgpt"],
      [{ redirectUri: "https://grok.com/oauth/callback" }, "x-ai", "grok"],
      [{ redirectUri: "https://gemini.google.com/oauth" }, "google", "gemini"],
      [{ redirectUri: "https://agent.meta.ai/api/hatch/oauth/callback", clientInfo: { name: "ChatGPT" } }, "meta-llama", "muse"],
      [{ redirectUri: "https://unknown.example/cb" }, "", "unknown"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Muse" } }, "meta-llama", "muse"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { title: "Meta AI" } }, "meta-llama", "muse"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Meta" } }, "meta-llama", "muse"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "metadata" } }, "", "unknown"],
      [{ redirectUri: CLAUDE_WEB_REDIRECT, clientInfo: { name: "Muse" } }, "anthropic", "claude"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Gemini" } }, "google", "gemini"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "gemini-cli" } }, "google", "gemini"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Antigravity" } }, "google", "gemini"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Google-Discovery-Engine" } }, "google", "gemini"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "local-agent-mode-ant.dir.gh.mtangoz.grill" } }, "anthropic", "claude"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "local-agent-mode-" } }, "anthropic", "claude"],
      [{ redirectUri: CLAUDE_WEB_REDIRECT, clientInfo: { name: "local-agent-mode-ant.dir.gh.mtangoz.grill" } }, "anthropic", "claude"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "not-local-agent-mode-ant" } }, "", "unknown"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "local-agent-model" } }, "", "unknown"],
      [{ redirectUri: "https://unknown.example/cb", userAgent: "Google-Discovery-Engine/1.0" }, "google", "gemini"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Cursor" }, userAgent: "Google-Discovery-Engine/1.0" }, "", "cursor"],
      [{ redirectUri: "https://unknown.example/cb", userAgent: "Cursor/1.2" }, "", "cursor"],
      [{ redirectUri: CLAUDE_WEB_REDIRECT, clientInfo: { name: "Cursor" } }, "anthropic", "claude"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Claude" }, userAgent: "Cursor/1.2" }, "anthropic", "claude"],
      [{ redirectUri: "https://unknown.example/cb", userAgent: "ChatGPT-User" }, "openai", "chatgpt"],
      [{ redirectUri: CLAUDE_WEB_REDIRECT, userAgent: "Google-Discovery-Engine/1.0" }, "anthropic", "claude"],
      [{ redirectUri: "https://unknown.example/cb", clientInfo: { name: "Claude" }, userAgent: "Google-Discovery-Engine/1.0" }, "anthropic", "claude"],
      [
        {
          redirectUri: "https://unknown.example/cb",
          clientInfo: { name: "gemini-cli" },
          remembered: { company: "openai", sourceApp: "chatgpt" },
        },
        "google",
        "gemini",
      ],
      [
        {
          redirectUri: "https://unknown.example/cb",
          remembered: { company: "google", sourceApp: "gemini" },
          userAgent: "ChatGPT-User",
        },
        "google",
        "gemini",
      ],
      // A User-Agent that says Cursor is read before a company kept from a handshake.
      [
        {
          redirectUri: "https://unknown.example/cb",
          remembered: { company: "google", sourceApp: "gemini" },
          userAgent: "Cursor/1.2",
        },
        "",
        "cursor",
      ],
    ];
    for (const [input, company, sourceApp] of table) {
      assert.deepEqual(sourceAppFromClient(input), { company, sourceApp });
    }
    assert.equal(authorForJudge({ explicit: "openai", company: "anthropic" }).author, "openai");
    assert.equal(authorForJudge({ company: "" }).author, "none");
    assert.equal(judgeCompanyName("openai/gpt-5.6-sol"), "OpenAI");
    assert.equal(judgeCompanyName("google/gemini-2.5-pro"), "Google");
    assert.equal(judgeCompanyName("x-ai/grok-4"), "xAI");
    assert.equal(judgeCompanyName("anthropic/claude-sonnet-4"), "Anthropic");
    assert.equal(judgeCompanyName("amazon/claude-3"), "Anthropic");
    assert.equal(judgeCompanyName("deepseek/deepseek-v4"), "DeepSeek");
    assert.equal(judgeCompanyName("meta-llama/llama-3"), "Meta");
    assert.equal(judgeCompanyName("openrouter/auto"), "");
    assert.equal(judgeCompanyName(""), "");
    assert.equal(judgeCompanyName("moonshotai/kimi"), "");
    // Every company a client can map to is one the router uses, so the mapping always excludes real models.
    for (const [input, company] of table) {
      if (company) assert.ok(AUTHOR_VENDORS.includes(company), `${company} from ${JSON.stringify(input)}`);
    }
    const line = independenceLine({ author: "none", sourceApp: "unknown", servedModel: "openai/gpt-5.6-sol" });
    assert.equal(
      line,
      "Independence not verified: Grill couldn't tell which AI you're using. This judge is from OpenAI. If yours is too, name it next time.",
    );
    const plain = "Independence not verified: Grill couldn't tell which company's model wrote this, so no company was ruled out.";
    for (const text of [line, plain]) {
      assert.ok(countWords(text) <= 25, countWords(text));
      assert.equal(text.includes("?"), false);
      assert.equal(text.includes("\n"), false);
      assert.ok(text.startsWith(`${INDEPENDENCE_NOT_VERIFIED} `));
      assert.doesNotMatch(text, /[\u2013\u2014]/);
    }
    // A known company, from the client or the call, means the judge was told whom to leave out: no line.
    assert.equal(independenceLine({ author: "openai", sourceApp: "chatgpt", servedModel: "google/gemini-2.5-pro" }), "");
    assert.equal(independenceLine({ author: "google", sourceApp: "unknown", servedModel: "openai/gpt-5.6-sol" }), "");
    assert.equal(independenceLine({ author: "google", sourceApp: "cursor", servedModel: "openai/gpt-5.6-sol" }), "");
    // Nobody excluded: Cursor, and a judge from a company Grill has no name for, get the plain line.
    assert.equal(independenceLine({ author: "none", sourceApp: "cursor", servedModel: "openai/gpt-5.6-sol" }), plain);
    assert.equal(independenceLine({ author: "none", sourceApp: "unknown", servedModel: "moonshotai/kimi" }), plain);
    assert.equal(independenceLine({ author: "none", sourceApp: "unknown", servedModel: "" }), plain);
    // Anything that is not a company the router uses counts as none, so a missing author never hides the line.
    assert.equal(independenceLine({ sourceApp: "unknown", servedModel: "openai/gpt-5.6-sol" }), line);
    assert.equal(independenceLine({ author: "", sourceApp: "unknown", servedModel: "openai/gpt-5.6-sol" }), line);
    assert.equal(independenceLine({ author: "cursor", sourceApp: "cursor", servedModel: "openai/gpt-5.6-sol" }), plain);
    assert.equal(independenceLine(), plain);
    // An explicit author is mapped to the router's prefix. none, or a name the router does not use, never beats the client.
    assert.deepEqual(authorForJudge({ explicit: "xai", company: "x-ai" }), { author: "x-ai" });
    assert.deepEqual(authorForJudge({ explicit: "XAI", company: "" }), { author: "x-ai" });
    assert.deepEqual(authorForJudge({ explicit: "claude", company: "anthropic" }), { author: "anthropic" });
    assert.deepEqual(authorForJudge({ explicit: "gemini", company: "" }), { author: "google" });
    assert.deepEqual(authorForJudge({ explicit: "meta", company: "" }), { author: "meta-llama" });
    assert.deepEqual(authorForJudge({ explicit: "none", company: "anthropic" }), { author: "anthropic" });
    assert.deepEqual(authorForJudge({ explicit: "unknown", company: "openai" }), { author: "openai" });
    assert.deepEqual(authorForJudge({ explicit: "cursor", company: "x-ai" }), { author: "x-ai" });
    assert.deepEqual(authorForJudge({ explicit: "none", company: "" }), { author: "none" });
    assert.deepEqual(authorForJudge({ explicit: "cursor", company: "" }), { author: "none" });
    assert.deepEqual(authorForJudge({ explicit: "assistant" }), { author: "none" });
    assert.deepEqual(authorForJudge({ company: "not-a-vendor" }), { author: "none" });
    assert.match(authorForJudge({ explicit: "Open AI!", company: "anthropic" }).error, /lowercase model-family name/);
    // The first-use line follows the same rule.
    assert.equal(onceDisclosureFor("anthropic"), ONCE_DISCLOSURE);
    assert.equal(onceDisclosureFor("none"), ONCE_DISCLOSURE_UNVERIFIED);
    assert.equal(onceDisclosureFor(""), ONCE_DISCLOSURE_UNVERIFIED);
    assert.equal(onceDisclosureFor(undefined), ONCE_DISCLOSURE_UNVERIFIED);
    assert.match(ONCE_DISCLOSURE_UNVERIFIED, /^This goes to an outside judge, and the router does not keep it\. https:\/\/grillyour\.ai\/\S+$/);
    assert.equal(ONCE_DISCLOSURE.replace(" from a different company", ""), ONCE_DISCLOSURE_UNVERIFIED);
    assert.notEqual(ONCE_DISCLOSURE_UNVERIFIED, ONCE_DISCLOSURE);
    assert.equal(LOCAL_DISCLOSURE_UNVERIFIED, ONCE_DISCLOSURE_UNVERIFIED);
    assert.ok(countWords(ONCE_DISCLOSURE_UNVERIFIED) >= 12 && countWords(ONCE_DISCLOSURE_UNVERIFIED) <= 25, countWords(ONCE_DISCLOSURE_UNVERIFIED));
    assert.equal(ONCE_DISCLOSURE_UNVERIFIED.includes("\n"), false);
    assert.doesNotMatch(ONCE_DISCLOSURE_UNVERIFIED, /different company|Jev|TypeSafe|credit/i);
    // The names /judge shows come from the same list.
    assert.equal(companyLabel("meta-llama"), "Meta");
    assert.equal(companyLabel("x-ai"), "xAI");
    assert.equal(companyLabel("anthropic"), "Anthropic");
    assert.equal(companyLabel("openai"), "OpenAI");
    assert.equal(companyLabel("google"), "Google");
    assert.equal(companyLabel(""), "");
    assert.equal(companyLabel("constructor"), "");
    assert.equal(sourceAppLabel("claude-code"), "claude-code");
    assert.equal(sourceAppLabel("Claude by Anthropic"), "claude");
  });

  it("counts decision habits from the person's own records only", () => {
    const block = (confidence) => `version: 1\ndate: 2026-01-10\ntitle: T\nverdict: shaky\nconfidence: ${confidence}\nreview: 2026-01-20`;
    const now = Date.parse("2026-02-01T00:00:00Z");
    const habits = decisionHabits({
      records: [
        { block: block("70%"), review: "2026-01-20", supersedes: "", lookback: { happened: "it held" } },
        { block: block(""), review: "2026-03-01", supersedes: "2026-01-10 T" },
      ],
      waiting: 1,
      now,
    });
    assert.deepEqual(
      { ...habits, prompt: undefined },
      { decided: 2, waiting: 1, withConfidence: 1, changedCourse: 1, due: 1, lookedBack: 1, prompt: undefined },
    );
    assert.equal(habits.prompt, "");
    assert.match(decisionHabits({ records: [], waiting: 3, now }).prompt, /end without a choice/);
    assert.match(decisionHabits({ records: [{ block: block("") }, { block: block("") }], now }).prompt, /how sure you are/);
    assert.match(decisionHabits({ records: [{ block: block("60%"), review: "2026-01-20" }], now }).prompt, /1 look-back is due/);
  });

  it("links chains without a superseded-by line", () => {
    const rows = [
      { id: "a", date: "2026-01-10", title: "Hire contractor", supersedes: "" },
      { id: "b", date: "2026-02-01", title: "Hire in house", supersedes: "2026-01-10 Hire contractor" },
    ];
    const linked = linkChains(rows);
    assert.equal(linked[1].replacesId, "a");
    assert.deepEqual(linked[0].replacedByIds, ["b"]);
    assert.deepEqual(chainIds(rows, "b").sort(), ["a", "b"]);
    assert.equal(savedConfirmation("2026-10-25"), "Saved. Look-back 25 Oct. Your grills: https://grillyour.ai/decisions");
    assert.equal(savedConfirmation(""), "Saved. Your grills: https://grillyour.ai/decisions");
    assert.equal(savedConfirmation("not-a-day"), "Saved. Your grills: https://grillyour.ai/decisions");
    assert.match(savedConfirmation("2026-10-25"), /grills/);
    assert.match(savedConfirmation("2026-10-25"), /https:\/\/grillyour\.ai\/decisions/);
    const key = randomBytes(32);
    const cipher = encryptString("plain decision text", key);
    assert.equal(cipher.includes("plain decision text"), false);
    assert.equal(decryptString(cipher, key), "plain decision text");
  });

  it("does not log decision text, and pins hosted network destinations", () => {
    const files = ["api/_hosted.mjs", "api/hosted.js", "scripts/hostedCore.mjs"];
    for (const file of files) {
      const src = readFileSync(join(ROOT, file), "utf8");
      for (const match of src.matchAll(/console\.(?:log|error|warn|info|debug)\(([^)]*)\)/g)) {
        assert.doesNotMatch(match[1], /subject|report|record|args|body|token|key|email|stderr|stdout/, file);
      }
    }
    const apiFns = readdirSync(join(ROOT, "api")).filter((name) => name.endsWith(".js") && !name.startsWith("_"));
    assert.ok(apiFns.length <= 12, apiFns.join(", "));
    const hosted = readFileSync(join(ROOT, "api/_hosted.mjs"), "utf8");
    const urls = [...hosted.matchAll(/https?:\/\/[^\s"'`]+/g)].map((match) => match[0]);
    // Calendar and the pull request review readme are links on the page. The server never fetches them.
    assert.deepEqual(urls, [
      "https://api.clerk.com",
      "https://auth.agentid.com/v0/userinfo",
      "https://calendar.google.com/calendar/r",
      "https://grillyour.ai/",
      "https://github.com/mtangoz/grill/blob/main/pr-review/README.md",
    ]);
    assert.doesNotMatch(hosted, /fetch\([^)]*GOOGLE_CALENDAR_SUBSCRIBE/);
    const childEnv = hosted.slice(hosted.indexOf("function judgeChildEnv"), hosted.indexOf("function startJudge"));
    assert.doesNotMatch(childEnv, /JUDGE_MODEL/);
    assert.match(childEnv, /if \(judgeCommitEnabled\(deps\.env\)\) env\.GRILL_JUDGE_COMMIT = "1";/);
    assert.match(hosted, /OPENROUTER_API_KEY: apiKey/);
    const server = readFileSync(join(ROOT, "server/index.mjs"), "utf8");
    assert.doesNotMatch(server, /api\.clerk\.com|upstash|GRILL_HOSTED/);
    const judge = readFileSync(join(ROOT, "scripts/judge.mjs"), "utf8");
    assert.match(judge, /https:\/\/openrouter\.ai\/api\/v1\/chat\/completions/);
    assert.match(judge, /https:\/\/openrouter\.ai\/api\/alpha\/decisions/);
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    assert.match(ledger, /15 minutes/);
    assert.match(ledger, /It is never logged\./);
    assert.match(ledger, /180 days only if you send that grill/);
    assert.doesNotMatch(ledger, /never logged or stored/);
    assert.match(ledger, /Calendar link/);
    const principles = readFileSync(join(ROOT, "docs/PRINCIPLES.md"), "utf8");
    assert.match(principles, /passes through Grill's server in memory/);
  });
});

describe("hosted Grill: spending caps, open sign-up, races and plain errors", () => {
  beforeEach(() => resetHostedCaches());

  const grillCall = (id, subject) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false } },
  });

  it("reads the caps from env with safe defaults", () => {
    assert.equal(monthlyCapUsd({}), 20);
    assert.equal(userMonthlyCapUsd({}), 5);
    assert.equal(monthlyCapUsd({ GRILL_MONTHLY_CAP_USD: "35" }), 35);
    assert.equal(monthlyCapUsd({ GRILL_MONTHLY_CAP_USD: "nonsense" }), 20);
    assert.equal(monthlyCapUsd({ GRILL_MONTHLY_CAP_USD: "-4" }), 20);
    assert.equal(monthlyCapUsd({ GRILL_MONTHLY_CAP_USD: "0" }), 0);
    assert.equal(capBlock({ serviceMicros: 19_999_999, userMicros: 0 }), null);
    assert.equal(capBlock({ serviceMicros: 20_000_000, userMicros: 0 }).text, SERVICE_CAP_TEXT);
    assert.equal(capBlock({ serviceMicros: 0, userMicros: 4_999_999 }), null);
    assert.equal(capBlock({ serviceMicros: 0, userMicros: 5_000_000 }).text, USER_CAP_TEXT);
    for (const text of [SERVICE_CAP_TEXT, USER_CAP_TEXT]) {
      assert.doesNotMatch(text, /\b[45]\d\d\b|error|code/i);
      assert.match(text, /Nothing was charged to you/);
    }
  });

  it("stops a grill with a plain message once the service cap is reached, before any judge call", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_MONTHLY_CAP_USD = "5";
      await ctx.memory.command(["SET", `grill:hosted:capspend:all:${isoMonth()}`, "5000000"]);
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const before = fake.seen.chat.length;
      const { json } = await postMcp(ctx, grillCall(1, "Decision: capped."), { token, deps: { ...judgeDeps(fake), waitMs: 20_000 } });
      assert.equal(textOf(json), SERVICE_CAP_TEXT);
      assert.equal(json.result.isError, false);
      assert.equal(fake.seen.chat.length, before);
    } finally {
      await fake.close();
    }
  });

  it("counts each finished grill against the service and the person, and stops the person at their cap", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_USER_MONTHLY_CAP_USD = "0.01";
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      const first = await postMcp(ctx, grillCall(1, "Decision: first of the month."), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      const month = isoMonth();
      const all = Number(await ctx.memory.command(["GET", `grill:hosted:capspend:all:${month}`]));
      assert.ok(all > 0, "service counter moved");
      const personKeys = ctx.writes.filter((row) => row[0] === "INCRBY" && row[1].includes(":capspend:person:"));
      assert.equal(personKeys.length, 1);
      assert.equal(personKeys[0][1].includes("invitee"), false, "the person key is a hash, not the email");
      const second = await postMcp(ctx, grillCall(2, "Decision: second."), { token, deps });
      assert.equal(textOf(second.json), USER_CAP_TEXT);
    } finally {
      await fake.close();
    }
  });

  it("keeps the invite list unless GRILL_OPEN_SIGNUP is on, and an empty list lets nobody in", () => {
    assert.equal(allowlistAllows("a@example.com", { GRILL_HOSTED_ALLOWLIST: "a@example.com" }), true);
    assert.equal(allowlistAllows("b@example.com", { GRILL_HOSTED_ALLOWLIST: "a@example.com" }), false);
    assert.equal(allowlistAllows("b@example.com", {}), false);
    assert.equal(allowlistAllows("b@example.com", { GRILL_HOSTED_ALLOWLIST: " " }), false);
    assert.equal(allowlistAllows("b@example.com", { GRILL_OPEN_SIGNUP: "1" }), false);
    assert.equal(allowlistAllows("b@example.com", { GRILL_OPEN_SIGNUP: "on" }), true);
    assert.equal(allowlistAllows("", { GRILL_OPEN_SIGNUP: "on" }), false);
  });

  it("lets any verified email grill when open sign-up is on", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world({ email: "stranger@example.com" });
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      const shut = await postMcp(ctx, grillCall(1, "Decision: closed door."), { token, deps });
      assert.equal(textOf(shut.json), inviteOnlyText("https://mcp.example"));
      ctx.env.GRILL_OPEN_SIGNUP = "on";
      resetHostedCaches();
      const open = await postMcp(ctx, grillCall(2, "Decision: open door."), { token, deps });
      assert.equal(open.json.result.isError, false, textOf(open.json));
    } finally {
      await fake.close();
    }
  });

  it("two grills finishing together keep both spend rows, show the disclosure once, and never rewrite the account", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      // Create the account and starter key first, so both grills below start from the same stored record.
      await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: "" , keep_records: false } } }, { token, deps });
      const setupWrites = ctx.writes.length;
      const [a, b] = await Promise.all([
        postMcp(ctx, grillCall(2, "Decision: race A."), { token, deps }),
        postMcp(ctx, grillCall(3, "Decision: race B."), { token, deps }),
      ]);
      const texts = [textOf(a.json), textOf(b.json)];
      assert.equal(texts.filter((text) => text.includes(ONCE_DISCLOSURE)).length, 1, texts.join("\n---\n"));
      const me = personOf(ctx);
      const log = await ctx.memory.command(["LRANGE", `grill:hosted:spendlog:${me}`, "0", "-1"]);
      assert.equal(log.length, 2);
      const acctWritesAfterSetup = ctx.writes.slice(setupWrites).filter((row) => row[0] === "SET" && row[1] === `grill:hosted:acct:${me}`);
      const raw = await ctx.memory.command(["GET", `grill:hosted:acct:${me}`]);
      assert.equal(JSON.parse(raw).records, "off");
      assert.equal(acctWritesAfterSetup.length, 0, `account rewritten ${acctWritesAfterSetup.length} times`);
    } finally {
      await fake.close();
    }
  });

  it("two first record writes at once agree on one data key", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      const keep = (id, subject) => ({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "grill", arguments: { subject, keep_records: true, quality_check: false } },
      });
      await Promise.all([postMcp(ctx, keep(1, "Decision: keep A."), { token, deps }), postMcp(ctx, keep(2, "Decision: keep B."), { token, deps })]);
      const rkeySets = ctx.writes.filter((row) => row[0] === "SET" && row[1] === `grill:hosted:rkey:${personOf(ctx)}`);
      assert.ok(rkeySets.every((row) => row.includes("NX")));
      for (const id of [3, 4]) {
        const decided = await postMcp(
          ctx,
          { jsonrpc: "2.0", id, method: "tools/call", params: { name: "grill_decided", arguments: { decided: `go ${id}` } } },
          { token, deps },
        );
        assert.equal(decided.json.result.isError, false, textOf(decided.json));
      }
    } finally {
      await fake.close();
    }
  });

  it("explains failures in plain words, with no codes or traces", () => {
    const cases = [
      ["[judge] ERROR: refusing a correlated verdict — x", /same company/],
      ["[judge] ERROR: OpenRouter 402 insufficient credits", /You've hit this month's limit on the key for your account/],
      ["[judge] ERROR: the subject contains what looks like an API key. Nothing was sent.", /password, key or token/],
      ["[judge] router retry: openrouter/auto · http_429", /busy/],
      ["[judge] abandoned the walk after the deadline", /took too long/],
      ["[judge] chain advance: transport", /couldn't reach the judge/],
      ["", /didn't send back a verdict/],
    ];
    for (const [stderr, want] of cases) {
      const text = judgeFailureText(stderr, "ab12cd34");
      assert.match(text, want, stderr);
      assert.doesNotMatch(text, /\[judge\]|ERROR|http_|stack/);
    }
    // The refusal says what happened. It does not say what a same-company verdict would have been like.
    assert.equal(
      judgeFailureText("[judge] ERROR: refusing a correlated verdict", "ab12cd34"),
      "The only judge available was from the same company that wrote this, so Grill held back the verdict. Try again in a few minutes.",
    );
    assert.doesNotMatch(judgeFailureText("[judge] ERROR: refusing a correlated verdict", ""), /biased/i);
    for (const code of ["store", "clerk", "starter-key", "key-encryption", "clerk-delete", ""]) {
      const text = serviceFailureText(code, "ab12cd34");
      assert.match(text, /Try again|write to support/);
      assert.match(text, /reference ab12cd34/);
    }
  });

  it("answers a broken tool call with a plain tool result, not a failed request", async () => {
    const ctx = world();
    const broken = { ...ctx, redis: async () => { throw new Error("boom"); } };
    resetHostedCaches();
    const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
    const { res, json } = await postMcp(broken, grillCall(1, "Decision: storage down."), { token });
    assert.equal(res.status, 200);
    assert.equal(json.result.isError, true);
    assert.match(textOf(json), /Try again in a minute/);
  });

  it("redacts key-shaped strings from logged error messages", () => {
    const line = describeError(new TypeError(`bad sk-or-v1-abcdefgh${"x".repeat(40)} and ${"Q".repeat(48)} end`));
    assert.match(line, /^TypeError\/TypeError: /);
    assert.doesNotMatch(line, /x{20}|Q{20}/);
    assert.ok(line.length < 220);
  });
});

describe("look-back reminders", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  const JAN = Date.parse("2026-01-01T15:00:00Z");
  const FEB = Date.parse("2026-02-01T15:00:00Z");
  const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const session = () => signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
  const page = async (ctx, handler, path, { now, body } = {}) => {
    const headers = { cookie: `__session=${session()}` };
    if (body) headers["content-type"] = "application/x-www-form-urlencoded";
    let res = await handler(new Request(`https://grillyour.ai${path}`, body ? { method: "POST", headers, body } : { headers }), { ...ctx, now });
    if (res.status === 303 && res.headers.get("location")) {
      const extra = (typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [])
        .map((cookie) => cookie.split(";")[0])
        .filter((pair) => pair && !pair.endsWith("="));
      res = await handler(new Request(res.headers.get("location"), { headers: { cookie: [`__session=${session()}`, ...extra].join("; ") } }), { ...ctx, now });
    }
    return res.text();
  };
  const feed = (ctx, url, now = FEB) => handleCalendar(new Request(url), { ...ctx, now });
  const linkIn = (html) => html.match(/https:\/\/grillyour\.ai\/decisions\/calendar\/([A-Za-z0-9_-]{43})\.ics/)?.[1] || "";

  async function decide(ctx, fake, token, title, now) {
    const deps = { ...judgeDeps(fake), now };
    const grilled = await postMcp(ctx, call(1, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false }), { token, deps });
    assert.equal(grilled.json.result.isError, false, textOf(grilled.json));
    return textOf((await postMcp(ctx, call(2, "grill_decided", { decided: `Go with ${title}.` }), { token, deps })).json);
  }

  it("reminds once a day in chat, lists what is due, and serves a private calendar link", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const first = await decide(ctx, fake, token, "Hire contractor", JAN);
      assert.equal(first, "Saved. Look-back 15 Jan. Your grills: https://grillyour.ai/decisions");

      // A month later the first call is overdue. The next choice says so once, as a count with no title.
      const second = await decide(ctx, fake, token, "Move office", FEB);
      assert.equal(second, 'Saved. Look-back 15 Feb. Your grills: https://grillyour.ai/decisions\n1 earlier call is due for a look-back. Say "look back" when you\'re ready.');
      const third = await decide(ctx, fake, token, "Cut prices", FEB);
      assert.equal(third, "Saved. Look-back 15 Feb. Your grills: https://grillyour.ai/decisions");

      // The due list names only what waits for a look-back.
      let html = await page(ctx, handleDecisions, "/decisions", { now: FEB });
      assert.match(html, /1 decision due for a look-back/);
      assert.match(html, /Hire contractor/);
      assert.match(html, /You chose: Go with Hire contractor\. · Look-back due/);
      assert.equal(html.includes("2026-01-15"), false);
      const dueHref = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      const dueDetail = await page(ctx, handleDecisions, dueHref, { now: FEB });
      assert.match(dueDetail, /Did this hold up\?/);
      assert.match(dueDetail, /15 Jan 2026/);
      const weekStart = html.indexOf('id="this-week"');
      const weekEnd = html.indexOf('id="impact"', weekStart);
      const due = html.slice(weekStart, weekEnd === -1 ? undefined : weekEnd);
      assert.match(due, /Hire contractor/);
      assert.doesNotMatch(due, /Move office/);
      assert.match(html, /Get a calendar link/);

      // Off by default: there is no link to fetch.
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${"a".repeat(43)}.ics`)).status, 404);

      html = await page(ctx, handleDecisions, "/decisions", { now: FEB, body: "action=calendar&value=on" });
      const link = linkIn(html);
      assert.ok(link, "the new link is shown once");
      assert.match(html, /shown only once/);
      assert.match(html, /webcal:\/\/grillyour\.ai\/decisions\/calendar\//);
      // Stored only as a hash.
      assert.ok(!ctx.writes.some((args) => args.join(" ").includes(link)));
      assert.equal(linkIn(await page(ctx, handleDecisions, "/decisions", { now: FEB })), "");

      let res = await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type"), /^text\/calendar/);
      assert.match(res.headers.get("cache-control"), /no-store/);
      let ics = await res.text();
      assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
      assert.equal(ics.match(/BEGIN:VEVENT/g).length, 3);
      assert.match(ics, /DTSTART;VALUE=DATE:20260115/);
      assert.match(ics, /SUMMARY:Grill look-back due\r\n/);
      for (const word of ["Hire contractor", "Move office", "Cut prices", "Go with", "60%"]) assert.ok(!ics.includes(word), word);
      // The rewrite form: the link arrives as a query parameter.
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar?t=${link}.ics`)).status, 200);

      // Titles only when switched on, and the link stays the same.
      await page(ctx, handleAccount, "/account", { body: "action=calendar&value=titles-on" });
      ics = await (await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`)).text();
      assert.match(ics, /SUMMARY:Grill look-back due: Hire contractor/);

      // A look-back takes the call out of the feed, and out of the next "look back".
      const look = await postMcp(ctx, call(3, "grill_look_back", { happened: "came_true: yes\nhappened: The contractor shipped." }), { token, deps: { now: FEB } });
      assert.match(textOf(look.json), /Saved with your decision record/);
      ics = await (await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`)).text();
      assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
      assert.ok(!ics.includes("Hire contractor"));
      const again = await postMcp(ctx, call(4, "grill_look_back", {}), { token, deps: { now: FEB } });
      assert.match(textOf(again.json), /No saved decision is due/);
      assert.doesNotMatch(await page(ctx, handleDecisions, "/decisions", { now: FEB }), /due for a look-back/);

      // Reset: the old link stops working, the new one keeps the titles choice.
      html = await page(ctx, handleAccount, "/account", { body: "action=calendar&value=reset" });
      const next = linkIn(html);
      assert.ok(next && next !== link);
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`)).status, 404);
      assert.match(await (await feed(ctx, `https://grillyour.ai/decisions/calendar/${next}.ics`)).text(), /Move office/);

      // Off.
      await page(ctx, handleDecisions, "/decisions", { body: "action=calendar&value=off" });
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${next}.ics`)).status, 404);
    } finally {
      await fake.close();
    }
  });

  it("deleting the account revokes the calendar link", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN);
      const link = linkIn(await page(ctx, handleAccount, "/account", { body: "action=calendar&value=on" }));
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`)).status, 200);
      await page(ctx, handleAccount, "/account", { body: "action=delete-account&confirm=delete" });
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`)).status, 404);
      assert.ok(!ctx.memory.command(["GET", `grill:hosted:calfeed:${createHash("sha256").update(link).digest("hex")}`]));
    } finally {
      await fake.close();
    }
  });

  it("offers delete this chain only on a record that is in a chain", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN);
      assert.equal((await page(ctx, handleDecisions, "/decisions", { now: FEB })).includes("Delete this chain"), false);
      const deps = { ...judgeDeps(fake), now: FEB };
      await postMcp(ctx, call(1, "grill", { subject: "Decision: Delay the beta\nI'm 60% sure.", keep_records: true, quality_check: false, supersedes: "2026-01-01 Hire contractor", changed: "evidence the trial slipped" }), { token, deps });
      await postMcp(ctx, call(2, "grill_decided", { decided: "Delay it." }), { token, deps });
      await decide(ctx, fake, token, "Cut prices", FEB);
      const html = await page(ctx, handleDecisions, "/decisions", { now: FEB });
      assert.equal(html.includes("Delete this chain"), false);
      assert.equal(html.includes("Delete this record"), false);
      const ids = [...new Set([...html.matchAll(/href="(\/decisions\?id=[^"#]+)"/g)].map((match) => match[1]))];
      let chains = 0;
      let deletes = 0;
      for (const href of ids) {
        const detail = await page(ctx, handleDecisions, href, { now: FEB });
        chains += (detail.match(/Delete this chain/g) || []).length;
        deletes += (detail.match(/Delete this record/g) || []).length;
      }
      assert.equal(chains, 2);
      assert.equal(deletes, 3);
    } finally {
      await fake.close();
    }
  });

  it("gives every dead-end page a way back", async () => {
    const ctx = world();
    const deleted = await handleAccount(new Request("https://grillyour.ai/account?deleted=1"), ctx);
    assert.match(await deleted.text(), /href="\/">Back to Grill/);
    ctx.env.GRILL_HOSTED_ALLOWLIST = "someone-else@example.com";
    const token = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
    const invite = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${token}` } }), ctx);
    const inviteHtml = await invite.text();
    assert.match(inviteHtml, /invite-only/);
    assert.match(inviteHtml, /href="\/">Back to Grill/);
    assert.doesNotMatch(inviteHtml, /Clerk|CLERK_|allowed origins/);
  });

  it("gives a button and an input a 44px tap target", async () => {
    const ctx = world();
    const cookie = `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
    const res = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie } }), ctx);
    const html = await res.text();
    assert.match(html, /button, \.button \{[^}]*min-height:\s*44px/);
    assert.match(html, /(^|\n)\s*input, select \{[^}]*min-height:\s*44px/);
  });

  it("lets a long one-word title wrap inside a card", async () => {
    const ctx = world();
    const cookie = `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
    const res = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie } }), ctx);
    const html = await res.text();
    assert.match(html, /\.banner \{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("shows a record title as the person wrote it, not as a section label", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "iPhone launch", JAN);
      const html = await page(ctx, handleDecisions, "/decisions", { now: FEB });
      assert.match(html, /<a class="record-title" href="\/decisions\?id=[^"]+">iPhone launch<\/a>/);
      assert.equal(html.includes("<h2>iPhone launch</h2>"), false);
      assert.match(html, /\.record-title \{[^}]*text-transform:\s*none/);
      assert.match(html, /\.record-title \{[^}]*color:\s*var\(--ink\)/);
    } finally {
      await fake.close();
    }
  });

  it("puts the due list above credit, the records switch and export", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN);
      const html = await page(ctx, handleDecisions, "/decisions", { now: FEB });
      const due = html.indexOf("due for a look-back");
      const records = html.indexOf("Records are");
      const exported = html.indexOf(">Export<");
      assert.ok(due > 0, "due list is missing");
      assert.ok(due < records && due < exported, `due at ${due}, records ${records}, export ${exported}`);
      assert.equal(html.includes("Free for life"), false);
    } finally {
      await fake.close();
    }
  });

  it("asks on a page before deleting every record or the account", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Keep the stand", JAN);
      const html = await page(ctx, handleDecisions, "/decisions", { now: FEB });
      assert.equal(html.includes('type="hidden" name="confirm"'), false);
      assert.match(html, /href="\/decisions\?confirm=delete-all"/);
      assert.match(html, /Keep the stand/);

      const ask = await handleDecisions(
        new Request("https://grillyour.ai/decisions?confirm=delete-all", { headers: { cookie: `__session=${session()}` } }),
        { ...ctx, now: FEB },
      );
      assert.equal(ask.status, 200);
      const askHtml = await ask.text();
      assert.match(askHtml, /Delete all records\?/);
      assert.match(askHtml, /<button type="submit" name="confirm" value="delete">Delete all records<\/button>/);
      assert.equal(askHtml.includes('type="hidden" name="confirm"'), false);
      assert.match(await page(ctx, handleDecisions, "/decisions", { now: FEB }), /Keep the stand/);

      const account = await page(ctx, handleAccount, "/account", { now: FEB });
      assert.equal(account.includes('type="hidden" name="confirm"'), false);
      assert.match(account, /href="\/account\?confirm=delete"/);
      assert.match(account, /<a href="\/decisions">Your grills<\/a>/);
      const askAccount = await handleAccount(
        new Request("https://grillyour.ai/account?confirm=delete", { headers: { cookie: `__session=${session()}` } }),
        { ...ctx, now: FEB },
      );
      const askAccountHtml = await askAccount.text();
      assert.match(askAccountHtml, /Delete this account\?/);
      assert.match(askAccountHtml, /<button type="submit" name="confirm" value="delete">Delete this account<\/button>/);
      assert.equal(askAccountHtml.includes('type="hidden" name="confirm"'), false);
      assert.match(await page(ctx, handleAccount, "/account", { now: FEB }), /invitee@example.com/);
    } finally {
      await fake.close();
    }
  });

  it("answers 303 after a successful form, shows a new calendar link once, and does not replace it on a second on", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Keep the stand", JAN);
      const headers = { cookie: `__session=${session()}`, "content-type": "application/x-www-form-urlencoded" };
      const post = (body) => handleDecisions(new Request("https://grillyour.ai/decisions", { method: "POST", headers, body }), { ...ctx, now: FEB });
      const first = await post("action=calendar&value=on");
      assert.equal(first.status, 303);
      assert.equal(first.headers.get("location"), "https://grillyour.ai/decisions");
      assert.equal(await first.text(), "");
      const flash = first.headers.getSetCookie().find((cookie) => cookie.startsWith("__Host-grill_flash="));
      assert.match(flash, /HttpOnly; Secure; SameSite=Lax; Max-Age=120/);
      const link = decodeURIComponent(flash.split(";")[0].slice("__Host-grill_flash=".length)).match(/([A-Za-z0-9_-]{43})/)[1];
      assert.ok(!ctx.writes.some((args) => args.join(" ").includes(link)));
      const shown = await handleDecisions(
        new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${session()}; ${flash.split(";")[0]}` } }),
        { ...ctx, now: FEB },
      );
      assert.match(await shown.text(), /shown only once/);
      assert.match(shown.headers.getSetCookie().join("\n"), /__Host-grill_flash=;.*Max-Age=0/);
      const later = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${session()}` } }), { ...ctx, now: FEB });
      assert.equal((await later.text()).includes(link), false);
      const second = await post("action=calendar&value=on");
      assert.equal(second.status, 303);
      assert.equal(second.headers.getSetCookie().some((cookie) => cookie.startsWith("__Host-grill_flash=") && !cookie.startsWith("__Host-grill_flash=;")), false);
      assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${link}.ics`)).status, 200);
      const kept = await post("action=records&value=keep");
      assert.equal(kept.status, 303);
      assert.equal((await post("action=records&value=keep")).status, 303);
      assert.equal(JSON.parse(ctx.memory.command(["GET", `grill:hosted:acct:${personOf(ctx)}`])).records, "keep");
    } finally {
      await fake.close();
    }
  });

  it("answers 404 for a malformed link, and for every link while hosted is off", async () => {
    const ctx = world();
    assert.equal((await feed(ctx, "https://grillyour.ai/decisions/calendar/short.ics")).status, 404);
    ctx.env.GRILL_HOSTED = "off";
    assert.equal((await feed(ctx, `https://grillyour.ai/decisions/calendar/${"a".repeat(43)}.ics`)).status, 404);
    assert.equal((await handleCalendar(new Request(`https://grillyour.ai/decisions/calendar/${"a".repeat(43)}.ics`, { method: "POST" }), ctx)).status, 404);
  });
});

describe("page sign-in through Clerk's handshake", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  const sessionJwt = () => signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 60 });
  const setCookies = (res) => res.headers.getSetCookie();
  const cookieOf = (res, name) => setCookies(res).find((c) => c.startsWith(`${name}=`))?.split(";")[0].slice(name.length + 1) ?? null;

  function withHandshake(ctx, directives) {
    const seen = [];
    const inner = ctx.fetch;
    ctx.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith("https://api.clerk.com/v1/clients/handshake_payload")) {
        seen.push({ nonce: new URL(u).searchParams.get("nonce"), auth: init.headers?.Authorization });
        return Response.json({ directives: directives() });
      }
      return inner(url, init);
    };
    return seen;
  }

  async function startHandshake(ctx, path = "/decisions") {
    const res = await handleDecisions(new Request(`https://grillyour.ai${path}`, { headers: { cookie: "__client_uat=1760000000" } }), ctx);
    assert.equal(res.status, 307);
    const to = new URL(res.headers.get("location"));
    assert.equal(`${to.origin}${to.pathname}`, "https://clerk.example.test/v1/client/handshake");
    assert.equal(to.searchParams.get("format"), "nonce");
    const back = new URL(to.searchParams.get("redirect_url"));
    const state = back.searchParams.get("__grill_hs");
    assert.ok(state && cookieOf(res, "__Host-grill_hs") === state);
    assert.match(setCookies(res).find((c) => c.startsWith("__Host-grill_hs=")), /HttpOnly; Secure; SameSite=Lax/);
    return { back, state };
  }

  it("a signed-in Clerk browser gets a session on these pages through the handshake, and keeps it past Clerk's minute", async () => {
    const ctx = world();
    const jwt = sessionJwt();
    const seen = withHandshake(ctx, () => [`__session=${jwt}; Path=/; Secure; SameSite=Lax`, "__clerk_handshake_nonce=; Path=/; Max-Age=0", "evil=1; Path=/"]);
    const { back, state } = await startHandshake(ctx);
    back.searchParams.set("__clerk_handshake_nonce", "nonce-1");
    const res = await handleDecisions(new Request(back, { headers: { cookie: `__Host-grill_hs=${state}` } }), ctx);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "https://grillyour.ai/decisions");
    assert.deepEqual(seen, [{ nonce: "nonce-1", auth: "Bearer sk_test_clerk" }]);
    assert.equal(cookieOf(res, "__session"), jwt);
    assert.equal(cookieOf(res, "evil"), null, "only Clerk's own cookies are passed on");
    const pageCookie = cookieOf(res, "__Host-grill_page");
    assert.ok(pageCookie);
    assert.match(setCookies(res).find((c) => c.startsWith("__Host-grill_page=")), /HttpOnly; Secure; SameSite=Lax; Max-Age=43200/);
    assert.equal(cookieOf(res, "__Host-grill_hs"), "");

    // Later, Clerk's token has lapsed, and only Grill's page cookie is left: still signed in, and forms work.
    const later = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__Host-grill_page=${pageCookie}` } }), ctx);
    assert.equal(later.status, 200);
    const laterHtml = await later.text();
    assert.match(laterHtml, /<title>Your grills<\/title>/);
    assert.match(laterHtml, /<h1>Your grills<\/h1>/);
    assert.match(laterHtml, /A look-back is due 14 days after you choose/);
    const form = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: `__Host-grill_page=${pageCookie}`, "content-type": "application/x-www-form-urlencoded" },
        body: "action=calendar&value=on",
      }),
      ctx,
    );
    assert.equal(form.status, 303);
    const flash = setCookies(form).find((c) => c.startsWith("__Host-grill_flash="));
    assert.match(flash, /HttpOnly; Secure; SameSite=Lax/);
    const flashPair = flash.split(";")[0];
    const shown = await handleAccount(
      new Request(form.headers.get("location"), { headers: { cookie: `__Host-grill_page=${pageCookie}; ${flashPair}` } }),
      ctx,
    );
    assert.match(await shown.text(), /shown only once/);
    assert.match(shown.headers.get("set-cookie") || "", /__Host-grill_flash=;/);

    // A changed cookie is not a session.
    const forged = `${pageCookie.split(".")[0]}.${"A".repeat(43)}`;
    const bad = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__Host-grill_page=${forged}` } }), ctx);
    assert.equal(bad.status, 302);
    assert.match(bad.headers.get("location"), /accounts\.example\.test\/sign-in/);
  });

  it("ignores a handshake return whose state this browser was not sent with", async () => {
    const ctx = world();
    const seen = withHandshake(ctx, () => [`__session=${sessionJwt()}; Path=/`]);
    const { back } = await startHandshake(ctx);
    back.searchParams.set("__clerk_handshake_nonce", "someone-elses");
    const res = await handleDecisions(new Request(back, { headers: { cookie: "__Host-grill_hs=another-state-value-xx" } }), ctx);
    assert.equal(res.status, 303);
    assert.equal(seen.length, 0);
    assert.equal(cookieOf(res, "__Host-grill_page"), null);
    assert.equal(new URL(res.headers.get("location")).searchParams.get("__grill_hs"), "done");
    // Done means no second handshake: a signed-out browser goes to sign-in.
    const next = await handleDecisions(new Request(res.headers.get("location"), { headers: { cookie: "__client_uat=1760000000" } }), ctx);
    assert.equal(next.status, 302);
    assert.match(next.headers.get("location"), /accounts\.example\.test\/sign-in/);
  });

  it("a signed-out handshake leads to sign-in, and a signed-out browser with no Clerk marker goes straight there", async () => {
    const ctx = world();
    withHandshake(ctx, () => ["__session=; Path=/; Max-Age=0", "__client_uat=0; Path=/"]);
    const { back, state } = await startHandshake(ctx);
    back.searchParams.set("__clerk_handshake_nonce", "nonce-2");
    const res = await handleDecisions(new Request(back, { headers: { cookie: `__Host-grill_hs=${state}` } }), ctx);
    assert.equal(res.status, 303);
    assert.equal(cookieOf(res, "__Host-grill_page"), null);
    assert.equal(new URL(res.headers.get("location")).searchParams.get("__grill_hs"), "done");
    const fresh = await handleDecisions(new Request("https://grillyour.ai/decisions"), ctx);
    assert.equal(fresh.status, 302);
    assert.match(fresh.headers.get("location"), /accounts\.example\.test\/sign-in/);
  });

  it("a form sent with no session goes to sign-in and does not apply", async () => {
    const ctx = world();
    const res = await handleDecisions(
      new Request("https://grillyour.ai/decisions", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "action=delete-all&confirm=delete" }),
      ctx,
    );
    assert.equal(res.status, 302);
    const loc = new URL(res.headers.get("location"));
    assert.equal(loc.origin, "https://accounts.example.test");
    assert.match(loc.pathname, /sign-in/);
    assert.equal(loc.searchParams.get("redirect_url"), "https://grillyour.ai/decisions?from=signin");
    assert.equal(ctx.memory.command(["GET", `grill:hosted:acct:${personOf(ctx) || "none"}`]), null);
  });
});


describe("hosted judge budget and provenance", { concurrency: false }, () => {
  const grillArgs = (subject) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false } } });
  const resultArgs = (args) => ({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: args } });

  it("stops the judge, and stores the result, inside the function's maxDuration", () => {
    const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
    const maxMs = vercel.functions["api/hosted.js"].maxDuration * 1000;
    assert.ok(HOSTED_JUDGE_DEADLINE_MS + 30_000 <= maxMs, "leave 30 seconds after the judge to store the result");
    assert.ok(HOSTED_JUDGE_ATTEMPT_MS < HOSTED_JUDGE_DEADLINE_MS);
  });

  it("a judge that runs past the deadline stores a took-too-long result instead of expiring", async () => {
    const fake = await startFakeOpenRouter({ chat: () => new Promise(() => {}) });
    const backgrounds = [];
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const started = await postMcp(ctx, grillArgs("Decision: move the launch to March."), {
        token,
        deps: { ...judgeDeps(fake), waitMs: 40, backgrounds, judgeDeadlineMs: 300 },
      });
      const jobId = textOf(started.json).match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)[1];
      await Promise.all(backgrounds);
      const collected = await postMcp(ctx, resultArgs({ job_id: jobId }), { token, deps: { waitMs: 500 } });
      assert.equal(collected.json.result.isError, true);
      assert.match(textOf(collected.json), /took too long/);
    } finally {
      await fake.close();
    }
  });

  it("detail provenance returns one line naming the served model, and the brief names it only in the run note", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-10-22T15:00:00Z") };
      const first = await postMcp(ctx, grillArgs("Decision: move the launch to March."), { token, deps });
      const firstText = textOf(first.json).replace(/^This goes to an outside judge[^\n]*\n\n/, "");
      assert.match(firstText, /^\*\*Shaky\.\*\*/);
      assert.match(firstText, /Say 'more', 'options', or your call\.\n\nModels: openai\/gpt-5\.6-sol \(judge\) · took \d+(m \d{2})?s\nPrivate: /);
      assert.doesNotMatch(firstText.replace(/\n\nModels: [^\n]* · (took \d+(m \d{2})?s|time not recorded)\nPrivate: sent only to zero-data-retention endpoints[^\n]*/, ""), /gpt-5\.6/);
      const jobId = textOf(first.json).match(/follow: (\S+)/)[1];
      const line = await postMcp(ctx, resultArgs({ job_id: jobId, detail: "provenance" }), { token, deps: { waitMs: 50 } });
      assert.equal(line.json.result.isError, false, textOf(line.json));
      assert.equal(textOf(line.json).trim(), "Judge: openai/gpt-5.6-sol · excluded: anthropic · decorrelated: yes · at: 2026-10-22T15:00:00Z");
    } finally {
      await fake.close();
    }
  });

  it("provenanceLine never invents a model", () => {
    assert.equal(provenanceLine(null, new Date("2026-10-22T15:00:00Z")), "Judge: unattributable · excluded: anthropic · decorrelated: no · at: 2026-10-22T15:00:00Z");
    assert.match(provenanceLine({ servedModel: "google/gemini-3", declaredAuthor: "openai", decorrelated: true }, new Date(Number.NaN)), /^Judge: google\/gemini-3 · excluded: openai · decorrelated: yes · at: unknown$/);
  });

  it("provenanceLine says not verified, never yes, when nobody was excluded", () => {
    const at = new Date("2026-10-22T15:00:00Z");
    // The judge reports decorrelated true for --author none, because there was no author to clash with.
    assert.equal(
      provenanceLine({ servedModel: "openai/gpt-5.6-sol", declaredAuthor: "none", decorrelated: true }, at),
      "Judge: openai/gpt-5.6-sol · excluded: none · decorrelated: not verified · at: 2026-10-22T15:00:00Z",
    );
    assert.equal(
      provenanceLine({ servedModel: "", declaredAuthor: "none", decorrelated: false }, at),
      "Judge: unattributable · excluded: none · decorrelated: no · at: 2026-10-22T15:00:00Z",
    );
    assert.equal(
      provenanceLine({ servedModel: "openai/gpt-5.6-sol", declaredAuthor: "anthropic", decorrelated: true }, at),
      "Judge: openai/gpt-5.6-sol · excluded: anthropic · decorrelated: yes · at: 2026-10-22T15:00:00Z",
    );
  });

  it("an unknown job id tells the assistant to grill again", async () => {
    const ctx = world();
    const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
    const jobId = `g1.${"0".repeat(32)}.${Buffer.alloc(32).toString("base64url")}`;
    assert.ok(parseJobCredential(jobId));
    const res = await postMcp(ctx, resultArgs({ job_id: jobId }), { token, deps: { waitMs: 20 } });
    assert.equal(res.json.result.isError, true);
    assert.equal(textOf(res.json), NO_JOB_TEXT);
  });
});

describe("what changed, from saved records", () => {
  const block = (n, decided = "Keep the fixture plan") =>
    recordBlock({
      date: "2026-06-01",
      title: `Fixture call ${n}`,
      verdict: "shaky",
      falsifier: "the fixture check",
      review: "2026-06-15",
      decided,
    });

  it("says when it read only the latest 200 saved decisions, and stays quiet under the cap", () => {
    const account = { records: "keep" };
    const under = Array.from({ length: 200 }, (_, n) => ({ title: `Fixture call ${n}`, block: block(n) }));
    const quiet = changesForAccount("", "", account, under);
    assert.match(quiet, /Read from the records you chose to keep/);
    assert.match(quiet, /200 calls with a choice/);
    assert.doesNotMatch(quiet, /Read the latest|saved decisions/);

    const over = Array.from({ length: 245 }, (_, n) => ({
      title: `Fixture call ${n}`,
      block: block(n, n === 0 || n === 244 ? "Smaller pilot | after challenge 1" : "Keep the fixture plan"),
    }));
    const out = changesForAccount("", "", account, over);
    assert.match(out, /Read the latest 200 of your 245 saved decisions\./);
    assert.match(out, /200 calls with a choice\. 1 changed after a challenge or a later rethink/);
    assert.match(out, /\*\*Fixture call 244\*\*/);
    assert.doesNotMatch(out, /Fixture call 0/);
    assert.doesNotMatch(out, /245 calls with a choice/);
  });
});

describe("fair check counting", () => {
  const NOW = Date.parse("2026-11-07T16:00:00Z");
  const SUBJECT = "Decision: repaint the shed this spring.";
  const grillCall = (id, subject, extra = {}) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false, ...extra } },
  });
  const depsFor = (fake, extra = {}) => ({ ...judgeDeps(fake), waitMs: 20_000, now: NOW, ...extra });
  const monthKey = (ctx) => monthlyCheckKey(personOf(ctx), isoMonth(NOW));
  const dayKey = (ctx) => dailyCheckKey(personOf(ctx), isoDay(NOW));
  const checks = (ctx) => Number(ctx.memory.command(["GET", monthKey(ctx)])) || 0;
  const today = (ctx) => Number(ctx.memory.command(["GET", dayKey(ctx)])) || 0;
  const spendMoves = (ctx) => ctx.writes.filter((row) => row[0] === "INCRBY" && String(row[1]).includes(":capspend:")).length;

  it("counts one completed grill toward the month, and shows that count on the account", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const done = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps: depsFor(fake) });
      assert.equal(done.json.result.isError, false, textOf(done.json));
      assert.equal(checks(ctx), 1);
      assert.equal(today(ctx), 1);
      assert.equal(ctx.writes.some((row) => row.join(" ").includes("repaint")), false);
      const session = signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
      const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: `__session=${session}` } }), { ...ctx, now: NOW });
      const decisions = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${session}` } }), { ...ctx, now: NOW });
      const accountHtml = await account.text();
      assert.doesNotMatch(accountHtml, /checks this month/);
      assert.match(accountHtml, /Free: 100 checks a month, resets on the 1st\. 99 left this month\./);
      assert.doesNotMatch(await decisions.text(), /of use each month|left this month|checks this month|judge spend/);
    } finally {
      await fake.close();
    }
  });

  it("does not count a failed judge, including the automatic retries of that run", async () => {
    let open = false;
    const usable = readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8");
    const fake = await startFakeOpenRouter({
      chat: () => (open ? { text: usable } : { status: 500, text: "nope" }),
    });
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const before = spendMoves(ctx);
      const failed = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps: depsFor(fake) });
      assert.match(textOf(failed.json), /No verdict/);
      assert.equal(failed.json.result.isError, false);
      assert.ok(fake.seen.chat.length > 1, "the judge retried the same run");
      assert.equal(checks(ctx), 0);
      assert.equal(today(ctx), 0);
      assert.ok(spendMoves(ctx) > before, "the dollar cap still counts the cost of that finished run");
      open = true;
      const again = await postMcp(ctx, grillCall(2, SUBJECT), { token, deps: depsFor(fake) });
      assert.equal(again.json.result.isError, false, textOf(again.json));
      assert.equal(checks(ctx), 1, "the later success of that same run counts once");
      assert.equal(today(ctx), 1);
    } finally {
      await fake.close();
    }
  });

  it("counts an automatic retry that then succeeds as one check", async () => {
    let tries = 0;
    const usable = readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8");
    const fake = await startFakeOpenRouter({
      chat: () => {
        tries += 1;
        return tries === 1 ? { status: 500, text: "nope" } : { text: usable };
      },
    });
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const done = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps: depsFor(fake) });
      assert.equal(done.json.result.isError, false, textOf(done.json));
      assert.ok(tries > 1, "the same run was retried");
      assert.equal(checks(ctx), 1);
      assert.equal(today(ctx), 1);
    } finally {
      await fake.close();
    }
  });

  it("does not count a second grill of the same run, and does count a different one", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = depsFor(fake);
      const first = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      const again = await postMcp(ctx, grillCall(2, SUBJECT), { token, deps });
      assert.equal(again.json.result.isError, false, textOf(again.json));
      assert.equal(checks(ctx), 1);
      assert.equal(today(ctx), 1);
      assert.equal(spendMoves(ctx), 4, "both finished grills still count toward the dollar caps");
      const other = await postMcp(ctx, grillCall(3, "Decision: hire the painter instead."), { token, deps });
      assert.equal(other.json.result.isError, false, textOf(other.json));
      assert.equal(checks(ctx), 2);
      assert.equal(today(ctx), 2);
    } finally {
      await fake.close();
    }
  });

  it("does not count follow-ups or polls for a job result", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const usable = readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8");
    const fake = await startFakeOpenRouter({ chat: () => gate.then(() => ({ text: usable })) });
    const backgrounds = [];
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const started = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps: depsFor(fake, { waitMs: 40, backgrounds }) });
      const jobId = textOf(started.json).match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)?.[1];
      assert.ok(jobId, textOf(started.json));
      assert.equal(checks(ctx), 0);
      assert.equal(today(ctx), 0);
      const polled = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId } } },
        { token, deps: depsFor(fake, { waitMs: 20 }) },
      );
      assert.match(textOf(polled.json), /Still grilling/);
      assert.equal(checks(ctx), 0);
      release();
      await Promise.all(backgrounds);
      assert.equal(checks(ctx), 1);
      assert.equal(today(ctx), 1);
      for (const [id, detail] of [[3, "more"], [4, "options"], [5, "full"], [6, "deepen"]]) {
        await postMcp(
          ctx,
          { jsonrpc: "2.0", id, method: "tools/call", params: { name: "grill_result", arguments: { job_id: jobId, detail } } },
          { token, deps: depsFor(fake, { waitMs: 50 }) },
        );
      }
      assert.equal(checks(ctx), 1);
      assert.equal(today(ctx), 1);
    } finally {
      release();
      await fake.close();
    }
  });

  it("still stops at today's 30 completed checks, and leaves the dollar caps alone", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = depsFor(fake);
      const first = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      ctx.memory.command(["SET", dayKey(ctx), "30"]);
      const before = fake.seen.chat.length;
      const blocked = await postMcp(ctx, grillCall(2, "Decision: a different shed colour."), { token, deps });
      assert.equal(
        textOf(blocked.json),
        "You've hit today's daily limit of 30 checks on this account, so this one didn't run. It resets at 00:00 UTC. Wait until then.",
      );
      assert.doesNotMatch(textOf(blocked.json), /\bPro\b|subscription|\$|add checks/i);
      assert.equal(fake.seen.chat.length, before);
      assert.equal(checks(ctx), 1);
      assert.equal(monthlyCapUsd({}), 20);
      assert.equal(userMonthlyCapUsd({}), 5);
    } finally {
      await fake.close();
    }
  });

  const proReads = (ctx) => ctx.writes.filter((row) => row[0] === "GET" && String(row[1]).startsWith("grill:email:"));
  const seedPro = (ctx, subscription) => {
    const id = "acct_pro_daily";
    ctx.memory.command(["SET", proEmailIndexKey("invitee@example.com"), id]);
    ctx.memory.command(["SET", proAccountKey(id), JSON.stringify({ id, email: "invitee@example.com", subscription })]);
  };

  it("lets an active subscription past 30, and at its cap names this month's 200 checks", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      seedPro(ctx, "active");
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = depsFor(fake);
      const first = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      assert.equal(proReads(ctx).length, 0, "a grill under 30 does not read the Pro store");
      ctx.memory.command(["SET", dayKey(ctx), "30"]);
      const before = fake.seen.chat.length;
      const allowed = await postMcp(ctx, grillCall(2, "Decision: a different shed colour."), { token, deps });
      assert.equal(allowed.json.result.isError, false, textOf(allowed.json));
      assert.ok(fake.seen.chat.length > before, "30 completed checks is still under the higher cap");
      assert.ok(proReads(ctx).length > 0, "reaching 30 reads the Pro store");
      ctx.memory.command(["SET", dayKey(ctx), "100"]);
      ctx.memory.command(["SET", monthKey(ctx), "47"]);
      const chats = fake.seen.chat.length;
      const blocked = await postMcp(ctx, grillCall(3, "Decision: paint the door too."), { token, deps });
      assert.equal(
        textOf(blocked.json),
        "You've hit today's daily limit of 100 checks on this account, so this one didn't run. It resets at 00:00 UTC. Wait until then. You've used 47 of this month's 200 checks. That allowance resets next month on the 1st at 00:00 UTC.",
      );
      assert.doesNotMatch(textOf(blocked.json), /\bPro\b|subscription|\$/);
      assert.equal(fake.seen.chat.length, chats);
      assert.equal(checks(ctx), 47);
      assert.equal(monthlyCapUsd({}), 20);
      assert.equal(userMonthlyCapUsd({}), 5);
    } finally {
      await fake.close();
    }
  });

  it("uses GRILL_PRO_DAILY_LIMIT in the stop message", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_PRO_DAILY_LIMIT = "40";
      seedPro(ctx, "active");
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = depsFor(fake);
      const first = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      ctx.memory.command(["SET", dayKey(ctx), "39"]);
      const under = await postMcp(ctx, grillCall(2, "Decision: a different shed colour."), { token, deps });
      assert.equal(under.json.result.isError, false, textOf(under.json));
      ctx.memory.command(["SET", dayKey(ctx), "40"]);
      ctx.memory.command(["SET", monthKey(ctx), "12"]);
      const blocked = await postMcp(ctx, grillCall(3, "Decision: paint the door too."), { token, deps });
      assert.equal(
        textOf(blocked.json),
        "You've hit today's daily limit of 40 checks on this account, so this one didn't run. It resets at 00:00 UTC. Wait until then. You've used 12 of this month's 200 checks. That allowance resets next month on the 1st at 00:00 UTC.",
      );
    } finally {
      await fake.close();
    }
  });

  it("says the higher daily limit has ended when that row is no longer active", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      seedPro(ctx, "canceled");
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = depsFor(fake);
      const first = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      ctx.memory.command(["SET", dayKey(ctx), "30"]);
      const blocked = await postMcp(ctx, grillCall(2, "Decision: a different shed colour."), { token, deps });
      assert.equal(
        textOf(blocked.json),
        "The higher daily limit on this account has ended, so you've hit today's limit of 30 checks. It resets at 00:00 UTC. Wait until then.",
      );
    } finally {
      await fake.close();
    }
  });

  it("stops an active account at this month's 200 checks before the daily cap", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      seedPro(ctx, "active");
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = depsFor(fake);
      const first = await postMcp(ctx, grillCall(1, SUBJECT), { token, deps });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      ctx.memory.command(["SET", dayKey(ctx), "10"]);
      ctx.memory.command(["SET", monthKey(ctx), "200"]);
      const before = fake.seen.chat.length;
      const blocked = await postMcp(ctx, grillCall(2, "Decision: a different shed colour."), { token, deps });
      assert.equal(
        textOf(blocked.json),
        "You've hit this month's limit of 200 checks (you've used 200), so this one didn't run. It resets next month on the 1st at 00:00 UTC. Wait until then.",
      );
      assert.doesNotMatch(textOf(blocked.json), /\bPro\b|subscription|\$|add checks/i);
      assert.equal(fake.seen.chat.length, before);
    } finally {
      await fake.close();
    }
  });

  it("says in the terms that only a completed grill counts", () => {
    const terms = readFileSync(join(ROOT, "site/terms.html"), "utf8");
    assert.match(terms, /Only completed grills count as checks\. Retries, errors and follow-ups like 'more' or 'options' don't\./);
    const line = terms.match(/Only completed grills count as checks[\s\S]*?don't\./)?.[0] || "";
    assert.doesNotMatch(line, /\$/);
  });

  it("stores a reaction without the subject or the verdict text unless share_grill is true", async () => {
    const usable = readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8");
    const fake = await startFakeOpenRouter({ chat: () => ({ text: usable }) });
    const canary = "CANARY-FEEDBACK-SUBJECT-9f3a";
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const subject = `Decision: ship ${canary} next week because paid users cover support.`;
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: Date.parse("2026-11-09T12:00:00.000Z") };
      const grilled = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false } } },
        { token, deps },
      );
      assert.equal(grilled.json.result.isError, false, textOf(grilled.json));
      const key = Buffer.from(ctx.env.GRILL_RECORD_KEY, "base64");
      const quiet = await postMcp(
        ctx,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "grill_feedback", arguments: { rating: "meh", reason: "too vague", share_grill: false } },
        },
        { token, deps },
      );
      assert.equal(quiet.json.result.isError, false, textOf(quiet.json));
      // The reply says what was kept and for how long, so the person is not left to guess.
      assert.equal(
        textOf(quiet.json).trim(),
        "Noted. Grill keeps the rating, your one-line reason, the verdict label and the judge model for 180 days. Not the decision.",
      );
      const rows = await readFeedbackRecords((args) => ctx.memory.command(args), key);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].rating, "meh");
      assert.equal(rows[0].reason, "too vague");
      assert.equal(rows[0].model, "openai/gpt-5.6-sol");
      assert.equal(rows[0].verdict, "shaky");
      assert.equal(rows[0].account, createHash("sha256").update(personOf(ctx)).digest("hex"));
      assert.equal(JSON.stringify(rows[0]).includes(canary), false);
      assert.equal(JSON.stringify(rows[0]).includes("headline number"), false);
      assert.equal(Object.hasOwn(rows[0], "subject"), false);
      assert.equal(Object.hasOwn(rows[0], "layer1"), false);
      for (const args of ctx.writes.filter((row) => row[0] === "SET" && String(row[1]).startsWith("grill:hosted:feedback:"))) {
        assert.equal(args.join(" ").includes(canary), false);
        assert.equal(args.join(" ").includes("headline number"), false);
        assert.equal(args.join(" ").includes(personOf(ctx)), false);
      }
      const sent = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "grill_feedback", arguments: { rating: "helped", share_grill: true } } },
        { token, deps },
      );
      assert.match(textOf(sent.json), /This grill was sent so Grill can learn from it/);
      const both = await readFeedbackRecords((args) => ctx.memory.command(args), key);
      const shared = both.find((row) => row.rating === "helped");
      assert.equal(shared.subject, subject);
      assert.match(shared.layer1, /\*\*Shaky\.\*\*/);
      assert.match(shared.layer1, /headline number/);
    } finally {
      await fake.close();
    }
  });
});

// A look-back answered in chat. With one decision due, one answer is that decision's answer.
// With two or more due, Grill names each one, and an answer is saved only on the decision it
// names. An answer that names none of them is saved nowhere and counted nowhere.
describe("chat look-back when more than one decision is due", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  const JAN = Date.parse("2026-01-01T15:00:00Z");
  const FEB = Date.parse("2026-02-01T15:00:00Z");
  const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const cookie = () => `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  const exported = async (ctx, now = FEB) =>
    JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: cookie() } }), { ...ctx, now })).text());
  const rowFor = (rows, title) => rows.find((row) => row.block.includes(`title: ${title}\n`));
  const done = (ctx) => ctx.memory.command(["GET", "grill:metric:funnel_lookbacks_done"]);
  const look = async (ctx, token, args, now = FEB) => textOf((await postMcp(ctx, call(9, "grill_look_back", args), { token, deps: { now } })).json);

  async function decide(ctx, fake, token, title, now, { subject = `Decision: ${title}\nI'm 60% sure.`, confidence } = {}) {
    const deps = { ...judgeDeps(fake), waitMs: 20_000, now };
    const grilled = await postMcp(ctx, call(1, "grill", { subject, keep_records: true, quality_check: false }), { token, deps });
    assert.equal(grilled.json.result.isError, false, textOf(grilled.json));
    const args = { decided: `Go with ${title}.` };
    if (confidence) args.confidence = confidence;
    const saved = textOf((await postMcp(ctx, call(2, "grill_decided", args), { token, deps })).json);
    assert.match(saved, /^Saved\./);
  }

  it("names each decision that is due, and writes nothing when one answer names none of them", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN, { confidence: "60%" });
      await decide(ctx, fake, token, "Move office", JAN, { subject: "Decision: Move office\nI expect the move to take two weekends." });

      // Both came due on 15 Jan. The prompt says which is which.
      const asked = await look(ctx, token, {});
      assert.equal(
        asked,
        [
          "Hire contractor (due 15 Jan): You were 60% sure. What happened?",
          "Move office (due 15 Jan): You predicted the move to take two weekends. What happened?",
          "Say which one, and what happened.",
        ].join("\n"),
      );

      // One answer, no title. It could be about either, so it is saved on neither.
      const loose = await look(ctx, token, { happened: "came_true: yes\nhappened: It went fine." });
      assert.match(loose, /^Nothing was saved\. That answer did not name one of these decisions\. Which one is it about\?\n/);
      assert.match(loose, /Hire contractor \(due 15 Jan\)/);
      assert.match(loose, /Move office \(due 15 Jan\)/);
      assert.doesNotMatch(loose, /Saved with your decision record/);
      assert.doesNotMatch(loose, /came true|calls? back/, "an answer that names no decision is not scored against every decision");
      const rows = await exported(ctx);
      assert.equal(rows.length, 2);
      for (const row of rows) assert.equal(row.lookback, null, "no record got the answer");
      assert.equal(done(ctx), null, "nothing was counted as a look-back done");
      const page = await (await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: cookie() } }), { ...ctx, now: FEB })).text();
      assert.match(page, /2 decisions due for a look-back/);
    } finally {
      await fake.close();
    }
  });

  it("does not copy one answer onto every decision that is due, or count it once for each", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN);
      await decide(ctx, fake, token, "Move office", JAN);
      await decide(ctx, fake, token, "Cut prices", JAN);
      const reply = await look(ctx, token, { happened: "came_true: yes\nhappened: The contractor shipped on time." });
      const rows = await exported(ctx);
      assert.deepEqual(
        rows.map((row) => row.lookback),
        [null, null, null],
        "the answer named no decision, so no record holds it",
      );
      assert.equal(done(ctx), null);
      assert.doesNotMatch(reply, /3 calls back, 3 came true/);
      assert.doesNotMatch(reply, /Nothing is stored[\s\S]*Saved with your decision record/, "one reply never says both");
    } finally {
      await fake.close();
    }
  });

  it("saves a titled answer on the decision it names, with its own lines, and counts one look-back", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN, { confidence: "60%" });
      await decide(ctx, fake, token, "Move office", JAN, { confidence: "60%" });
      await decide(ctx, fake, token, "Cut prices", JAN, { confidence: "60%" });

      const reply = await look(ctx, token, { happened: "title: Hire contractor\ncame_true: no\nhappened: The contractor left after a week." });
      let rows = await exported(ctx);
      assert.deepEqual(rowFor(rows, "Hire contractor").lookback, { at: "2026-02-01T15:00:00.000Z", happened: "came_true: no happened: The contractor left after a week.", confirmed: true });
      assert.equal(rowFor(rows, "Move office").lookback, null);
      assert.equal(rowFor(rows, "Cut prices").lookback, null);
      assert.equal(done(ctx), "1", "one decision was looked back on, so one is counted");
      // The reply reads that one call back, says where the answer went, and names what is left.
      assert.match(reply, /\*\*Hire contractor\.\*\* Verdict then: shaky\./);
      assert.match(reply, /1 call back, 0 came true\./);
      assert.match(reply, /\n\nSaved with your decision record:\nHire contractor\n\nStill to answer:\nMove office \(due 15 Jan\): You were 60% sure\. What happened\?\nCut prices \(due 15 Jan\): You were 60% sure\. What happened\?$/);
      assert.doesNotMatch(reply, /Nothing is stored|Nothing was saved/, "something was stored, so the reply does not say otherwise");
      assert.doesNotMatch(reply, /\*\*Move office|\*\*Cut prices/, "the other decisions are not scored");

      // Two answers in one reply, each under its own title. A title that fits no decision is said, not guessed.
      const both = await look(ctx, token, {
        happened: ["title: Cut prices", "came_true: yes", "happened: Sales held.", "title: Raise prices", "came_true: no", "- title: move office.", "happened: Still packing."].join("\n"),
      });
      rows = await exported(ctx);
      assert.equal(rowFor(rows, "Cut prices").lookback.happened, "came_true: yes happened: Sales held.");
      assert.equal(rowFor(rows, "Move office").lookback.happened, "happened: Still packing.");
      assert.equal(rowFor(rows, "Hire contractor").lookback.happened, "came_true: no happened: The contractor left after a week.", "an earlier answer is not overwritten");
      assert.equal(done(ctx), "3");
      assert.match(both, /Saved with your decision record:\nCut prices\nMove office\n\nNothing was saved for "Raise prices"\. That title matches no single decision here\.$/);
      assert.doesNotMatch(both, /Nothing is stored/);
      assert.doesNotMatch(both, /Still to answer/, "nothing is left");
      assert.match(await look(ctx, token, {}), /^No saved decision is due for a look-back yet\./);
    } finally {
      await fake.close();
    }
  });

  it("says a note was saved and not scored, without saying nothing is stored", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN);
      await decide(ctx, fake, token, "Move office", JAN);
      const reply = await look(ctx, token, { happened: "title: Move office\nhappened: Still packing." });
      assert.equal(
        reply,
        [
          "## Look back",
          "",
          "Those notes did not say whether each call came true, so nothing was scored.",
          "",
          "Saved with your decision record:",
          "Move office",
          "",
          "Still to answer:",
          "Hire contractor (due 15 Jan): You didn't write a prediction. What happened?",
        ].join("\n"),
      );
      assert.equal(rowFor(await exported(ctx), "Move office").lookback.happened, "happened: Still packing.");
      assert.equal(done(ctx), "1");
    } finally {
      await fake.close();
    }
  });

  // The name is kept because other files cite it. The one-decision reply is what it always was,
  // except that it no longer says nothing is stored when the answer was saved.
  it("takes the decision's title in records, and then gives the reply one due decision has always had", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN, { confidence: "60%" });
      await decide(ctx, fake, token, "Move office", JAN, { confidence: "60%" });
      const blocks = Object.fromEntries((await exported(ctx)).map((row) => [row.block.match(/^title: (.*)$/m)[1], row.block]));

      // Named by the label the list showed. A plain sentence is enough: one decision is in view.
      const happened = "The move took four weekends, not two.";
      const named = await look(ctx, token, { records: "Move office (due 15 Jan)", happened });
      // The reading is the one-decision reading. Its words about storing nothing are left out,
      // because this answer was saved.
      assert.equal(
        named,
        ["## Look back", "", "Those notes did not say whether each call came true, so nothing was scored.", "", "You were 60% sure. What happened?", "", "Saved with your decision record."].join("\n"),
      );
      assert.equal(named, `${lookBack({ records: blocks["Move office"], happened }).replace("Nothing is stored. Those notes", "Those notes")}\n\nSaved with your decision record.`);
      let rows = await exported(ctx);
      assert.equal(rowFor(rows, "Move office").lookback.happened, happened);
      assert.equal(rowFor(rows, "Hire contractor").lookback, null);
      assert.equal(done(ctx), "1");

      // One decision is left due. From here every reply is the one-decision reply, word for word.
      const asked = await look(ctx, token, {});
      assert.equal(asked, lookBack({ records: blocks["Hire contractor"], happened: "" }));
      assert.equal(asked, "You were 60% sure. What happened?");
      const answer = "came_true: yes\nhappened: The contractor shipped.";
      const answered = await look(ctx, token, { happened: answer });
      const pasteReading = lookBack({ records: blocks["Hire contractor"], happened: answer });
      assert.match(pasteReading, /^## Look back\n\nNothing is stored\. This reading stays in the chat\.\n\n\*\*Hire contractor\.\*\*/);
      assert.equal(
        answered,
        `${pasteReading.replace("Nothing is stored. This reading stays in the chat.\n\n", "")}\n\nSaved with your decision record.`,
        "the one-decision reply is the paste reading, sentence for sentence, without the words about storing nothing",
      );
      assert.match(answered, /^## Look back\n\n\*\*Hire contractor\.\*\*/);
      rows = await exported(ctx);
      assert.equal(rowFor(rows, "Hire contractor").lookback.happened, "came_true: yes happened: The contractor shipped.");
      assert.equal(done(ctx), "2");

      // A name that fits no saved decision changes nothing.
      const missed = await look(ctx, token, { records: "Open a second shop", happened: "came_true: yes" });
      assert.equal(missed, "No saved decision matched that name.");
    } finally {
      await fake.close();
    }
  });

  it("does not say nothing is stored when the answer was saved on the one decision in view, and still says it when nothing was saved", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const STORES_NOTHING = "Nothing is stored. This reading stays in the chat.\n\n";
      const SAVED = "Saved with your decision record.";
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN, { confidence: "60%" });
      await decide(ctx, fake, token, "Move office", JAN, { confidence: "60%" });
      const blocks = Object.fromEntries((await exported(ctx)).map((row) => [row.block.match(/^title: (.*)$/m)[1], row.block]));

      // One decision named, and a note that cannot be scored. The note is saved, and the reply says only that.
      const note = "Still waiting on the second invoice.";
      const unscored = await look(ctx, token, { records: "Move office (due 15 Jan)", happened: note });
      assert.equal(
        unscored,
        ["## Look back", "", "Those notes did not say whether each call came true, so nothing was scored.", "", "You were 60% sure. What happened?", "", SAVED].join("\n"),
      );
      assert.equal(rowFor(await exported(ctx), "Move office").lookback.happened, note);

      // One decision left due, and an answer that can be scored.
      const answer = "came_true: yes\nhappened: The contractor shipped.";
      const paste = lookBack({ records: blocks["Hire contractor"], happened: answer });
      assert.ok(paste.includes(STORES_NOTHING), "the paste route stores nothing, and its reading says so");
      const scored = await look(ctx, token, { happened: answer });
      assert.equal(scored, `${paste.replace(STORES_NOTHING, "")}\n\n${SAVED}`);
      assert.equal(rowFor(await exported(ctx), "Hire contractor").lookback.happened, "came_true: yes happened: The contractor shipped.");

      // A pasted record that is one of this account's saved decisions: the answer is saved on it.
      const second = "came_true: no\nhappened: The contractor left in March.";
      const pastedSaved = await look(ctx, token, { records: blocks["Hire contractor"], happened: second });
      assert.equal(pastedSaved, `${lookBack({ records: blocks["Hire contractor"], happened: second }).replace(STORES_NOTHING, "")}\n\n${SAVED}`);
      assert.equal(rowFor(await exported(ctx), "Hire contractor").lookback.happened, "came_true: no happened: The contractor left in March.");

      // Every reply that says an answer was saved says nothing about storing nothing.
      for (const reply of [unscored, scored, pastedSaved]) {
        assert.ok(reply.endsWith(`\n\n${SAVED}`), reply);
        assert.doesNotMatch(reply, /Nothing is stored|stays in the chat|stores nothing/i, reply);
      }

      // A pasted record this account never saved has nowhere to be saved. The reading is the
      // paste route's own, and what it says about storing nothing is true.
      const elsewhere = world();
      await decide(elsewhere, fake, token, "Open a second shop", JAN, { confidence: "60%" });
      const foreign = (await exported(elsewhere))[0].block;
      const before = JSON.stringify(await exported(ctx));
      const notSaved = await look(ctx, token, { records: foreign, happened: "came_true: yes" });
      assert.equal(notSaved, lookBack({ records: foreign, happened: "came_true: yes" }));
      assert.ok(notSaved.includes(STORES_NOTHING), notSaved);
      assert.equal(notSaved.includes(SAVED), false);
      assert.equal(JSON.stringify(await exported(ctx)), before, "no record changed");

      // An account that keeps no records: the same.
      const off = world();
      const first = await postMcp(off, call(1, "grill", { subject: "Decision: wait a week.", keep_records: false, quality_check: false }), { token, deps: { ...judgeDeps(fake), waitMs: 20_000, now: JAN } });
      assert.equal(first.json.result.isError, false, textOf(first.json));
      const offReply = await look(off, token, { records: foreign, happened: "came_true: yes" });
      assert.equal(offReply, lookBack({ records: foreign, happened: "came_true: yes" }));
      assert.ok(offReply.includes(STORES_NOTHING), offReply);
      assert.equal(offReply.includes(SAVED), false);
      assert.deepEqual(await exported(off), []);
    } finally {
      await fake.close();
    }
  });

  it("tells two decisions with the same title apart by the day each fell due", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const WEEK = 7 * 24 * 60 * 60 * 1000;
      await decide(ctx, fake, token, "Weekly stock order", JAN);
      await decide(ctx, fake, token, "Weekly stock order", JAN + WEEK);
      const asked = await look(ctx, token, {});
      assert.match(asked, /^Weekly stock order \(due 15 Jan\): .*\nWeekly stock order \(due 22 Jan\): /);
      // The title alone fits both, so nothing is saved on either.
      const vague = await look(ctx, token, { records: "Weekly stock order", happened: "came_true: yes" });
      assert.match(vague, /^Nothing was changed\. Which record did you mean\?/);
      assert.equal((await exported(ctx)).some((row) => row.lookback), false);
      const exact = await look(ctx, token, { records: "Weekly stock order (due 22 Jan)", happened: "came_true: yes\nhappened: It sold out by Friday." });
      assert.match(exact, /Saved with your decision record\.$/);
      const rows = await exported(ctx);
      assert.deepEqual(
        rows.map((row) => [row.block.match(/^review: (.*)$/m)[1], row.lookback?.happened || ""]),
        [
          ["2026-01-15", ""],
          ["2026-01-22", "came_true: yes happened: It sold out by Friday."],
        ],
      );
      assert.equal(done(ctx), "1");
    } finally {
      await fake.close();
    }
  });

  it("reads pasted records as the paste route does, and saves only where a title says", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await decide(ctx, fake, token, "Hire contractor", JAN, { confidence: "60%" });
      await decide(ctx, fake, token, "Move office", JAN, { confidence: "60%" });
      const paste = (await exported(ctx)).map((row) => row.block).join("\n\n");

      // One answer with no title. The reading is the paste route's own. Nothing is saved, and it says so.
      const loose = await look(ctx, token, { records: paste, happened: "came_true: yes" });
      assert.equal(loose, lookBack({ records: paste, happened: "came_true: yes" }));
      assert.match(loose, /Nothing is stored\./);
      assert.equal((await exported(ctx)).some((row) => row.lookback), false);
      assert.equal(done(ctx), null);

      const titled = await look(ctx, token, { records: paste, happened: "title: Hire contractor\ncame_true: no\nhappened: Left after a week." });
      const rows = await exported(ctx);
      assert.equal(rowFor(rows, "Hire contractor").lookback.happened, "came_true: no happened: Left after a week.");
      assert.equal(rowFor(rows, "Move office").lookback, null);
      assert.equal(done(ctx), "1");
      assert.match(titled, /\n\nSaved with your decision record:\nHire contractor$/);
      assert.doesNotMatch(titled, /Nothing is stored/);
      assert.match(titled, /Still to answer:\n\nYou were 60% sure\. What happened\?/, "the paste route's own list of what is left stays");
    } finally {
      await fake.close();
    }
  });

  it("tells the assistant to relay the list and pass back the title the person picks", () => {
    assert.match(
      HOSTED_INSTRUCTIONS,
      /When they say look back, call grill_look_back and relay what it returns\. With a Grill account it can read saved records, so they do not have to paste\. When it lists several decisions, ask which one they mean, then call it again with that title in records and what happened in happened\./,
    );
    assert.doesNotMatch(HOSTED_INSTRUCTIONS, /relay its one line/);
    const tool = hostedTools().find((item) => item.name === "grill_look_back");
    assert.equal(tool.description, HOSTED_LOOK_BACK_DESCRIPTION);
    assert.match(tool.description, /When several are due, the result lists them by title: ask which one they mean, then call again with that title in records and what happened in happened\./);
    assert.match(tool.description, /a look-back answer is saved on the one record in view, or, when several are, only on the record it names\./);
    assert.equal(tool.inputSchema.properties.records.description, HOSTED_LOOK_BACK_RECORDS);
    assert.match(HOSTED_LOOK_BACK_RECORDS, /^Optional\. Omit it to read the saved decisions that are due\. Or the title of one saved decision, as the result listed it\./);
    assert.equal(tool.inputSchema.required, undefined, "nothing has to be pasted");
    for (const text of [HOSTED_LOOK_BACK_DESCRIPTION, HOSTED_LOOK_BACK_RECORDS]) assert.doesNotMatch(text, /[\u2013\u2014]/);
    // The data ledger says the same thing about titles in the chat.
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    assert.match(ledger, /two or more saved decisions are due, the reply lists them by title so you can say which one you mean, and an answer is saved only on the decision it names\./);
  });
});

describe("outside counters, written when the event happens", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  const HOUR = 60 * 60 * 1000;
  const JAN = Date.parse("2026-01-01T15:00:00Z");
  const FEB = Date.parse("2026-02-01T15:00:00Z");
  // The test person is invitee@example.com. This list does not hold them, so they are outside.
  const LIST = "owner@grill.example, tester@grill.example";
  const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const cookie = () => `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  const hash = (ctx, key) => hashFields(ctx.memory.command(["HGETALL", key]));
  const marksOf = (ctx) => hash(ctx, `grill:hosted:outside:${personOf(ctx)}`);
  const outsideWrites = (ctx) => ctx.writes.filter((args) => args.some((part) => part.includes("outside")));
  const HASH_OPS = ["HINCRBY", "HSET", "HSETNX", "HDEL", "HGET", "HGETALL", "LINDEX"];
  const exported = async (ctx, now = FEB) =>
    JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: cookie() } }), { ...ctx, now })).text());
  const form = (ctx, handler, path, body, now) =>
    handler(new Request(`https://grillyour.ai${path}`, { method: "POST", headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" }, body }), { ...ctx, now });

  async function grill(ctx, fake, token, title, now, args = { keep_records: true }) {
    const deps = { ...judgeDeps(fake), waitMs: 20_000, now };
    const out = await postMcp(ctx, call(1, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, quality_check: false, ...args }), { token, deps });
    assert.equal(out.json.result.isError, false, textOf(out.json));
    return textOf(out.json);
  }
  const decided = async (ctx, fake, token, title, now) =>
    textOf((await postMcp(ctx, call(2, "grill_decided", { decided: `Go with ${title}.` }), { token, deps: { ...judgeDeps(fake), now } })).json);

  it("with the internal list unset, not one outside key is written", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      assert.equal(ctx.env.GRILL_INTERNAL_EMAILS, undefined);
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      // Every event that counts for an outside account: a first grill, a records answer, a choice
      // with a look-back date, a come-back, a moved date, an answer in chat, a tap, a note, a switch.
      await grill(ctx, fake, token, "Hire contractor", JAN);
      assert.match(await decided(ctx, fake, token, "Hire contractor", JAN), /^Saved\. Look-back 15 Jan\./);
      await grill(ctx, fake, token, "Move office", JAN + 30 * HOUR);
      assert.match(await decided(ctx, fake, token, "Move office", JAN + 30 * HOUR), /^Saved\./);
      const [first, second] = await exported(ctx, JAN + 31 * HOUR);
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=review&id=${first.id}&value=set&review=2026-01-20`, JAN + 31 * HOUR)).status, 303);
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=review&id=${second.id}&value=off`, JAN + 31 * HOUR)).status, 303);
      const said = await postMcp(ctx, call(3, "grill_look_back", { happened: "came_true: yes\nhappened: It worked." }), { token, deps: { now: FEB } });
      assert.match(textOf(said.json), /Saved with your decision record\./);
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=outcome&id=${second.id}&value=held`, FEB)).status, 303);
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=note&id=${second.id}&note=Fine`, FEB)).status, 303);
      assert.equal((await form(ctx, handleAccount, "/account", "action=records&value=off", FEB)).status, 303);
      assert.equal((await form(ctx, handleAccount, "/account", "action=records&value=keep", FEB)).status, 303);

      assert.deepEqual(outsideWrites(ctx), [], "fail closed: no key with outside in it was read or written");
      assert.deepEqual(ctx.writes.filter((args) => HASH_OPS.includes(args[0])), [], "and no hash command ran at all");
      assert.equal(ctx.memory.command(["GET", OUTSIDE_LIVE_KEY]), null);
      assert.equal(ctx.memory.command(["GET", OUTSIDE_SEEN_KEY]), null);
      for (const key of Object.values(OUTSIDE_KEYS)) assert.deepEqual(hash(ctx, key), {}, key);
      assert.deepEqual(marksOf(ctx), {});
      const rows = await exported(ctx);
      assert.equal(rows.length, 2);
      assert.equal(rows.every((row) => row.lookback), true, "the look-backs themselves were saved as before");
      for (const row of rows) assert.equal(row.lookback_counted_day, "", "no record is marked as counted");

      // A value with no address in it is the same as unset.
      ctx.env.GRILL_INTERNAL_EMAILS = "on";
      await grill(ctx, fake, token, "Cut prices", FEB + HOUR);
      await decided(ctx, fake, token, "Cut prices", FEB + HOUR);
      assert.deepEqual(outsideWrites(ctx), []);
      assert.deepEqual(ctx.writes.filter((args) => HASH_OPS.includes(args[0])), []);
    } finally {
      await fake.close();
    }
  });

  it("counts an outside person's first grill once, under its day and app, and a come-back 20 hours on", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await grill(ctx, fake, token, "Hire contractor", JAN, { keep_records: false });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrills), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrillApp), { claude: "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.cameBack), {});
      assert.equal(ctx.memory.command(["GET", OUTSIDE_LIVE_KEY]), "2026-01-01", "the day counting began");
      assert.deepEqual(marksOf(ctx), {
        signed: "2026-01-01",
        call1: new Date(JAN).toISOString(),
        grilled: "1",
        first: new Date(JAN).toISOString(),
      });

      // A second grill the same afternoon, and one a minute short of 20 hours: not a come-back.
      await grill(ctx, fake, token, "Move office", JAN + 2 * HOUR, {});
      await grill(ctx, fake, token, "Cut prices", JAN + 20 * HOUR - 60_000, {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.cameBack), {});
      // 20 hours after the first: counted once, under the day of the first grill.
      await grill(ctx, fake, token, "Change supplier", JAN + 20 * HOUR, {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.cameBack), { "2026-01-01": "1" });
      await grill(ctx, fake, token, "Renew the lease", JAN + 9 * 24 * HOUR, {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.cameBack), { "2026-01-01": "1" }, "a person comes back once");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrills), { "2026-01-01": "1" }, "and has one first grill");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrillApp), { claude: "1" });
      assert.deepEqual(marksOf(ctx), {
        signed: "2026-01-01",
        call1: new Date(JAN).toISOString(),
        grilled: "1",
        first: new Date(JAN).toISOString(),
        back: "1",
      });
      assert.equal(ctx.memory.command(["GET", "grill:metric:funnel_grills"]), "5", "the all-accounts funnel still counts every grill");

      // Two grills that finish together both find no mark yet. Only the one that sets it counts.
      const racing = world();
      racing.env.GRILL_INTERNAL_EMAILS = LIST;
      const plain = racing.redis;
      racing.redis = async (args) => {
        const answer = await plain(args);
        return args[0] === "HGETALL" && String(args[1]).startsWith("grill:hosted:outside:") ? [] : answer;
      };
      await grill(racing, fake, token, "Hire contractor", JAN, { keep_records: false });
      await grill(racing, fake, token, "Move office", JAN + 30 * HOUR, {});
      assert.deepEqual(hash(racing, OUTSIDE_KEYS.firstGrills), { "2026-01-01": "1" }, "the grill that lost the mark does not count a second first grill");
      assert.deepEqual(hash(racing, OUTSIDE_KEYS.firstGrillApp), { claude: "1" });

      // The counters hold a day or an app and a number. No address, no account id, no time of day.
      const id = personOf(ctx);
      const counted = ctx.writes.filter((args) => args[0] === "HINCRBY");
      assert.ok(counted.length >= 3);
      for (const args of counted) {
        assert.ok(args[1].startsWith("grill:metric:outside:"), args[1]);
        assert.match(args[2], /^(\d{4}-\d{2}-\d{2}|claude)$/);
        assert.equal(args[3], "1");
        assert.equal(args.join(" ").includes(id), false);
        assert.equal(args.join(" ").includes("invitee"), false);
      }
      // The marks that keep it to one count per person sit under the account's own id, like its other keys.
      for (const args of outsideWrites(ctx).filter((item) => !item[1].startsWith("grill:metric:outside:"))) {
        assert.equal(args[1], `grill:hosted:outside:${id}`);
        assert.equal(args.join(" ").includes("invitee"), false);
      }
    } finally {
      await fake.close();
    }
  });

  it("counts a person's first saved choice once, under the day of their first grill, within 14 days", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await grill(ctx, fake, token, "Hire contractor", JAN);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstChoice), {});
      // The first save, two days on, is filed under the day of the first grill.
      await grill(ctx, fake, token, "Move office", JAN + 48 * HOUR, {});
      assert.match(await decided(ctx, fake, token, "Move office", JAN + 48 * HOUR), /^Saved\./);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstChoice), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.choices), { "2026-01-03": "1" }, "every save still counts by its own day");
      assert.equal(marksOf(ctx).chose, "1");
      // A second save adds to choices, not to first choices.
      await decided(ctx, fake, token, "Hire contractor", JAN + 49 * HOUR);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstChoice), { "2026-01-01": "1" }, "once per person");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.choices), { "2026-01-03": "2" });

      // Someone whose first save comes 14 days or more after their first grill is not counted.
      const late = world();
      late.env.GRILL_INTERNAL_EMAILS = LIST;
      await grill(late, fake, token, "Hire contractor", JAN);
      await grill(late, fake, token, "Cut prices", JAN + 14 * 24 * HOUR, {});
      assert.match(await decided(late, fake, token, "Cut prices", JAN + 14 * 24 * HOUR), /^Saved\./);
      assert.deepEqual(hash(late, OUTSIDE_KEYS.firstChoice), {});
      assert.equal(marksOf(late).chose, undefined);
    } finally {
      await fake.close();
    }
  });

  it("counts nothing for an account on the internal list, by its own address or its person's", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = `${LIST}, Invitee@Example.com`;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await grill(ctx, fake, token, "Hire contractor", JAN);
      await decided(ctx, fake, token, "Hire contractor", JAN);
      await grill(ctx, fake, token, "Move office", JAN + 30 * HOUR);
      const said = await postMcp(ctx, call(3, "grill_look_back", { happened: "came_true: yes\nhappened: It worked." }), { token, deps: { now: FEB } });
      assert.match(textOf(said.json), /Saved with your decision record\./);
      assert.deepEqual(ctx.writes.filter((args) => HASH_OPS.includes(args[0])), [], "no counter and no mark for an internal account");
      for (const key of Object.values(OUTSIDE_KEYS)) assert.deepEqual(hash(ctx, key), {}, key);
      assert.deepEqual(marksOf(ctx), {});
      assert.equal((await exported(ctx))[0].lookback_counted_day, "");
      // All that is written is two days: the day the list was first seen set, so the readout can say
      // counting is on, and each day an event was handled with it set, so the readout can show the last one.
      assert.deepEqual(outsideWrites(ctx), [
        ["SET", OUTSIDE_LIVE_KEY, "2026-01-01", "NX"],
        ["SET", FIRST_CHOICE_LIVE_KEY, "2026-01-01", "NX"],
        ["SET", OUTSIDE_SEEN_KEY, "2026-01-01"],
        ["SET", OUTSIDE_SEEN_KEY, "2026-01-02"],
      ]);
      assert.equal(ctx.memory.command(["GET", OUTSIDE_LIVE_KEY]), "2026-01-01");
      assert.equal(ctx.memory.command(["GET", OUTSIDE_SEEN_KEY]), "2026-01-02");

      // An agent that acts for an internal person is internal too. One that acts for an outside person is counted.
      const firstAnswerFrom = async (human) => {
        const agentWorld = world();
        agentWorld.env.GRILL_INTERNAL_EMAILS = LIST;
        const id = "g_agent-account";
        agentWorld.memory.command(["SET", `grill:hosted:acct:${id}`, JSON.stringify({ id, email: "invitee@example.com", human, records: null, keyCipher: "x", keyHash: "h", createdAt: "2026-01-01T00:00:00Z" })]);
        agentWorld.memory.command(["SET", identKeyFor(agentWorld.env, "user_invitee"), id]);
        assert.equal((await form(agentWorld, handleAccount, "/account", "action=records&value=keep", JAN)).status, 303);
        assert.equal(JSON.parse(agentWorld.memory.command(["GET", `grill:hosted:acct:${id}`])).records, "keep", "the answer itself was saved");
        return hash(agentWorld, OUTSIDE_KEYS.recordsOn);
      };
      assert.deepEqual(await firstAnswerFrom("owner@grill.example"), {}, "a first answer from an internal person's agent is not counted");
      assert.deepEqual(await firstAnswerFrom("pat@elsewhere.example"), { "2026-01-01": "1" });
    } finally {
      await fake.close();
    }
  });

  it("files an account that grilled before counting began under the day it started", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      // The account exists and its own spend log holds a grill from December, before the list was set.
      await postMcp(ctx, call(1, "no_such_tool", {}), { token });
      const id = personOf(ctx);
      ctx.memory.command(["RPUSH", `grill:hosted:spendlog:${id}`, JSON.stringify({ at: "2025-12-20T09:12:00.000Z", costUsd: 0.02, model: "x/y" })]);
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      await grill(ctx, fake, token, "Hire contractor", JAN, { keep_records: false });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrills), { "2025-12-20": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.cameBack), { "2025-12-20": "1" }, "this grill is their come-back");
      assert.deepEqual(marksOf(ctx), { call1: "2025-12-20T09:12:00.000Z", first: "2025-12-20T09:12:00.000Z", back: "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.secondWithin7d), {}, "12 days on is outside the 7 days");
      assert.equal(ctx.memory.command(["GET", OUTSIDE_LIVE_KEY]), "2026-01-01");
      // A repeat still inside 7 days counts on the first call after the counter exists.
      const recent = world();
      await postMcp(recent, call(1, "no_such_tool", {}), { token });
      const recentId = personOf(recent);
      recent.memory.command(["RPUSH", `grill:hosted:spendlog:${recentId}`, JSON.stringify({ at: "2025-12-30T15:00:00.000Z", costUsd: 0.02, model: "x/y" })]);
      recent.env.GRILL_INTERNAL_EMAILS = LIST;
      await grill(recent, fake, token, "Hire contractor", JAN, { keep_records: false });
      assert.deepEqual(hash(recent, OUTSIDE_KEYS.secondWithin7d), { "2026-01-01": "1" });
      assert.deepEqual(hash(recent, OUTSIDE_KEYS.secondSameDay), {});
    } finally {
      await fake.close();
    }
  });

  it("counts a look-back that was answered before its first-answer time was kept as done, once its date is moved", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const DAY = 24 * HOUR;
      // Before counting began: a decision, and its look-back answer on 21 January.
      await grill(ctx, fake, token, "Hire contractor", JAN);
      await decided(ctx, fake, token, "Hire contractor", JAN);
      const said = await postMcp(ctx, call(3, "grill_look_back", { happened: "came_true: yes\nhappened: It worked." }), { token, deps: { now: JAN + 20 * DAY } });
      assert.match(textOf(said.json), /Saved with your decision record\./);
      // The code of that time kept no first-answer time. Put the stored record back to that shape:
      // a look-back, and no `lookbackFirstAt`.
      const [made] = await exported(ctx);
      const id = personOf(ctx);
      const dataKey = Buffer.from(decryptString(ctx.memory.command(["GET", `grill:hosted:rkey:${id}`]), keyFromEnv(ctx.env, "GRILL_RECORD_KEY")), "base64");
      const recordKey = `grill:hosted:record:${id}:${made.id}`;
      const stored = JSON.parse(decryptString(ctx.memory.command(["GET", recordKey]), dataKey));
      assert.equal(stored.lookbackFirstAt, new Date(JAN + 20 * DAY).toISOString());
      delete stored.lookbackFirstAt;
      ctx.memory.command(["SET", recordKey, encryptString(JSON.stringify(stored), dataKey)]);
      const [old] = await exported(ctx);
      assert.deepEqual({ answered: Boolean(old.lookback), first: old.lookback_first_at, counted: old.lookback_counted_day }, { answered: true, first: "", counted: "" });
      for (const key of Object.values(OUTSIDE_KEYS)) assert.deepEqual(hash(ctx, key), {}, key);

      // The list is set. On 1 February the person moves that look-back to 20 February.
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=review&id=${old.id}&value=set&review=2026-02-20`, FEB)).status, 303);
      const moved = { due: { "2026-02-20": "1" }, people: { "2026-02-20": "1" }, done7: { "2026-02-20": "1" }, done14: { "2026-02-20": "1" } };
      const lookbacks = () => ({
        due: hash(ctx, OUTSIDE_KEYS.lookbacksDue),
        people: hash(ctx, OUTSIDE_KEYS.lookbackPeople),
        done7: hash(ctx, OUTSIDE_KEYS.lookbacksDone7d),
        done14: hash(ctx, OUTSIDE_KEYS.lookbacksDone14d),
      });
      assert.deepEqual(lookbacks(), moved, "it is counted as due on the new day, and as done: it already has its answer");
      assert.equal((await exported(ctx))[0].lookback_counted_day, "2026-02-20");

      // A new answer the next day is a second answer. It adds nothing, and the first time is the old answer's.
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=outcome&id=${old.id}&value=held`, FEB + DAY)).status, 303);
      assert.deepEqual(lookbacks(), moved, "done once, not twice");
      const [after] = await exported(ctx, FEB + DAY);
      assert.equal(after.lookback_first_at, new Date(JAN + 20 * DAY).toISOString());
      assert.equal(after.lookback.at, new Date(FEB + DAY).toISOString());
    } finally {
      await fake.close();
    }
  });

  it("keeps the last day an event was handled with the list set, and the readout warns once the list is unset", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const DAY = 24 * HOUR;
      const seenWrites = () => ctx.writes.filter((args) => args[1] === OUTSIDE_SEEN_KEY);
      const seenDay = () => ctx.memory.command(["GET", OUTSIDE_SEEN_KEY]);
      // The readout as an operator runs it: it reads this store, and has no way to see the server's settings.
      const readout = (now) =>
        outsideLoopLines({
          env: { UPSTASH_REDIS_REST_URL: "https://redis.example.test", UPSTASH_REDIS_REST_TOKEN: "redis-token" },
          fetch: async (url, init) => Response.json({ result: ctx.memory.command(JSON.parse(init.body)) }),
          now,
        });
      const LAST = "Last day the server handled an event with the list set:";

      // Several events on 1 January write the day once. The next day writes it once more.
      await grill(ctx, fake, token, "Hire contractor", JAN);
      await decided(ctx, fake, token, "Hire contractor", JAN);
      await grill(ctx, fake, token, "Move office", JAN + 2 * HOUR, {});
      assert.deepEqual(seenWrites(), [["SET", OUTSIDE_SEEN_KEY, "2026-01-01"]], "once per process per day");
      await grill(ctx, fake, token, "Cut prices", JAN + 30 * HOUR, {});
      assert.deepEqual(seenWrites().map((args) => args[2]), ["2026-01-01", "2026-01-02"]);
      assert.equal(seenDay(), "2026-01-02");
      // A late request carrying an earlier time does not move the day back.
      await decided(ctx, fake, token, "Move office", JAN + 3 * HOUR);
      assert.equal(seenDay(), "2026-01-02");
      // It is a day and nothing else: no account, no address, no time of day.
      for (const args of seenWrites()) assert.deepEqual(args.slice(3), [], "a plain SET that never expires");
      const fresh = await readout(JAN + 31 * HOUR);
      assert.deepEqual(fresh.slice(0, 4), ["Outside loop readout (UTC day 2026-01-02)", "Counting since: 2026-01-01", `${LAST} 2026-01-02`, "Outside people who grilled: 1"]);
      assert.equal(fresh.some((line) => line.startsWith("Warning:")), false);

      // The list is unset on the server, and a new process starts. Events go on. Nothing outside is written.
      delete ctx.env.GRILL_INTERNAL_EMAILS;
      resetHostedCaches();
      const before = ctx.writes.length;
      await grill(ctx, fake, token, "Change supplier", FEB, {});
      await decided(ctx, fake, token, "Change supplier", FEB);
      assert.deepEqual(ctx.writes.slice(before).filter((args) => args.some((part) => part.includes("outside"))), [], "fail closed");
      assert.equal(seenDay(), "2026-01-02", "the day stops moving");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.choices), { "2026-01-01": "2" }, "the February choice was not counted");
      // The readout cannot see the server. It can see that the day stopped moving, and it says so.
      const later = await readout(FEB + DAY);
      assert.deepEqual(later.slice(0, 5), [
        "Outside loop readout (UTC day 2026-02-02)",
        "Counting since: 2026-01-01",
        `${LAST} 2026-01-02`,
        "Warning: that is 31 days ago. Either no account has used Grill since, or the internal list was unset on the server and nothing has been counted since. Check the list on the host before you read the numbers below.",
        "Outside people who grilled: 1",
      ]);

      // The list is set again: the next event moves the day, and the warning goes.
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      resetHostedCaches();
      await grill(ctx, fake, token, "Renew the lease", FEB + 2 * DAY, {});
      assert.equal(seenDay(), "2026-02-03");
      assert.equal(ctx.memory.command(["GET", OUTSIDE_LIVE_KEY]), "2026-01-01", "the day counting began does not move");
      const back = await readout(FEB + 2 * DAY);
      assert.equal(back[2], `${LAST} 2026-02-03`);
      assert.equal(back.some((line) => line.startsWith("Warning:")), false);
    } finally {
      await fake.close();
    }
  });

  it("counts the first answer to the records question, and not a later switch", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: JAN };
      // The question, with no answer yet. Showing it is counted. Answering it is not, until they answer.
      const asked = await postMcp(ctx, call(1, "grill", { subject: "Decision: Hire contractor", quality_check: false }), { token, deps });
      assert.equal(textOf(asked.json), CONSENT_TEXT);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.consentShown), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.recordsOn), {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.recordsOff), {});
      assert.equal(marksOf(ctx).call1, undefined, "the question is not a grill call");
      await grill(ctx, fake, token, "Hire contractor", JAN, { keep_records: true });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.recordsOn), { "2026-01-01": "1" });
      // Later they switch it off in chat, on again on the account page, and off on Your grills.
      await grill(ctx, fake, token, "Move office", JAN + HOUR, { keep_records: false });
      assert.equal((await form(ctx, handleAccount, "/account", "action=records&value=keep", JAN + 2 * HOUR)).status, 303);
      assert.equal((await form(ctx, handleDecisions, "/decisions", "action=records&value=off", JAN + 3 * HOUR)).status, 303);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.recordsOn), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.recordsOff), {}, "a switch is not an answer to the question");

      // A person who first answers no, the next day, on the account page.
      const other = world();
      other.env.GRILL_INTERNAL_EMAILS = LIST;
      await postMcp(other, call(1, "no_such_tool", {}), { token });
      assert.equal((await form(other, handleAccount, "/account", "action=records&value=off", JAN + 24 * HOUR)).status, 303);
      assert.equal((await form(other, handleAccount, "/account", "action=records&value=off", JAN + 25 * HOUR)).status, 303);
      assert.deepEqual(hash(other, OUTSIDE_KEYS.recordsOff), { "2026-01-02": "1" });
      assert.deepEqual(hash(other, OUTSIDE_KEYS.recordsOn), {});
    } finally {
      await fake.close();
    }
  });

  it("counts a collected verdict, follow-ups, second grills, decisions visits, sign-ups with no grill and quick picks", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const DAY = 24 * HOUR;
      const deps = { ...judgeDeps(fake), waitMs: 20_000, now: JAN };
      // A sign-up, and the records question on the judge page, before any grill call.
      await postMcp(ctx, call(1, "no_such_tool", {}), { token, deps: { now: JAN } });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.signups), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.signupGrilled), {});
      assert.equal(marksOf(ctx).call1, undefined);
      const judge = await handleJudge(new Request("https://grillyour.ai/judge", { headers: { cookie: cookie() } }), { ...ctx, now: JAN });
      assert.equal(judge.status, 200);
      assert.match(await judge.text(), /Keep a record of your decisions on your Grill account\?/);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.consentShown), { "2026-01-01": "1" });

      const asked = await postMcp(
        ctx,
        call(2, "grill", { subject: "Decision: Hire contractor\nI'm 60% sure.", quality_check: false }),
        { token, deps },
      );
      assert.equal(textOf(asked.json), CONSENT_TEXT);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.consentShown), { "2026-01-01": "2" });
      assert.equal(marksOf(ctx).call1, undefined, "showing the question is not a grill call");

      const backgrounds = [];
      const waiting = await postMcp(
        ctx,
        call(3, "grill", { subject: "Decision: Hire contractor\nI'm 60% sure.", keep_records: true, quality_check: false }),
        { token, deps: { ...deps, waitMs: 0, backgrounds } },
      );
      const waitingText = textOf(waiting.json);
      assert.match(waitingText, /Still grilling/);
      assert.equal(marksOf(ctx).call1, new Date(JAN).toISOString());
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.signupGrilled), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.verdictCollected), {}, "the call has not collected a verdict");
      await Promise.all(backgrounds);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrills), { "2026-01-01": "1" }, "the judge finished");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.verdictCollected), {}, "the judge finishing is not a collected verdict");

      const jobId = waitingText.match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)[1];
      const collected = await postMcp(ctx, call(4, "grill_result", { job_id: jobId }), { token, deps: { ...deps, waitMs: 500 } });
      assert.equal(collected.json.result.isError, false, textOf(collected.json));
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.verdictCollected), { "2026-01-01": "1" });
      for (const [detail, key] of [
        ["more", "followMore"],
        ["options", "followOptions"],
        ["full", "followFull"],
      ]) {
        const layer = await postMcp(ctx, call(5, "grill_result", { job_id: jobId, detail }), { token, deps });
        assert.equal(layer.json.result.isError, false, `${detail}: ${textOf(layer.json)}`);
        assert.equal(hash(ctx, OUTSIDE_KEYS[key])["2026-01-01"], "1", detail);
      }
      const deepen = await postMcp(ctx, call(5, "grill_result", { job_id: jobId, detail: "deepen" }), { token, deps });
      assert.equal(hash(ctx, OUTSIDE_KEYS.followMore)["2026-01-01"], "1", "deepen is not a follow-up count");
      assert.equal(deepen.json.result.isError === true || textOf(deepen.json).length > 0, true);

      const blank = await postMcp(ctx, call(6, "grill_decided", { pick: "going ahead", decided: "   " }), { token, deps: { now: JAN } });
      assert.match(textOf(blank.json), /own words/);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.pickAhead), {}, "a rejected pick is not counted");
      await postMcp(ctx, call(6, "grill_decided", { pick: "going ahead", decided: "" }), { token, deps: { now: JAN } });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.pickAhead), {}, "a retry of that rejection still adds nothing");

      const unsure = await postMcp(ctx, call(6, "grill_decided", { pick: "not sure yet", decided: "not sure yet" }), { token, deps: { now: JAN } });
      assert.equal(textOf(unsure.json), PICK_UNSURE_TEXT);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.pickUnsure), { "2026-01-01": "1" });
      assert.equal((await exported(ctx, JAN)).length, 0, "not sure yet saves nothing");
      const ahead = await postMcp(
        ctx,
        call(7, "grill_decided", { pick: "going ahead", decided: "Hire the contractor.", confidence: "60%" }),
        { token, deps: { now: JAN } },
      );
      assert.match(textOf(ahead.json), /^Saved\./);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.pickAhead), { "2026-01-01": "1" });
      const [saved] = await exported(ctx, JAN);
      const parsed = parseRecords(saved.block)[0];
      assert.equal(parsed.decided, "Hire the contractor.");
      assert.equal(parsed.confidence, "60%");
      assert.equal(saved.block.includes("not sure yet"), false);

      await grill(ctx, fake, token, "Move office", JAN + 2 * HOUR, {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.secondSameDay), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.secondWithin7d), { "2026-01-01": "1" });
      await grill(ctx, fake, token, "Cut prices", JAN + 3 * DAY, {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.secondSameDay), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.secondWithin7d), { "2026-01-01": "1", "2026-01-04": "1" });
      await grill(ctx, fake, token, "Renew the lease", JAN + 8 * DAY, {});
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.secondWithin7d), { "2026-01-01": "1", "2026-01-04": "1" });

      const visit = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: cookie() } }), { ...ctx, now: JAN });
      assert.equal(visit.status, 200);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.decisionsVisits), { "2026-01-01": "1" });
      const one = await handleDecisions(new Request(`https://grillyour.ai/decisions?id=${saved.id}`, { headers: { cookie: cookie() } }), { ...ctx, now: JAN });
      assert.equal(one.status, 200);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.decisionsVisits), { "2026-01-01": "2" });
      await exported(ctx, JAN);
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.decisionsVisits), { "2026-01-01": "2" }, "an export is not a page visit");
      await handleDecisions(new Request(`https://grillyour.ai/decisions?id=${saved.id}`, { method: "HEAD", headers: { cookie: cookie() } }), { ...ctx, now: JAN });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.decisionsVisits), { "2026-01-01": "2" }, "a HEAD is not a page visit");

      await grill(ctx, fake, token, "Change supplier", JAN + 3 * DAY + HOUR, {});
      const changing = await postMcp(
        ctx,
        call(8, "grill_decided", { pick: "changing it", decided: "Change the supplier." }),
        { token, deps: { now: JAN + 3 * DAY + HOUR } },
      );
      assert.match(textOf(changing.json), /^Saved\./);
      assert.equal(hash(ctx, OUTSIDE_KEYS.pickChanging)["2026-01-04"], "1");
      await grill(ctx, fake, token, "Drop the plan", JAN + 3 * DAY + 2 * HOUR, {});
      const dropping = await postMcp(
        ctx,
        call(9, "grill_decided", { pick: "dropping it", decided: "Drop the plan." }),
        { token, deps: { now: JAN + 3 * DAY + 2 * HOUR } },
      );
      assert.match(textOf(dropping.json), /^Saved\./);
      assert.equal(hash(ctx, OUTSIDE_KEYS.pickDropping)["2026-01-04"], "1");

      assert.equal((await form(ctx, handleAccount, "/account", "action=records&value=off", JAN + 3 * DAY)).status, 303);
      const offUnsure = await postMcp(ctx, call(10, "grill_decided", { pick: "Not Sure Yet" }), { token, deps: { now: JAN + 3 * DAY } });
      assert.equal(textOf(offUnsure.json), PICK_UNSURE_TEXT);
      assert.equal(hash(ctx, OUTSIDE_KEYS.pickUnsure)["2026-01-04"], "1");
      const offAhead = await postMcp(
        ctx,
        call(11, "grill_decided", { pick: "going ahead", decided: "Hire the contractor." }),
        { token, deps: { now: JAN + 3 * DAY } },
      );
      assert.match(textOf(offAhead.json), /did not keep that choice/);
      assert.equal(hash(ctx, OUTSIDE_KEYS.pickAhead)["2026-01-04"], "1");
      assert.equal(JSON.stringify(await exported(ctx, JAN)).includes("not sure yet"), false);
    } finally {
      await fake.close();
    }
  });

  it("still answers the grill, the choice and the look-back when no counter can be written", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const redis = ctx.redis;
      let refused = 0;
      ctx.redis = async (args) => {
        if (HASH_OPS.includes(args[0]) || String(args[1]).includes("outside")) {
          refused += 1;
          throw new Error("boom");
        }
        return redis(args);
      };
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const verdict = await grill(ctx, fake, token, "Hire contractor", JAN);
      assert.match(verdict, /Private:/);
      assert.match(await decided(ctx, fake, token, "Hire contractor", JAN), /^Saved\. Look-back 15 Jan\./);
      const [row] = await exported(ctx, JAN);
      assert.equal((await form(ctx, handleDecisions, "/decisions", `action=review&id=${row.id}&value=set&review=2026-01-20`, JAN)).status, 303);
      const said = await postMcp(ctx, call(3, "grill_look_back", { records: "Hire contractor", happened: "came_true: yes\nhappened: It worked." }), { token, deps: { now: FEB } });
      assert.match(textOf(said.json), /Saved with your decision record\./);
      assert.ok(refused >= 5, `the counters were tried and refused ${refused} times`);
      const [after] = await exported(ctx);
      assert.match(after.block, /^review: 2026-01-20$/m, "the person's own change was saved");
      assert.match(after.lookback.happened, /It worked/);
      for (const key of Object.values(OUTSIDE_KEYS)) assert.deepEqual(hash(ctx, key), {}, key);
    } finally {
      await fake.close();
    }
  });

  it("deleting the account removes its marks and leaves the counts as they were", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = LIST;
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      await grill(ctx, fake, token, "Hire contractor", JAN);
      await decided(ctx, fake, token, "Hire contractor", JAN);
      const id = personOf(ctx);
      assert.deepEqual(marksOf(ctx), {
        signed: "2026-01-01",
        call1: new Date(JAN).toISOString(),
        grilled: "1",
        first: new Date(JAN).toISOString(),
        lookback: "2026-01-15",
        chose: "1",
      });
      const gone = await form(ctx, handleAccount, "/account", "action=delete-account&confirm=delete", JAN + HOUR);
      assert.equal(gone.status, 303);
      assert.deepEqual(hash(ctx, `grill:hosted:outside:${id}`), {}, "the marks go with the account");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstGrills), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.lookbacksDue), { "2026-01-15": "1" }, "a deleted look-back still counts as due");
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.lookbackPeople), { "2026-01-15": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.choices), { "2026-01-01": "1" });
      assert.deepEqual(hash(ctx, OUTSIDE_KEYS.firstChoice), { "2026-01-01": "1" });
    } finally {
      await fake.close();
    }
  });

  it("adds nothing to the Monday email job, its route or the schedule, and opens no record to count", () => {
    const hosted = readFileSync(join(ROOT, "api/_hosted.mjs"), "utf8");
    const digest = hosted.slice(hosted.indexOf("export async function runImpactDigest"), hosted.indexOf("function calendarResponse"));
    assert.ok(digest.length > 500, "found the Monday email job");
    assert.doesNotMatch(digest, /outside|HINCRBY|HGETALL/i);
    const entry = readFileSync(join(ROOT, "api/hosted.js"), "utf8");
    assert.doesNotMatch(entry, /outside|HINCRBY/i);
    assert.deepEqual(JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")).crons, [{ path: "/api/hosted?__route=digest", schedule: "0 18 * * *" }]);
    // The counting helpers never load or decrypt a record. They use what the person's request already holds.
    const helpers = hosted.slice(hosted.indexOf("// ── Outside counters"), hosted.indexOf("/** A pilot count."));
    assert.ok(helpers.length > 1000, "found the outside counter helpers");
    assert.doesNotMatch(helpers, /loadRecords|loadPendings|decryptString|decryptJson|dataKeyFor|ZRANGE|SCAN|KEYS/);
    assert.doesNotMatch(helpers, /console\./, "and nothing is logged, least of all the internal list");
    assert.equal((hosted.match(/GRILL_INTERNAL_EMAILS/g) || []).length, 0, "the handler reads the list only through the pure core");
    const core = readFileSync(join(ROOT, "scripts/outsideLoopCore.mjs"), "utf8");
    const reads = core.split("\n").filter((line) => line.includes("GRILL_INTERNAL_EMAILS") && !/^\s*(\/\/|\*|\/\*)/.test(line));
    assert.equal(reads.length, 1, "one line of code reads it");
    // No address is committed anywhere a setting could be defaulted from.
    for (const file of ["vercel.json", "api/_hosted.mjs", "scripts/outsideLoopCore.mjs", "scripts/outside-loop.mjs", "scripts/hostedCore.mjs"]) {
      assert.doesNotMatch(readFileSync(join(ROOT, file), "utf8"), /GRILL_INTERNAL_EMAILS\s*[:=]\s*["'`][^"'`]*@/, file);
    }
  });

  it("names the setting and the readout in the hosted notes, and both counter rows in the data ledger", () => {
    const hostedDoc = readFileSync(join(ROOT, "docs/HOSTED.md"), "utf8");
    assert.match(hostedDoc, /\| `GRILL_INTERNAL_EMAILS` \|/);
    assert.match(hostedDoc, /node scripts\/outside-loop\.mjs/);
    assert.match(hostedDoc, /not counted: internal list not set/);
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    const counters = ledger.split("\n").find((line) => line.startsWith("| Outside-use counters"));
    const marks = ledger.split("\n").find((line) => line.startsWith("| Outside-count marks"));
    assert.ok(counters, "the ledger has a row for the counters");
    assert.ok(marks, "the ledger has a row for the per-account marks");
    assert.match(counters, /`grill:metric:outside:`/);
    assert.match(counters, /They hold no title, text, verdict or account ID\./);
    assert.match(counters, /Accounts on Grill's own list of maintainer, test and reviewer addresses are not counted\./);
    assert.match(counters, /With few accounts these numbers describe a handful of people, and Grill's operators can tell who\./);
    assert.match(counters, /No job opens a kept record to make them\./);
    assert.match(marks, /`grill:hosted:outside:<account id>`/);
    assert.match(marks, /Until you delete the account/);
    for (const row of [counters, marks]) assert.doesNotMatch(row, /[\u2013\u2014]/);
    // The approved privacy line is still there, byte for byte.
    assert.ok(ledger.includes("Grill only uses your decisions to give you a verdict and your later look-backs. We don't read them, share them or use them for anything else, so we can't learn what's working unless you tell us."));
  });

  it("says in the hosted notes and the ledger what the readout can see once the list is unset, and names both day keys", () => {
    const hostedDoc = readFileSync(join(ROOT, "docs/HOSTED.md"), "utf8");
    const setting = hostedDoc.split("\n").find((line) => line.startsWith("| `GRILL_INTERNAL_EMAILS` |"));
    assert.match(setting, /Keep it set: if it is unset later, counting stops from then on, and what happens in that stretch is never counted\./);
    const notes = hostedDoc.split("\n").find((line) => line.startsWith("With `GRILL_INTERNAL_EMAILS` set, an account that is not on the list"));
    assert.ok(notes, "the hosted notes have the paragraph on the outside counters");
    assert.match(notes, /The readout reads the store, not the server, so it cannot see whether the list is still set\./);
    assert.match(notes, /It prints the last day the server handled one of those events, from any account, with the list set\./);
    assert.match(notes, /When that day is more than 7 days old it prints a warning: either no account has used Grill since, or the list was unset on the server and nothing has been counted since\./);
    assert.match(notes, /If the list was unset for a stretch and then set again, the readout does not show the gap\./);
    assert.match(notes, new RegExp(`more than ${SEEN_STALE_DAYS} days old`), "the notes give the number the readout uses");
    // The rule for a look-back that is already answered when its date is counted.
    assert.match(notes, /A look-back that already has its answer when its date is counted is counted as due and as done\. That covers an early answer, and a record answered before counting began whose date is moved later\./);
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    const counters = ledger.split("\n").find((line) => line.startsWith("| Outside-use counters"));
    assert.match(counters, /Two more keys each hold one UTC day: the day counting began, and the last day Grill's server handled one of these events, from any account, while that list was set\./);
    assert.doesNotMatch(counters, /One more key holds/);
    for (const text of [setting, notes, counters]) assert.doesNotMatch(text, /[–—]/);
    // Both keys sit under the prefix that row names.
    for (const key of [OUTSIDE_LIVE_KEY, OUTSIDE_SEEN_KEY, FIRST_CHOICE_LIVE_KEY]) assert.ok(key.startsWith("grill:metric:outside:"), key);
  });
});

describe("hosted persona sim recommendation", { concurrency: false }, () => {
  beforeEach(() => resetHostedCaches());

  const grillCall = (subject) => ({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "grill", arguments: { subject, keep_records: false, quality_check: false } },
  });
  const FORECAST = "Should we raise the Team plan price for new customers from $12 to $15? We will watch trial-to-paid conversion for six weeks.";
  const LINE = "Optional: this decision rests on how people will react. Say 'persona sim' for a prompt to run in your own AI.";

  it("adds one optional line after the run note for a forecast about how customers react, and counts it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const ctx = world();
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const deps = { ...judgeDeps(fake), waitMs: 20_000 };
      const out = await postMcp(ctx, grillCall(FORECAST), { token, deps });
      const text = textOf(out.json);
      assert.ok(text.includes(LINE), text);
      assert.ok(text.indexOf(LINE) > text.indexOf("Private:"), "after the run note");
      assert.equal(text.split(LINE).length, 2, "once");
      assert.equal(Number(ctx.memory.command(["GET", "grill:metric:persona_sim_shown"])), 1);
      const calls = fake.seen.chat.length;

      const job = text.match(/follow: (\S+)/)?.[1];
      const prompt = await postMcp(
        ctx,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_result", arguments: { ...(job ? { job_id: job } : {}), detail: "persona sim" } } },
        { token, deps },
      );
      assert.match(textOf(prompt.json), /^Persona sim prompt\. Paste the text below into your own AI/);
      assert.match(textOf(prompt.json), /Do not ask for a score/);
      assert.equal(fake.seen.chat.length, calls, "the prompt makes no model call");
      assert.equal(Number(ctx.memory.command(["GET", "grill:metric:persona_sim_asked"])), 1);
    } finally {
      await fake.close();
    }
  });

  it("adds nothing for a decision that is not about how people react, or when switched off", async () => {
    const fake = await startFakeOpenRouter();
    try {
      const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
      const ctx = world();
      const other = await postMcp(ctx, grillCall("Should we move error tracking to a cheaper vendor to save $900 a month?"), { token, deps: { ...judgeDeps(fake), waitMs: 20_000 } });
      assert.doesNotMatch(textOf(other.json), /persona sim/);
      const off = world();
      const out = await postMcp(off, grillCall(FORECAST), { token, deps: { ...judgeDeps(fake), waitMs: 20_000, env: { ...off.env, GRILL_PERSONA_SIM: "off" } } });
      assert.doesNotMatch(textOf(out.json), /persona sim/);
    } finally {
      await fake.close();
    }
  });

  it("lists persona as a grill_result detail", async () => {
    const ctx = world();
    const token = signJwt(claims({ redirect_uri: CLAUDE_WEB_REDIRECT }));
    const { json } = await postMcp(ctx, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { token });
    const result = json.result.tools.find((t) => t.name === "grill_result");
    assert.ok(result.inputSchema.properties.detail.enum.includes("persona"));
  });
});
