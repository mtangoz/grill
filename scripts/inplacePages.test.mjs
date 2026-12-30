// In-place posts, pick wording, no-look-back, early results, and brief titles.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleAccount, handleDecisions, resetHostedCaches } from "../api/_hosted.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import { CLAUDE_WEB_REDIRECT, createMemoryRedis, FUNNEL_KEYS, WAITING_METRIC_KEYS } from "./hostedCore.mjs";
import { briefTitle } from "./reflection.mjs";
import { recordBrief, rowsNamed } from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const RESOURCE = "https://mcp.example/mcp";
const JAN = Date.parse("2026-01-01T15:00:00Z");
const EARLY = Date.parse("2026-01-05T15:00:00Z");
const FEB = Date.parse("2026-02-01T15:00:00Z");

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
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      return Response.json({
        id: decodeURIComponent(u.split("/").pop()),
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: email, verification: { status: "verified" } }],
      });
    }
    if (u === "https://openrouter.ai/api/v1/keys") {
      return Response.json({ key: "sk-or-v1-hosted-user-key-never-shown-0001", data: { hash: "hash_hosted_1", limit: 1, limit_reset: null } });
    }
    if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
      return Response.json({ data: { hash: "hash_hosted_1", limit: 1, usage: 0, usage_monthly: 0, disabled: false } });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory, sub };
}

function cookie(sub = "user_invitee") {
  return `__session=${session(sub)}`;
}

async function getPage(ctx, path, now = JAN) {
  const res = await handleDecisions(new Request(`https://grillyour.ai${path}`, { headers: { cookie: cookie(ctx.sub) } }), { ...ctx, now });
  return { res, html: await res.text() };
}

async function postForm(ctx, body, now = JAN, { inplace = false, cookieHeader = cookie(ctx.sub) } = {}) {
  const headers = { cookie: cookieHeader, "content-type": "application/x-www-form-urlencoded" };
  if (inplace) headers["x-grill-inplace"] = "1";
  return handleDecisions(
    new Request("https://grillyour.ai/decisions", { method: "POST", headers, body }),
    { ...ctx, now },
  );
}

async function grillOnly(ctx, fake, title, now) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: ctx.sub,
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const send = async (body) => {
    const res = await handleMcpSafe(ctx, deps, token, body);
    return res;
  };
  const grilled = await send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false } } });
  assert.equal(grilled.result.isError, false, grilled.result?.content?.[0]?.text || "");
}

async function handleMcpSafe(ctx, deps, token, body) {
  const { handleMcp } = await import("../api/_hosted.mjs");
  const res = await handleMcp(new Request(RESOURCE, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), { ...ctx, ...deps });
  return res.json();
}

function draftIdFrom(html) {
  return html.match(/name="action" value="waiting">\s*<input type="hidden" name="id" value="([^"]+)"/)?.[1] || "";
}

describe("brief titles", () => {
  it("keeps a brief title to about 3 to 8 words, with no trailing period", () => {
    assert.equal(briefTitle("Hire a contractor for the kitchen remodel before spring."), "Hire a contractor for the kitchen remodel before");
    assert.equal(briefTitle("Ship it."), "Ship it");
    assert.equal(briefTitle("Move the office, then hire."), "Move the office");
    assert.ok(briefTitle("One two three four five six seven eight nine ten").split(/\s+/).length <= 8);
    assert.equal(briefTitle("One two three four five six seven eight nine.").endsWith("."), false);
  });

  it("falls back to the first clause of an older stored title, and still matches the old title", () => {
    const row = { title: "Switch onboarding to a single flow before the new path is shown", date: "2026-01-01" };
    assert.equal(recordBrief(row), "Switch onboarding to a single flow before the");
    assert.equal(rowsNamed([row], row.title).length, 1);
    assert.equal(rowsNamed([row], recordBrief(row)).length, 1);
  });
});

