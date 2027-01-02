// ?ref= on /start is recorded as a count. The page itself is the answer. No script.
// A cookie carries the label only while sign-up is invite-only. A crawler is not counted.
// Made-up source labels only.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REF_MAX_AGE, START_VIEWS_KEY, countAccountRef, countsAsVisit, firstGrillRefKey, firstTouchCookie, handleStart, normalizeRef, refCookieValue, refFromCookie, refSetAt, renderStartPage, signupRefKey, startRefKey } from "../api/_start.mjs";
import { hostedAccountKey } from "./hostedCore.mjs";
import { createMemoryRedis } from "./hostedCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function world(env = {}) {
  const memory = createMemoryRedis();
  const commands = [];
  return {
    env,
    redis: async (args) => {
      commands.push(args.map((part) => String(part)));
      return memory.command(args);
    },
    memory,
    commands,
  };
}

/** The counts only run for an account that exists, so the unit tests file one first. */
function seed(ctx, ...ids) {
  for (const id of ids) ctx.memory.command(["SET", hostedAccountKey(id), "{}"]);
}

const REF_KEY_ENV = { GRILL_RECORD_KEY: Buffer.alloc(32, 7).toString("base64") };

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

describe("start attribution", () => {
  it("accepts a short source and drops anything else", () => {
    assert.equal(normalizeRef(" askgrill "), "askgrill");
    assert.equal(normalizeRef("AskGrill"), "askgrill");
    for (const tag of ["askgrill", "team-pilot", "grilled-plan", "mcpso", "pulsemcp", "lobehub", "cursordir", "notify", "pr-review"]) {
      assert.equal(normalizeRef(tag), tag, tag);
    }
    for (const bad of ["", "  ", "a b", "a@b.com", "https://evil.example", "x".repeat(41), "lead\naskgrill", null]) {
      assert.equal(normalizeRef(bad), "", JSON.stringify(bad));
    }
  });

  it("records ref=askgrill and shows the page, without sending the query back", async () => {
    const ctx = world();
    const res = await handleStart(new Request("https://grillyour.ai/start?ref=askgrill"), ctx);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null);
    const html = await res.text();
    assert.match(html, /5 free checks for a new account\. No card\./);
    assert.doesNotMatch(html, /free for life|spots left/i);
    assert.equal(res.headers.get("content-security-policy"), null);
    assert.match(html, /id="copy-starter"/);
    assert.match(html, /id="starter-prompt"/);
    assert.equal(html.includes("askgrill"), false);
    assert.doesNotMatch(html, /grillTrack|posthog|phc_/i);
    assert.match(res.headers.get("set-cookie"), /grill_ref=askgrill/);
    assert.match(res.headers.get("set-cookie"), /HttpOnly/);
    assert.match(res.headers.get("set-cookie"), /Secure/);
    assert.match(res.headers.get("set-cookie"), /SameSite=Lax/);
    assert.match(res.headers.get("set-cookie"), new RegExp(`Max-Age=${REF_MAX_AGE}`));
    assert.equal(REF_MAX_AGE, 90 * 24 * 60 * 60);
    assert.equal(res.headers.get("set-cookie").includes("askgrill@"), false);
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), "1");
    const again = await handleStart(new Request("https://preview.example/start/?ref=AskGrill"), ctx);
    assert.equal(again.status, 200);
    assert.equal(again.headers.get("location"), null);
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), "2");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), "2");
    assert.equal(refFromCookie(again.headers.get("set-cookie")), "askgrill");
  });

  it("does not record a bad ref, and still shows the page when the store is missing", async () => {
    const ctx = world();
    const bad = await handleStart(new Request("https://grillyour.ai/start?ref=not%20a%20ref"), ctx);
    assert.equal(bad.status, 200);
    assert.equal(bad.headers.get("location"), null);
    const badHtml = await bad.text();
    assert.match(badHtml, /5 free checks for a new account\. No card\./);
    assert.doesNotMatch(badHtml, /free for life|spots left/i);
    assert.equal(bad.headers.get("set-cookie"), null);
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), null);
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), "1");

    let called = false;
    const bare = await handleStart(new Request("https://grillyour.ai/start?ref=askgrill"), {
      env: {},
      fetch: async () => {
        called = true;
        throw new Error("no store");
      },
    });
    assert.equal(bare.status, 200);
    assert.equal(bare.headers.get("location"), null);
    assert.match(await bare.text(), /Connect Grill to your AI/);
    assert.equal(called, false);

    const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
    const rewrites = config.rewrites.filter((row) => row.destination === "/api/hosted?__route=start");
    assert.deepEqual(rewrites.map((row) => row.source), ["/start", "/start/"]);
    for (const row of rewrites) assert.equal(row.has, undefined);
    const route = config.routes.find((row) => row.dest === "/api/hosted?__route=start" && row.src === "^/start/?$");
    assert.ok(route, "a route serves /start before the HTML file");
    const start = readFileSync(join(ROOT, "site/start.html"), "utf8");
    assert.match(start, /id="copy-starter"/);
    assert.match(start, /5 free checks for a new account\. No card\./);
    assert.doesNotMatch(start, /free for life|spots left/i);
    assert.match(start, /navigator\.clipboard/);
    assert.match(start, /execCommand\("copy"\)/);
    const STARTER = "Grill this: ChatGPT says I should move our launch up two weeks to beat a competitor. Should I tell my boss we can do it?";
    assert.ok(start.includes(STARTER), "starter prompt");
    assert.match(STARTER, /^Grill this:/);
    assert.doesNotMatch(start.match(/<p id="starter-prompt">([^<]*)<\/p>/)?.[1] ?? "", /Haaland|Jackson|\bcaptain\b/i);
    assert.ok(start.includes("https://claude.ai/customize/connectors?modal=add-custom-connector&amp;connectorName=Grill&amp;connectorUrl=https%3A%2F%2Fgrillyour.ai%2Fmcp"));
  });
});

