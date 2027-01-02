// A /pr-review/ link with ?ref= counts the way /?ref= does: the same per-label counter and the
// same first-touch cookie, with no redirect and no new page script. Plain /pr-review/ is still
// the static file. Made-up source labels only.
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { REF_MAX_AGE, START_VIEWS_KEY, handleStart, refCookieValue, refFromCookie, startRefKey } from "../api/_start.mjs";
import { createMemoryRedis } from "./hostedCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Loaded when a test runs, so a missing module fails each test with its own message.
const prReview = () => import("../api/_home.mjs");

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const REF_KEY_ENV = { GRILL_RECORD_KEY: Buffer.alloc(32, 7).toString("base64") };
const PAGE = Buffer.from('<!doctype html>\n<html lang="en"><head><title>Grill pull request review</title></head><body><p>A made-up PR review page.</p></body></html>\n');

function world(env = {}, page = PAGE) {
  const memory = createMemoryRedis();
  const commands = [];
  return {
    env,
    prReviewPage: () => page,
    redis: async (args) => {
      commands.push(args.map((part) => String(part)));
      return memory.command(args);
    },
    memory,
    commands,
  };
}

const writes = (ctx) => ctx.commands.filter((args) => args[0] !== "GET");

function visit(url, { agent = BROWSER, method = "GET", cookie } = {}) {
  const headers = {};
  if (agent) headers["user-agent"] = agent;
  if (cookie) headers.cookie = cookie;
  return new Request(url, { method, headers });
}

async function bytes(res) {
  return Buffer.from(await res.arrayBuffer());
}

/** The Set-Cookie header with the label in place of label.seconds.signature, so two responses a second apart compare. */
function cookieShape(header) {
  if (header === null) return null;
  return header.replace(/^grill_ref=[^;]*/, (pair) => `grill_ref=${refFromCookie(pair)}`);
}