describe("no look-back needed and pick wording", () => {
  it("saves no look-back without a choice, and does not count it as a decision or a drop", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Rename a folder on the laptop", JAN);
      const listed = await getPage(ctx, "/decisions");
      assert.match(listed.html, /Not doing it/);
      assert.match(listed.html, /You decided against this/);
      assert.equal(listed.html.includes("Dropped it"), false);
      const id = draftIdFrom(listed.html);
      const saved = await postForm(ctx, `action=waiting&id=${encodeURIComponent(id)}&value=no-lookback`);
      assert.equal(saved.status, 303);
      const after = await getPage(ctx, "/decisions");
      assert.equal(after.html.includes('id="waiting"'), false);
      assert.match(after.html, /No look-back needed/);
      assert.equal(ctx.memory.command(["GET", WAITING_METRIC_KEYS.no_lookback]), "1");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]) || null, null);
      assert.equal(ctx.memory.command(["GET", WAITING_METRIC_KEYS.confirmed_page]) || null, null);
      const exported = JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: cookie() } }), { ...ctx, now: JAN })).text());
      assert.equal(exported[0].no_lookback, true);
      assert.doesNotMatch(exported[0].block, /decided:/);
      assert.match(exported[0].block, /review:\s*$/m);
    } finally {
      await fake.close();
    }
  });

  it("lets a saved pick change in place, and a signed-out or other account cannot change it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Cut prices this quarter", JAN);
      const listed = await getPage(ctx, "/decisions");
      const draft = draftIdFrom(listed.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(draft)}&value=dropped`);
      const page = await getPage(ctx, "/decisions");
      const id = page.html.match(/id=grill-([^"]+)/)?.[1] || page.html.match(/decisions\?id=([^"&]+)/)?.[1];
      assert.ok(id, page.html);
      const inplace = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=no-lookback`, JAN, { inplace: true });
      assert.equal(inplace.status, 200);
      const html = await inplace.text();
      assert.match(html, /No look-back needed/);
      const signedOut = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=going-ahead`, JAN, { inplace: true, cookieHeader: "" });
      assert.equal(signedOut.status, 302);
      const other = world("other@example.com", "user_other");
      other.memory = ctx.memory;
      other.redis = ctx.redis;
      const stolen = await postForm(other, `action=pick&id=${encodeURIComponent(id)}&value=going-ahead`, JAN, { inplace: true });
      const stolenHtml = await stolen.text();
      assert.equal(stolenHtml.includes("Going ahead"), false);
      const kept = JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: cookie() } }), { ...ctx, now: JAN })).text());
      assert.equal(kept[0].no_lookback, true);
    } finally {
      await fake.close();
    }
  });
});

describe("log a result", () => {
  it("saves an early win on the look-back path, then asks to confirm it on the due day", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Ship the beta to two teams", JAN);
      const listed = await getPage(ctx, "/decisions");
      const draft = draftIdFrom(listed.html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(draft)}&value=going-ahead`);
      const page = await getPage(ctx, "/decisions");
      const id = page.html.match(/decisions\?id=([^"&]+)/)?.[1];
      const logged = await postForm(ctx, `action=result&id=${encodeURIComponent(id)}&value=win&note=Two+teams+used+it`, EARLY, { inplace: true });
      assert.equal(logged.status, 200);
      const early = await logged.text();
      assert.match(early, /Early read/);
      assert.match(early, /Two teams used it/);
      const due = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, FEB);
      assert.match(due.html, /Confirm this result/);
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]) || null, null);
      const bare = await handleDecisions(new Request("https://grillyour.ai/decisions", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-grill-inplace": "1" }, body: `action=result&id=${encodeURIComponent(id)}&value=miss` }), { ...ctx, now: FEB });
      assert.equal(bare.status, 302);
    } finally {
      await fake.close();
    }
  });
});