// The page a person lands on from a post or a message is the served one, not the static file.
// What a link preview needs is checked here against fixed values, so this test does not lean
// on the site build.
describe("the served /start page in a link preview", () => {
  const CANONICAL = "https://grillyour.ai/start/";
  const OG_IMAGE = "https://grillyour.ai/brand/og-image.png";
  const ICONS = [
    '<link rel="icon" href="/favicon.ico" sizes="any">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/brand/favicon-32.png">',
    '<link rel="icon" type="image/png" sizes="192x192" href="/brand/icon-192.png">',
    '<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">',
  ];
  const DESCRIPTION = "Pick your AI, then connect Grill and paste one message.";
  const head = (html) => html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
  const meta = (html, attr, name) => html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`))?.[1] ?? null;

  it("carries a title, a description, the share image and the icons", async () => {
    const res = await handleStart(new Request("https://grillyour.ai/start", { headers: { "user-agent": BROWSER } }), world());
    const html = head(await res.text());
    assert.equal(meta(html, "property", "og:title"), "Start using Grill");
    assert.equal(meta(html, "name", "twitter:title"), "Start using Grill");
    assert.equal(meta(html, "name", "description"), DESCRIPTION);
    assert.equal(meta(html, "property", "og:description"), DESCRIPTION);
    assert.ok(DESCRIPTION.length < 160);
    assert.equal(meta(html, "property", "og:type"), "website");
    assert.equal(meta(html, "property", "og:image"), OG_IMAGE);
    assert.equal(meta(html, "name", "twitter:image"), OG_IMAGE);
    assert.equal(meta(html, "property", "og:image:width"), "1200");
    assert.equal(meta(html, "property", "og:image:height"), "630");
    assert.match(meta(html, "property", "og:image:alt"), /Grill your AI before you send it to your boss\./);
    assert.equal(meta(html, "name", "twitter:card"), "summary_large_image");
    for (const icon of ICONS) assert.ok(html.includes(icon), icon);
    // Each file the tags point at is in the site folder the build copies from.
    assert.ok(existsSync(join(ROOT, "site/brand/og-image.png")));
    for (const file of ["favicon.ico", "favicon-32.png", "icon-192.png", "apple-touch-icon.png"]) {
      assert.ok(existsSync(join(ROOT, "site/brand", file)), file);
    }
    // One of each: a preview reads the first, and a second would be a second answer.
    for (const tag of ['property="og:title"', 'property="og:image"', 'property="og:url"', 'rel="canonical"', 'name="description"']) {
      assert.equal(html.split(tag).length, 2, tag);
    }
  });

  it("names the canonical address, never the address that was asked for", async () => {
    for (const url of ["https://grillyour.ai/start?ref=askgrill", "https://preview.example/start/?ref=AskGrill&x=1", "https://grillyour.ai/api/hosted?__route=start&ref=hn"]) {
      const res = await handleStart(new Request(url, { headers: { "user-agent": BROWSER } }), world());
      const html = await res.text();
      assert.equal(meta(html, "property", "og:url"), CANONICAL, url);
      assert.equal(html.match(/<link rel="canonical" href="([^"]*)">/)?.[1], CANONICAL, url);
      assert.equal(/askgrill|preview\.example|__route|[?&]ref=/i.test(html), false, url);
    }
    assert.equal(renderStartPage("x").includes(`<meta property="og:url" content="${CANONICAL}">`), true);
  });

  it("adds no script, no tracker and no second style to the page", async () => {
    const res = await handleStart(new Request("https://grillyour.ai/start", { headers: { "user-agent": BROWSER } }), world());
    const html = await res.text();
    assert.equal((html.match(/<script/g) || []).length, 1, "the one script copies the starter prompt");
    assert.doesNotMatch(html, /grillTrack|posthog|phc_|_vercel\/insights/i);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(head(html), /[\u2013\u2014]/);
  });
});

describe("what /start counts", () => {
  const CRAWLERS = [
    "Twitterbot/1.0",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
    "Discordbot/2.0; +https://discordapp.com",
    "TelegramBot (like TwitterBot)",
    "WhatsApp/2.23.20.0",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36",
    "curl/8.4.0",
    "python-requests/2.31.0",
    // Script clients, by the name their HTTP library sends when the script sets none.
    "node",
    "Go-http-client/2.0",
    "axios/1.6.0",
    "okhttp/4.9.3",
    "PostmanRuntime/7.36.0",
    // Two more link-preview fetchers.
    "Iframely/1.3.1 (+https://iframely.com/docs/about)",
    "vercel-screenshot/1.0",
  ];
  const PEOPLE = [
    BROWSER,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Gecko/20100101 Firefox/120.0",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29",
    "Mozilla/5.0 (Linux; Android 11; CUBOT NOTE 20 PRO) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    // A page opened inside an Android app is a browser view, whatever HTTP library the app uses.
    "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
    // "node" is a script only when it is the whole user-agent.
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Node-Kiosk/2.1",
    // No user-agent at all still counts. Nothing here shows that every browser sends one.
    "",
  ];
  const get = (agent, url = "https://grillyour.ai/start?ref=askgrill", method = "GET") => new Request(url, { method, headers: agent ? { "user-agent": agent } : {} });

  it("tells a crawler, a link-preview fetch and a script from a visit", () => {
    for (const agent of CRAWLERS) assert.equal(countsAsVisit(get(agent)), false, agent);
    for (const agent of PEOPLE) assert.equal(countsAsVisit(get(agent)), true, agent || "no user-agent");
  });

  it("serves a crawler the page and counts nothing for it, with or without a ref", async () => {
    const ctx = world();
    for (const agent of CRAWLERS) {
      const res = await handleStart(get(agent), ctx);
      assert.equal(res.status, 200, agent);
      assert.match(await res.text(), /Connect Grill to your AI/, agent);
      assert.equal(res.headers.get("set-cookie"), null, agent);
    }
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null);
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), null);
    // Nothing was written at all: no count of crawlers, and nothing about who asked.
    assert.deepEqual(ctx.commands.filter((args) => args[0] !== "GET"), []);
    for (const args of ctx.commands) assert.equal(/bot|curl|mozilla|whatsapp|axios|okhttp|postman|iframely|screenshot/i.test(args.join(" ")), false, args.join(" "));
  });

  it("does not count a request that is not a GET", async () => {
    const ctx = world();
    for (const method of ["HEAD", "POST", "DELETE"]) {
      const res = await handleStart(get(BROWSER, "https://grillyour.ai/start?ref=askgrill", method), ctx);
      assert.equal(res.status, 200, method);
      assert.equal(res.headers.get("set-cookie"), null, method);
    }
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null);
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), null);
  });

  it("counts a browser visit once, and stores nothing from its user-agent", async () => {
    const ctx = world();
    const res = await handleStart(get(BROWSER), ctx);
    assert.equal(res.status, 200);
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), "1");
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), "1");
    for (const args of ctx.commands) assert.equal(/mozilla|safari|macintosh/i.test(args.join(" ")), false, args.join(" "));
    const source = readFileSync(join(ROOT, "api/_start.mjs"), "utf8");
    assert.equal(source.split('headers.get("user-agent")').length, 2, "the user-agent is read in one place");
    assert.doesNotMatch(source, /console\./, "and nothing on this route is logged");
  });
});

describe("the grill_ref cookie", () => {
  it("is a first touch, with sign-up open or not, and a later ref does not replace it", async () => {
    for (const env of [{}, { GRILL_OPEN_SIGNUP: "off" }, { GRILL_OPEN_SIGNUP: "on" }, { GRILL_OPEN_SIGNUP: "ON" }]) {
      const res = await handleStart(new Request("https://grillyour.ai/start?ref=askgrill", { headers: { "user-agent": BROWSER } }), world(env));
      assert.equal(refFromCookie(res.headers.get("set-cookie")), "askgrill", JSON.stringify(env));
      assert.match(res.headers.get("set-cookie"), /Secure/);
      assert.match(res.headers.get("set-cookie"), /SameSite=Lax/);
    }
    const kept = await handleStart(
      new Request("https://grillyour.ai/start?ref=home", { headers: { cookie: "grill_ref=askgrill", "user-agent": BROWSER } }),
      world({ GRILL_OPEN_SIGNUP: "on" }),
    );
    assert.equal(kept.headers.get("set-cookie"), null, "a later ref does not replace the first");
    assert.deepEqual(kept.headers.getSetCookie(), []);
    const bad = await handleStart(new Request("https://grillyour.ai/start?ref=not%20a%20ref", { headers: { "user-agent": BROWSER } }), world());
    assert.equal(bad.headers.get("set-cookie"), null);
  });

  it("carries the second it was set, so a later sign-in can tell which came first", async () => {
    const before = Math.floor(Date.now() / 1000);
    const res = await handleStart(new Request("https://grillyour.ai/start?ref=askgrill", { headers: { "user-agent": BROWSER } }), world(REF_KEY_ENV));
    const header = res.headers.get("set-cookie");
    assert.match(header, /^grill_ref=askgrill\.\d{10}\.[A-Za-z0-9_-]{22};/);
    assert.equal(refFromCookie(header), "askgrill");
    const at = refSetAt(header, REF_KEY_ENV);
    assert.ok(at >= before * 1000 && at <= Date.now(), String(at));
    assert.equal(refSetAt(header, {}), 0, "no signing key on the server: the time is not trusted");
    assert.equal(refSetAt("grill_ref=askgrill", REF_KEY_ENV), 0, "an older cookie has no time");
    assert.equal(refSetAt("grill_ref=askgrill.notatime", REF_KEY_ENV), 0);
    assert.equal(refFromCookie("grill_ref=askgrill.1795400000"), "askgrill");
  });

  // Code review on #260: the time decides whether a link came before an account, and HttpOnly does
  // not stop a person editing the cookie.
  it("does not trust a time the person wrote in by hand", () => {
    assert.equal(refSetAt("grill_ref=hn.1000000000", REF_KEY_ENV), 0, "an unsigned time");
    const signed = refCookieValue("hn", 1795400000, REF_KEY_ENV);
    assert.equal(refSetAt(`grill_ref=${signed}`, REF_KEY_ENV), 1795400000 * 1000);
    const [, , sig] = signed.split(".");
    assert.equal(refSetAt(`grill_ref=hn.1000000000.${sig}`, REF_KEY_ENV), 0, "an earlier time under the old signature");
    assert.equal(refSetAt(`grill_ref=askgrill.1795400000.${sig}`, REF_KEY_ENV), 0, "another label under the signature");
  });

  // Code review on #260: a browser that got grill_ref before times were signed could never get one.
  it("gives an older cookie a signed time from now, keeping its label", () => {
    const visit = (cookie, url = "https://grillyour.ai/start") => new Request(url, { headers: { cookie, "user-agent": BROWSER } });
    const before = Math.floor(Date.now() / 1000);
    for (const old of ["grill_ref=hn", "grill_ref=hn.1795400000"]) {
      const header = firstTouchCookie(visit(old, "https://grillyour.ai/start?ref=home"), REF_KEY_ENV);
      assert.equal(refFromCookie(header), "hn", "the first label is kept, not the new ?ref=");
      assert.ok(refSetAt(header, REF_KEY_ENV) >= before * 1000);
    }
    const signed = `grill_ref=${refCookieValue("hn", before - 60, REF_KEY_ENV)}`;
    assert.equal(firstTouchCookie(visit(signed, "https://grillyour.ai/start?ref=home"), REF_KEY_ENV), "", "a signed cookie is left alone");
    assert.equal(firstTouchCookie(visit("grill_ref=hn"), {}), "", "with no signing key there is nothing to upgrade to");
  });

  // The mark and the increment are one atomic script, so a call that failed before it ran can be
  // retried, and one whose reply was lost after it ran cannot count twice (Grill CI on #250).
  it("lets a sign-up be counted again when the store refused the count", async () => {
    const ctx = world();
    let fail = true;
    const flaky = async (args) => {
      if (fail) {
        fail = false;
        throw new Error("store down");
      }
      return ctx.redis(args);
    };
    const pat = { id: "g_pat", email: "pat@example.com", ref: "askgrill" };
    seed(ctx, "g_pat");
    await assert.rejects(countAccountRef(flaky, pat, ctx.env, "signup"));
    assert.equal(await countAccountRef(flaky, pat, ctx.env, "signup"), true);
    assert.equal(ctx.memory.command(["GET", signupRefKey("askgrill")]), "1");
  });

  it("does not count twice when the count landed but its reply was lost", async () => {
    const ctx = world();
    let lose = true;
    const lossy = async (args) => {
      const out = await ctx.redis(args);
      if (lose && /^EVAL/i.test(String(args[0]))) {
        lose = false;
        throw new Error("reply lost after the store applied it");
      }
      return out;
    };
    const pat = { id: "g_pat", email: "pat@example.com", ref: "askgrill" };
    seed(ctx, "g_pat");
    await assert.rejects(countAccountRef(lossy, pat, ctx.env, "signup"));
    assert.equal(await countAccountRef(lossy, pat, ctx.env, "signup"), false, "the retry sees it was already counted");
    assert.equal(ctx.memory.command(["GET", signupRefKey("askgrill")]), "1");
  });

  // Grill CI on #260: a script does not roll back a write made before an error. The increment runs
  // first, so when it fails nothing is marked and a later call can still count the account.
  it("leaves no mark when the increment fails, so a later call still counts", async () => {
    const ctx = world();
    ctx.memory.command(["SET", signupRefKey("askgrill"), "not a number"]);
    const pat = { id: "g_pat", email: "pat@example.com", ref: "askgrill" };
    seed(ctx, "g_pat");
    await assert.rejects(countAccountRef(ctx.redis, pat, ctx.env, "signup"));
    assert.equal(ctx.memory.command(["GET", "grill:hosted:refmark:g_pat:signup"]), null, "no mark after a failed increment");
    ctx.memory.command(["SET", signupRefKey("askgrill"), "4"]);
    assert.equal(await countAccountRef(ctx.redis, pat, ctx.env, "signup"), true);
    assert.equal(ctx.memory.command(["GET", signupRefKey("askgrill")]), "5");
  });

  it("counts a sign-up and a first grill once, and leaves an internal account out", async () => {
    const ctx = world({ GRILL_INTERNAL_EMAILS: "owner@grill.example" });
    const outside = { id: "g_pat", email: "pat@example.com", ref: "askgrill" };
    seed(ctx, "g_pat", "g_owner", "g_bot", "g_none", "g_bad");
    assert.equal(await countAccountRef(ctx.redis, outside, ctx.env, "signup"), true);
    assert.equal(await countAccountRef(ctx.redis, outside, ctx.env, "signup"), false);
    assert.equal(ctx.memory.command(["GET", signupRefKey("askgrill")]), "1");
    assert.equal(await countAccountRef(ctx.redis, outside, ctx.env, "grill"), true);
    assert.equal(await countAccountRef(ctx.redis, outside, ctx.env, "grill"), false);
    assert.equal(ctx.memory.command(["GET", firstGrillRefKey("askgrill")]), "1");
    const inside = { id: "g_owner", email: "owner@grill.example", ref: "askgrill" };
    assert.equal(await countAccountRef(ctx.redis, inside, ctx.env, "signup"), false);
    assert.equal(await countAccountRef(ctx.redis, inside, ctx.env, "grill"), false);
    const agent = { id: "g_bot", email: "bot@agents.example", human: "owner@grill.example", ref: "team-pilot" };
    assert.equal(await countAccountRef(ctx.redis, agent, ctx.env, "signup"), false);
    assert.equal(await countAccountRef(ctx.redis, { id: "g_none", email: "sam@example.com", ref: "" }, ctx.env, "signup"), false);
    assert.equal(await countAccountRef(ctx.redis, { id: "g_bad", email: "sam@example.com", ref: "not a ref" }, ctx.env, "signup"), false);
    assert.equal(ctx.memory.command(["GET", signupRefKey("askgrill")]), "1");
    assert.equal(ctx.memory.command(["GET", signupRefKey("team-pilot")]), null);
  });

  // Code review on #260: a count racing account deletion must not leave a mark with no TTL behind.
  it("writes no mark and counts nothing once the account is gone", async () => {
    const ctx = world();
    const pat = { id: "g_pat", email: "pat@example.com", ref: "askgrill" };
    assert.equal(await countAccountRef(ctx.redis, pat, ctx.env, "signup"), false);
    assert.equal(await countAccountRef(ctx.redis, pat, ctx.env, "grill"), false);
    assert.equal(ctx.memory.command(["GET", "grill:hosted:refmark:g_pat:signup"]), null);
    assert.equal(ctx.memory.command(["GET", "grill:hosted:refmark:g_pat:grill"]), null);
    assert.equal(ctx.memory.command(["GET", signupRefKey("askgrill")]), null);
  });

  it("is described in the data ledger the way the code behaves", () => {
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    const row = ledger.split("\n").find((line) => line.startsWith("| `/start` source"));
    assert.ok(row, "the ledger has a /start row");
    assert.match(row, /A cookie on your browser \(`grill_ref`\) holds the label of the link you first arrived from/);
    assert.match(row, /A later link does not replace it/);
    assert.match(row, /about 90 days/);
    assert.match(row, /used only to count which outreach brings users/);
    assert.match(row, /The user-agent is read only to tell those apart\. It is not stored and not logged\./);
    assert.match(row, /A homepage link with `\?ref=` adds to the same count per label and sets the same cookie as a `\/start` link\. It is not a `\/start` view\./);
    assert.match(row, /from your next \/start, tagged homepage or tagged \/pr-review\/ visit/);
    assert.match(row, /A \/pr-review\/ link with `\?ref=` adds to the same count per label and sets the same cookie as a `\/start` link\. It is not a `\/start` view\./);
    assert.doesNotMatch(row, /sets no cookie/);
    assert.doesNotMatch(row, /count of every `\/start` load/);
  });
});
