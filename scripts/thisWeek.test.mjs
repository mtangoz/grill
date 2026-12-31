// This week ranking, pin cap, skip-until, grouping, Dig in, and chat tidy.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleDecisions, handleMcp, renderDecisionsForTest, resetHostedCaches } from "../api/_hosted.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import {
  CLAUDE_WEB_REDIRECT,
  createMemoryRedis,
  digInPrompt,
  statedChoiceLine,
  groupExactAndLinked,
  nextWeekStartDay,
  rankThisWeek,
  rankWaitingGrills,
  skippedThisWeek,
  THIS_WEEK_PIN_MAX,
} from "./hostedCore.mjs";
import { briefTitle } from "./reflection.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const RESOURCE = "https://mcp.example/mcp";
const WED = Date.parse("2026-12-30T15:00:00Z");
const MON = Date.parse("2027-01-04T00:00:00Z");
const SUN = Date.parse("2027-01-03T23:00:00Z");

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
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory, sub, email };
}

function cookie(sub = "user_invitee") {
  return `__session=${signJwt({ iss: "https://clerk.example.test", sub, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
}

async function getPage(ctx, path, now = WED) {
  const res = await handleDecisions(new Request(`https://grillyour.ai${path}`, { headers: { cookie: cookie(ctx.sub) } }), { ...ctx, now });
  return { res, html: await res.text() };
}

