// Contract for the pages a person sees. No browser: these assert on the HTML the handlers return.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleAccount, handleCalendar, handleDecisions, handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { WELCOME_HEADERS } from "../api/_pro.mjs";
import { refCookieValue } from "../api/_start.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import { CLAUDE_WEB_REDIRECT, createMemoryRedis, DELETE_ALL_ALSO_WAITING, FUNNEL_KEYS, RECORDS_OFF_DELETES_WAITING, RECORDS_OFF_NOTE, WAITING_GRILL_HOW } from "./hostedCore.mjs";
import { OUTSIDE_KEYS, hashCounts, hashFields } from "./outsideLoopCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RESOURCE = "https://mcp.example/mcp";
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

function cookieHeader(extra = "") {
  return extra ? `__session=${session()}; ${extra}` : `__session=${session()}`;
}

async function getPage(ctx, path, { now, cookie = cookieHeader() } = {}) {
  const res = await handleDecisions(new Request(`https://grillyour.ai${path}`, { headers: { cookie } }), { ...ctx, now });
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

const JAN = Date.parse("2026-01-01T15:00:00Z");
const FEB = Date.parse("2026-02-01T15:00:00Z");

async function decide(ctx, fake, title, now, extra = {}) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const send = async (body) => {
    const res = await handleMcp(new Request(RESOURCE, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), { ...ctx, ...deps });
    return res.json();
  };
  const grilled = await send(call(1, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false, ...extra }));
  assert.equal(grilled.result.isError, false, grilled.result?.content?.[0]?.text || "");
  await send(call(2, "grill_decided", { decided: `Go with ${title}.` }));
}

/** One tool call from the chat, as the signed-in person. */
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

/** A grill that got its verdict and has no stated choice yet. With records on, that leaves a draft. */
async function grillOnly(ctx, fake, title, now, extra = {}) {
  const grilled = await chat(ctx, fake, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false, ...extra }, now);
  assert.equal(grilled.isError, false, grilled.text);
  return grilled;
}

/** The drafts the store holds: the encrypted rows, and the list the server reads them from. */
function draftsIn(ctx) {
  const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:pending:*"])[1];
  const accounts = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1];
  assert.equal(accounts.length, 1, "one account in this test world");
  const id = accounts[0].slice("grill:hosted:acct:".length);
  return { keys: keys.length, indexed: ctx.memory.command(["ZRANGE", `grill:hosted:pendings:${id}`, "0", "-1"]).length };
}

async function accountPost(ctx, body, now) {
  return handleAccount(
    new Request("https://grillyour.ai/account", {
      method: "POST",
      headers: { cookie: cookieHeader(), "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
    { ...ctx, now },
  );
}

async function exportedRows(ctx, now) {
  return JSON.parse((await getPage(ctx, "/decisions?export=json", { now })).html);
}

describe("pages a person sees", () => {
  it("puts what needs you now above the records switch and export", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const due = html.indexOf("decision due for a look-back");
      const records = html.indexOf("Keep my decision records");
      const exported = html.indexOf(">Export<");
      assert.ok(due > html.indexOf("<h1>"), "due list is missing");
      assert.ok(due < records && due < exported);
      assert.match(html, /Go with Hire contractor/);
      assert.match(html, /Look-back due/);
      assert.doesNotMatch(html, /of use each month|left this month|judge spend/);
    } finally {
      await fake.close();
    }
  });

  it("does not uppercase a record title", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "iPhone launch", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(html, /<summary>iPhone launch<\/summary>/);
      assert.match(html, /<a class="record-title" href="\/decisions\?id=[^"]+">Open this record<\/a>/);
      assert.match(html, /\.record-title \{[^}]*display:\s*block/);
      assert.match(html, /\.record-title \{[^}]*text-transform:\s*none/);
      assert.equal(html.includes("<h2>iPhone launch</h2>"), false);
      assert.equal(html.includes("IPHONE LAUNCH"), false);
    } finally {
      await fake.close();
    }
  });

  it("asks on a page before deleting every record or the account", async () => {
    resetHostedCaches();
    const ctx = world();
    const { html } = await getPage(ctx, "/decisions", { now: FEB });
    assert.equal(html.includes('type="hidden" name="confirm"'), false);
    const ask = await getPage(ctx, "/decisions?confirm=delete-all", { now: FEB });
    assert.match(ask.html, /<h1>Delete all records\?<\/h1>/);
    assert.match(ask.html, /<button type="submit" name="confirm" value="delete">Delete all records<\/button>/);
    const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookieHeader() } }), { ...ctx, now: FEB });
    const accountHtml = await account.text();
    assert.match(accountHtml, /href="\/account\?confirm=delete"/);
    assert.equal(accountHtml.includes('type="hidden" name="confirm"'), false);
    const askAccount = await handleAccount(new Request("https://grillyour.ai/account?confirm=delete", { headers: { cookie: cookieHeader() } }), { ...ctx, now: FEB });
    const askHtml = await askAccount.text();
    assert.match(askHtml, /<button type="submit" name="confirm" value="delete">Delete this account<\/button>/);
  });

  it("folds delete account into a danger disclosure at the end, separate from settings", async () => {
    resetHostedCaches();
    const ctx = world();
    const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookieHeader() } }), { ...ctx, now: FEB });
    const html = await account.text();
    const settings = html.indexOf('id="settings"');
    const details = html.indexOf('id="account-details"');
    const del = html.indexOf('<details id="delete-account">');
    assert.ok(settings > 0 && details > settings && del > details, `settings ${settings}, details ${details}, delete ${del}`);
    const block = html.slice(del, html.indexOf("</details>", del) + "</details>".length);
    assert.match(block, /<summary>Delete account ▸<\/summary>/);
    assert.match(block, /<a class="danger" href="\/account\?confirm=delete">Delete this account<\/a>/);
    assert.doesNotMatch(block, /class="button/);
    const weekly = html.slice(html.indexOf('id="weekly-email"'), html.indexOf('id="account-details"'));
    assert.equal(weekly.includes("Delete this account"), false);
    assert.match(html, /#delete-account summary \{[^}]*color:\s*#8d3b32/);
    assert.match(html, /#delete-account a\.danger \{[^}]*color:\s*#8d3b32/);
    assert.equal(html.lastIndexOf("<details"), del);
  });

  it("answers 303 after a successful form and leaves a second identical post unchanged", async () => {
    resetHostedCaches();
    const ctx = world();
    await getPage(ctx, "/decisions", { now: FEB });
    const first = await postForm(ctx, "action=calendar&value=on", FEB);
    assert.equal(first.status, 303);
    assert.equal(await first.text(), "");
    const flash = first.headers.getSetCookie().find((cookie) => cookie.startsWith("__Host-grill_flash="));
    assert.match(flash, /HttpOnly/);
    const link = decodeURIComponent(flash.split(";")[0].slice("__Host-grill_flash=".length));
    const shown = await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(flash.split(";")[0]) });
    assert.match(shown.html, /shown only once/);
    assert.equal(shown.html.includes(link), true);
    const again = await getPage(ctx, "/decisions", { now: FEB });
    assert.equal(again.html.includes(link), false);
    const second = await postForm(ctx, "action=calendar&value=on", FEB);
    assert.equal(second.status, 303);
    assert.equal(second.headers.getSetCookie().some((cookie) => cookie.startsWith("__Host-grill_flash=") && !cookie.startsWith("__Host-grill_flash=;")), false);
    assert.equal((await handleCalendar(new Request(link), { ...ctx, now: FEB })).status, 200);
    const kept = await postForm(ctx, "action=records&value=keep", FEB);
    assert.equal(kept.status, 303);
    const repeat = await postForm(ctx, "action=records&value=keep", FEB);
    assert.equal(repeat.status, 303);
  });

  it("escapes a title instead of rendering it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "<img src=x onerror=alert(1)>", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
      assert.equal(html.includes("<img src=x"), false);
    } finally {
      await fake.close();
    }
  });

  it("shows a calendar secret only on the one-time page", async () => {
    resetHostedCaches();
    const ctx = world();
    await getPage(ctx, "/decisions", { now: FEB });
    const first = await postForm(ctx, "action=calendar&value=on", FEB);
    const flash = first.headers.getSetCookie().find((cookie) => cookie.startsWith("__Host-grill_flash="));
    const link = decodeURIComponent(flash.split(";")[0].slice("__Host-grill_flash=".length));
    assert.equal((await first.text()).includes(link), false);
    const shown = await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(flash.split(";")[0]) });
    assert.equal(shown.html.includes(link), true);
    const later = await getPage(ctx, "/decisions", { now: FEB });
    assert.equal(later.html.includes("/decisions/calendar/"), false);
    const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookieHeader() } }), { ...ctx, now: FEB });
    assert.equal((await account.text()).includes("/decisions/calendar/"), false);
  });

  it("does not name operator settings on a person-facing page", async () => {
    resetHostedCaches();
    const ctx = world();
    const missed = await handleDecisions(new Request("https://grillyour.ai/decisions?from=signin&__grill_hs=done"), ctx);
    const missedHtml = await missed.text();
    const unknown = world();
    unknown.env.CLERK_ISSUER = "https://fapi.example.test";
    const unset = await handleAccount(new Request("https://grillyour.ai/account"), unknown);
    const unsetHtml = await unset.text();
    const deleted = await handleAccount(new Request("https://grillyour.ai/account?deleted=1"), ctx);
    const deletedHtml = await deleted.text();
    ctx.env.GRILL_HOSTED_ALLOWLIST = "someone-else@example.com";
    const invite = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: cookieHeader() } }), ctx);
    const inviteHtml = await invite.text();
    for (const html of [missedHtml, unsetHtml, deletedHtml, inviteHtml]) {
      assert.doesNotMatch(html, /Clerk|CLERK_|allowed origins/);
    }
  });

  it("gives every dead-end page a way back", async () => {
    resetHostedCaches();
    const ctx = world();
    const missed = await handleDecisions(new Request("https://grillyour.ai/decisions?from=signin&__grill_hs=done"), ctx);
    const unknown = world();
    unknown.env.CLERK_ISSUER = "https://fapi.example.test";
    const unset = await handleAccount(new Request("https://grillyour.ai/account"), unknown);
    const deleted = await handleAccount(new Request("https://grillyour.ai/account?deleted=1"), ctx);
    ctx.env.GRILL_HOSTED_ALLOWLIST = "someone-else@example.com";
    const invite = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: cookieHeader() } }), ctx);
    for (const res of [missed, unset, deleted, invite]) {
      const html = await res.text();
      assert.match(html, /href="\/">Back to Grill/);
      assert.match(html, /<html lang="en">/);
      assert.match(html, /name="viewport"/);
      assert.match(html, /noindex/);
      assert.match(html, /<title>[^<]+ · Grill<\/title>/);
    }
  });

  it("renders the decisions page with no script", async () => {
    resetHostedCaches();
    const ctx = world();
    const page = await getPage(ctx, "/decisions", { now: FEB });
    const html = page.html;
    assert.equal(html.includes("<script"), true);
    assert.equal(html.includes("X-Grill-InPlace"), true);
    assert.match(page.res.headers.get("Content-Security-Policy") || "", /connect-src 'self'/);
    assert.equal(WELCOME_HEADERS["Content-Security-Policy"].includes("connect-src"), false);
    const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookieHeader() } }), { ...ctx, now: FEB });
    const accountHtml = await account.text();
    assert.equal(accountHtml.includes("<script"), true);
    assert.equal(accountHtml.includes("X-Grill-InPlace"), true);
    assert.match(account.headers.get("Content-Security-Policy") || "", /connect-src 'self'/);
  });

  it("wraps a long title inside the card style", async () => {
    resetHostedCaches();
    const ctx = world();
    const { html } = await getPage(ctx, "/decisions", { now: FEB });
    assert.match(html, /\.banner \{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("gives a button and an input a 44px tap target", async () => {
    resetHostedCaches();
    const ctx = world();
    const { html } = await getPage(ctx, "/decisions", { now: FEB });
    assert.match(html, /button, \.button \{[^}]*min-height:\s*44px/);
    assert.match(html, /input, select \{[^}]*min-height:\s*44px/);
  });

  it("shows dates the same way the chat does", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(html, /Go with Hire contractor/);
      assert.match(html, /Look-back due/);
      assert.equal(html.includes("2026-01-15"), false);
      const href = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      const detail = await getPage(ctx, href, { now: FEB });
      assert.match(detail.html, /15 Jan 2026/);
    } finally {
      await fake.close();
    }
  });

  it("offers delete this chain only on a record that is in a chain", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const alone = await getPage(ctx, "/decisions", { now: FEB });
      assert.equal(alone.html.includes("Delete this chain"), false);
      const token = signJwt({
        iss: "https://clerk.example.test",
        sub: "user_invitee",
        aud: RESOURCE,
        exp: Math.floor(Date.now() / 1000) + 3600,
        redirect_uri: CLAUDE_WEB_REDIRECT,
      });
      const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now: FEB };
      const send = async (id, name, args) => {
        const res = await handleMcp(
          new Request(RESOURCE, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
          }),
          { ...ctx, ...deps },
        );
        return res.json();
      };
      await send(1, "grill", { subject: "Decision: Delay the beta\nI'm 60% sure.", keep_records: true, quality_check: false, supersedes: "2026-01-01 Hire contractor", changed: "evidence the trial slipped" });
      await send(2, "grill_decided", { decided: "Delay it." });
      const html = (await getPage(ctx, "/decisions", { now: FEB })).html;
      assert.equal(html.includes("Delete this chain"), false, "the list does not delete");
      const ids = [...new Set([...html.matchAll(/href="(\/decisions\?id=[^"#]+)"/g)].map((match) => match[1]))];
      let chains = 0;
      for (const href of ids) chains += ((await getPage(ctx, href, { now: FEB })).html.match(/Delete this chain/g) || []).length;
      assert.equal(chains, 1);
    } finally {
      await fake.close();
    }
  });
});

