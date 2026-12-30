// /try: a signed-out, rate-limited first grill. Off unless GRILL_TRY=on and the try key is set.
// node --test scripts/tryPage.test.mjs
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { handleTry, tryFromEvent, tryMetricKey } from "../api/_try.mjs";
import { createMemoryRedis, isoDay, isoMonth, serviceSpendKey, toMicros } from "./hostedCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const NOW = Date.parse("2026-02-01T15:00:00Z");
const NEXT_DAY = Date.parse("2026-02-02T00:00:01Z");
const PEPPER = "try-page-pepper-16";
const TRY_KEY = "sk-or-v1-try-page-key-never-shown-0001";
const MGMT_KEY = "sk-or-v1-management-do-not-leak-9999";
const DECISION = "Keep the maple stand on Pine Street this winter.";
const VERDICT = "Shaky. The winter plan is not checked.";
const ADDRESS = "203.0.113.10";
const DAY_CAP = toMicros(0.5);
const MONTH_CAP = toMicros(5);
const RESERVE = toMicros(0.15);
const SERVICE_BUFFER = toMicros(5);

function hashAddress(address, pepper = PEPPER) {
  return createHmac("sha256", pepper).update(address).digest("hex");
}

function world(extra = {}) {
  const memory = extra.memory || createMemoryRedis();
  const writes = [];
  const env = {
    GRILL_TRY: "on",
    GRILL_TRY_OPENROUTER_KEY: TRY_KEY,
    GRILL_ACCOUNT_KEY_PEPPER: PEPPER,
    OPENROUTER_MANAGEMENT_KEY: MGMT_KEY,
    UPSTASH_REDIS_REST_URL: "https://redis.example.test",
    UPSTASH_REDIS_REST_TOKEN: "redis-token",
    GRILL_MONTHLY_CAP_USD: "20",
    ...extra.env,
  };
  const redis =
    extra.redis ||
    (async (args) => {
      writes.push(args.map(String));
      return memory.command(args);
    });
  return { env, redis, memory, writes, now: extra.now ?? NOW };
}

function fakeJudge(extra = {}) {
  const calls = [];
  const judge = async (args) => {
    calls.push(args);
    if (typeof extra.impl === "function") return extra.impl(args, calls);
    return {
      code: 0,
      parsed: {
        verdict: extra.verdict || "weak",
        verdictReason: extra.reason || VERDICT,
        costUsd: extra.costUsd === undefined ? 0.02 : extra.costUsd,
        challenges: extra.challenges || [],
      },
      report: extra.report || VERDICT,
      stderr: extra.stderr || "",
      ms: 12,
    };
  };
  return { judge, calls };
}

function headers(extra = {}) {
  return {
    origin: "https://grillyour.ai",
    "sec-fetch-site": "same-origin",
    "x-forwarded-for": ADDRESS,
    "content-type": "application/x-www-form-urlencoded",
    ...extra,
  };
}

async function open(ctx, path, { method = "GET", body, hdrs, judge } = {}) {
  const fake = judge || fakeJudge();
  const res = await handleTry(new Request(`https://grillyour.ai${path}`, { method, headers: headers(hdrs), body }), {
    env: ctx.env,
    redis: ctx.redis,
    now: ctx.now,
    judge: fake.judge,
    fetch: async () => {
      throw new Error("try page must not fetch");
    },
  });
  return { res, html: await res.text(), fake };
}

function form(fields) {
  return new URLSearchParams(fields).toString();
}

function redisDump(writes) {
  return writes.map((args) => args.join(" ")).join("\n");
}

