// Optional choice question, revision links, and folded listings.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleDecisions, handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import {
  CLAUDE_WEB_REDIRECT,
  FUNNEL_KEYS,
  createMemoryRedis,
  dueForLookBack,
  earlierVersionsLine,
  latestInChain,
} from "./hostedCore.mjs";
import {
  CHOICE_QUESTION,
  closingAsk,
  findRevisionTarget,
  nearIdenticalDecision,
  renderLayers,
} from "./judgeCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const RESOURCE = "https://mcp.example/mcp";
const JAN = Date.parse("2026-01-01T15:00:00Z");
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

function session(sub = "user_invitee") {
  return signJwt({ iss: "https://clerk.example.test", sub, exp: Math.floor(Date.now() / 1000) + 3600 });
}

function world(email = "invitee@example.com", sub = "user_invitee") {
  const memory = createMemoryRedis();
  const env = {
    GRILL_HOSTED: "on",
    CLERK_ISSUER: "https://clerk.example.test",
    CLERK_JWKS_URL: "https://clerk.example.test/jwks.json",
    CLERK_SECRET_KEY: "sk_test_clerk",
    OPENROUTER_MANAGEMENT_KEY: "sk-or-v1-management-do-not-leak-9999",
    GRILL_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GRILL_RECORD_KEY: randomBytes(32).toString("base64"),
    GRILL_HOSTED_ALLOWLIST: email,
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      const id = decodeURIComponent(u.split("/").pop());
      return Response.json({
        id,
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: id === sub ? email : "other@example.com", verification: { status: "verified" } }],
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
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory, sub, email };
}

async function chat(ctx, fake, name, args, now, sub = ctx.sub || "user_invitee") {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub,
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

async function grill(ctx, fake, subject, now, extra = {}) {
  const grilled = await chat(ctx, fake, "grill", { subject, keep_records: true, quality_check: false, ...extra }, now);
  assert.equal(grilled.isError, false, grilled.text);
  return grilled;
}

async function page(ctx, now, sub = ctx.sub || "user_invitee") {
  const res = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: `__session=${session(sub)}` } }), { ...ctx, now });
  return res.text();
}

function metric(ctx, key) {
  return ctx.memory.command(["GET", key]);
}

const REPORT = {
  verdict: "weak",
  verdictReason: "The headline number is asserted rather than supported.",
  challenges: [{ challenge: "No baseline is cited.", falsifier: "Pull the signup curve from the last comparable launch." }],
};

describe("optional choice question", () => {
  it("extends the closing line once, stays optional, and never recommends an answer", () => {
    const brief = renderLayers(REPORT, { subject: "We will raise prices 20% in Q4." }).brief;
    assert.equal(brief.split(CHOICE_QUESTION).length, 2, brief);
    assert.ok(brief.trim().endsWith(closingAsk({ choiceQuestion: true })), brief);
    assert.match(brief, /Going ahead, changing it, not doing it, or skip\?/);
    assert.doesNotMatch(brief, /you should|recommend|best choice/i);
    const revised = renderLayers(REPORT, { subject: "We will raise prices 20% in Q4.", choiceQuestion: false }).brief;
    assert.equal(revised.includes(CHOICE_QUESTION), false, revised);
    assert.ok(revised.trim().endsWith(closingAsk({})));
  });

  it("does not ask again on a revision chain, and a skip writes no choice", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const first = await grill(ctx, fake, "Decision: Hire a contractor for the launch.\nI'm 60% sure.", JAN);
      assert.equal(first.text.split(CHOICE_QUESTION).length, 2, first.text);
      const skipped = await page(ctx, JAN);
      assert.match(skipped, /1 grill is waiting for your call/);
      assert.equal(metric(ctx, FUNNEL_KEYS.choices), null);
      assert.equal(metric(ctx, FUNNEL_KEYS.choicesWithin24h), null);

      const revised = await grill(ctx, fake, "Decision: Revised: hire a contractor for the launch.\nI'm 55% sure.", JAN + 60_000);
      assert.equal(revised.text.includes(CHOICE_QUESTION), false, revised.text);
      const tidy = world();
      resetHostedCaches();
      await grill(tidy, fake, "Decision: Paint the shed before winter.\nI'm 60% sure.", JAN);
      const drafts = [...(await page(tidy, JAN)).matchAll(/id="draft-([^"]+)"/g)].map((match) => match[1]);
      const marked = await chat(tidy, fake, "grill_decided", { pick: "no look-back needed", record_ref: drafts[0] }, JAN);
      assert.equal(marked.isError, false, marked.text);
      const again = await grill(tidy, fake, "Decision: Paint the shed before winter.\nI'm 50% sure.", JAN + 3 * 60 * 60 * 1000);
      assert.equal(again.text.includes(CHOICE_QUESTION), false, again.text);
      const waiting = await page(ctx, JAN + 60_000);
      assert.match(waiting, /1 grill is waiting for your call/);
      assert.match(waiting, /1 earlier version/);
      assert.equal(waiting.includes("2 grills are waiting"), false, waiting);
    } finally {
      await fake.close();
    }
  });

  it("saves an answer through grill_decided and counts it only when a choice is stated within 24 hours", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grill(ctx, fake, "Decision: Move the office in May.\nI'm 60% sure.", JAN);
      assert.equal(metric(ctx, FUNNEL_KEYS.choicesWithin24h), null);
      const saved = await chat(ctx, fake, "grill_decided", { decided: "Going ahead." }, JAN + 60_000);
      assert.equal(saved.isError, false, saved.text);
      assert.match(saved.text, /Saved\./);
      assert.equal(metric(ctx, FUNNEL_KEYS.choices), "1");
      assert.equal(metric(ctx, FUNNEL_KEYS.choicesWithin24h), "1");

      const late = world();
      resetHostedCaches();
      await grill(late, fake, "Decision: Renew the apartment lease.\nI'm 60% sure.", JAN);
      const later = await chat(late, fake, "grill_decided", { decided: "Renew it." }, JAN + DAY + 60_000);
      assert.match(later.text, /Saved\./);
      assert.equal(metric(late, FUNNEL_KEYS.choices), "1");
      assert.equal(metric(late, FUNNEL_KEYS.choicesWithin24h), null);
    } finally {
      await fake.close();
    }
  });
});