// /decisions has one job: see your decisions. Records come before the settings, a single record
// or a chain is deleted only from a page that asks first, and an empty page says what to do.
// Made-up fixtures only.
describe("the decisions page layout", () => {
  it("puts records before the settings, export and calendar, with settings at the bottom under Manage", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const record = html.indexOf('class="record-title"');
      const exported = html.indexOf(">Export<");
      const recordsSwitch = html.indexOf("Keep my decision records");
      const calendar = html.indexOf("Look-back reminders in your calendar");
      assert.ok(record > 0, "a record row is shown");
      const settings = html.indexOf('<details class="settings">');
      assert.ok(settings > record && exported > settings, "export sits inside Settings, after the records");
      assert.ok(recordsSwitch > exported && calendar > recordsSwitch && html.indexOf("</details>", calendar) > calendar, "records and calendar stay inside Settings");
      assert.match(html, /<summary>Settings ▸<\/summary>/);
      assert.equal(html.includes('<details class="settings" open'), false);
      assert.match(html, /href="\/decisions\?confirm=delete-all">Delete all</);
      assert.equal(html.includes("<h2>Manage</h2>"), false);
      assert.equal(html.includes("Share verdict"), false);
      assert.equal(html.includes("Delete this record"), false);
      assert.doesNotMatch(html, /of use each month|left this month/);
      assert.equal(html.includes('type="hidden" name="confirm"'), false);
    } finally {
      await fake.close();
    }
  });

  it("links each record's delete to a page that asks first, and deletes only after confirm", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      assert.equal(html.includes("Delete this record"), false, "the list does not delete");
      const open = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      const detail = await getPage(ctx, open, { now: FEB });
      assert.equal(/<input type="hidden" name="action" value="delete">/.test(detail.html), false, "no one-tap delete form");
      const href = detail.html.match(/href="(\/decisions\?confirm=delete&amp;id=[^"]+)"/)?.[1];
      assert.ok(href, "a delete link to a confirm page");
      const id = decodeURIComponent(href.split("id=")[1]);
      const ask = await getPage(ctx, href.replace(/&amp;/g, "&"), { now: FEB });
      assert.match(ask.html, /<h1>Delete this record\?<\/h1>/);
      assert.match(ask.html, /Hire contractor/);
      assert.match(ask.html, /<button type="submit" name="confirm" value="delete">Delete this record<\/button>/);
      assert.match(ask.html, /<a href="\/decisions">Keep it<\/a>/);
      assert.equal(ask.html.includes("X-Grill-InPlace"), true);
      const exportJson = async () =>
        JSON.parse(await (await handleDecisions(new Request("https://grillyour.ai/decisions?export=json", { headers: { cookie: cookieHeader() } }), { ...ctx, now: FEB })).text());
      const unconfirmed = await postForm(ctx, `action=delete&id=${encodeURIComponent(id)}`, FEB);
      assert.equal(unconfirmed.status, 303);
      assert.equal((await exportJson()).length, 1, "a post without confirm deletes nothing");
      const confirmed = await postForm(ctx, `action=delete&id=${encodeURIComponent(id)}&confirm=delete`, FEB);
      assert.equal(confirmed.status, 303);
      assert.equal((await exportJson()).length, 0);
    } finally {
      await fake.close();
    }
  });

  it("asks before deleting a chain, and says how many records it removes", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      await decide(ctx, fake, "Delay the beta", FEB, { supersedes: "2026-01-01 Hire contractor", changed: "evidence the trial slipped" });
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      assert.equal(html.includes("Delete this chain"), false, "the list does not delete a chain");
      const ids = [...new Set([...html.matchAll(/href="(\/decisions\?id=[^"#]+)"/g)].map((match) => match[1]))];
      let href = "";
      for (const id of ids) {
        const found = (await getPage(ctx, id, { now: FEB })).html.match(/href="(\/decisions\?confirm=delete-chain&amp;id=[^"]+)"/)?.[1];
        if (found) href = found;
      }
      assert.ok(href, "a chain delete link on the record");
      const ask = await getPage(ctx, href.replace(/&amp;/g, "&"), { now: FEB });
      assert.match(ask.html, /<h1>Delete this chain\?<\/h1>/);
      assert.match(ask.html, /2 records/);
      assert.match(ask.html, /<button type="submit" name="confirm" value="delete">Delete this chain<\/button>/);
    } finally {
      await fake.close();
    }
  });

  it("sends a confirm link for a record that isn't yours back to the list", async () => {
    resetHostedCaches();
    const ctx = world();
    const { res } = await getPage(ctx, "/decisions?confirm=delete&id=not-a-record", { now: FEB });
    assert.equal(res.status, 303);
  });

  it("opens a grill from its title, with the verdict, choice, confidence and look-back", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const token = signJwt({
        iss: "https://clerk.example.test",
        sub: "user_invitee",
        aud: RESOURCE,
        exp: Math.floor(Date.now() / 1000) + 3600,
        redirect_uri: CLAUDE_WEB_REDIRECT,
      });
      const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now: JAN };
      const send = async (id, name, args, now = JAN) => {
        const res = await handleMcp(
          new Request(RESOURCE, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
          }),
          { ...ctx, ...deps, now },
        );
        return res.json();
      };
      await send(1, "grill", { subject: "Decision: Hire contractor\nI'm 60% sure.", keep_records: true, quality_check: false });
      await send(2, "grill_decided", { decided: "Hire the contractor.", confidence: "60%" });
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const href = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      assert.ok(href, "the title links to the record");
      assert.ok(html.includes(`<a class="record-title" href="${href}">Open this record</a>`));
      assert.match(html, /<summary>Hire contractor<\/summary>/);
      assert.match(html, /Hire the contractor/);
      assert.match(html, /Look-back due/);
      assert.equal(html.includes('name="happened"'), false, "the page does not post a look-back");
      const detail = await getPage(ctx, `${href}#look-back`, { now: FEB });
      assert.equal(detail.res.status, 200);
      assert.match(detail.html, /<h1 class="record-title[^"]*">Hire contractor<\/h1>/);
      assert.match(detail.html, /Shaky/);
      assert.match(detail.html, /You chose: Hire the contractor\./);
      assert.equal(detail.html.includes("60%"), false);
      assert.match(detail.html, /id="look-back"/);
      assert.match(detail.html, /Did this hold up\?/);
      assert.match(detail.html, />Held up</);
      assert.match(detail.html, />Didn't</);
      assert.match(detail.html, />Mixed</);
      assert.equal(detail.html.includes("Save note"), false);
      assert.match(detail.html, /Log a result/);
      assert.match(detail.html, /No look-back/);
      assert.match(detail.html, /Due for a look-back since 15 Jan 2026\. Not looked back\./);
      assert.match(detail.html, /Share verdict/);
      assert.match(detail.html, /<a href="\/decisions">Your grills<\/a>/);
      assert.equal(detail.html.includes("X-Grill-InPlace"), true);
      assert.equal(detail.html.includes("<textarea"), false);
      assert.equal(detail.html.includes('name="happened"'), false);
      assert.equal(detail.html.includes("came_true:"), false);
      const missing = await getPage(ctx, "/decisions?id=not-a-record", { now: FEB });
      assert.equal(missing.res.status, 303);
      const looked = await send(3, "grill_look_back", { happened: "came_true: no\nhappened: The contractor left after a week." }, FEB);
      assert.equal(looked.result.isError, false, looked.result?.content?.[0]?.text || "");
      const after = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(after.html, /Hire the contractor/);
      assert.match(after.html, /flagged \(not proof\)/);
      assert.doesNotMatch(after.html, /Your first look-back is on/);
      assert.equal(after.html.includes('class="happened"'), false);
      assert.equal(after.html.includes("came_true:"), false);
      const again = await getPage(ctx, href, { now: FEB });
      assert.match(again.html, /It did not come true\. The contractor left after a week\./);
    } finally {
      await fake.close();
    }
  });

  it("filters the list by a type taken from the stored words", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire a contractor", JAN);
      await decide(ctx, fake, "Price the workshop at $180", JAN);
      const all = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(all.html, /2 decisions due for a look-back/);
      assert.match(all.html, /A look-back is due 14 days after you choose/);
      assert.doesNotMatch(all.html, /\d+ decisions · \d+% looked back/);
      assert.equal((all.html.match(/class="filters"/g) || []).length, 1);
      assert.match(all.html, /aria-current="page">All</);
      assert.match(all.html, /href="\/decisions\?type=work">Work</);
      assert.match(all.html, /href="\/decisions\?type=money">Money</);
      assert.equal(all.html.includes("Fantasy sports"), false);
      assert.equal(all.html.includes(">Claude<"), false, "a source filter with one value stays hidden");
      assert.match(all.html, /\.chip \{[^}]*min-height:\s*44px/);
      assert.match(all.html, /@media \(max-width: 390px\)/);
      assert.match(all.html, /--ink:#1c1b19/);
      assert.match(all.html, /--paper:#f7f4ef/);
      assert.match(all.html, /prefers-color-scheme: dark/);
      assert.equal(all.html.includes("X-Grill-InPlace"), true);
      assert.doesNotMatch(all.html, /of use each month|left this month|judge spend/);
      const money = await getPage(ctx, "/decisions?type=money", { now: FEB });
      assert.match(money.html, /Price the workshop at \$180/);
      assert.equal(money.html.includes("Hire a contractor"), false);
      assert.match(money.html, /aria-current="page">Money</);
      assert.equal(money.html.includes("Delete all"), false);
      const work = await getPage(ctx, "/decisions?type=work", { now: FEB });
      assert.match(work.html, /Hire a contractor/);
      assert.equal(work.html.includes("Price the workshop"), false);
      const junk = await getPage(ctx, "/decisions?type=%3Cscript%3Ealert(1)%3C%2Fscript%3E", { now: FEB });
      assert.match(junk.html, /Hire a contractor/);
      assert.match(junk.html, /Price the workshop at \$180/);
      assert.match(junk.html, /aria-current="page">All</);
      assert.equal(junk.html.includes("<script>alert(1)</script>"), false);
      assert.equal(junk.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), false);
      assert.equal(junk.html.includes("alert(1)"), false);
      assert.equal(junk.html.includes("type=<script"), false);
      const breakout = await getPage(ctx, `/decisions?type=${encodeURIComponent('"><img src=x onerror=alert(1)>')}`, { now: FEB });
      assert.equal(breakout.html.includes("<img src=x"), false);
      assert.equal(breakout.html.includes("onerror=alert(1)"), false);
      assert.match(breakout.html, /aria-current="page">All</);
      const none = await getPage(ctx, "/decisions?type=personal", { now: FEB });
      assert.match(none.html, /No personal decisions yet\./);
      assert.match(none.html, /href="\/decisions\?type=work">Work</);
      assert.equal(all.html.includes(">ChatGPT<"), false);
      const fromClaude = await getPage(ctx, "/decisions?source=claude", { now: FEB });
      assert.match(fromClaude.html, /Hire a contractor/);
      assert.doesNotMatch(fromClaude.html, /\d+ decisions · \d+% looked back/);
      const otherClient = await getPage(ctx, "/decisions?source=chatgpt", { now: FEB });
      assert.match(otherClient.html, /No decisions from ChatGPT yet\./);
      assert.equal(otherClient.html.includes("Hire a contractor"), false);
      const both = await getPage(ctx, "/decisions?type=money&source=claude", { now: FEB });
      assert.match(both.html, /Price the workshop at \$180/);
      assert.equal(both.html.includes("Hire a contractor"), false);
      const crossed = await getPage(ctx, "/decisions?type=work&source=chatgpt", { now: FEB });
      assert.match(crossed.html, /No work decisions from ChatGPT yet\./);
    } finally {
      await fake.close();
    }
  });

  it("does not show a record to someone who is signed out", async () => {
    resetHostedCaches();
    const ctx = world();
    const res = await handleDecisions(new Request("https://grillyour.ai/decisions?id=any-record"), ctx);
    assert.equal(res.status, 302);
    assert.match(res.headers.get("location") || "", /sign-in/);
  });

  it("shows one scorecard line once three decisions are saved, without a held-up clause yet", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire a contractor", JAN);
      await decide(ctx, fake, "Price the workshop at $180", JAN);
      await decide(ctx, fake, "Ship the beta", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const due = html.indexOf("3 decisions due for a look-back");
      const impact = html.indexOf("What Grill changed");
      const sentence = html.indexOf("Your first look-back is on 15 Jan");
      const filters = html.indexOf('class="filters"');
      const impactEnd = html.indexOf("</section>", impact);
      assert.ok(impact > 0 && sentence > impact && sentence < impactEnd && filters > impactEnd && due > filters, "the first look-back line sits inside the impact block, once, and filters sit above the list");
      assert.match(html, /3 decisions\. Your first look-back is on 15 Jan: we(?:'|&#39;)ll ask how it turned out\./);
      assert.equal((html.match(/Your first look-back is on 15 Jan/g) || []).length, 1);
      assert.doesNotMatch(html, /unknown \(impact not confirmed\)|flagged \(not proof\)|\d+% looked back/);
      assert.doesNotMatch(html, /verdict held up/);
      assert.doesNotMatch(html, /A look-back is due 14 days/);
      assert.equal((html.match(/class="filters"/g) || []).length, 1);
      const id = new URL(`https://grillyour.ai${html.match(/href="(\/decisions\?id=[^"#]+)"/)[1]}`).searchParams.get("id");
      await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=held`, FEB);
      const after = await getPage(ctx, "/decisions", { now: FEB });
      const afterImpact = after.html.slice(after.html.indexOf('<section id="impact">'), after.html.indexOf("</section>", after.html.indexOf('<section id="impact">')));
      assert.match(afterImpact, /3 decisions · 33% looked back/);
      assert.match(afterImpact, /unknown \(impact not confirmed\)|flagged \(not proof\)/);
      assert.doesNotMatch(after.html, /Your first look-back is on/);
      assert.doesNotMatch(after.html, /verdict held up/);
    } finally {
      await fake.close();
    }
  });

  it("offers a look-back after the verdict for a dated ship, and not for a hire with no date", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const sunday = Date.parse("2026-11-08T15:00:00Z");
      const token = signJwt({
        iss: "https://clerk.example.test",
        sub: "user_invitee",
        aud: RESOURCE,
        exp: Math.floor(Date.now() / 1000) + 3600,
        redirect_uri: CLAUDE_WEB_REDIRECT,
      });
      const send = async (id, name, args) => {
        const res = await handleMcp(
          new Request(RESOURCE, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
          }),
          { ...ctx, judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now: sunday },
        );
        return res.json();
      };
      const ship = await send(1, "grill", { subject: "Decision: Ship the beta Friday\nI'm 60% sure.", keep_records: true, quality_check: false });
      const shipText = ship.result?.content?.[0]?.text || "";
      assert.equal(ship.result.isError, false, shipText);
      assert.match(shipText, /Look back on 13 Nov\. One tap when it is due\./);
      assert.ok(shipText.indexOf("**") < shipText.indexOf("Look back on 13 Nov"), shipText);
      const hire = await send(2, "grill", { subject: "Decision: Hire a contractor\nI'm 60% sure.", keep_records: true, quality_check: false });
      const hireText = hire.result?.content?.[0]?.text || "";
      assert.equal(hire.result.isError, false, hireText);
      assert.doesNotMatch(hireText, /Look back on/);
    } finally {
      await fake.close();
    }
  });

  it("records an early read before the due date, then keeps only the later outcome", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const early = Date.parse("2026-01-05T15:00:00Z");
      await decide(ctx, fake, "Ship the beta", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: early });
      const id = new URL(`https://grillyour.ai${html.match(/href="(\/decisions\?id=[^"#]+)"/)[1]}`).searchParams.get("id");
      await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=no`, early);
      const first = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: early });
      assert.match(first.html, /Early read/);
      assert.match(first.html, /Didn't/);
      await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=held`, early);
      await postForm(ctx, `action=note&id=${encodeURIComponent(id)}&note=Two teams used it`, early);
      const second = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: early });
      assert.match(second.html, /Held up/);
      assert.match(second.html, /value="Two teams used it"/);
      assert.doesNotMatch(second.html, /It did not hold up/);
      const due = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: FEB });
      assert.match(due.html, /Early read/);
      assert.match(due.html, /Confirm this result/);
      assert.match(due.html, /Held up/);
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]) || null, null);
      await postForm(ctx, `action=confirm-result&id=${encodeURIComponent(id)}`, FEB);
      const confirmed = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: FEB });
      assert.doesNotMatch(confirmed.html, /Early read/);
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]), "1");
    } finally {
      await fake.close();
    }
  });

  it("closes a due look-back in one tap, and a later tap replaces it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const id = new URL(`https://grillyour.ai${html.match(/href="(\/decisions\?id=[^"#]+)"/)[1]}`).searchParams.get("id");
      const detail = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: FEB });
      assert.match(detail.html, /Held up/);
      assert.match(detail.html, /Didn't/);
      assert.match(detail.html, /Mixed/);
      const junk = await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=maybe`, FEB);
      assert.equal(junk.status, 303);
      const still = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(still.html, /decision due for a look-back/);
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.grills]), "1");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.choices]), "1");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksSet]), "1");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]) || null, null);
      assert.equal(Object.values(FUNNEL_KEYS).some((key) => key.includes("Hire")), false);
      const tapped = await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=no`, FEB);
      assert.equal(tapped.status, 303);
      const after = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(after.html, /chip chosen[^>]*>Go with Hire contractor/);
      assert.doesNotMatch(after.html, /Your first look-back is on/);
      assert.equal(after.html.includes("decision due for a look-back"), false);
      const noted = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: FEB });
      assert.match(noted.html, /It did not come true/);
      assert.match(noted.html, /Answered /);
      assert.doesNotMatch(noted.html, /Did this hold up\?/);
      assert.match(noted.html, /name="note"/);
      const replaced = await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=held`, FEB + 24 * 60 * 60 * 1000);
      assert.equal(replaced.status, 303);
      const kept = await getPage(ctx, `/decisions?id=${encodeURIComponent(id)}`, { now: FEB });
      assert.match(kept.html, /Held up/);
      assert.match(kept.html, /Changed /);
      assert.doesNotMatch(kept.html, /It did not hold up/);
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]), "1");
    } finally {
      await fake.close();
    }
  });

  it("uses a named day for the look-back, and lets the record change or drop it", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const sunday = Date.parse("2026-11-08T15:00:00Z");
      await decide(ctx, fake, "Ship the beta Friday", sunday);
      const { html } = await getPage(ctx, "/decisions", { now: sunday });
      assert.match(html, /Look back 13 Nov|13 Nov/);
      assert.equal(html.includes("22 Nov"), false);
      const href = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      const detail = await getPage(ctx, href, { now: sunday });
      assert.match(detail.html, /type="date"/);
      assert.match(detail.html, /value="2026-11-13"/);
      assert.match(detail.html, /No look-back/);
      const id = new URL(`https://grillyour.ai${href}`).searchParams.get("id");
      const moved = await postForm(ctx, `action=review&id=${encodeURIComponent(id)}&value=set&review=2026-12-01`, sunday);
      assert.equal(moved.status, 303);
      assert.match(moved.headers.get("location") || "", /id=/);
      const later = await getPage(ctx, href, { now: sunday });
      assert.match(later.html, /value="2026-12-01"/);
      const dropped = await postForm(ctx, `action=review&id=${encodeURIComponent(id)}&value=off`, sunday);
      assert.equal(dropped.status, 303);
      const none = await getPage(ctx, href, { now: sunday });
      assert.match(none.html, /Add a look-back/);
      assert.equal(none.html.includes("due for a look-back"), false);
      const back = await postForm(ctx, `action=review&id=${encodeURIComponent(id)}&value=on`, sunday);
      assert.equal(back.status, 303);
      const restored = await getPage(ctx, href, { now: sunday });
      assert.match(restored.html, /type="date"/);
      const junk = await postForm(ctx, `action=review&id=${encodeURIComponent(id)}&value=set&review=2026-02-31`, sunday);
      assert.equal(junk.status, 303);
      const kept = await getPage(ctx, href, { now: sunday });
      assert.doesNotMatch(kept.html, /2026-02-31/);
    } finally {
      await fake.close();
    }
  });

  it("stores the first-touch ref when the account is created, and does not count it twice", async () => {
    resetHostedCaches();
    const ctx = world();
    await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=askgrill") });
    const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1];
    assert.equal(keys.length, 1);
    assert.equal(JSON.parse(ctx.memory.command(["GET", keys[0]])).ref, "askgrill");
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
    await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=home") });
    assert.equal(JSON.parse(ctx.memory.command(["GET", keys[0]])).ref, "askgrill");
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:home"]), null);
  });

  it("gives a chat-created account the first-touch ref on its first signed-in page, once", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      // The link was clicked an hour before the chat sign-in.
      const clicked = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 3600, ctx.env)}`;
      // The chat app calls /mcp from its own servers, so the browser's grill_ref never reaches it.
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const keys = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1];
      assert.equal(keys.length, 1);
      const before = JSON.parse(ctx.memory.command(["GET", keys[0]]));
      assert.equal(before.ref, undefined);
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null);
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(clicked) });
      const id = keys[0].split(":").pop();
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${id}`]), "askgrill", "only the label is stored, in its own key");
      assert.deepEqual(JSON.parse(ctx.memory.command(["GET", keys[0]])), before, "the account itself is not rewritten");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1", "the grill it already ran is its first");
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=home") });
      await grillOnly(ctx, fake, "Hire a second contractor", FEB);
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${id}`]), "askgrill");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:home"]), null);
    } finally {
      await fake.close();
    }
  });

  // Grill CI on #250 found a lost-update race: late adoption loaded the whole account and saved it
  // back with a plain SET, so a change another request saved in between was overwritten. The label
  // now goes in its own key with SET NX, and the account itself is not rewritten.
  it("keeps a change another request saves while the late ref is adopted", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      const clicked = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 3600, ctx.env)}`;
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
      const id = key.split(":").pop();
      const plain = ctx.redis;
      let raced = false;
      ctx.redis = async (args) => {
        const out = await plain(args);
        // Right after this request reads the account, another request turns the Monday email off.
        if (!raced && args[0] === "GET" && args[1] === key) {
          raced = true;
          const other = JSON.parse(ctx.memory.command(["GET", key]));
          other.impactEmail = false;
          ctx.memory.command(["SET", key, JSON.stringify(other)]);
        }
        return out;
      };
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(clicked) });
      ctx.redis = plain;
      assert.equal(raced, true, "the race was staged");
      assert.equal(JSON.parse(ctx.memory.command(["GET", key])).impactEmail, false, "the other request's change survives");
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${id}`]), "askgrill");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1");
      const gone = await handleAccount(
        new Request("https://grillyour.ai/account", { method: "POST", headers: { cookie: cookieHeader(), "content-type": "application/x-www-form-urlencoded" }, body: "action=delete-account&confirm=delete" }),
        { ...ctx, now: FEB },
      );
      assert.equal(gone.status, 303);
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${id}`]), null, "the label goes with the account");
    } finally {
      await fake.close();
    }
  });

  // Grill CI on #258: an account deleted while adoption is between reading it and writing the
  // label must not leave a label key behind, and must not count a sign-up.
  it("leaves no label behind when the account is deleted mid-adoption", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      const clicked = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 3600, ctx.env)}`;
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
      const id = key.split(":").pop();
      const plain = ctx.redis;
      let deleted = false;
      ctx.redis = async (args) => {
        // Pause adoption just before it writes the label, and delete the account in full first.
        if (!deleted && args[0] === "SET" && args[1] === `grill:hosted:ref:${id}`) {
          deleted = true;
          const gone = await handleAccount(
            new Request("https://grillyour.ai/account", { method: "POST", headers: { cookie: cookieHeader(), "content-type": "application/x-www-form-urlencoded" }, body: "action=delete-account&confirm=delete" }),
            { ...ctx, redis: plain, now: FEB },
          );
          assert.equal(gone.status, 303);
        }
        return plain(args);
      };
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(clicked) }).catch(() => {});
      ctx.redis = plain;
      assert.equal(deleted, true, "the deletion was staged mid-adoption");
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${id}`]), null, "no label outlives the account");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null, "no sign-up is counted for a deleted account");
    } finally {
      await fake.close();
    }
  });

  // Grill CI on #250: a sign-up count that failed was never retried, because a later visit found
  // the label already stored and skipped adoption. Every signed-in page now retries it, once.
  it("counts a chat-made sign-up on a later page when the first count failed", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      const clicked = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 3600, ctx.env)}`;
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const plain = ctx.redis;
      let down = true;
      ctx.redis = async (args) => {
        if (down && /^EVAL/i.test(String(args[0]))) throw new Error("store down");
        return plain(args);
      };
      const logged = [];
      const realError = console.error;
      console.error = (...line) => logged.push(line.join(" "));
      try {
        await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(clicked) });
      } finally {
        console.error = realError;
      }
      assert.ok(logged.includes("[grill-hosted] ref count failed"), "a refused count is logged, not swallowed");
      down = false;
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null, "the first count failed");
      let evals = 0;
      ctx.redis = async (args) => {
        if (/^EVAL/i.test(String(args[0]))) evals += 1;
        return plain(args);
      };
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=home") });
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1", "a later page counted it");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1", "and the grill it already ran, with no new grill");
      const afterCount = evals;
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader() });
      ctx.redis = plain;
      assert.equal(evals, afterCount, "once counted, later pages send no count at all");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1", "and only once");
    } finally {
      await fake.close();
    }
  });

  /** Make the account's only run look like one that never finished: a spend row with no done mark, and no completed-grill count. */
  function unfinishedRunOnly(ctx, id) {
    ctx.memory.command(["DEL", `grill:hosted:spendlog:${id}`]);
    ctx.memory.command(["RPUSH", `grill:hosted:spendlog:${id}`, JSON.stringify({ at: new Date(FEB).toISOString(), costUsd: 0.01, model: "x" })]);
    for (const k of ctx.memory.command(["SCAN", "0", "MATCH", `*${id}*`])[1]) {
      if (/check|month/i.test(k) && !k.includes("spendlog") && !k.includes(":acct:")) ctx.memory.command(["DEL", k]);
    }
  }

  // Code review on #260: a spend row is pushed for every run, so a non-empty spend log is no proof
  // that a grill finished.
  it("does not count a first grill for a late ref when the only run never finished", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
      const id = key.split(":").pop();
      unfinishedRunOnly(ctx, id);
      const clicked = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 3600, ctx.env)}`;
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(clicked) });
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), null, "no grill finished");
      assert.equal(ctx.memory.command(["GET", `grill:hosted:refmark:${id}:grill`]), null);
    } finally {
      await fake.close();
    }
  });

  // Code review on #260: once the sign-up landed, a first-grill count that failed later was never
  // retried by this process, because the account was already marked done.
  it("retries a first-grill count that failed after the sign-up was counted", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
      const id = key.split(":").pop();
      unfinishedRunOnly(ctx, id);
      const clicked = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 3600, ctx.env)}`;
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(clicked) });
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
      const plain = ctx.redis;
      ctx.redis = async (args) => {
        if (/^EVAL/i.test(String(args[0]))) throw new Error("store down");
        return plain(args);
      };
      const realError = console.error;
      console.error = () => {};
      try {
        await grillOnly(ctx, fake, "Hire a second contractor", FEB);
      } finally {
        console.error = realError;
        ctx.redis = plain;
      }
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), null, "the count failed");
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader() });
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), "1", "the next page in the same process counted it");
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1");
    } finally {
      await fake.close();
    }
  });

  it("does not credit a hand-written time on the cookie", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=hn.1000000000") });
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:hn"]), null);
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:hn"]), null);
    } finally {
      await fake.close();
    }
  });

  // Grill CI on #250: the cookie keeps whole seconds, so a link clicked after the account was made,
  // in the same second, read as before it. A cookie from the account's own second is not credited.
  it("does not credit a link from the same second the account was made", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
      const made = Date.parse(JSON.parse(ctx.memory.command(["GET", key])).createdAt);
      const sameSecond = `grill_ref=${refCookieValue("askgrill", Math.floor(made / 1000), ctx.env)}`;
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(sameSecond) });
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${key.split(":").pop()}`]), null);
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null);
      const earlier = `grill_ref=${refCookieValue("askgrill", Math.floor(made / 1000) - 1, ctx.env)}`;
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(earlier) });
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1", "the second before still counts");
    } finally {
      await fake.close();
    }
  });

  it("does not credit a link clicked after the chat made the account, or a cookie with no time", async () => {
    resetHostedCaches();
    const ctx = world();
    const fake = await startFakeOpenRouter();
    try {
      await grillOnly(ctx, fake, "Hire contractor", FEB);
      const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
      const later = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) + 60, ctx.env)}`;
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader(later) });
      await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=askgrill") });
      assert.equal(JSON.parse(ctx.memory.command(["GET", key])).ref, undefined);
      assert.equal(ctx.memory.command(["GET", `grill:hosted:ref:${key.split(":").pop()}`]), null);
      assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null);
      assert.equal(ctx.memory.command(["GET", "grill:metric:first_grill_ref:askgrill"]), null);
    } finally {
      await fake.close();
    }
  });

  it("deletes the account's ref marks with the account", async () => {
    resetHostedCaches();
    const ctx = world();
    await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=askgrill") });
    const key = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*"])[1][0];
    const id = key.split(":").pop();
    assert.equal(ctx.memory.command(["GET", `grill:hosted:refmark:${id}:signup`]), "1");
    const gone = await handleAccount(
      new Request("https://grillyour.ai/account", { method: "POST", headers: { cookie: cookieHeader(), "content-type": "application/x-www-form-urlencoded" }, body: "action=delete-account&confirm=delete" }),
      { ...ctx, now: FEB },
    );
    assert.equal(gone.status, 303);
    assert.equal(ctx.memory.command(["GET", `grill:hosted:refmark:${id}:signup`]), null);
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), "1", "the count stays");
  });

  it("does not count a sign-up ref for an account on the internal list", async () => {
    resetHostedCaches();
    const ctx = world();
    ctx.env.GRILL_INTERNAL_EMAILS = "invitee@example.com";
    await getPage(ctx, "/decisions", { now: FEB, cookie: cookieHeader("grill_ref=askgrill") });
    assert.equal(ctx.memory.command(["GET", "grill:metric:signup_ref:askgrill"]), null);
  });

  it("says what to do when there are no records yet", async () => {
    resetHostedCaches();
    const ctx = world();
    const { html } = await getPage(ctx, "/decisions", { now: FEB });
    assert.match(html, /No decisions saved yet\./);
    assert.match(html, /Say “grill this: …” in your AI\. When you tell it your call, it’s saved here\./);
    assert.match(html, /A look-back is due 14 days after you choose/);
    assert.doesNotMatch(html, /\d+ decisions · \d+% looked back/);
    assert.equal(html.includes("What Grill changed"), false);
    assert.equal(html.includes("Delete all"), false, "nothing to delete on an empty page");
  });

  it("leads with grill impact from the first saved grill, and the Yes or No tap stays on the record", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const impact = html.indexOf("What Grill changed");
      const due = html.indexOf("decision due for a look-back");
      const records = html.indexOf("Keep my decision records");
      assert.ok(impact > html.indexOf("<h1>") && impact < due && due < records);
      assert.match(html, /No grill is marked as changing a call yet/);
      assert.match(html, /1 decision\. Your first look-back is on 15 Jan: we(?:'|&#39;)ll ask how it turned out\./);
      assert.doesNotMatch(html, /unknown \(impact not confirmed\)|flagged \(not proof\)|\d+% looked back/);
      assert.doesNotMatch(html, /not holding up/);
      const impactSection = html.slice(html.indexOf('<section id="impact">'), html.indexOf("</section>", html.indexOf('<section id="impact">')));
      assert.equal((impactSection.match(/<p/g) || []).length, 2, "impact is one headline and the first look-back line");
      assert.doesNotMatch(html, /Did this grill change your call/);
      assert.doesNotMatch(html, /of use each month|left this month|judge spend/);
      const href = html.match(/href="(\/decisions\?id=[^"#]+)"/)?.[1];
      const detail = await getPage(ctx, href, { now: FEB });
      const said = detail.html.indexOf("Shaky");
      const happened = detail.html.indexOf("Did this hold up?");
      const held = detail.html.indexOf(">Held up<");
      const ask = detail.html.indexOf("Did this grill change your call?");
      assert.ok(said > 0 && said < happened && happened < held && held < ask);
      assert.match(detail.html, /<h1 class="record-title[^"]*">Hire contractor<\/h1>/);
      assert.match(detail.html, /name="action" value="impact"/);
      assert.match(detail.html, />Yes</);
      assert.match(detail.html, />No</);
      assert.match(detail.html, />Didn't</);
      assert.match(detail.html, />Mixed</);
      assert.equal(detail.html.includes("X-Grill-InPlace"), true);
      const id = new URL(`https://grillyour.ai${href}`).searchParams.get("id");
      const exported = await getPage(ctx, "/decisions?export=json", { now: FEB });
      const saved = JSON.parse(exported.html);
      assert.equal(saved[0].challenge_kinds[0], "unsupported-claim");
      const yes = await postForm(ctx, `action=impact&id=${encodeURIComponent(id)}&value=changed`, FEB);
      assert.equal(yes.status, 303);
      assert.match(yes.headers.get("location") || "", /id=/);
      const afterYes = await getPage(ctx, href, { now: FEB });
      assert.match(afterYes.html, /You said this one changed the call\./);
      assert.match(afterYes.html, />Held up</);
      const counted = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(counted.html, /1 of 1 grill changed the call\./);
      assert.doesNotMatch(counted.html, /still unknown/);
      assert.doesNotMatch(counted.html, /flagged \(not proof\)/);
      assert.match(counted.html, /Your first look-back is on 15 Jan/);
      await postForm(ctx, `action=outcome&id=${encodeURIComponent(id)}&value=no`, FEB);
      const looked = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(looked.html, /1 flagged \(not proof\)/);
      assert.doesNotMatch(looked.html, /Your first look-back is on/);
      assert.doesNotMatch(looked.html, /called out/);
      const no = await postForm(ctx, `action=impact&id=${encodeURIComponent(id)}&value=kept`, FEB);
      assert.equal(no.status, 303);
      const quiet = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(quiet.html, /No grill is marked as changing a call yet/);
      assert.doesNotMatch(quiet.html, /kept/);
      assert.doesNotMatch(quiet.html, /still unknown/);
      const record = await getPage(ctx, href, { now: FEB });
      assert.match(record.html, /You said you kept the call\./);
      assert.match(record.html, />Held up</);
      const junk = await postForm(ctx, `action=impact&id=${encodeURIComponent(id)}&value=maybe`, FEB);
      assert.equal(junk.status, 303);
      const unchanged = await getPage(ctx, href, { now: FEB });
      assert.match(unchanged.html, /You said you kept the call\./);
    } finally {
      await fake.close();
    }
  });

  it("shows a short details line: the verdict in bold, the look-back date in words, no unknown app", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const { html } = await getPage(ctx, "/decisions", { now: FEB });
      const row = html.slice(html.indexOf('class="record-title"'), html.indexOf("</li>"));
      assert.match(row, /Go with Hire contractor/);
      assert.equal(row.includes("unknown"), false);
      assert.equal(html.includes("2026-01-"), false);
    } finally {
      await fake.close();
    }
  });
});