describe("account in place", () => {
  it("still needs the signed page value rules, and a no-script post still answers 303", async () => {
    resetHostedCaches();
    const ctx = world();
    const opened = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookie() } }), { ...ctx, now: JAN });
    const html = await opened.text();
    const token = html.match(/name="page" value="([^"]+)"/)?.[1] || "";
    const plain = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: cookie(), origin: "https://grillyour.ai", "content-type": "application/x-www-form-urlencoded" },
        body: `page=${encodeURIComponent(token)}&action=records&value=keep`,
      }),
      { ...ctx, now: JAN },
    );
    assert.equal(plain.status, 303);
    const inplace = await handleAccount(
      new Request("https://grillyour.ai/account", {
        method: "POST",
        headers: { cookie: cookie(), origin: "https://grillyour.ai", "content-type": "application/x-www-form-urlencoded", "x-grill-inplace": "1" },
        body: `page=${encodeURIComponent(token)}&action=records&value=off`,
      }),
      { ...ctx, now: JAN },
    );
    assert.equal(inplace.status, 200);
    assert.match(await inplace.text(), /Decision records/);
  });
});

async function chat(ctx, fake, name, args, now = JAN) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: ctx.sub,
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const json = await handleMcpSafe(ctx, deps, token, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
  return { text: json.result?.content?.[0]?.text || "", isError: json.result?.isError === true };
}

async function exported(ctx) {
  const res = await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: cookie(ctx.sub) } }), { ...ctx, now: JAN });
  return JSON.parse(await res.text()).map((row) => ({
    ...row,
    decided: row.block.match(/^decided:\s*(.*)$/m)?.[1] || "",
    title: row.block.match(/^title:\s*(.*)$/m)?.[1] || "",
    date: row.block.match(/^date:\s*(.*)$/m)?.[1] || "",
  }));
}

