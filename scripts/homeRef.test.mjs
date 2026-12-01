// A homepage link with ?ref= counts the way /start/?ref= does: the same per-label counter and the
// same first-touch cookie, with no redirect and no new page script. Plain / is still the static file.
// Made-up source labels only.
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
const home = () => import("../api/_home.mjs");

const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const REF_KEY_ENV = { GRILL_RECORD_KEY: Buffer.alloc(32, 7).toString("base64") };
const PAGE = Buffer.from('<!doctype html>\n<html lang="en"><head><title>Grill</title></head><body><p>A made-up homepage.</p></body></html>\n');

function world(env = {}, page = PAGE) {
  const memory = createMemoryRedis();
  const commands = [];
  return {
    env,
    homePage: () => page,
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

describe("a homepage link with ?ref=", () => {
  it("counts a browser visit in the /start per-label counter, every visit, and never as a /start view", async () => {
    const { handleHome } = await home();
    const ctx = world();
    const res = await handleHome(visit("https://grillyour.ai/?ref=glama"), ctx);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("location"), null, "no redirect: the address stays /?ref=glama");
    assert.equal(Buffer.compare(await bytes(res), PAGE), 0, "the homepage bytes, unchanged");
    assert.equal(ctx.memory.command(["GET", startRefKey("glama")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null, "a homepage visit is not a /start view");
    assert.deepEqual(writes(ctx), [["INCR", "grill:metric:start_ref:glama"]], "one count and nothing else");
    const again = await handleHome(visit("https://grillyour.ai/?ref=Glama"), ctx);
    assert.equal(again.status, 200);
    assert.equal(ctx.memory.command(["GET", startRefKey("glama")]), "2", "each GET visit counts, the same as /start");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null);
    for (const args of ctx.commands) assert.equal(/mozilla|safari|macintosh/i.test(args.join(" ")), false, args.join(" "));
  });

  it("answers as a page that is never cached, varies on Accept, and adds no header the static homepage does not send", async () => {
    const { handleHome } = await home();
    const res = await handleHome(visit("https://grillyour.ai/?ref=glama"), world());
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
    const { handleHome } = await home();
    const signed = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 60, REF_KEY_ENV)}`;
    const cases = [
      { name: "a new visitor with a valid ref", query: "?ref=glama" },
      { name: "a ref in capitals", query: "?ref=Glama" },
      { name: "a new visitor with the signing key on", query: "?ref=glama", env: REF_KEY_ENV },
      { name: "a browser that already holds a signed label", query: "?ref=glama", cookie: signed, env: REF_KEY_ENV },
      { name: "a browser that holds a label with no signed time", query: "?ref=glama", cookie: "grill_ref=hn", env: REF_KEY_ENV },
      { name: "an older label with no signing key on", query: "?ref=glama", cookie: "grill_ref=hn" },
      { name: "a bad ref", query: "?ref=not%20a%20ref" },
      { name: "an empty ref", query: "?ref=" },
      { name: "an email as a ref", query: "?ref=pat%40example.com" },
      { name: "a crawler", query: "?ref=glama", agent: "Twitterbot/1.0" },
      { name: "a link-preview fetch", query: "?ref=glama", agent: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)" },
      { name: "a script", query: "?ref=glama", agent: "curl/8.4.0" },
      { name: "a HEAD", query: "?ref=glama", method: "HEAD" },
      { name: "a POST", query: "?ref=glama", method: "POST" },
    ];
    for (const { name, query, env = {}, ...options } of cases) {
      const homeRes = await handleHome(visit(`https://grillyour.ai/${query}`, options), world(env));
      const startRes = await handleStart(visit(`https://grillyour.ai/start/${query}`, options), world(env));
      assert.equal(cookieShape(homeRes.headers.get("set-cookie")), cookieShape(startRes.headers.get("set-cookie")), name);
      assert.ok(homeRes.headers.getSetCookie().length <= 1, `${name}: one cookie at most`);
    }
    const first = await handleHome(visit("https://grillyour.ai/?ref=glama"), world());
    const header = first.headers.get("set-cookie");
    assert.equal(refFromCookie(header), "glama");
    for (const part of ["HttpOnly", "SameSite=Lax", "Path=/", `Max-Age=${REF_MAX_AGE}`, "Secure"]) assert.ok(header.includes(part), part);
    const local = await handleHome(visit("http://localhost:3000/?ref=glama"), world());
    assert.equal(local.headers.get("set-cookie").includes("Secure"), false, "plain http gets no Secure flag, the same as /start");
  });

  it("keeps a label the browser already holds, and still counts the visit", async () => {
    const { handleHome } = await home();
    const ctx = world(REF_KEY_ENV);
    const signed = `grill_ref=${refCookieValue("askgrill", Math.floor(Date.now() / 1000) - 60, REF_KEY_ENV)}`;
    const res = await handleHome(visit("https://grillyour.ai/?ref=glama", { cookie: signed }), ctx);
    assert.equal(res.headers.get("set-cookie"), null, "a later ref does not replace the first");
    assert.equal(ctx.memory.command(["GET", startRefKey("glama")]), "1");
    assert.equal(ctx.memory.command(["GET", startRefKey("askgrill")]), null);
  });

  it("serves a crawler, a preview fetch, a script and a request that is not a GET the same page, and counts nothing", async () => {
    const { handleHome } = await home();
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
      const res = await handleHome(visit("https://grillyour.ai/?ref=glama", { agent }), ctx);
      assert.equal(res.status, 200, agent);
      assert.equal(Buffer.compare(await bytes(res), PAGE), 0, agent);
      assert.equal(res.headers.get("set-cookie"), null, agent);
    }
    for (const method of ["HEAD", "POST", "DELETE"]) {
      const res = await handleHome(visit("https://grillyour.ai/?ref=glama", { method }), ctx);
      assert.equal(res.status, 200, method);
      assert.equal(res.headers.get("set-cookie"), null, method);
    }
    assert.deepEqual(writes(ctx), [], "nothing was written for any of them");
    assert.equal(ctx.memory.command(["GET", startRefKey("glama")]), null);
  });

  it("does not count an empty, bad or too long ref, and sets no cookie for it", async () => {
    const { handleHome } = await home();
    const ctx = world();
    for (const query of ["?ref=", "?ref=%20", "?ref=not%20a%20ref", "?ref=pat%40example.com", `?ref=${"x".repeat(41)}`, "?ref=-lead", "?ref=a%0Ab"]) {
      const res = await handleHome(visit(`https://grillyour.ai/${query}`), ctx);
      assert.equal(res.status, 200, query);
      assert.equal(Buffer.compare(await bytes(res), PAGE), 0, query);
      assert.equal(res.headers.get("set-cookie"), null, query);
    }
    assert.deepEqual(writes(ctx), []);
  });

  it("does not echo the ref into the page", async () => {
    const { handleHome } = await home();
    const res = await handleHome(visit("https://grillyour.ai/?ref=glama"), world());
    assert.equal((await res.text()).includes("glama"), false);
  });

  it("still shows the page, and still sets the cookie, when the store is missing or fails", async () => {
    const { handleHome } = await home();
    let called = false;
    const bare = await handleHome(visit("https://grillyour.ai/?ref=glama"), {
      env: {},
      homePage: () => PAGE,
      fetch: async () => {
        called = true;
        throw new Error("no store");
      },
    });
    assert.equal(bare.status, 200);
    assert.equal(called, false, "no store settings: nothing is fetched");
    assert.equal(refFromCookie(bare.headers.get("set-cookie")), "glama");
    const down = await handleHome(visit("https://grillyour.ai/?ref=glama"), {
      env: {},
      homePage: () => PAGE,
      redis: async () => {
        throw new Error("store down");
      },
    });
    assert.equal(down.status, 200);
    assert.equal(Buffer.compare(await bytes(down), PAGE), 0);
    assert.equal(refFromCookie(down.headers.get("set-cookie")), "glama");
  });

  it("counts and sets the cookie, then sends the visitor to / with no-store, when the built page cannot be read", async () => {
    const { handleHome } = await home();
    const ctx = world();
    ctx.homePage = () => {
      throw new Error("ENOENT: _site/index.html");
    };
    const res = await handleHome(visit("https://grillyour.ai/?ref=glama"), ctx);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(refFromCookie(res.headers.get("set-cookie")), "glama");
    assert.equal(ctx.memory.command(["GET", startRefKey("glama")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), null);
  });

  // The homepage's Connect button links to /start/?ref=home. A landing from an outside link and that
  // click are two steps, each counted once under its own label. The first label stays in the cookie.
  it("counts a landing on /?ref=glama and the Connect click to /start/?ref=home once each", async () => {
    const { handleHome } = await home();
    const ctx = world();
    const landing = await handleHome(visit("https://grillyour.ai/?ref=glama"), ctx);
    const cookie = landing.headers.get("set-cookie").split(";")[0];
    const click = await handleStart(visit("https://grillyour.ai/start/?ref=home", { cookie }), ctx);
    assert.equal(click.headers.get("set-cookie"), null, "the first touch is kept");
    assert.equal(ctx.memory.command(["GET", startRefKey("glama")]), "1");
    assert.equal(ctx.memory.command(["GET", startRefKey("home")]), "1");
    assert.equal(ctx.memory.command(["GET", START_VIEWS_KEY]), "1", "one /start view, from the click");
  });
});