describe("a grill that is waiting for a choice", () => {
  it("is shown on Your grills as a count, with what to do, and the draft the owner can confirm", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      const one = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(one.html, /<section id="waiting">\s*<p class="action"><strong>1 grill is waiting for your call\.<\/strong><\/p>/);
      assert.ok(one.html.includes(`<p>${WAITING_GRILL_HOW}</p>`), "the page says what to do");
      assert.equal(
        WAITING_GRILL_HOW,
        "In a chat where Grill is connected, tell your AI what you chose, for example “I’m going ahead”. It is saved here with a look-back date. A waiting grill is deleted after 14 days.",
      );
      assert.equal(one.html.includes("No decisions saved yet."), false, "an empty list is not the whole story when a grill waits");
      assert.equal(one.html.includes("Hire contractor"), true, "the signed-in owner sees the waiting draft title");
      assert.match(one.html, /Shaky/);
      assert.match(one.html, /Going ahead/);
      assert.match(one.html, /Changed it/);
      assert.match(one.html, /Not doing it/);
      assert.match(one.html, /No look-back needed/);
      assert.match(one.html, /Not a decision/);
      assert.equal(one.html.includes("X-Grill-InPlace"), true);
      assert.match(one.html, /A look-back is due 14 days after you choose/);

      await grillOnly(ctx, fake, "Move office", JAN);
      const two = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(two.html, /<strong>2 grills are waiting for your call\.<\/strong>/);

      // Saying a choice saves the latest one. One still waits, and the line sits above the list.
      const saved = await chat(ctx, fake, "grill_decided", { decided: "Go with the move." }, JAN);
      assert.match(saved.text, /^Saved\./);
      const mixed = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(mixed.html, /<strong>1 grill is waiting for your call\.<\/strong>/);
      assert.match(mixed.html, /Move office/);
      const waitingAt = mixed.html.indexOf('<section id="waiting">');
      assert.ok(waitingAt > mixed.html.indexOf("<h1>") && waitingAt < mixed.html.indexOf('<section id="open">'), "waiting sits above the Open group");
      assert.ok(waitingAt < mixed.html.indexOf("Keep my decision records"));
      assert.equal(mixed.html.includes("Log your choice after a grill so it counts."), false, "the page does not say it twice");
      // A filter is a view of saved decisions. A waiting grill belongs to none.
      const filtered = await getPage(ctx, "/decisions?type=work", { now: JAN });
      assert.equal(filtered.html.includes('id="waiting"'), false);

      const last = await chat(ctx, fake, "grill_decided", { decided: "Hire the contractor." }, JAN);
      assert.match(last.text, /^Saved\./);
      const none = await getPage(ctx, "/decisions", { now: JAN });
      assert.equal(none.html.includes('id="waiting"'), false);
      assert.doesNotMatch(none.html, /grills? (?:is|are) waiting for your call/);
    } finally {
      await fake.close();
    }
  });

  it("is deleted when records are switched off on Your grills, and saved records stay", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Cut prices", JAN);
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      await grillOnly(ctx, fake, "Move office", JAN);
      assert.deepEqual(draftsIn(ctx), { keys: 2, indexed: 2 });
      const before = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(before.html, /2 grills are waiting for your call\./);
      assert.ok(before.html.includes(`Turning this off leaves the ones already here until you delete them. ${RECORDS_OFF_DELETES_WAITING}`));
      assert.equal(RECORDS_OFF_DELETES_WAITING, "A grill still waiting for your call is deleted.");

      const off = await postForm(ctx, "action=records&value=off", JAN);
      assert.equal(off.status, 303);
      assert.deepEqual(draftsIn(ctx), { keys: 0, indexed: 0 }, "no draft and no list of drafts is left");
      const after = await getPage(ctx, "/decisions", { now: JAN });
      assert.equal(after.html.includes('id="waiting"'), false);
      assert.match(after.html, /Cut prices/, "a saved record is not touched");
      assert.equal((await exportedRows(ctx, JAN)).length, 1);
      // Nothing is left for a later choice to pick up.
      const late = await chat(ctx, fake, "grill_decided", { decided: "Hire the contractor." }, JAN);
      assert.match(late.text, /^Decision records are off for this account, so Grill did not keep that choice\./);
      assert.equal((await exportedRows(ctx, JAN)).length, 1, "the late choice is not saved");
    } finally {
      await fake.close();
    }
  });

  it("is deleted when records are switched off on the account page", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      assert.deepEqual(draftsIn(ctx), { keys: 1, indexed: 1 });
      // The account page says what its switch does, next to the switch.
      const account = await (await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookieHeader() } }), { ...ctx, now: JAN })).text();
      assert.equal(RECORDS_OFF_NOTE, "Turning records off leaves the decisions already saved until you delete them. A grill still waiting for your call is deleted.");
      assert.ok(account.includes(`<p class="small">${RECORDS_OFF_NOTE}</p>`));
      assert.ok(account.indexOf("Don't keep records") < account.indexOf(RECORDS_OFF_NOTE));
      // Keeping records on leaves it alone.
      assert.equal((await accountPost(ctx, "action=records&value=keep", JAN)).status, 303);
      assert.deepEqual(draftsIn(ctx), { keys: 1, indexed: 1 });
      assert.equal((await accountPost(ctx, "action=records&value=off", JAN)).status, 303);
      assert.deepEqual(draftsIn(ctx), { keys: 0, indexed: 0 });
    } finally {
      await fake.close();
    }
  });

  it("is deleted when the chat is told not to keep records", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      assert.deepEqual(draftsIn(ctx), { keys: 1, indexed: 1 });
      const second = await grillOnly(ctx, fake, "Move office", JAN, { keep_records: false });
      assert.match(second.text, /follow: /, "the grill itself still runs");
      assert.deepEqual(draftsIn(ctx), { keys: 0, indexed: 0 }, "the earlier draft is gone, and this grill left none");
      const page = await getPage(ctx, "/decisions", { now: JAN });
      assert.equal(page.html.includes('id="waiting"'), false);
      assert.match(page.html, /Records are off\./);
    } finally {
      await fake.close();
    }
  });

  it("is not left behind by a grill that finishes after records were switched off", async () => {
    // The judge answers only when the test lets it, so the switch lands while the grill runs.
    let answer;
    const held = new Promise((resolve) => (answer = resolve));
    const usable = readFileSync(join(ROOT, "scripts/fixtures/usable-response.json"), "utf8");
    const fake = await startFakeOpenRouter({
      chat: async () => {
        await held;
        return { text: usable };
      },
    });
    try {
      resetHostedCaches();
      const ctx = world();
      const backgrounds = [];
      const started = await chat({ ...ctx, waitMs: 0, backgrounds }, fake, "grill", { subject: "Decision: Hire contractor\nI'm 60% sure.", keep_records: true, quality_check: false }, JAN);
      assert.match(started.text, /^Still grilling \(job /);
      assert.equal((await postForm(ctx, "action=records&value=off", JAN)).status, 303);
      answer();
      await Promise.all(backgrounds);
      assert.deepEqual(draftsIn(ctx), { keys: 0, indexed: 0 }, "the grill finished after the switch and wrote no draft");
      // The verdict is still there to collect, by the job id the chat holds.
      const jobId = started.text.match(/job (g1\.[0-9a-f]{32}\.[A-Za-z0-9_-]+)/)[1];
      const collected = await chat({ ...ctx, waitMs: 500 }, fake, "grill_result", { job_id: jobId }, JAN);
      assert.equal(collected.isError, false, collected.text);
      assert.match(collected.text, /\*\*Shaky\.\*\*/);
    } finally {
      answer();
      await fake.close();
    }
  });

  it("is deleted by Delete all, and only after the confirm page", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Cut prices", JAN);
      await grillOnly(ctx, fake, "Hire contractor", JAN);
      const ask = await getPage(ctx, "/decisions?confirm=delete-all", { now: JAN });
      assert.ok(ask.html.includes(`This removes every saved decision on this page. ${DELETE_ALL_ALSO_WAITING} Export first if you want a copy. This cannot be undone.`));
      assert.equal(DELETE_ALL_ALSO_WAITING, "It also removes any grill still waiting for your call.");
      const unconfirmed = await postForm(ctx, "action=delete-all", JAN);
      assert.equal(unconfirmed.status, 303);
      assert.deepEqual(draftsIn(ctx), { keys: 1, indexed: 1 }, "a post without confirm deletes nothing");
      assert.equal((await exportedRows(ctx, JAN)).length, 1);
      const confirmed = await postForm(ctx, "action=delete-all&confirm=delete", JAN);
      assert.equal(confirmed.status, 303);
      assert.deepEqual(draftsIn(ctx), { keys: 0, indexed: 0 });
      assert.equal((await exportedRows(ctx, JAN)).length, 0);
      const empty = await getPage(ctx, "/decisions", { now: JAN });
      assert.match(empty.html, /No decisions saved yet\./);
      // Records are still on: the next grill waits as usual.
      await grillOnly(ctx, fake, "Move office", JAN);
      assert.deepEqual(draftsIn(ctx), { keys: 1, indexed: 1 });
    } finally {
      await fake.close();
    }
  });

  it("is described in the data ledger the way the code behaves", () => {
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    const row = ledger.split("\n").find((line) => line.startsWith("| Draft, if you chose to keep records"));
    assert.ok(row, "the ledger has a draft row");
    assert.match(row, /14 days, or until you say what you chose, turn records off or press Delete all, whichever comes first/);
    assert.match(row, /You, by turning records off \(in chat, on `\/decisions` or on `\/account`\) or with Delete all on `\/decisions`\./);
    assert.match(row, /`\/decisions` shows the waiting draft's title, verdict, date, and days left to the signed-in owner so they can confirm or delete it\. Waiting cards now also show which AI app the grill came from\./);
  });
});