describe("a /pr-review/ link with ?ref=", () => {
  it("counts a browser visit in the /start per-label counter, every visit, and never as a /start view", async () => {
    const { handlePrReview } = await prReview();
    const ctx = world();
    const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), ctx);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null, "no redirect: the address stays /pr-review/?ref=x-buildlog");
    assert.equal(Buffer.compare(await bytes(res), PAGE), 0, "the PR review page bytes, unchanged");
    assert.equal(ctx.memory.command(["GET", startRefKey("x-buildlog")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null, "a PR review visit is not a /start view");
    assert.deepEqual(writes(ctx), [["INCR", "grill:metric:start_ref:x-buildlog"]], "one count and nothing else");
    const again = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=X-Buildlog"), ctx);
    assert.equal(again.status, 200);
    assert.equal(ctx.memory.command(["GET", startRefKey("x-buildlog")]), "2", "each GET visit counts, the same as /start");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null);
    for (const args of ctx.commands) assert.equal(/mozilla|safari|macintosh/i.test(args.join(" ")), false, args.join(" "));
  });

  it("answers as a page that is never cached, varies on Accept, and adds no header the static page does not send", async () => {
    const { handlePrReview } = await prReview();
    const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), world());
    assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(res.headers.get("cache-control"), "no-store", "every tagged visit reaches the counter, and no cache replays a Set-Cookie");
    assert.equal(res.headers.get("vary"), "Accept");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("referrer-policy"), null);
    assert.equal(res.headers.get("content-security-policy"), null);
    assert.deepEqual(
      [...res.headers.keys()].sort(),
      ["cache-control", "content-type", "set-cookie", "vary", "x-content-type-options"],
    );
  });

  it("sets the first-touch cookie exactly when /start would", async () => {
    const { handlePrReview } = await prReview();
    const signed = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 60, REF_KEY_ENV)}`;
    const cases = [
      { name: "a new visitor with a valid ref", query: "?ref=x-buildlog" },
      { name: "a ref in capitals", query: "?ref=X-Buildlog" },
      { name: "a new visitor with the signing key on", query: "?ref=x-buildlog", env: REF_KEY_ENV },
      { name: "a browser that already holds a signed label", query: "?ref=x-buildlog", cookie: signed, env: REF_KEY_ENV },
      { name: "a browser that holds a label with no signed time", query: "?ref=x-buildlog", cookie: "grill_ref=hn", env: REF_KEY_ENV },
      { name: "an older label with no signing key on", query: "?ref=x-buildlog", cookie: "grill_ref=hn" },
      { name: "a bad ref", query: "?ref=not%20a%20ref" },
      { name: "an empty ref", query: "?ref=" },
      { name: "an email as a ref", query: "?ref=pat%40example.com" },
      { name: "a crawler", query: "?ref=x-buildlog", agent: "Twitterbot/1.0" },
      { name: "a link-preview fetch", query: "?ref=x-buildlog", agent: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)" },
      { name: "a script", query: "?ref=x-buildlog", agent: "curl/8.4.0" },
      { name: "a HEAD", query: "?ref=x-buildlog", method: "HEAD" },
      { name: "a POST", query: "?ref=x-buildlog", method: "POST" },
    ];
    for (const { name, query, env = {}, ...options } of cases) {
      const pageRes = await handlePrReview(visit(`https://grillyour.ai/pr-review/${query}`, options), world(env));
      const startRes = await handleStart(visit(`https://grillyour.ai/start/${query}`, options), world(env));
      assert.equal(cookieShape(pageRes.headers.get("set-cookie")), cookieShape(startRes.headers.get("set-cookie")), name);
      assert.ok(pageRes.headers.getSetCookie().length <= 1, `${name}: one cookie at most`);
    }
    const first = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), world());
    const header = first.headers.get("set-cookie");
    assert.equal(refFromCookie(header), "x-buildlog");
    for (const part of ["HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${REF_MAX_AGE}`, "Secure"]) assert.ok(header.includes(part), part);
    const local = await handlePrReview(visit("http://localhost:3000/pr-review/?ref=x-buildlog"), world());
    assert.equal(local.headers.get("set-cookie").includes("Secure"), false, "plain http gets no Secure flag, the same as /start");
  });

  it("keeps a label the browser already holds, and still counts the visit", async () => {
    const { handlePrReview } = await prReview();
    const ctx = world(REF_KEY_ENV);
    const signed = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 60, REF_KEY_ENV)}`;
    const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog", { cookie: signed }), ctx);
    assert.equal(res.headers.get("set-cookie"), null, "a later ref does not replace the first");
    assert.equal(ctx.memory.command(["GET", startRefKey("x-buildlog")]), "1");
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), null);
  });

  it("serves a crawler, a preview fetch, a script and a request that is not a GET the same page, and counts nothing", async () => {
    const { handlePrReview } = await prReview();
    const ctx = world();
    const agents = [
      "Twitterbot/1.0",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ChatGPT-User/1.0; +https://openai.com/bot)",
      "Iframely/1.3.1 (+https://iframely.com/docs/about)",
      "python-requests/2.31.0",
      "node",
    ];
    for (const agent of agents) {
      const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog", { agent }), ctx);
      assert.equal(res.status, 200, agent);
      assert.equal(Buffer.compare(await bytes(res), PAGE), 0, agent);
      assert.equal(res.headers.get("set-cookie"), null, agent);
    }
    for (const method of ["HEAD", "POST", "DELETE"]) {
      const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog", { method }), ctx);
      assert.equal(res.status, 200, method);
      assert.equal(res.headers.get("set-cookie"), null, method);
    }
    assert.deepEqual(writes(ctx), [], "nothing was written for any of them");
    assert.equal(ctx.memory.command(["GET", startRefKey("x-buildlog")]), null);
  });

  it("does not count an empty, bad or too long ref, and sets no cookie for it", async () => {
    const { handlePrReview } = await prReview();
    const ctx = world();
    for (const query of ["?ref=", "?ref=%20", "?ref=not%20a%20ref", "?ref=pat%40example.com", `?ref=${"x".repeat(41)}`, "?ref=-lead", "?ref=a%0Ab"]) {
      const res = await handlePrReview(visit(`https://grillyour.ai/pr-review/${query}`), ctx);
      assert.equal(res.status, 200, query);
      assert.equal(Buffer.compare(await bytes(res), PAGE), 0, query);
      assert.equal(res.headers.get("set-cookie"), null, query);
    }
    assert.deepEqual(writes(ctx), []);
  });

  it("does not echo the ref into the page", async () => {
    const { handlePrReview } = await prReview();
    const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), world());
    assert.equal((await res.text()).includes("x-buildlog"), false);
  });

  it("still shows the page, and still sets the cookie, when the store is missing or fails", async () => {
    const { handlePrReview } = await prReview();
    let called = false;
    const bare = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), {
      env: {},
      prReviewPage: () => PAGE,
      fetch: async () => {
        called = true;
        throw new Error("no store");
      },
    });
    assert.equal(bare.status, 200);
    assert.equal(called, false, "no store settings: nothing is fetched");
    assert.equal(refFromCookie(bare.headers.get("set-cookie")), "x-buildlog");
    const down = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), {
      env: {},
      prReviewPage: () => PAGE,
      redis: async () => {
        throw new Error("store down");
      },
    });
    assert.equal(down.status, 200);
    assert.equal(Buffer.compare(await bytes(down), PAGE), 0);
    assert.equal(refFromCookie(down.headers.get("set-cookie")), "x-buildlog");
  });

  it("counts and sets the cookie, then sends the visitor to /pr-review/ with no-store, when the built page cannot be read", async () => {
    const { handlePrReview } = await prReview();
    const ctx = world();
    ctx.prReviewPage = () => {
      throw new Error("ENOENT: _site/pr-review/index.html");
    };
    const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), ctx);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/pr-review/");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(refFromCookie(res.headers.get("set-cookie")), "x-buildlog");
    assert.equal(ctx.memory.command(["GET", startRefKey("x-buildlog")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null);
  });

  // The PR review page's button links to /start/?ref=pr-review. A landing from an outside link
  // and that click are two steps, each counted once under its own label. The first label stays.
  it("counts a landing on /pr-review/?ref=x-buildlog and the click to /start/?ref=pr-review once each", async () => {
    const { handlePrReview } = await prReview();
    const ctx = world();
    const landing = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), ctx);
    const cookie = landing.headers.get("set-cookie").split(";")[0];
    const click = await handleStart(visit("https://grillyour.ai/start/?ref=pr-review", { cookie }), ctx);
    assert.equal(click.headers.get("set-cookie"), null, "the first touch is kept");
    assert.equal(ctx.memory.command(["GET", startRefKey("x-buildlog")]), "1");
    assert.equal(ctx.memory.command(["GET", startRefKey("pr-review")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), "1", "one /start view, from the click");
  });
});