async function postForm(ctx, body, now = WED) {
  return handleDecisions(
    new Request("https://grillyour.ai/decisions", {
      method: "POST",
      headers: { cookie: cookie(ctx.sub), "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
    { ...ctx, now },
  );
}

async function chat(ctx, fake, name, args, now = WED) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: ctx.sub,
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const res = await handleMcp(
    new Request(RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    { ...ctx, ...deps },
  );
  const json = await res.json();
  return { text: json.result?.content?.[0]?.text || "", isError: json.result?.isError === true };
}

async function grillOnly(ctx, fake, title, now = WED) {
  const grilled = await chat(ctx, fake, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false }, now);
  assert.equal(grilled.isError, false, grilled.text);
}

function due(id, title, extra = {}) {
  return {
    id,
    title,
    date: extra.date || "2026-12-01",
    review: extra.review || "2026-12-15",
    createdAt: extra.createdAt || "2026-12-01T12:00:00.000Z",
    stakes: extra.stakes || "normal",
    verdict: extra.verdict || "solid",
    pinned: extra.pinned === true,
    skipUntil: extra.skipUntil || "",
    block: `version: 1\ndate: ${extra.date || "2026-12-01"}\ntitle: ${title}\nverdict: ${extra.verdict || "solid"}\nfalsifier: Check one result.\nreview: ${extra.review || "2026-12-15"}`,
    challenges: extra.challenges || ["1. The plan skips the cheap test. — Check one result."],
    sourceApp: extra.sourceApp || "claude",
  };
}

function waiting(id, title, extra = {}) {
  return {
    id,
    title,
    brief: briefTitle(title),
    date: extra.date || "2026-12-28",
    createdAt: extra.createdAt || "2026-12-28T12:00:00.000Z",
    stakes: extra.stakes || "",
    verdict: extra.verdict || "shaky",
    falsifier: extra.falsifier || "Ask one user.",
    challenges: extra.challenges || ["1. No owner is named. — Ask one user."],
    sourceApp: extra.sourceApp || "chatgpt",
    pinned: extra.pinned === true,
    skipUntil: extra.skipUntil || "",
  };
}

describe("This week ranking", () => {
  it("puts due look-backs first by the existing stakes ranking, then fills with waiting grills", () => {
    const records = [
      due("n1", "Rename a folder", { stakes: "normal", review: "2026-12-10" }),
      due("h1", "Hire a contractor", { stakes: "high", review: "2026-12-20" }),
      due("h2", "Price the plan", { stakes: "high", review: "2026-12-12" }),
    ];
    const drafts = [
      waiting("w-solid", "Ship a small fix", { verdict: "solid", stakes: "high", createdAt: "2026-12-29T12:00:00.000Z" }),
      waiting("w-hold", "Drop the vendor", { verdict: "doesn't hold up", stakes: "high", createdAt: "2026-12-20T12:00:00.000Z" }),
      waiting("w-low", "Tidy notes", { verdict: "shaky", stakes: "low", createdAt: "2026-12-29T18:00:00.000Z" }),
    ];
    const week = rankThisWeek({ records, drafts, now: WED });
    assert.deepEqual(week.cards.map((card) => card.row.id), ["h2", "h1", "n1"]);
    const filled = rankThisWeek({ records: [records[1]], drafts, now: WED });
    assert.equal(filled.cards[0].row.id, "h1");
    assert.deepEqual(filled.cards.slice(1).map((card) => card.row.id), ["w-hold", "w-solid"]);
    assert.deepEqual(rankWaitingGrills(drafts, WED).map((row) => row.id), ["w-hold", "w-solid", "w-low"]);
  });

  it("lets at most two of the three slots be pinned", () => {
    assert.equal(THIS_WEEK_PIN_MAX, 2);
    const records = [
      due("h1", "Hire a contractor", { stakes: "high", pinned: true }),
      due("h2", "Price the plan", { stakes: "high", pinned: true }),
      due("n1", "Rename a folder", { stakes: "normal" }),
    ];
    const drafts = [waiting("w1", "Move office", { stakes: "high", pinned: true, verdict: "doesn't hold up" })];
    const week = rankThisWeek({ records, drafts, now: WED });
    assert.equal(week.cards.filter((card) => card.row.pinned).length, 2);
    assert.equal(week.cards.length, 3);
    assert.equal(week.cards.some((card) => card.row.id === "w1"), false);
  });
});

describe("Not this week", () => {
  it("stores the next Monday in UTC, hides the card until then, and lets it return that Monday", () => {
    assert.equal(nextWeekStartDay(WED), "2027-01-04");
    assert.equal(nextWeekStartDay(SUN), "2027-01-04");
    assert.equal(nextWeekStartDay(MON), "2027-01-11");
    const row = due("h1", "Hire a contractor", { stakes: "high", skipUntil: "2027-01-04" });
    assert.equal(skippedThisWeek(row, WED), true);
    assert.equal(skippedThisWeek(row, SUN), true);
    assert.equal(skippedThisWeek(row, MON), false);
    const week = rankThisWeek({ records: [row, due("n1", "Rename a folder")], drafts: [], now: WED });
    assert.deepEqual(week.cards.map((card) => card.row.id), ["n1"]);
    const later = rankThisWeek({ records: [row, due("n1", "Rename a folder")], drafts: [], now: MON });
    assert.equal(later.cards.some((card) => card.row.id === "h1"), true);
  });
});

describe("grouping and Dig in", () => {
  it("groups only exact duplicate titles and linked revisions", () => {
    const groups = groupExactAndLinked([
      { id: "a", title: "Hire a contractor", replacesId: null, replacedByIds: ["b"] },
      { id: "b", title: "Hire someone else", replacesId: "a", replacedByIds: [] },
      { id: "c", title: "Hire a contractor", replacesId: null, replacedByIds: [] },
      { id: "d", title: "Hire a contractor later", replacesId: null, replacedByIds: [] },
    ]);
    const ids = groups.map((group) => group.map((item) => item.id).sort().join(",")).sort();
    assert.deepEqual(ids, ["a,b,c", "d"]);
  });

  it("builds the Dig in prompt from stored fields only", () => {
    const prompt = digInPrompt(due("h1", "Hire a contractor", { verdict: "shaky" }));
    assert.equal(
      prompt,
      [
        "Decision: Hire a contractor",
        "Verdict: shaky",
        "Cheap test: Check one result.",
        "First challenge: The plan skips the cheap test. — Check one result.",
        "What has happened since I made this call? Help me check whether it was right.",
        "Finish with one line: Win so far / Miss so far / Mixed, plus a one-line note, and offer to log it to Grill.",
      ].join("\n"),
    );
    const html = renderDecisionsForTest({ records: "keep" }, [due("h1", "Hire a contractor")], { now: WED });
    assert.match(html, /Grill can't link back to the original chat\./);
    assert.match(html, /What has happened since I made this call\? Help me check whether it was right\./);
    assert.match(html, /Finish with one line: Win so far \/ Miss so far \/ Mixed, plus a one-line note, and offer to log it to Grill\./);
    assert.match(html, /from claude/);
  });

  it("shows a stored choice and reason above the verdict, and invents neither", () => {
    const withBecause = due("c1", "Hire a contractor", { verdict: "shaky" });
    withBecause.block += "\ndecided: Going ahead, because the trial finished";
    withBecause.decided = "Going ahead, because the trial finished";
    assert.equal(statedChoiceLine(withBecause), "You: Going ahead, because the trial finished");
    const withChanged = due("c2", "Price the plan", { verdict: "solid" });
    withChanged.block += "\ndecided: Hold the price\nchanged: evidence — two customers left";
    withChanged.decided = "Hold the price";
    assert.equal(statedChoiceLine(withChanged), "You: Hold the price, because evidence — two customers left");
    const plain = due("c3", "Rename a folder");
    plain.block += "\ndecided: Rename it";
    plain.decided = "Rename it";
    assert.equal(statedChoiceLine(plain), "You: Rename it");
    const html = renderDecisionsForTest({ records: "keep" }, [withBecause], { now: WED });
    const card = html.slice(html.indexOf('id="grill-c1"'), html.indexOf("</li>", html.indexOf('id="grill-c1"')));
    assert.match(card, /Why<\/span> the trial finished/);
    assert.ok(card.indexOf("the trial finished") < card.indexOf("verdict-badge"));
    const waitingHtml = renderDecisionsForTest({ records: "keep" }, [], { now: WED, waitingDrafts: [waiting("w1", "Move office")] });
    assert.equal(waitingHtml.includes("You:"), false);
  });

  it("shows one title, labelled lines, and a short action row on a look-back card", () => {
    const row = due("card1", "Should we hire a contractor or keep the work in house?", { verdict: "shaky" });
    row.options = ["Hire a contractor", "Keep the work in house"];
    row.decided = "Hire a contractor";
    row.block += "\ndecided: Hire a contractor\nprediction: The kitchen is usable by 1 December";
    const html = renderDecisionsForTest({ records: "keep" }, [row], { now: WED });
    const card = html.slice(html.indexOf('id="grill-card1"'), html.indexOf("</li>", html.indexOf('id="grill-card1"')));
    assert.equal((card.match(/Should we hire a contractor or keep the work in house\?/g) || []).length >= 1, true);
    assert.equal((card.match(/class="record-title"/g) || []).length, 1);
    assert.match(card, /Decision<\/span>/);
    assert.match(card, /Options<\/span>/);
    assert.match(card, /chip chosen[^>]*>Hire a contractor/);
    assert.match(card, /Why<\/span> Not given/);
    assert.match(card, /Success looks like<\/span>/);
    assert.match(card, /<summary>Full grill<\/summary>/);
    assert.match(card, /How did it go\?/);
    assert.match(card, />Win</);
    assert.match(card, />Too early</);
    assert.match(card, /<summary>More<\/summary>/);
    assert.equal(card.includes("Held up"), false);
    assert.equal(card.includes("Not yet, ask me later"), false);
    assert.equal(card.includes("Log a result"), false);
    assert.equal(card.includes('name="note"'), false);
    assert.equal(card.includes("What to check now"), false);
  });

  it("labels a stored falsifier fallback as Check on the look-back card", () => {
    const row = due("price1", "Raise price", { verdict: "shaky", review: "2026-12-15" });
    row.block = [
      "version: 1",
      "date: 2026-12-01",
      "title: Raise price",
      "prediction: ",
      "verdict: shaky",
      "falsifier: Read the pilot's real conversion numbers.",
      "confidence: ",
      "review: 2026-12-15",
    ].join("\n");
    const html = renderDecisionsForTest({ records: "keep" }, [row], { now: WED });
    const card = html.slice(html.indexOf('id="grill-price1"'), html.indexOf("</li>", html.indexOf('id="grill-price1"')));
    assert.match(card, /Check<\/span> Read the pilot(?:'|&#39;)s real conversion numbers\./);
    assert.equal(card.includes("Success looks like"), false);
  });
});

describe("This week on the page and in chat", () => {
  it("pins, refuses a third pin, skips until next week, and stays on the signed-in account", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire a contractor");
      await grillOnly(ctx, fake, "Price the plan");
      await grillOnly(ctx, fake, "Move office");
      const listed = await getPage(ctx, "/decisions");
      const ids = [...new Set([...listed.html.matchAll(/id="draft-([^"]+)"/g)].map((match) => match[1]))];
      assert.equal(ids.length, 3);
      assert.equal((await postForm(ctx, `action=pin&id=${encodeURIComponent(ids[0])}&kind=waiting&value=on`)).status, 303);
      assert.equal((await postForm(ctx, `action=pin&id=${encodeURIComponent(ids[1])}&kind=waiting&value=on`)).status, 303);
      const third = await postForm(ctx, `action=pin&id=${encodeURIComponent(ids[2])}&kind=waiting&value=on`);
      assert.equal(third.status, 303);
      assert.match(third.headers.get("location") || "", /notice=pin-cap/);
      const capped = await getPage(ctx, "/decisions?notice=pin-cap");
      assert.match(capped.html, /Two cards are already pinned this week\./);
      const skip = await postForm(ctx, `action=skip-week&id=${encodeURIComponent(ids[0])}&kind=waiting`);
      assert.equal(skip.status, 303);
      const afterSkip = await getPage(ctx, "/decisions");
      const weekStart = afterSkip.html.indexOf('id="this-week"');
      const weekEnd = afterSkip.html.indexOf('id="waiting"', weekStart);
      const week = afterSkip.html.slice(weekStart, weekEnd === -1 ? undefined : weekEnd);
      assert.equal(week.includes(`draft-${ids[0]}`), false);
      const later = await getPage(ctx, "/decisions", MON);
      assert.equal(later.html.includes(`draft-${ids[0]}`), true);

      resetHostedCaches();
      const other = world("other@example.com", "user_other");
      other.env.GRILL_HOSTED_ALLOWLIST = "other@example.com";
      const stolen = await postForm(other, `action=pin&id=${encodeURIComponent(ids[1])}&kind=waiting&value=on`);
      assert.equal(stolen.status, 303);
      const owner = await getPage(ctx, "/decisions");
      assert.match(owner.html, /Pinned/);
    } finally {
      await fake.close();
    }
  });

  it("lists waiting grills, marks one or more as no look-back needed, refuses an ambiguous title, and never deletes", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await grillOnly(ctx, fake, "Hire a contractor for the kitchen remodel before spring");
      await grillOnly(ctx, fake, "Hire a contractor for the kitchen remodel before autumn");
      await grillOnly(ctx, fake, "Move the support desk to the annex");
      const listed = await chat(ctx, fake, "grill_look_back", { view: "waiting" });
      assert.equal(listed.isError, false, listed.text);
      assert.match(listed.text, /Waiting grills:/);
      assert.match(listed.text, /chatgpt|claude|unknown/i);
      const page = await getPage(ctx, "/decisions");
      const ids = [...new Set([...page.html.matchAll(/id="draft-([^"]+)"/g)].map((match) => match[1]))];
      assert.equal(ids.length, 3);
      for (const id of ids) assert.match(listed.text, new RegExp(id));

      const shared = briefTitle("Hire a contractor for the kitchen remodel before spring");
      const ambiguous = await chat(ctx, fake, "grill_decided", { pick: "no look-back needed", record_ref: shared });
      assert.equal(ambiguous.isError, true);
      assert.match(ambiguous.text, /Nothing was changed/);
      assert.match(ambiguous.text, /Which record did you mean/);
      assert.equal(new Set([...(await getPage(ctx, "/decisions")).html.matchAll(/id="draft-([^"]+)"/g)].map((match) => match[1])).size, 3);

      const one = await chat(ctx, fake, "grill_decided", { pick: "no look-back needed", record_ref: ids[2] });
      assert.equal(one.isError, false, one.text);
      assert.match(one.text, /kept/);
      const afterOne = await getPage(ctx, "/decisions");
      assert.equal(afterOne.html.includes(`draft-${ids[2]}`), false);
      assert.match(afterOne.html, /No look-back needed/);

      const many = await chat(ctx, fake, "grill_decided", { pick: "no look-back needed", record_refs: [ids[0], ids[1]] });
      assert.equal(many.isError, false, many.text);
      const exported = JSON.parse((await getPage(ctx, "/decisions?export=json")).html);
      assert.equal(exported.length, 3);
      assert.equal(exported.every((row) => row.no_lookback === true), true);

      resetHostedCaches();
      const other = world("other@example.com", "user_other");
      other.env.GRILL_HOSTED_ALLOWLIST = "other@example.com";
      await grillOnly(other, fake, "Other account plan");
      const otherList = await chat(other, fake, "grill_look_back", { view: "waiting" });
      assert.match(otherList.text, /Other account plan/);
      assert.equal(otherList.text.includes(ids[0]), false);
      const cross = await chat(other, fake, "grill_decided", { pick: "no look-back needed", record_ref: ids[0] });
      assert.equal(cross.isError, true);
      const still = JSON.parse((await getPage(ctx, "/decisions?export=json")).html);
      assert.equal(still.length, 3);
    } finally {
      await fake.close();
    }
  });
});