describe("the first time a decision is looked back on", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const iso = (ms) => new Date(ms).toISOString();

  it("is kept once, whatever a later chat answer, tap or note changes", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire contractor", JAN);
      const [fresh] = await exportedRows(ctx, FEB);
      assert.equal(fresh.lookback, null);
      assert.equal(fresh.lookback_first_at, "", "no look-back yet, so no first time");
      const id = encodeURIComponent(fresh.id);

      // The first answer, in chat.
      const said = await chat(ctx, fake, "grill_look_back", { happened: "came_true: no\nhappened: The contractor left after a week." }, FEB);
      assert.equal(said.isError, false, said.text);
      let [row] = await exportedRows(ctx, FEB);
      assert.equal(row.lookback.at, iso(FEB));
      assert.equal(row.lookback_first_at, iso(FEB));

      // A tap the next day replaces the outcome. Its own time moves. The first time does not.
      await postForm(ctx, `action=outcome&id=${id}&value=held`, FEB + DAY);
      [row] = await exportedRows(ctx, FEB + DAY);
      assert.equal(row.lookback.at, iso(FEB + DAY));
      assert.equal(row.lookback_first_at, iso(FEB));

      // A note keeps the time of the tap it sits beside.
      await postForm(ctx, `action=note&id=${id}&note=Two teams used it`, FEB + 2 * DAY);
      [row] = await exportedRows(ctx, FEB + 2 * DAY);
      assert.equal(row.lookback.at, iso(FEB + DAY));
      assert.equal(row.lookback_first_at, iso(FEB));

      // A second answer in chat, days later.
      await chat(ctx, fake, "grill_look_back", { records: "Hire contractor", happened: "came_true: yes\nhappened: A new contractor finished the job." }, FEB + 3 * DAY);
      [row] = await exportedRows(ctx, FEB + 3 * DAY);
      assert.equal(row.lookback.at, iso(FEB + 3 * DAY));
      assert.equal(row.lookback_first_at, iso(FEB), "the first completion time is never overwritten");
      assert.match(row.lookback.happened, /new contractor finished/);

      // The page still shows the day of the latest change, as it did before.
      const detail = await getPage(ctx, `/decisions?id=${id}`, { now: FEB + 3 * DAY });
      assert.match(detail.html, /Changed 4 Feb 2026\./);
      assert.equal(detail.html.includes("lookback_first_at"), false);
      assert.equal(detail.html.includes(iso(FEB)), false, "the first time is not shown on the page");
      // Each look-back was counted as done once: at the first one.
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]), "1");
    } finally {
      await fake.close();
    }
  });

  it("is set by an early tap, not by a note alone, and outlives a cleared note", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const early = Date.parse("2026-01-05T15:00:00Z");
      await decide(ctx, fake, "Ship the beta", JAN);
      const [fresh] = await exportedRows(ctx, early);
      const id = encodeURIComponent(fresh.id);

      // A note on its own is not a look-back, so it is not the first one.
      await postForm(ctx, `action=note&id=${id}&note=Half the team is on it`, early);
      let [row] = await exportedRows(ctx, early);
      assert.equal(row.lookback.happened, "note: Half the team is on it");
      assert.equal(row.lookback_first_at, "", "a note on its own does not count as done");
      const noted = await getPage(ctx, `/decisions?id=${id}`, { now: FEB });
      assert.match(noted.html, /Note: Half the team is on it/);
      assert.equal(noted.html.includes("note:"), false);
      assert.match(noted.html, /Did this hold up\?/);
      assert.match(noted.html, /Look-back due|Due for a look-back/);
      const dueList = await getPage(ctx, "/decisions", { now: FEB });
      assert.match(dueList.html, /decision due for a look-back/);

      // Clearing the note leaves no look-back. There is still no first time.
      await postForm(ctx, `action=note&id=${id}&note=`, early + DAY);
      [row] = await exportedRows(ctx, early + DAY);
      assert.equal(row.lookback, null);
      assert.equal(row.lookback_first_at, "");

      // An early tap, before the look-back day, then a later one.
      await postForm(ctx, `action=outcome&id=${id}&value=no`, early + 2 * DAY);
      await postForm(ctx, `action=outcome&id=${id}&value=held`, FEB);
      [row] = await exportedRows(ctx, FEB);
      assert.equal(row.lookback.at, iso(FEB));
      assert.equal(row.lookback_first_at, iso(early + 2 * DAY));

      // A second decision, first answered by an early tap.
      await decide(ctx, fake, "Move office", JAN);
      const second = (await exportedRows(ctx, early)).find((item) => item.block.includes("title: Move office"));
      await postForm(ctx, `action=outcome&id=${encodeURIComponent(second.id)}&value=mixed`, early);
      const tapped = (await exportedRows(ctx, early)).find((item) => item.id === second.id);
      assert.equal(tapped.lookback_first_at, iso(early));
    } finally {
      await fake.close();
    }
  });

  it("is described in the data ledger with the record", () => {
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    const row = ledger.split("\n").find((line) => line.startsWith("| Decision record ("));
    assert.ok(row, "the ledger has a decision record row");
    assert.match(row, /look-back answers, with the time of the first one and of the latest change\)/);
  });
});