describe("the built PR review page behind /pr-review/?ref=", () => {
  before(() => {
    execFileSync(process.execPath, [join(ROOT, "scripts/build-site.mjs")], { cwd: ROOT, stdio: "pipe" });
  });

  it("is _site/pr-review/index.html, read as bytes and kept in memory after the first read", async () => {
    const { PR_REVIEW_FILE, builtPrReviewPage, readPrReviewPage } = await prReview();
    const file = join(ROOT, "_site/pr-review/index.html");
    assert.equal(fileURLToPath(PR_REVIEW_FILE), file);
    // Other test files rebuild _site at the same time, sometimes with other settings. Each build
    // swaps the file in whole, so the read here is the file as it was just before or just after.
    const was = readFileSync(file);
    const got = readPrReviewPage();
    const now = readFileSync(file);
    assert.ok(Buffer.isBuffer(got));
    assert.ok(Buffer.compare(got, was) === 0 || Buffer.compare(got, now) === 0, "the exact bytes of the built PR review page");
    assert.equal(builtPrReviewPage(), builtPrReviewPage(), "read once, then kept");
  });

  it("is what the handler serves when no page is passed in", async () => {
    const { builtPrReviewPage, handlePrReview } = await prReview();
    const ctx = world();
    delete ctx.prReviewPage;
    const res = await handlePrReview(visit("https://grillyour.ai/pr-review/?ref=x-buildlog"), ctx);
    assert.equal(res.status, 200);
    const body = await bytes(res);
    assert.equal(Buffer.compare(body, builtPrReviewPage()), 0);
    assert.match(body.toString("utf8"), /^<!doctype html>/i);
    assert.equal(body.toString("utf8").includes("x-buildlog"), false);
  });
});