describe("blank save and ambiguous titles", () => {
  it("keeps a saved choice when Save this call is blank, and does not count it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Cut prices this quarter", JAN);
      const draft = draftIdFrom((await getPage(ctx, "/decisions")).html);
      await postForm(ctx, `action=waiting&id=${encodeURIComponent(draft)}&value=going-ahead`);
      const id = (await exported(ctx))[0].id;
      const before = ctx.memory.command(["GET", FUNNEL_KEYS.choices]);
      const blank = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=changed&decided=+++`, JAN, { inplace: true });
      assert.equal(blank.status, 200);
      const html = await blank.text();
      assert.match(html, /Type what you decided instead, then save\./);
      assert.match(html, /class="form-status"[^>]*>Type what you decided instead, then save\./);
      assert.match(html, /You chose: Going ahead/);
      assert.equal((await exported(ctx))[0].decided, "Going ahead.");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]), before);
      const typed = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=changed&decided=Hold+prices`);
      assert.equal(typed.status, 303);
      assert.equal((await exported(ctx))[0].decided, "Hold prices");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]), before);
      const ahead = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=going-ahead`);
      assert.equal(ahead.status, 303);
      assert.equal((await exported(ctx))[0].decided, "Going ahead.");
      const dropped = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=dropped`);
      assert.equal(dropped.status, 303);
      assert.equal((await exported(ctx))[0].decided, "Not doing it.");
      const skip = await postForm(ctx, `action=pick&id=${encodeURIComponent(id)}&value=no-lookback`);
      assert.equal(skip.status, 303);
      assert.equal((await exported(ctx))[0].no_lookback, true);
    } finally {
      await fake.close();
    }
  });

  it("saves a blank waiting change as an open choice, and counts the first real choice once", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Rename the launch checklist", JAN);
      const draft = draftIdFrom((await getPage(ctx, "/decisions")).html);
      const opened = await postForm(ctx, `action=waiting&id=${encodeURIComponent(draft)}&value=changed&decided=`);
      assert.equal(opened.status, 303);
      const row = (await exported(ctx))[0];
      assert.equal(row.choice_open, true);
      assert.equal(String(row.decided || "").trim(), "");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]) || null, null);
      assert.equal((await getPage(ctx, "/decisions")).html.includes('id="waiting"'), false);
      await postForm(ctx, `action=pick&id=${encodeURIComponent(row.id)}&value=changed&decided=Rename+it+Monday`);
      assert.equal((await exported(ctx))[0].decided, "Rename it Monday");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]), "1");
      await postForm(ctx, `action=pick&id=${encodeURIComponent(row.id)}&value=changed&decided=Rename+it+Tuesday`);
      assert.equal((await exported(ctx))[0].decided, "Rename it Tuesday");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]), "1");
    } finally {
      await fake.close();
    }
  });

  it("refuses a shared brief and still matches a unique id, full title, and brief", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire a contractor for the kitchen remodel before spring", JAN);
      await chat(ctx, fake, "grill_decided", { decided: "Hire in spring." });
      await grillOnly(ctx, fake, "Hire a contractor for the kitchen remodel before autumn", JAN);
      await chat(ctx, fake, "grill_decided", { decided: "Hire in autumn." });
      const rows = await exported(ctx);
      assert.equal(rows.length, 2);
      assert.equal(recordBrief(rows[0]), recordBrief(rows[1]));
      const shared = recordBrief(rows[0]);
      const ambiguous = await chat(ctx, fake, "grill_decided", { record_ref: shared, decided: "Hire nobody." });
      assert.equal(ambiguous.isError, true);
      assert.match(ambiguous.text, /Nothing was changed/);
      assert.match(ambiguous.text, /Which record did you mean/);
      assert.match(ambiguous.text, new RegExp(rows[0].date));
      assert.match(ambiguous.text, new RegExp(rows[1].date));
      const after = await exported(ctx);
      assert.deepEqual(after.map((row) => row.decided).sort(), ["Hire in autumn.", "Hire in spring."]);
      const byId = await chat(ctx, fake, "grill_decided", { record_ref: rows[0].id, decided: "Hire in spring, confirmed." });
      assert.equal(byId.isError, false, byId.text);
      const byTitle = await chat(ctx, fake, "grill_decided", { record_ref: rows[1].title, decided: "Hire in autumn, confirmed." });
      assert.equal(byTitle.isError, false, byTitle.text);
      const feedback = await chat(ctx, fake, "grill_feedback", { rating: "helped", record_ref: shared });
      assert.equal(feedback.isError, true);
      assert.match(feedback.text, /Nothing was changed/);
      const look = await chat(ctx, fake, "grill_look_back", { records: shared, happened: "came_true: yes\nhappened: It held." }, FEB);
      assert.equal(look.isError, true);
      assert.match(look.text, /Nothing was changed/);
      const savedLook = await exported(ctx);
      assert.equal(savedLook.every((row) => !row.lookback), true);

      resetHostedCaches();
      const unique = world();
      await grillOnly(unique, fake, "Move the support desk to the annex", JAN);
      await chat(unique, fake, "grill_decided", { decided: "Move in May." });
      const one = (await exported(unique))[0];
      const briefSave = await chat(unique, fake, "grill_decided", { record_ref: recordBrief(one), decided: "Move in June." });
      assert.equal(briefSave.isError, false, briefSave.text);
      assert.equal((await exported(unique))[0].decided, "Move in June.");
      const partial = await chat(unique, fake, "grill_decided", { record_ref: "support desk", decided: "Move in July." });
      assert.equal(partial.isError, false, partial.text);
      assert.equal((await exported(unique))[0].decided, "Move in July.");

      resetHostedCaches();
      const mixed = world();
      await grillOnly(mixed, fake, "Hire a contractor for the kitchen remodel before spring", JAN);
      await chat(mixed, fake, "grill_decided", { decided: "Hire in spring." });
      await grillOnly(mixed, fake, "Hire a contractor for the kitchen remodel before autumn", JAN);
      const mixedRows = await exported(mixed);
      const mixedRef = await chat(mixed, fake, "grill_decided", { record_ref: recordBrief(mixedRows[0]), decided: "Hire nobody." });
      assert.equal(mixedRef.isError, true);
      assert.match(mixedRef.text, /Nothing was changed/);
      assert.equal((await exported(mixed))[0].decided, "Hire in spring.");
      assert.match((await getPage(mixed, "/decisions")).html, /id="waiting"/);
    } finally {
      await fake.close();
    }
  });
});