describe("the built homepage behind /?ref=", () => {
  before(() => {
    execFileSync(process.execPath, [join(ROOT, "scripts/build-site.mjs")], { cwd: ROOT, stdio: "pipe" });
  });

  it("is _site/index.html, read as bytes and kept in memory after the first read", async () => {
    const { HOME_FILE, builtHomePage, readHomePage } = await home();
    const file = join(ROOT, "_site/index.html");
    assert.equal(fileURLToPath(HOME_FILE), file);
    // Other test files rebuild _site at the same time, sometimes with other settings. Each build
    // swaps the file in whole, so the read here is the file as it was just before or just after.
    const was = readFileSync(file);
    const got = readHomePage();
    const now = readFileSync(file);
    assert.ok(Buffer.isBuffer(got));
    assert.ok(Buffer.compare(got, was) === 0 || Buffer.compare(got, now) === 0, "the exact bytes of the built homepage");
    assert.equal(builtHomePage(), builtHomePage(), "read once, then kept");
  });

  it("is what the handler serves when no page is passed in", async () => {
    const { builtHomePage, handleHome } = await home();
    const ctx = world();
    delete ctx.homePage;
    const res = await handleHome(visit("https://grillyour.ai/?ref=glama"), ctx);
    assert.equal(res.status, 200);
    const body = await bytes(res);
    assert.equal(Buffer.compare(body, builtHomePage()), 0);
    assert.match(body.toString("utf8"), /^<!doctype html>/i);
    assert.equal(body.toString("utf8").includes("glama"), false);
  });
});