describe("revision linking and folding", () => {
  it("links an explicit supersedes and a conservative same-session revision", () => {
    assert.equal(nearIdenticalDecision("Hire a contractor for the launch", "Hire a contractor for the launch."), true);
    assert.equal(nearIdenticalDecision("Hire a contractor for the launch", "Move the office in May"), false);
    const earlier = { id: "a", date: "2026-01-01", title: "Hire a contractor for the launch", createdAt: "2026-01-01T15:00:00.000Z" };
    assert.equal(findRevisionTarget([earlier], { subject: "Decision: Hire a contractor for the launch", now: JAN + 1000 }).id, "a");
    assert.equal(findRevisionTarget([earlier], { subject: "Decision: Revised launch plan", now: JAN + 1000 }).id, "a");
    assert.equal(findRevisionTarget([earlier], { subject: "Decision: Move the office in May", now: JAN + 1000 }), null);
    assert.equal(findRevisionTarget([earlier], { subject: "Decision: Hire a contractor for the launch", now: JAN + 3 * 60 * 60 * 1000 }), null);
    assert.equal(
      findRevisionTarget([earlier], { subject: "Decision: Hire in house", supersedes: "2026-01-01 Hire a contractor for the launch", now: JAN + 40 * DAY }).id,
      "a",
    );
  });

  it("folds earlier versions in listings, look-backs, and waiting counts, on this account only", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grill(ctx, fake, "Decision: Ship the beta on Friday.\nI'm 60% sure.", JAN);
      await chat(ctx, fake, "grill_decided", { decided: "Ship Friday." }, JAN);
      const second = await grill(
        ctx,
        fake,
        "Decision: Ship the beta on Monday.\nI'm 55% sure.",
        JAN + 60_000,
        { supersedes: "2026-01-01 Ship the beta on Friday", changed: "evidence the build slipped" },
      );
      assert.equal(second.text.includes(CHOICE_QUESTION), false, second.text);
      await chat(ctx, fake, "grill_decided", { decided: "Ship Monday." }, JAN + 60_000);

      const html = await page(ctx, JAN + 60_000);
      assert.match(html, /Ship the beta on Monday/);
      assert.match(html, /1 earlier version/);
      assert.doesNotMatch(html, /href="\/decisions\?id=[^"]+"[^>]*>Ship the beta on Friday/);

      const due = dueForLookBack(
        [
          { id: "fri", date: "2026-01-01", title: "Ship the beta on Friday.", review: "2026-01-02" },
          { id: "mon", date: "2026-01-01", title: "Ship the beta on Monday.", review: "2026-01-02", revisesId: "fri" },
        ],
        Date.parse("2026-01-03T00:00:00Z"),
      );
      assert.equal(due.length, 1);
      assert.equal(due[0].id, "mon");
      assert.equal(earlierVersionsLine(2), "2 earlier versions");
      assert.equal(latestInChain([
        { id: "fri", date: "2026-01-01", title: "Ship the beta on Friday." },
        { id: "mon", date: "2026-01-01", title: "Ship the beta on Monday.", revisesId: "fri" },
      ]).length, 1);

      const listed = await chat(ctx, fake, "grill_look_back", { view: "waiting" }, JAN + 60_000);
      assert.equal(listed.text.includes("Ship the beta on Friday"), false, listed.text);

      const other = world("other@example.com", "user_other");
      other.env.GRILL_HOSTED_ALLOWLIST = "other@example.com";
      resetHostedCaches();
      await grill(other, fake, "Decision: Ship the beta on Friday.\nI'm 60% sure.", JAN + 120_000);
      const otherHtml = await page(other, JAN + 120_000, "user_other");
      assert.equal(otherHtml.includes("earlier version"), false, otherHtml);
      assert.match(otherHtml, /1 grill is waiting for your call/);
    } finally {
      await fake.close();
    }
  });
});