describe("outside look-back counters, counted when the person acts", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // The test person is invitee@example.com. They are not on this list, so they are an outside account.
  const outsideWorld = () => {
    const ctx = world();
    ctx.env.GRILL_INTERNAL_EMAILS = "owner@grill.example";
    return ctx;
  };
  /** A counter as day to whole number, with emptied days left out. */
  const counts = (ctx, key) => hashCounts(ctx.memory.command(["HGETALL", key]));
  const lookbackCounts = (ctx) => ({
    due: counts(ctx, OUTSIDE_KEYS.lookbacksDue),
    people: counts(ctx, OUTSIDE_KEYS.lookbackPeople),
    done7: counts(ctx, OUTSIDE_KEYS.lookbacksDone7d),
    done14: counts(ctx, OUTSIDE_KEYS.lookbacksDone14d),
  });
  const idOf = (rows, title) => encodeURIComponent(rows.find((row) => row.block.includes(`title: ${title}\n`)).id);

  it("counts a look-back under the day it falls due, and only its first answer", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = outsideWorld();
      await decide(ctx, fake, "Hire contractor", JAN);
      assert.deepEqual(lookbackCounts(ctx), { due: { "2026-01-15": 1 }, people: { "2026-01-15": 1 }, done7: {}, done14: {} });
      assert.deepEqual(counts(ctx, OUTSIDE_KEYS.choices), { "2026-01-01": 1 });
      const [fresh] = await exportedRows(ctx, JAN);
      assert.equal(fresh.lookback_counted_day, "2026-01-15", "the record holds the day it is counted under");
      const id = encodeURIComponent(fresh.id);

      // The first answer, a tap two days after the due day.
      const answered = Date.parse("2026-01-17T10:00:00Z");
      await postForm(ctx, `action=outcome&id=${id}&value=no`, answered);
      const once = { due: { "2026-01-15": 1 }, people: { "2026-01-15": 1 }, done7: { "2026-01-15": 1 }, done14: { "2026-01-15": 1 } };
      assert.deepEqual(lookbackCounts(ctx), once);

      // A changed tap, a note, a second answer in chat, and a cleared note: none of them counts again.
      await postForm(ctx, `action=outcome&id=${id}&value=held`, answered + DAY);
      await postForm(ctx, `action=note&id=${id}&note=Two teams used it`, answered + 2 * DAY);
      const said = await chat(ctx, fake, "grill_look_back", { records: "Hire contractor", happened: "came_true: yes\nhappened: A new contractor finished the job." }, answered + 3 * DAY);
      assert.equal(said.isError, false, said.text);
      await postForm(ctx, `action=note&id=${id}&note=`, answered + 4 * DAY);
      await postForm(ctx, `action=outcome&id=${id}&value=mixed`, answered + 5 * DAY);
      assert.deepEqual(lookbackCounts(ctx), once, "a second completion does not count");
      const [row] = await exportedRows(ctx, answered + 5 * DAY);
      assert.equal(row.lookback_first_at, new Date(answered).toISOString());

      // The counters hold days and whole numbers. Nothing from the record.
      for (const key of Object.values(OUTSIDE_KEYS)) {
        for (const [field, value] of Object.entries(hashFields(ctx.memory.command(["HGETALL", key])))) {
          assert.match(field, /^(\d{4}-\d{2}-\d{2}|claude)$/, `${key} ${field}`);
          assert.match(value, /^\d+$/);
        }
      }
    } finally {
      await fake.close();
    }
  });

  it("counts an answer by how long after the due day it came, and an early answer as done", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = outsideWorld();
      // Four decisions on 1 January. Each look-back falls due on 15 January.
      for (const title of ["Hire contractor", "Move office", "Cut prices", "Change supplier"]) await decide(ctx, fake, title, JAN);
      const rows = await exportedRows(ctx, JAN);
      const tap = (title, day) => postForm(ctx, `action=outcome&id=${idOf(rows, title)}&value=held`, Date.parse(`${day}T12:00:00Z`));
      await tap("Hire contractor", "2026-01-05");
      assert.deepEqual(lookbackCounts(ctx).done14, { "2026-01-15": 1 }, "an early answer counts as done");
      assert.deepEqual(lookbackCounts(ctx).done7, { "2026-01-15": 1 });
      await tap("Move office", "2026-01-21");
      assert.deepEqual(lookbackCounts(ctx).done7, { "2026-01-15": 2 }, "the 7th day is within 7 days");
      await tap("Cut prices", "2026-01-28");
      assert.deepEqual(lookbackCounts(ctx).done7, { "2026-01-15": 2 });
      assert.deepEqual(lookbackCounts(ctx).done14, { "2026-01-15": 3 }, "the 14th day is within 14 days");
      await tap("Change supplier", "2026-01-29");
      assert.deepEqual(lookbackCounts(ctx), { due: { "2026-01-15": 4 }, people: { "2026-01-15": 1 }, done7: { "2026-01-15": 2 }, done14: { "2026-01-15": 3 } }, "the 15th day is too late for both");
      // The all-accounts funnel is unchanged by this work: it does not count the early read.
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]), "3");
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksSet]), "4");
    } finally {
      await fake.close();
    }
  });

  it("moves a look-back that is moved before it falls due, and never lowers a count from that day on", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = outsideWorld();
      const sunday = Date.parse("2026-11-08T15:00:00Z");
      await decide(ctx, fake, "Ship the beta Friday", sunday);
      assert.deepEqual(lookbackCounts(ctx), { due: { "2026-11-13": 1 }, people: { "2026-11-13": 1 }, done7: {}, done14: {} });
      const [fresh] = await exportedRows(ctx, sunday);
      const id = encodeURIComponent(fresh.id);
      const review = (value, now) => postForm(ctx, `action=review&id=${id}&${value}`, now);
      const counted = async (now) => (await exportedRows(ctx, now))[0].lookback_counted_day;

      // Moved before it falls due: the count moves with it, and so does the person.
      await review("value=set&review=2026-12-01", sunday);
      assert.deepEqual(lookbackCounts(ctx), { due: { "2026-12-01": 1 }, people: { "2026-12-01": 1 }, done7: {}, done14: {} });
      assert.equal(await counted(sunday), "2026-12-01");
      // The same date again, and a date that is not a day, are not moves.
      await review("value=set&review=2026-12-01", sunday);
      await review("value=set&review=2026-02-31", sunday);
      assert.deepEqual(lookbackCounts(ctx).due, { "2026-12-01": 1 });

      // An early answer moves with it.
      await postForm(ctx, `action=outcome&id=${id}&value=held`, sunday + DAY);
      assert.deepEqual(lookbackCounts(ctx).done14, { "2026-12-01": 1 });
      await review("value=set&review=2026-11-20", sunday + DAY);
      assert.deepEqual(lookbackCounts(ctx), { due: { "2026-11-20": 1 }, people: { "2026-11-20": 1 }, done7: { "2026-11-20": 1 }, done14: { "2026-11-20": 1 } });

      // Switched off before it falls due: it never comes due, so it is not counted.
      await review("value=off", sunday + DAY);
      assert.deepEqual(lookbackCounts(ctx), { due: {}, people: {}, done7: {}, done14: {} });
      assert.equal(await counted(sunday + DAY), "");
      // Switched on again: counted afresh, already answered.
      await review("value=on", sunday + DAY);
      assert.deepEqual(lookbackCounts(ctx), { due: { "2026-11-13": 1 }, people: { "2026-11-13": 1 }, done7: { "2026-11-13": 1 }, done14: { "2026-11-13": 1 } });

      // From the day it falls due, nothing lowers the count: not a move, not switching it off.
      const dueDay = Date.parse("2026-11-13T09:00:00Z");
      const cameDue = { due: { "2026-11-13": 1 }, people: { "2026-11-13": 1 }, done7: { "2026-11-13": 1 }, done14: { "2026-11-13": 1 } };
      await review("value=set&review=2026-12-20", dueDay);
      assert.deepEqual(lookbackCounts(ctx), cameDue, "moved after it came due: still counted on the day it came due");
      assert.equal(await counted(dueDay), "2026-11-13");
      assert.match((await exportedRows(ctx, dueDay))[0].block, /^review: 2026-12-20$/m, "the person's own date did change");
      await review("value=off", dueDay + DAY);
      await review("value=on", dueDay + DAY);
      assert.deepEqual(lookbackCounts(ctx), cameDue, "switched off and on after it came due: not counted twice");

      // A deleted record still counts as due.
      const gone = await postForm(ctx, `action=delete&confirm=delete&id=${id}`, dueDay + 2 * DAY);
      assert.equal(gone.status, 303);
      assert.deepEqual(await exportedRows(ctx, dueDay + 2 * DAY), []);
      assert.deepEqual(lookbackCounts(ctx), cameDue);
    } finally {
      await fake.close();
    }
  });

  it("a record deleted before its look-back day still counts as due, and as not done", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = outsideWorld();
      await decide(ctx, fake, "Hire contractor", JAN);
      await decide(ctx, fake, "Move office", JAN);
      const rows = await exportedRows(ctx, JAN);
      const before = { due: { "2026-01-15": 2 }, people: { "2026-01-15": 1 }, done7: {}, done14: {} };
      assert.deepEqual(lookbackCounts(ctx), before);
      // One record deleted on its own, ten days before the look-back day. Then Delete all.
      await postForm(ctx, `action=delete&confirm=delete&id=${idOf(rows, "Hire contractor")}`, JAN + 4 * DAY);
      assert.deepEqual(lookbackCounts(ctx), before);
      await postForm(ctx, "action=delete-all&confirm=delete", JAN + 5 * DAY);
      assert.deepEqual(await exportedRows(ctx, JAN + 5 * DAY), []);
      assert.deepEqual(lookbackCounts(ctx), before, "a deletion never lowers a count, and no record is opened to count it");
    } finally {
      await fake.close();
    }
  });

  it("files a person under their earliest look-back day, once", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = outsideWorld();
      // Thursday 1 January. The first decision gets the default 14 days. The second names Friday.
      await decide(ctx, fake, "Hire contractor", JAN);
      assert.deepEqual(lookbackCounts(ctx).people, { "2026-01-15": 1 });
      await decide(ctx, fake, "Ship the beta Friday", JAN);
      assert.deepEqual(lookbackCounts(ctx).due, { "2026-01-02": 1, "2026-01-15": 1 });
      assert.deepEqual(lookbackCounts(ctx).people, { "2026-01-02": 1 }, "one person, filed under the earlier day");
      // A third, later one does not move them, and neither does anything after their day has come.
      await decide(ctx, fake, "Move office", JAN + 3 * DAY);
      assert.deepEqual(lookbackCounts(ctx).people, { "2026-01-02": 1 });
      assert.deepEqual(lookbackCounts(ctx).due, { "2026-01-02": 1, "2026-01-15": 1, "2026-01-18": 1 });
      assert.deepEqual(counts(ctx, OUTSIDE_KEYS.choices), { "2026-01-01": 2, "2026-01-04": 1 });
    } finally {
      await fake.close();
    }
  });

  it("leaves the record and the counters alone for an account on the internal list", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      ctx.env.GRILL_INTERNAL_EMAILS = "owner@grill.example, invitee@example.com";
      await decide(ctx, fake, "Hire contractor", JAN);
      const [row] = await exportedRows(ctx, JAN);
      await postForm(ctx, `action=review&id=${encodeURIComponent(row.id)}&value=set&review=2026-01-20`, JAN);
      await postForm(ctx, `action=outcome&id=${encodeURIComponent(row.id)}&value=held`, FEB);
      assert.deepEqual(lookbackCounts(ctx), { due: {}, people: {}, done7: {}, done14: {} });
      assert.deepEqual(counts(ctx, OUTSIDE_KEYS.choices), {});
      const [after] = await exportedRows(ctx, FEB);
      assert.equal(after.lookback_counted_day, "");
      assert.match(after.lookback.happened, /held/i);
      assert.equal(ctx.memory.command(["GET", FUNNEL_KEYS.lookbacksDone]), "1", "the all-accounts funnel still counts it");
    } finally {
      await fake.close();
    }
  });
});

describe("the public pages name where saved grills are", () => {
  it("the FAQ tells the truth, and the shared nav links to Your grills", () => {
    const faq = readFileSync(join(ROOT, "site/faq.html"), "utf8");
    const about = readFileSync(join(ROOT, "site/about.html"), "utf8");
    assert.doesNotMatch(faq, /Saved history and look-back reminders are coming later/);
    assert.match(faq, /saved at <a href="\/decisions">grillyour\.ai\/decisions<\/a> \(Your grills\)/);
    assert.match(faq, /14-day look-back/);
    assert.match(faq, /optional calendar link/);
    assert.match(faq, /say "look back" in chat/);
    assert.match(faq, /off until you opt in/);
    const nav = (html) => html.match(/<nav aria-label="Sections">[\s\S]*?<\/nav>/)?.[0] || "";
    assert.equal(nav(faq), nav(about));
    assert.match(nav(faq), /<a href="\/decisions">Your grills<\/a>/);
  });
});