describe("routing /pr-review/?ref= to the hosted function", () => {
  const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
  const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

  /** The first route before the error phase that answers, honoring Accept and query conditions. */
  function chosen(pathname, { accept = BROWSER_ACCEPT, query = {} } = {}) {
    const errorAt = config.routes.findIndex((route) => route.handle === "error");
    return config.routes.slice(0, errorAt).find((route) => {
      if (route.handle || !new RegExp(route.src).test(pathname)) return false;
      return (route.has ?? []).every((item) => {
        if (item.type === "header" && item.key.toLowerCase() === "accept") return new RegExp(item.value).test(accept);
        if (item.type === "query") return Object.hasOwn(query, item.key);
        return false;
      });
    });
  }

  it("sends a tagged /pr-review/ to __route=pr-review, after the markdown route and just before the static page", () => {
    const routes = config.routes;
    const markdownAt = routes.findIndex((route) => route.dest === "/$1/index.md");
    const taggedAt = routes.findIndex((route) => route.dest === "/api/hosted?__route=pr-review");
    const staticAt = routes.findIndex((route) => route.dest === "/$1/index.html");
    const errorAt = routes.findIndex((route) => route.handle === "error");
    assert.ok(markdownAt >= 0 && taggedAt >= 0 && staticAt >= 0, "all three page routes are there");
    assert.ok(markdownAt < taggedAt, "an agent asking for markdown still gets the twin");
    assert.equal(taggedAt, staticAt - 1, "the tagged route sits just before the static page");
    assert.ok(staticAt < errorAt);
    assert.deepEqual(routes[taggedAt], {
      src: "^/pr-review/?$",
      has: [{ type: "query", key: "ref" }],
      dest: "/api/hosted?__route=pr-review",
      headers: { Vary: "Accept" },
    });
    assert.equal(routes.filter((route) => route.dest === "/api/hosted?__route=pr-review").length, 1);
    assert.ok(!config.rewrites.some((rule) => String(rule.source).includes("pr-review") || String(rule.destination).includes("__route=pr-review")), "no rewrite for /pr-review/");
  });

  it("answers each kind of PR review request with the right route", () => {
    assert.equal(chosen("/pr-review/").dest, "/$1/index.html", "plain /pr-review/ is the static file");
    assert.equal(chosen("/pr-review").dest, "/$1/index.html", "plain /pr-review is the static file");
    assert.equal(chosen("/pr-review/", { query: { utm_source: "x" } }).dest, "/$1/index.html", "another query is the static file");
    assert.equal(chosen("/pr-review/", { query: { ref: "x-buildlog" } }).dest, "/api/hosted?__route=pr-review");
    assert.equal(chosen("/pr-review", { query: { ref: "x-buildlog" } }).dest, "/api/hosted?__route=pr-review");
    assert.equal(chosen("/pr-review/", { query: { ref: "x-buildlog" }, accept: "" }).dest, "/api/hosted?__route=pr-review");
    assert.equal(chosen("/pr-review/", { query: { ref: "x-buildlog" }, accept: "text/markdown" }).dest, "/$1/index.md");
    assert.equal(chosen("/", { query: { ref: "glama" } }).dest, "/api/hosted?__route=home");
    assert.equal(chosen("/start/", { query: { ref: "glama" } }).dest, "/api/hosted?__route=start");
  });

  it("bundles the built PR review page with api/hosted.js and adds no function file", () => {
    const include = config.functions["api/hosted.js"].includeFiles;
    const entries = include.replace(/^\{|\}$/g, "").split(/,(?![^{]*\})/);
    assert.ok(entries.includes("_site/pr-review/index.html"), include);
    assert.ok(entries.includes("_site/index.html"), include);
    for (const kept of ["site/start.html", "site/page.html", "scripts/{apiKey,checkCore,judge,judgeCore,reflection,usageStats}.mjs"]) assert.ok(entries.includes(kept), kept);
    assert.equal(existsSync(join(ROOT, "api/pr-review.js")), false);
    assert.ok(existsSync(join(ROOT, "api/_home.mjs")));
  });

  it("api/hosted.js hands __route=pr-review to the PR review handler, with the query it was given", async () => {
    execFileSync(process.execPath, [join(ROOT, "scripts/build-site.mjs")], { cwd: ROOT, stdio: "pipe" });
    const saved = { url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN, hosted: process.env.GRILL_HOSTED, fetch: globalThis.fetch };
    const sent = [];
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
    process.env.UPSTASH_REDIS_REST_TOKEN = "redis-token";
    delete process.env.GRILL_HOSTED;
    globalThis.fetch = async (url, init) => {
      assert.equal(String(url), "https://redis.example.test");
      sent.push(JSON.parse(init.body));
      return Response.json({ result: 1 });
    };
    try {
      const { GET, HEAD } = await import("../api/hosted.js");
      const res = await GET(visit("https://grillyour.ai/api/hosted?__route=pr-review&ref=x-buildlog"));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(refFromCookie(res.headers.get("set-cookie")), "x-buildlog");
      const html = await res.text();
      assert.match(html, /^<!doctype html>/i);
      assert.match(html, /Grill pull request review/);
      assert.equal(/__route|x-buildlog/.test(html), false);
      assert.deepEqual(sent, [["INCR", "grill:metric:start_ref:x-buildlog"]], "the ref counter, and not the /start view count");
      const head = await HEAD(visit("https://grillyour.ai/api/hosted?__route=pr-review&ref=x-buildlog", { method: "HEAD" }));
      assert.equal(head.status, 200);
      assert.equal(head.headers.get("set-cookie"), null);
      assert.equal(sent.length, 1, "a HEAD counts nothing");
    } finally {
      globalThis.fetch = saved.fetch;
      for (const [name, value] of [["UPSTASH_REDIS_REST_URL", saved.url], ["UPSTASH_REDIS_REST_TOKEN", saved.token], ["GRILL_HOSTED", saved.hosted]]) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});

describe("what the docs say about a /pr-review/ link with ?ref=", () => {
  it("says a /pr-review/ link adds to the same count per label as a /start link", () => {
    const ledger = readFileSync(join(ROOT, "docs/DATA-LEDGER.md"), "utf8");
    const row = ledger.split("\n").find((line) => line.startsWith("| `/start` source"));
    assert.ok(row, "the ledger has a /start row");
    assert.match(row, /A \/pr-review\/ link with `\?ref=` adds to the same count per label and sets the same cookie as a `\/start` link\. It is not a `\/start` view\./);
  });
});