describe("the /try page", { concurrency: false }, () => {
  it("returns 404 when GRILL_TRY is not on or the try key is missing", async () => {
    const judge = fakeJudge();
    for (const env of [
      { GRILL_TRY: undefined, GRILL_TRY_OPENROUTER_KEY: TRY_KEY },
      { GRILL_TRY: "off", GRILL_TRY_OPENROUTER_KEY: TRY_KEY },
      { GRILL_TRY: "on", GRILL_TRY_OPENROUTER_KEY: "" },
      { GRILL_TRY: "on", GRILL_TRY_OPENROUTER_KEY: undefined },
      { GRILL_TRY: "on", GRILL_TRY_OPENROUTER_KEY: "", OPENROUTER_API_KEY: "sk-or-v1-user-key-must-not-be-used-0002" },
    ]) {
      const ctx = world({ env });
      const get = await open(ctx, "/try", { judge });
      const post = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
      assert.equal(get.res.status, 404, JSON.stringify(env));
      assert.equal(post.res.status, 404, JSON.stringify(env));
      assert.equal(get.res.headers.get("set-cookie"), null);
      assert.equal(post.res.headers.get("set-cookie"), null);
    }
    assert.equal(judge.calls.length, 0);
  });

  it("GET renders the form, sets no cookie, loads no analytics, and is not cached or indexed", async () => {
    const ctx = world();
    const { res, html, fake } = await open(ctx, "/try");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-robots-tag"), "noindex");
    assert.equal(res.headers.get("set-cookie"), null);
    assert.match(html, /<form method="post" action="\/try"/);
    assert.match(html, /What are you deciding\?/);
    assert.match(html, /<textarea[^>]*name="decision"/);
    assert.match(html, /textarea, #try-form input\[type="text"\], input\[type="text"\] \{ font-size: 1rem; \}/);
    assert.match(html, /<input[^>]*name="website"[^>]*>/);
    assert.match(html, />Grill this</);
    assert.match(html, /no sign-in/i);
    assert.match(html, /not stored/i);
    assert.match(html, /href="\/privacy\/"/);
    assert.equal((html.match(/<script\b/gi) || []).length, 1);
    assert.match(html, /<script>\s*\(function\(\)\{/);
    assert.doesNotMatch(html, /posthog|va\.track|grillTrack|google-analytics/i);
    assert.equal(fake.calls.length, 0);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("view")])), 1);
    assert.deepEqual(
      ctx.writes.filter((args) => args[0] === "INCR").map((args) => args[1]),
      [tryMetricKey("view")],
    );
  });

  it("refuses empty input, over 2,000 characters, a body over 16 KB, and a secret, without calling the judge", async () => {
    const ctx = world();
    const empty = await open(ctx, "/try", { method: "POST", body: form({ decision: "   " }) });
    assert.equal(empty.res.status, 200);
    assert.match(empty.html, /no decision/i);
    assert.equal(empty.fake.calls.length, 0);

    const longText = "Z".repeat(2001);
    const long = await open(ctx, "/try", { method: "POST", body: form({ decision: longText }) });
    assert.equal(long.res.status, 200);
    assert.match(long.html, /2,000/);
    assert.match(long.html, /<textarea id="decision" name="decision"[^>]*>Z{2001}<\/textarea>/);
    assert.equal(long.fake.calls.length, 0);

    const huge = "decision=" + "a".repeat(16 * 1024);
    const big = await open(ctx, "/try", {
      method: "POST",
      body: huge,
      hdrs: { "content-length": String(Buffer.byteLength(huge)) },
    });
    assert.equal(big.res.status, 413);
    assert.equal(big.fake.calls.length, 0);

    const spoofed = await open(ctx, "/try", {
      method: "POST",
      body: huge,
      hdrs: { "content-length": "10" },
    });
    assert.equal(spoofed.res.status, 413);
    assert.equal(spoofed.fake.calls.length, 0);

    const secret = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: "Should I paste sk-abcdefghijklmnopqrstuvwxyz1234 into the ticket?" }),
    });
    assert.equal(secret.res.status, 200);
    assert.match(secret.html, /password, key or token/i);
    assert.equal(secret.fake.calls.length, 0);
    assert.equal(secret.html.includes("sk-abcdefghijklmnopqrstuvwxyz1234"), false);
  });

  it("does not call the judge on a cross-site POST or a filled honeypot", async () => {
    const ctx = world();
    const cross = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: DECISION }),
      hdrs: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    });
    assert.equal(cross.fake.calls.length, 0);
    assert.equal(cross.html.includes(DECISION), false);

    const site = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: DECISION }),
      hdrs: { origin: "https://grillyour.ai", "sec-fetch-site": "cross-site" },
    });
    assert.equal(site.fake.calls.length, 0);

    const nullCross = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: DECISION }),
      hdrs: { origin: "null", "sec-fetch-site": "cross-site" },
    });
    assert.equal(nullCross.fake.calls.length, 0);
    assert.match(nullCross.html, /isn(?:'|&#39;)t supported/i);

    const nullNoSite = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: DECISION }),
      hdrs: { origin: "null", "sec-fetch-site": "" },
    });
    assert.equal(nullNoSite.fake.calls.length, 0);

    const honey = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: DECISION, website: "https://spam.example" }),
    });
    assert.equal(honey.res.status, 200);
    assert.match(honey.html, /<textarea[^>]*name="decision"[^>]*>\s*<\/textarea>/);
    assert.equal(honey.html.includes(DECISION), false);
    assert.equal(honey.fake.calls.length, 0);
  });

  it("allows one try per hashed address per UTC day, and another the next UTC day", async () => {
    const ctx = world();
    const first = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: DECISION }),
      hdrs: { origin: "null", "sec-fetch-site": "same-origin" },
    });
    assert.equal(first.fake.calls.length, 1);
    assert.equal(first.fake.calls[0].apiKey, TRY_KEY);
    assert.equal(first.fake.calls[0].check, false);
    assert.equal(first.html.includes(VERDICT) || first.html.includes("Shaky"), true);

    const secondDecision = "Close the maple stand.";
    const second = await open(ctx, "/try", { method: "POST", body: form({ decision: secondDecision }) });
    assert.equal(second.fake.calls.length, 0);
    assert.match(second.html, /already|today/i);
    assert.match(second.html, /<textarea id="kept-decision" readonly>Close the maple stand\.<\/textarea>/);
    assert.doesNotMatch(second.html, /<form method="post" action="\/try"/);
    assert.match(second.html, /Add Grill to ChatGPT or Claude/);
    assert.match(second.html, /href="\/start\/\?ref=try"/);
    assert.equal((second.html.match(/<details class="try-example"/g) || []).length, 3);

    const next = world({ memory: ctx.memory, now: NEXT_DAY });
    const later = await open(next, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(later.fake.calls.length, 1);
  });

  it("refuses more than 10 POSTs from one address in 10 minutes, counting before validation", async () => {
    const ctx = world();
    const judge = fakeJudge();
    for (let i = 0; i < 10; i += 1) {
      const refused = await open(ctx, "/try", { method: "POST", body: form({ decision: "" }), judge });
      assert.equal(refused.res.status, 200);
    }
    const blocked = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
    assert.equal(judge.calls.length, 0);
    assert.match(blocked.html, /too many|wait/i);
  });

  it("does not count a cross-site POST toward the burst limit or lock out a later same-site POST", async () => {
    const ctx = world();
    const judge = fakeJudge();
    for (let i = 0; i < 12; i += 1) {
      const cross = await open(ctx, "/try", {
        method: "POST",
        body: form({ decision: DECISION }),
        hdrs: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
        judge,
      });
      assert.equal(cross.fake.calls.length, 0);
      assert.match(cross.html, /isn(?:'|&#39;)t supported/i);
    }
    const dump = redisDump(ctx.writes);
    assert.equal(dump.includes("tryburst"), false, dump);
    const burstHash = hashAddress(ADDRESS);
    assert.equal(Number(await ctx.memory.command(["GET", `grill:hosted:tryburst:${burstHash}:${Math.floor(NOW / (10 * 60 * 1000))}`])) || 0, 0);

    const same = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
    assert.equal(judge.calls.length, 1);
    assert.equal(same.html.includes(VERDICT) || same.html.includes("Shaky"), true);
    assert.doesNotMatch(same.html, /too many|wait a few minutes/i);
  });

  it("on timeout, keeps today's try spent and does not promise an immediate retry", async () => {
    const ctx = world();
    const judge = fakeJudge({
      impl: async () => ({
        code: 1,
        parsed: null,
        report: "",
        stderr: "[hosted] deadline: judge stopped after 60000ms, timed out",
        ms: 60000,
      }),
    });
    const timed = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
    assert.equal(judge.calls.length, 1);
    assert.match(timed.html, /today's free try timed out/i);
    assert.match(timed.html, /href="\/start\/\?ref=try"/);
    assert.doesNotMatch(timed.html, /try again/i);
    assert.doesNotMatch(timed.html, /shorter decision/i);
    assert.match(timed.html, /<textarea id="kept-decision" readonly>Keep the maple stand on Pine Street this winter\.<\/textarea>/);
    assert.doesNotMatch(timed.html, /<form method="post" action="\/try"/);

    const again = await open(ctx, "/try", { method: "POST", body: form({ decision: "Close the maple stand." }) });
    assert.equal(again.fake.calls.length, 0);
    assert.match(again.html, /already|today/i);
  });

  it("stops the judge at the daily and monthly anonymous dollar caps and undoes the reservation", async () => {
    const dayCtx = world();
    const dayKey = `grill:hosted:tryspend:day:${isoDay(NOW)}`;
    await dayCtx.memory.command(["SET", dayKey, String(DAY_CAP - RESERVE + 1)]);
    const day = await open(dayCtx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(day.fake.calls.length, 0);
    assert.match(day.html, /Today's free tries are used up/);
    assert.match(day.html, /Add Grill to ChatGPT or Claude/);
    assert.match(day.html, /href="\/start\/\?ref=try"/);
    assert.match(day.html, /<textarea id="kept-decision" readonly>Keep the maple stand on Pine Street this winter\.<\/textarea>/);
    assert.equal((day.html.match(/<details class="try-example"/g) || []).length, 3);
    assert.doesNotMatch(day.html, /Grill is busy right now/);
    assert.equal(Number(await dayCtx.memory.command(["GET", dayKey])), DAY_CAP - RESERVE + 1);

    const monthCtx = world();
    const monthKey = `grill:hosted:tryspend:month:${isoMonth(NOW)}`;
    await monthCtx.memory.command(["SET", monthKey, String(MONTH_CAP - RESERVE + 1)]);
    const month = await open(monthCtx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(month.fake.calls.length, 0);
    assert.match(month.html, /Today's free tries are used up/);
    assert.match(month.html, /Add Grill to ChatGPT or Claude/);
    assert.match(month.html, /href="\/start\/\?ref=try"/);
    assert.match(month.html, /<textarea id="kept-decision" readonly>Keep the maple stand on Pine Street this winter\.<\/textarea>/);
    assert.equal((month.html.match(/<details class="try-example"/g) || []).length, 3);
    assert.equal(Number(await monthCtx.memory.command(["GET", monthKey])), MONTH_CAP - RESERVE + 1);
    assert.equal(Number(await monthCtx.memory.command(["GET", `grill:hosted:tryspend:day:${isoDay(NOW)}`])) || 0, 0);
  });

  it("adds anonymous cost to the service spend counter and stops within $5 of the monthly cap", async () => {
    const ctx = world();
    const serviceKey = serviceSpendKey(isoMonth(NOW));
    const ok = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(ok.fake.calls.length, 1);
    assert.equal(Number(await ctx.memory.command(["GET", serviceKey])), toMicros(0.02));

    const near = world();
    await near.memory.command(["SET", serviceKey, String(toMicros(20) - SERVICE_BUFFER)]);
    const blocked = await open(near, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(blocked.fake.calls.length, 0);
    assert.equal(Number(await near.memory.command(["GET", serviceKey])), toMicros(20) - SERVICE_BUFFER);
  });

  it("undoes a day reservation if the month counter cannot be written", async () => {
    const memory = createMemoryRedis();
    const writes = [];
    const ctx = world({
      memory,
      redis: async (args) => {
        writes.push(args.map(String));
        if (args[0] === "INCRBY" && String(args[1]).startsWith("grill:hosted:tryspend:month:")) {
          throw new Error("month counter failed");
        }
        return memory.command(args);
      },
    });
    ctx.writes = writes;
    const failed = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(failed.fake.calls.length, 0);
    assert.equal(Number(await memory.command(["GET", `grill:hosted:tryspend:day:${isoDay(NOW)}`])) || 0, 0);

    const expireMemory = createMemoryRedis();
    const expireCtx = world({
      memory: expireMemory,
      redis: async (args) => {
        if (args[0] === "EXPIRE" && String(args[1]).startsWith("grill:hosted:tryspend:day:")) {
          throw new Error("expire failed");
        }
        return expireMemory.command(args);
      },
    });
    const expireFailed = await open(expireCtx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(expireFailed.fake.calls.length, 0);
    assert.equal(Number(await expireMemory.command(["GET", `grill:hosted:tryspend:day:${isoDay(NOW)}`])) || 0, 0);
  });

  it("charges the service counter when the judge throws after it was called", async () => {
    const ctx = world();
    const judge = fakeJudge({
      impl: async () => {
        throw new Error("judge failed");
      },
    });
    const failed = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
    assert.equal(judge.calls.length, 1);
    assert.match(failed.html, /could not|can't|cannot/i);
    assert.match(failed.html, /<textarea id="kept-decision" readonly>Keep the maple stand on Pine Street this winter\.<\/textarea>/);
    assert.equal(Number(await ctx.memory.command(["GET", serviceSpendKey(isoMonth(NOW))])), RESERVE);
  });

  it("fails closed without calling the judge when Redis fails or the pepper is missing", async () => {
    const down = world({
      redis: async () => {
        throw new Error("redis down");
      },
    });
    const failed = await open(down, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(failed.fake.calls.length, 0);
    assert.match(failed.html, /could not|can't|cannot/i);

    const noPepper = world({ env: { GRILL_ACCOUNT_KEY_PEPPER: "" } });
    const missing = await open(noPepper, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(missing.fake.calls.length, 0);
  });

  it("shows a placeholder, a timing hint, a loading line, and three cached example verdicts", async () => {
    const ctx = world();
    const { res, html, fake } = await open(ctx, "/try");
    assert.equal(res.status, 200);
    assert.match(html, /<textarea[^>]*placeholder="One or two sentences is enough\."/);
    assert.match(html, /Takes about 15 to 20 seconds\./);
    assert.match(html, /id="try-submit"/);
    assert.match(html, /id="try-wait"[^>]*hidden/);
    assert.match(html, /Grilling with an independent judge \(about 15 to 20 seconds\)\.\.\./);
    assert.match(html, /Nothing to hand\? See an example verdict:/);
    for (const title of [
      "Outsource support to save 30%",
      "Hire a head of sales now",
      "Rewrite the app before launch",
    ]) {
      assert.match(html, new RegExp(`<summary>${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</summary>`));
    }
    assert.equal((html.match(/<details class="try-example"/g) || []).length, 3);
    assert.equal((html.match(/Example only\. Not a live grill\. Nothing was sent to a judge\./g) || []).length, 3);
    assert.equal((html.match(/Cheap test:/g) || []).length, 3);
    assert.equal((html.match(/Add Grill to ChatGPT or Claude/g) || []).length, 3);
    assert.equal((html.match(/href="\/start\/\?ref=try"/g) || []).length, 3);
    assert.match(html, /Shaky\./);
    assert.match(html, /Doesn(?:'|&#39;)t hold up\./);
    assert.doesNotMatch(html, /Independence not verified/);
    assert.equal(html.includes("?example="), false);
    assert.equal(fake.calls.length, 0);
    const dump = redisDump(ctx.writes);
    assert.equal(dump.includes("tryspend"), false, dump);
    assert.equal(dump.includes("tryday"), false, dump);
    assert.equal(dump.includes("tryburst"), false, dump);
    assert.deepEqual(
      ctx.writes.filter((args) => args[0] === "INCR").map((args) => args[1]),
      [tryMetricKey("view")],
    );

    const unknown = await open(ctx, "/try?example=not-a-real-example");
    assert.equal(unknown.res.status, 200);
    assert.match(unknown.html, /What are you deciding\?/);
    assert.equal(unknown.html.includes("not-a-real-example"), false);
    assert.equal(unknown.fake.calls.length, 0);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("view")])), 2);
    assert.equal(redisDump(ctx.writes).includes("tryspend"), false);
  });

  it("renders hidden Start-from buttons that fill a half-written decision", async () => {
    const ctx = world();
    const { res, html, fake } = await open(ctx, "/try");
    assert.equal(res.status, 200);
    assert.match(html, /Start from/);
    const starters = html.match(/<p[^>]*id="try-starters"[^>]*>[\s\S]*?<\/p>/)?.[0] ?? "";
    assert.ok(starters, "Start-from buttons sit in #try-starters");
    assert.match(starters, /\bhidden\b/);
    assert.match(html, /#try-starters\[hidden\] \{ display: none; \}/);
    const labelAt = html.indexOf("What are you deciding?");
    const startersAt = html.indexOf('id="try-starters"');
    const boxAt = html.indexOf('<textarea id="decision"');
    assert.ok(labelAt >= 0 && startersAt > labelAt && boxAt > startersAt, "Start-from buttons sit under the textarea label");
    const fills = [
      "I(?:'|&#39;)m about to hire a head of sales now because \\.\\.\\.",
      "I(?:'|&#39;)m about to rewrite the app before launch because \\.\\.\\.",
      "I(?:'|&#39;)m about to switch our support to an outside firm because \\.\\.\\.",
    ];
    for (const fill of fills) {
      assert.match(starters, new RegExp(`data-starter="${fill}"`));
    }
    assert.match(res.headers.get("content-security-policy") || "", /connect-src 'self'/);
    assert.equal((starters.match(/<button\b[^>]*type="button"/g) || []).length, 3);
    assert.equal((starters.match(/data-starter="/g) || []).length, 3);
    assert.doesNotMatch(html, /Grill Pro|\bPro\b|\$\d/);
    assert.match(html, /The decision is sent to the judge and not stored/);
    assert.equal(fake.calls.length, 0);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("view")])), 1);
    assert.equal(await ctx.memory.command(["GET", tryMetricKey("starter")]), null);
  });

  it("fills the textarea from a Start-from button, puts the cursor at the end, and beacons starter", async () => {
    const ctx = world();
    const { html } = await open(ctx, "/try");
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    assert.ok(script.includes("try-starters"));
    assert.ok(script.includes("/try?event=starter"));
    assert.equal(script.includes("openrouter"), false);

    const fill = "I'm about to hire a head of sales now because ...";
    const listeners = { submit: [], pageshow: [], click: [] };
    const button = {
      tagName: "BUTTON",
      getAttribute(name) {
        return name === "data-starter" ? fill : null;
      },
    };
    const els = {
      "try-form": {
        addEventListener(type, fn) {
          if (type === "submit") listeners.submit.push(fn);
        },
      },
      decision: {
        value: "",
        focused: false,
        selectionStart: 0,
        selectionEnd: 0,
        focus() {
          this.focused = true;
        },
        setSelectionRange(start, end) {
          this.selectionStart = start;
          this.selectionEnd = end;
        },
      },
      "try-submit": { disabled: false },
      "try-wait": { hidden: true },
      "try-starters": {
        hidden: true,
        addEventListener(type, fn) {
          if (type === "click") listeners.click.push(fn);
        },
      },
    };
    const fetches = [];
    const document = { getElementById: (id) => els[id] || null };
    const window = {
      addEventListener(type, fn) {
        if (type === "pageshow") listeners.pageshow.push(fn);
      },
    };
    vm.runInNewContext(script, {
      document,
      window,
      fetch(url, opts) {
        fetches.push({ url: String(url), opts: opts || {} });
        return Promise.resolve({ ok: true });
      },
    });
    assert.equal(els["try-starters"].hidden, false);
    listeners.click.forEach((fn) => fn({ target: button }));
    assert.equal(els.decision.value, fill);
    assert.equal(els.decision.focused, true);
    assert.equal(els.decision.selectionStart, fill.length);
    assert.equal(els.decision.selectionEnd, fill.length);
    assert.equal(fetches.length, 1);
    assert.equal(fetches[0].url, "/try?event=starter");
    assert.equal(String(fetches[0].opts.method || "GET").toUpperCase(), "GET");
  });

  it("counts a starter beacon as 204 and increments only that key", async () => {
    assert.equal(tryMetricKey("starter"), "grill:metric:try:starter");

    const off = world({ env: { GRILL_TRY: "off" } });
    const offGet = await open(off, "/try?event=starter");
    assert.equal(offGet.res.status, 404);
    assert.equal(await off.memory.command(["GET", tryMetricKey("starter")]), null);

    const ctx = world();
    const beacon = await open(ctx, "/try?event=starter");
    assert.equal(beacon.res.status, 204);
    assert.equal(beacon.html, "");
    assert.equal(beacon.res.headers.get("cache-control"), "no-store");
    assert.equal(beacon.res.headers.get("set-cookie"), null);
    assert.equal(beacon.fake.calls.length, 0);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("starter")])), 1);
    assert.equal(await ctx.memory.command(["GET", tryMetricKey("view")]), null);
    assert.equal(await ctx.memory.command(["GET", tryMetricKey("submit")]), null);
    assert.deepEqual(
      ctx.writes.filter((args) => args[0] === "INCR").map((args) => args[1]),
      [tryMetricKey("starter")],
    );

    const posted = await open(ctx, "/try?event=starter", { method: "POST", body: "" });
    assert.equal(posted.res.status, 204);
    assert.equal(posted.fake.calls.length, 0);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("starter")])), 2);
    assert.equal(await ctx.memory.command(["GET", tryMetricKey("view")]), null);
    assert.equal(await ctx.memory.command(["GET", tryMetricKey("submit")]), null);

    const unknown = "QUERY-EVENT-MUST-NOT-BECOME-A-KEY";
    const nope = await open(ctx, `/try?event=${encodeURIComponent(unknown)}`);
    assert.equal(nope.res.status, 204);
    assert.equal(nope.fake.calls.length, 0);
    const other = await open(ctx, "/try?event=view");
    assert.equal(other.res.status, 204);
    const empty = await open(ctx, "/try?event=");
    assert.equal(empty.res.status, 204);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("starter")])), 2);
    assert.equal(await ctx.memory.command(["GET", tryMetricKey("view")]), null);
    const dump = redisDump(ctx.writes);
    assert.equal(dump.includes(unknown), false, dump);
    assert.equal(dump.includes("grill:metric:try:QUERY"), false, dump);
    assert.equal(dump.includes("grill:metric:try:view"), false, dump);
    for (const args of ctx.writes) {
      if (String(args[1] || "").startsWith("grill:metric:try:")) {
        assert.equal(args[0], "INCR");
        assert.equal(args[1], tryMetricKey("starter"));
        assert.equal(args.length, 2);
      }
    }

    const down = world({
      redis: async () => {
        throw new Error("redis down");
      },
    });
    const still = await open(down, "/try?event=starter");
    assert.equal(still.res.status, 204);
    assert.equal(still.fake.calls.length, 0);
  });

  it("disables the submit button and shows the wait line only for a non-empty decision", async () => {
    const ctx = world();
    const { html } = await open(ctx, "/try");
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    assert.ok(script.includes("try-submit"));
    assert.match(script, /fetch\("\/try\?event=starter"/);
    assert.equal(script.includes("openrouter"), false);

    function run(decision) {
      const listeners = { submit: [], pageshow: [] };
      const els = {
        "try-form": {
          addEventListener(type, fn) {
            if (type === "submit") listeners.submit.push(fn);
          },
        },
        decision: { value: decision },
        "try-submit": { disabled: false },
        "try-wait": { hidden: true },
      };
      const document = { getElementById: (id) => els[id] || null };
      const window = {
        addEventListener(type, fn) {
          if (type === "pageshow") listeners.pageshow.push(fn);
        },
      };
      vm.runInNewContext(script, { document, window });
      return { els, listeners };
    }

    const empty = run("   ");
    empty.listeners.submit.forEach((fn) => fn());
    assert.equal(empty.els["try-submit"].disabled, false);
    assert.equal(empty.els["try-wait"].hidden, true);

    const filled = run(DECISION);
    filled.listeners.submit.forEach((fn) => fn());
    assert.equal(filled.els["try-submit"].disabled, true);
    assert.equal(filled.els["try-wait"].hidden, false);
    filled.listeners.pageshow.forEach((fn) => fn());
    assert.equal(filled.els["try-submit"].disabled, false);
    assert.equal(filled.els["try-wait"].hidden, true);
  });

  it("ignores a decision in the query string", async () => {
    const ctx = world();
    const marker = "QUERY-STRING-DECISION-MUST-NOT-BE-USED";
    const get = await open(ctx, `/try?decision=${encodeURIComponent(marker)}&q=${encodeURIComponent(marker)}`);
    assert.equal(get.html.includes(marker), false);
    assert.equal(get.fake.calls.length, 0);

    const post = await open(ctx, `/try?decision=${encodeURIComponent(marker)}`, {
      method: "POST",
      body: form({ decision: DECISION }),
    });
    assert.equal(post.fake.calls.length, 1);
    assert.equal(post.fake.calls[0].subject.includes(marker), false);
    assert.equal(post.fake.calls[0].subject.includes(DECISION), true);
    assert.equal(post.html.includes(marker), false);
  });

  it("HTML-escapes the verdict", async () => {
    const ctx = world();
    const judge = fakeJudge({ reason: `<script>alert("xss")</script> Stay.`, verdict: "weak" });
    const { html, fake } = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
    assert.equal(fake.calls.length, 1);
    assert.equal(html.includes(`<script>alert("xss")</script>`), false);
    assert.match(html, /&lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt;/);
    assert.match(html, /Verdict: weak/);
    assert.match(html, /You didn(?:'|&#39;)t say which AI helped with this, so Grill can(?:'|&#39;)t promise the judge comes from a different company\./);
    assert.doesNotMatch(html, /Independence not verified/);
    assert.match(html, /Next time, say (?:'|&#39;)grill this(?:'|&#39;) in ChatGPT or Claude instead of pasting here\./);
    assert.match(html, /Add Grill to ChatGPT or Claude/);
    assert.match(html, /href="\/start\/\?ref=try"/);
    assert.doesNotMatch(html, /<form method="post" action="\/try"/);
    assert.equal(html.includes(DECISION), false);
  });

  it("shows the judge reason and cheap test on the verdict page without another judge call", async () => {
    const ctx = world();
    const cheap = `<img src=x onerror=alert(1)> Ask one customer.`;
    const judge = fakeJudge({
      verdict: "holds-with-conditions",
      reason: "The winter plan is not checked.",
      challenges: [{ challenge: "No demand check.", falsifier: cheap }],
    });
    const { html, fake } = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }), judge });
    assert.equal(fake.calls.length, 1);
    assert.match(html, /Verdict: solid if/);
    assert.match(html, /The winter plan is not checked\./);
    assert.match(html, /Cheap test: &lt;img src=x onerror=alert\(1\)&gt; Ask one customer\./);
    assert.equal(html.includes(cheap), false);
    assert.doesNotMatch(html, /<form method="post" action="\/try"/);
  });

  it("tells a fourth concurrent visitor to wait, and keeps the typed decision", async () => {
    const ctx = world();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const judge = fakeJudge({
      impl: async () => {
        await gate;
        return {
          code: 0,
          parsed: { verdict: "weak", verdictReason: VERDICT, costUsd: 0.02, challenges: [] },
          report: VERDICT,
          stderr: "",
          ms: 12,
        };
      },
    });
    const pending = [0, 1, 2].map((i) =>
      open(ctx, "/try", {
        method: "POST",
        body: form({ decision: DECISION }),
        hdrs: { "x-forwarded-for": `203.0.113.${20 + i}` },
        judge,
      }),
    );
    const started = Date.now();
    while (judge.calls.length < 3 && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(judge.calls.length, 3);
    const fourthDecision = "Keep the Tuesday market stall.";
    const fourth = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: fourthDecision }),
      hdrs: { "x-forwarded-for": "203.0.113.30" },
      judge,
    });
    assert.equal(fourth.fake.calls.length, 3);
    assert.match(fourth.html, /Grill is busy right now\. Wait 20 seconds and try again\./);
    assert.doesNotMatch(fourth.html, /Today's free tries are used up/);
    assert.match(fourth.html, /<textarea id="decision" name="decision"[^>]*>Keep the Tuesday market stall\.<\/textarea>/);
    assert.match(fourth.html, /<form method="post" action="\/try"/);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("cap_hit")])) || 0, 0);
    release();
    const finished = await Promise.all(pending);
    for (const row of finished) {
      assert.equal(row.fake.calls.length, 3);
      assert.match(row.html, /Verdict: weak/);
    }
    const retry = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: fourthDecision }),
      hdrs: { "x-forwarded-for": "203.0.113.30" },
    });
    assert.equal(retry.fake.calls.length, 1);
    assert.match(retry.html, /Verdict: weak/);
  });

  it("counts anonymous /try funnel events and ignores unknown ?from= labels", async () => {
    assert.equal(tryFromEvent("home"), "from_home");
    assert.equal(tryFromEvent("START"), "from_start");
    assert.equal(tryFromEvent(" home "), "from_home");
    assert.equal(tryFromEvent("other"), "");
    assert.equal(tryFromEvent("home:extra"), "");
    assert.equal(tryMetricKey("view"), "grill:metric:try:view");
    assert.equal(tryMetricKey("from_home"), "grill:metric:try:from_home");
    assert.equal(tryMetricKey("starter"), "grill:metric:try:starter");
    assert.equal(tryMetricKey("nope"), "");

    const off = world({ env: { GRILL_TRY: "off" } });
    await open(off, "/try?from=home");
    assert.equal(await off.memory.command(["GET", tryMetricKey("view")]), null);

    const ctx = world();
    const view = await open(ctx, "/try");
    assert.equal(view.res.status, 200);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("view")])), 1);

    const head = await open(ctx, "/try", { method: "HEAD" });
    assert.equal(head.res.status, 200);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("view")])), 1, "HEAD is not a view");

    await open(ctx, "/try?from=home");
    await open(ctx, "/try?from=start");
    await open(ctx, "/try?from=HOME");
    const unknown = "QUERY-FROM-MUST-NOT-BECOME-A-KEY";
    await open(ctx, `/try?from=${encodeURIComponent(unknown)}`);
    await open(ctx, "/try?from=other");
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("view")])), 6);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("from_home")])), 2);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("from_start")])), 1);
    const afterViews = redisDump(ctx.writes);
    assert.equal(afterViews.includes(unknown), false, afterViews);
    assert.equal(afterViews.includes("grill:metric:try:other"), false, afterViews);
    assert.equal(afterViews.includes("grill:metric:try:QUERY"), false, afterViews);

    const markerDecision = "UNIQUE-TRY-FUNNEL-DECISION-4c2e";
    const markerVerdict = "UNIQUE-TRY-FUNNEL-VERDICT-8a1d";
    const judge = fakeJudge({ reason: markerVerdict });
    const submitted = await open(ctx, "/try", { method: "POST", body: form({ decision: markerDecision }), judge });
    assert.equal(submitted.fake.calls.length, 1);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("submit")])), 1);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("verdict")])), 1);

    const empty = await open(ctx, "/try", { method: "POST", body: form({ decision: "   " }) });
    assert.match(empty.html, /no decision/i);
    const honey = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: markerDecision, website: "https://spam.example" }),
    });
    assert.equal(honey.fake.calls.length, 0);
    const cross = await open(ctx, "/try", {
      method: "POST",
      body: form({ decision: markerDecision }),
      hdrs: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    });
    assert.equal(cross.fake.calls.length, 0);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("submit")])), 1, "empty, honeypot and cross-site POSTs are not submits");

    const again = await open(ctx, "/try", { method: "POST", body: form({ decision: "Close the maple stand." }) });
    assert.match(again.html, /already|today/i);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("submit")])), 2);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("already_used")])), 1);
    assert.equal(Number(await ctx.memory.command(["GET", tryMetricKey("verdict")])), 1);

    const timeoutCtx = world();
    const timeoutJudge = fakeJudge({
      impl: async () => ({
        code: 1,
        parsed: null,
        report: "",
        stderr: "[hosted] deadline: judge stopped after 60000ms, timed out",
        ms: 60000,
      }),
    });
    await open(timeoutCtx, "/try", { method: "POST", body: form({ decision: DECISION }), judge: timeoutJudge });
    assert.equal(Number(await timeoutCtx.memory.command(["GET", tryMetricKey("submit")])), 1);
    assert.equal(Number(await timeoutCtx.memory.command(["GET", tryMetricKey("timeout")])), 1);
    assert.equal(await timeoutCtx.memory.command(["GET", tryMetricKey("verdict")]), null);

    const errorCtx = world();
    const errorJudge = fakeJudge({
      impl: async () => {
        throw new Error("judge failed");
      },
    });
    await open(errorCtx, "/try", { method: "POST", body: form({ decision: DECISION }), judge: errorJudge });
    assert.equal(Number(await errorCtx.memory.command(["GET", tryMetricKey("submit")])), 1);
    assert.equal(Number(await errorCtx.memory.command(["GET", tryMetricKey("error")])), 1);

    const dayCtx = world();
    await dayCtx.memory.command(["SET", `grill:hosted:tryspend:day:${isoDay(NOW)}`, String(DAY_CAP - RESERVE + 1)]);
    await open(dayCtx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(Number(await dayCtx.memory.command(["GET", tryMetricKey("submit")])), 1);
    assert.equal(Number(await dayCtx.memory.command(["GET", tryMetricKey("cap_hit")])), 1);

    const burstCtx = world();
    const burstJudge = fakeJudge();
    for (let i = 0; i < 10; i += 1) {
      await open(burstCtx, "/try", { method: "POST", body: form({ decision: "" }), judge: burstJudge });
    }
    await open(burstCtx, "/try", { method: "POST", body: form({ decision: DECISION }), judge: burstJudge });
    assert.equal(burstJudge.calls.length, 0);
    assert.equal(Number(await burstCtx.memory.command(["GET", tryMetricKey("cap_hit")])), 1);
    assert.equal(await burstCtx.memory.command(["GET", tryMetricKey("submit")]), null);

    const dump = redisDump(ctx.writes);
    assert.equal(dump.includes(markerDecision), false, dump);
    assert.equal(dump.includes(markerVerdict), false, dump);
    assert.equal(dump.includes(ADDRESS), false, dump);
    for (const args of ctx.writes) {
      if (String(args[1] || "").startsWith("grill:metric:try:")) {
        assert.equal(args[0], "INCR");
        assert.equal(args.length, 2);
      }
    }
  });

  it("still serves GET and POST /try when the metric INCR fails", async () => {
    const memory = createMemoryRedis();
    const ctx = world({
      memory,
      redis: async (args) => {
        if (args[0] === "INCR" && String(args[1]).startsWith("grill:metric:try:")) {
          throw new Error("metric incr failed");
        }
        return memory.command(args);
      },
    });
    const get = await open(ctx, "/try?from=home");
    assert.equal(get.res.status, 200);
    assert.match(get.html, /What are you deciding\?/);
    const post = await open(ctx, "/try", { method: "POST", body: form({ decision: DECISION }) });
    assert.equal(post.fake.calls.length, 1);
    assert.equal(post.html.includes(VERDICT) || post.html.includes("Shaky"), true);

    const down = world({
      redis: async () => {
        throw new Error("redis down");
      },
    });
    const still = await open(down, "/try");
    assert.equal(still.res.status, 200);
    assert.match(still.html, /What are you deciding\?/);
  });

  it("never writes the decision or the verdict into Redis", async () => {
    const ctx = world();
    const markerDecision = "UNIQUE-TRY-DECISION-TEXT-9f3a";
    const markerVerdict = "UNIQUE-TRY-VERDICT-TEXT-7c1b";
    const judge = fakeJudge({ reason: markerVerdict });
    const { html } = await open(ctx, "/try", { method: "POST", body: form({ decision: markerDecision }), judge });
    assert.match(html, new RegExp(markerVerdict));
    const dump = redisDump(ctx.writes);
    assert.equal(dump.includes(markerDecision), false, dump);
    assert.equal(dump.includes(markerVerdict), false, dump);
    assert.equal(dump.includes(ADDRESS), false, dump);
    const dayHash = hashAddress(ADDRESS);
    assert.ok(dump.includes(dayHash), dump);
    const expire = (prefix) => ctx.writes.find((args) => args[0] === "EXPIRE" && String(args[1]).startsWith(prefix));
    assert.equal(expire("grill:hosted:tryburst:")?.[2], String(20 * 60));
    assert.equal(expire("grill:hosted:tryspend:day:")?.[2], String(2 * 24 * 60 * 60));
    assert.equal(expire("grill:hosted:tryspend:month:")?.[2], String(40 * 24 * 60 * 60));
    const dayClaim = ctx.writes.find((args) => args[0] === "SET" && String(args[1]).startsWith("grill:hosted:tryday:"));
    assert.ok(dayClaim?.includes("EX") && dayClaim.includes(String(2 * 24 * 60 * 60)), String(dayClaim));
    for (const args of ctx.writes) {
      const joined = args.join(" ");
      assert.equal(joined.includes(markerDecision), false);
      assert.equal(joined.includes(markerVerdict), false);
    }
  });

  it("routes /try through the hosted function, and leaves /judge, /demo/, /start/, and / unchanged", async () => {
    const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
    assert.ok(config.rewrites.some((rule) => rule.source === "/try" && rule.destination === "/api/hosted?__route=try"));
    assert.ok(config.rewrites.some((rule) => rule.source === "/try/" && rule.destination === "/api/hosted?__route=try"));
    for (const route of config.routes) {
      if (typeof route.src === "string" && route.src.includes("judge")) assert.match(route.src, /try/);
    }
    assert.ok(config.rewrites.some((rule) => rule.source === "/judge" && rule.destination === "/api/hosted?__route=judge"));
    assert.ok(config.rewrites.some((rule) => rule.source === "/start" && rule.destination === "/api/hosted?__route=start"));
    assert.equal(config.rewrites.some((rule) => rule.source === "/" || rule.source === "/demo" || rule.source === "/demo/"), false);

    const demo = readFileSync(join(ROOT, "site/demo.html"), "utf8");
    const home = readFileSync(join(ROOT, "site/page.html"), "utf8");
    const start = readFileSync(join(ROOT, "site/start.html"), "utf8");
    assert.match(demo, /See a grill before you set one up/);
    assert.match(home, /<h1>/);
    assert.match(start, /Connect Grill|Pick your AI/);

    const hosted = readFileSync(join(ROOT, "api/hosted.js"), "utf8");
    assert.match(hosted, /__route=try|r === "try"/);
    assert.match(hosted, /r === "judge"/);
    assert.match(hosted, /r === "start"/);
    assert.match(hosted, /r === "home"/);

    const saved = { try: process.env.GRILL_TRY, key: process.env.GRILL_TRY_OPENROUTER_KEY, fetch: globalThis.fetch };
    delete process.env.GRILL_TRY;
    delete process.env.GRILL_TRY_OPENROUTER_KEY;
    try {
      const { GET, POST } = await import("../api/hosted.js");
      const offGet = await GET(new Request("https://grillyour.ai/api/hosted?__route=try"));
      const offPost = await POST(
        new Request("https://grillyour.ai/api/hosted?__route=try", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: form({ decision: DECISION }),
        }),
      );
      assert.equal(offGet.status, 404);
      assert.equal(offPost.status, 404);
    } finally {
      if (saved.try === undefined) delete process.env.GRILL_TRY;
      else process.env.GRILL_TRY = saved.try;
      if (saved.key === undefined) delete process.env.GRILL_TRY_OPENROUTER_KEY;
      else process.env.GRILL_TRY_OPENROUTER_KEY = saved.key;
      globalThis.fetch = saved.fetch;
    }
  });
});