describe("routing /?ref= to the hosted function", () => {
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

  it("sends a tagged / to __route=home, after the markdown route and just before the static homepage", () => {
    const routes = config.routes;
    const markdownAt = routes.findIndex((route) => route.src === "^/$" && route.dest === "/index.md");
    const taggedAt = routes.findIndex((route) => route.dest === "/api/hosted?__route=home");
    const staticAt = routes.findIndex((route) => route.src === "^/$" && route.dest === "/index.html");
    const errorAt = routes.findIndex((route) => route.handle === "error");
    assert.ok(markdownAt >= 0 && taggedAt >= 0 && staticAt >= 0, "all three homepage routes are there");
    assert.ok(markdownAt < taggedAt, "an agent asking for markdown still gets index.md");
    assert.equal(taggedAt, staticAt - 1, "the tagged route sits just before the static homepage");
    assert.ok(staticAt < errorAt);
    assert.deepEqual(routes[taggedAt], {
      src: "^/$",
      has: [{ type: "query", key: "ref" }],
      dest: "/api/hosted?__route=home",
      headers: { Vary: "Accept" },
    });
    assert.deepEqual(routes[staticAt], { src: "^/$", dest: "/index.html", check: true, headers: { Vary: "Accept" } }, "plain / is unchanged");
    assert.equal(routes.filter((route) => route.dest === "/api/hosted?__route=home").length, 1);
    assert.ok(!config.rewrites.some((rule) => rule.source === "/" || rule.destination.includes("__route=home")), "no rewrite for /");
  });

  it("answers each kind of homepage request with the right route", () => {
    assert.equal(chosen("/").dest, "/index.html", "plain / is the static file");
    assert.equal(chosen("/", { query: { utm_source: "x" } }).dest, "/index.html", "another query is the static file");
    assert.equal(chosen("/", { query: { ref: "glama" } }).dest, "/api/hosted?__route=home");
    assert.equal(chosen("/", { query: { ref: "glama" }, accept: "" }).dest, "/api/hosted?__route=home");
    assert.equal(chosen("/", { query: { ref: "glama" }, accept: "text/markdown" }).dest, "/index.md");
    assert.equal(chosen("/start/", { query: { ref: "glama" } }).dest, "/api/hosted?__route=start");
    assert.equal(chosen("/start", { query: { ref: "glama" } }).dest, "/api/hosted?__route=start");
  });

  it("bundles the built homepage with api/hosted.js and adds no function file", () => {
    const include = config.functions["api/hosted.js"].includeFiles;
    const entries = include.replace(/^\{|\}$/g, "").split(/,(?![^{]*\})/);
    assert.ok(entries.includes("_site/index.html"), include);
    for (const kept of ["site/start.html", "site/page.html", "scripts/{apiKey,checkCore,judge,judgeCore,reflection,usageStats}.mjs"]) assert.ok(entries.includes(kept), kept);
    assert.equal(existsSync(join(ROOT, "api/home.js")), false);
    assert.ok(existsSync(join(ROOT, "api/_home.mjs")));
  });

  it("api/hosted.js hands __route=home to the homepage handler, with the query it was given", async () => {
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
      const res = await GET(visit("https://grillyour.ai/api/hosted?__route=home&ref=glama"));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(refFromCookie(res.headers.get("set-cookie")), "glama");
      const html = await res.text();
      assert.match(html, /^<!doctype html>/i);
      assert.equal(/__route|glama/.test(html), false);
      assert.deepEqual(sent, [["INCR", "grill:metric:start_ref:glama"]], "the ref counter, and not the /start view count");
      const head = await HEAD(visit("https://grillyour.ai/api/hosted?__route=home&ref=glama", { method: "HEAD" }));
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

describe("what the docs say about a homepage link with ?ref=", () => {
  const read = (path) => readFileSync(join(ROOT, path), "utf8");
  const COOKIE = "A /start or homepage link with a source tag sets one cookie the first time";

  it("says a homepage link sets the same cookie as a /start link", () => {
    assert.ok(read("site/privacy.html").includes(COOKIE), "site/privacy.html");
    assert.ok(read("docs/PRINCIPLES.md").includes(COOKIE), "docs/PRINCIPLES.md");
    assert.ok(read("README.md").includes(COOKIE), "README.md");
    const privacy = read("docs/PRIVACY.md");
    assert.ok(privacy.includes(COOKIE), "docs/PRIVACY.md");
    assert.equal(privacy.includes("/start sets no cookie while sign-up is open"), false, "docs/PRIVACY.md no longer says /start sets no cookie");
    assert.ok(privacy.includes("No ads. No selling your data. No training on your decisions."), "the privacy line is kept as it was");
  });

  it("says the weekly report lists every label with a count", () => {
    const contributing = read("CONTRIBUTING.md");
    assert.equal(contributing.includes("prints a source only when its label is in"), false);
    assert.match(contributing, /The weekly report lists every source label with a count/);
  });
});
