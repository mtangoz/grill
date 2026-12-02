// MCP scanners, Smithery among them, read a static server card at /.well-known/mcp/server-card.json.
// The body is this JSON and nothing else, served as application/json with no auth and no redirect.
// The route answers from the static build, before anything that sends /.well-known/* to a
// function, and leaves /mcp and its OAuth discovery as they were. The card names the server
// hosted /mcp reports on initialize.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { createMemoryRedis } from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PATHNAME = "/.well-known/mcp/server-card.json";
const ENDPOINT = "https://grillyour.ai/mcp";
const BODY =
  '{"serverInfo":{"name":"grill","title":"Grill","version":"0.2.0"},' +
  '"description":"Grill your decisions: an independent judge that isn\'t grading its own work argues the strongest case against a decision or forecast. Sign-in uses OAuth.",' +
  '"transport":{"type":"streamable-http","url":"https://grillyour.ai/mcp"},' +
  '"authentication":{"required":true,"schemes":["oauth2"]}}';
const CARD = JSON.parse(BODY);

const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));

function header(route, name) {
  const found = Object.entries(route.headers ?? {}).find(([key]) => key.toLowerCase() === name);
  return found ? found[1] : undefined;
}

/** Does a Vercel `source` pattern (path-to-regexp style, as used here) match the path? */
function sourceMatches(source, path) {
  const pattern = source
    .replace(/[.]/g, "\\.")
    .replace(/\/:[a-z]+\*/gi, "(?:/.*)?")
    .replace(/:[a-z]+/gi, "[^/]+");
  return new RegExp(`^${pattern}$`).test(path);
}

/** The files a script loads from its own folder tree, by following its relative imports. */
function withImports(entry, found = new Set()) {
  if (found.has(entry)) return found;
  found.add(entry);
  const source = readFileSync(join(ROOT, entry), "utf8");
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^import\s+)["'](\.{1,2}\/[^"']+)["']/gm)) {
    withImports(join(dirname(entry), match[1]), found);
  }
  return found;
}

const scratchDirs = [];
after(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true });
});

let signing;
before(async () => {
  signing = await testSigningKey();
});

function signJwt(payload) {
  const head = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${head}.${body}`;
  return `${data}.${createSign("RSA-SHA256").update(data).sign(signing.privateKey).toString("base64url")}`;
}

describe("MCP server card at /.well-known/mcp/server-card.json", () => {
  it("routes the card path to its built file as application/json, with no auth, before any route to a function", () => {
    const routes = config.routes;
    assert.ok(Array.isArray(routes));
    const errorAt = routes.findIndex((route) => route.handle === "error");
    assert.ok(errorAt > 0, "error handle");

    const matches = routes.filter((route) => typeof route.src === "string" && new RegExp(route.src).test(PATHNAME));
    assert.equal(matches.length, 1, "exactly one route matches the card path");
    const [route] = matches;
    const at = routes.indexOf(route);
    assert.ok(at < errorAt, "the card route is not an error route");
    assert.equal(at, routes.findIndex((r) => r.src === route.src), "it is the first route that matches");
    assert.equal(route.src, "^/\\.well-known/mcp/server-card\\.json$");
    assert.equal(route.dest, PATHNAME, "served from the static build, not a function");
    assert.doesNotMatch(route.dest, /^\/api(?:\/|$)/, "no function, so no auth runs");
    assert.equal(route.status ?? 200, 200, "200, not a redirect");
    assert.equal(header(route, "location"), undefined, "no redirect");
    assert.equal(route.has, undefined, "not conditional on a header or cookie");
    assert.equal(route.missing, undefined, "not conditional on a missing header or cookie");
    assert.equal(route.continue, undefined, "routing stops here");
    assert.equal(header(route, "content-type"), "application/json");
    assert.equal(route.check, true, "the route serves the built file");
    // Every route that sends a path to a function comes after it, or cannot match it.
    routes.forEach((other, index) => {
      if (typeof other.dest !== "string" || !other.dest.startsWith("/api/")) return;
      assert.ok(index > at || !new RegExp(other.src).test(PATHNAME), `${other.src} sends the card path to ${other.dest}`);
    });
    assert.equal(config.redirects, undefined, "no redirect rules");
  });

  it("is not caught by a rewrite, and /mcp and the OAuth discovery rewrites stay as they were", () => {
    const hits = config.rewrites.filter((rewrite) => sourceMatches(rewrite.source, PATHNAME));
    assert.deepEqual(hits, [], "no rewrite sends the card path to a function");
    assert.deepEqual(
      config.rewrites.filter((rewrite) => /^\/api\/hosted\?__route=(?:mcp|prm|oauth|oidc)$/.test(rewrite.destination)),
      [
        { source: "/mcp", destination: "/api/hosted?__route=mcp" },
        { source: "/.well-known/oauth-protected-resource", destination: "/api/hosted?__route=prm" },
        { source: "/.well-known/oauth-protected-resource/:extra*", destination: "/api/hosted?__route=prm" },
        { source: "/.well-known/oauth-authorization-server", destination: "/api/hosted?__route=oauth" },
        { source: "/.well-known/oauth-authorization-server/:extra*", destination: "/api/hosted?__route=oauth" },
        { source: "/.well-known/openid-configuration", destination: "/api/hosted?__route=oidc" },
        { source: "/.well-known/openid-configuration/:extra*", destination: "/api/hosted?__route=oidc" },
      ],
    );
    // No route catches /mcp or the OAuth discovery paths, so they still reach their rewrites.
    const errorAt = config.routes.findIndex((route) => route.handle === "error");
    for (const path of [
      "/mcp",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-authorization-server/mcp",
      "/.well-known/openid-configuration",
      "/.well-known/openid-configuration/mcp",
    ]) {
      const caught = config.routes.slice(0, errorAt).filter((route) => typeof route.src === "string" && new RegExp(route.src).test(path));
      assert.deepEqual(caught, [], `${path} is caught by a route`);
      assert.ok(config.rewrites.some((rewrite) => sourceMatches(rewrite.source, path)), `${path} still has its rewrite`);
    }
  });

  it("names Grill, the hosted endpoint and OAuth sign-in, in the approved wording", () => {
    assert.deepEqual(CARD, {
      serverInfo: { name: "grill", title: "Grill", version: "0.2.0" },
      description:
        "Grill your decisions: an independent judge that isn't grading its own work argues the strongest case against a decision or forecast. Sign-in uses OAuth.",
      transport: { type: "streamable-http", url: ENDPOINT },
      authentication: { required: true, schemes: ["oauth2"] },
    });
    assert.equal(BODY, JSON.stringify(CARD), "one fixed serialization");
    assert.ok(CARD.description.includes("an independent judge that isn't grading its own work"));
    assert.ok(config.rewrites.some((rewrite) => rewrite.source === new URL(ENDPOINT).pathname), "the endpoint is the /mcp rewrite");
    for (const [label, pattern] of [
      ["Pro", /\bPro\b/i],
      ["a price", /pric/i],
      ["a subscription", /subscri/i],
      ["catches more", /catch(?:es)? more/i],
      ["a dollar sign", /\$/],
      ["a cost", /\bcosts?\b/i],
      ["a claim or secret", /claim|secret|token|password|sk[-_]/i],
    ]) {
      assert.doesNotMatch(BODY, pattern, `the card names ${label}`);
    }
  });

  it("matches the name and version hosted /mcp reports on initialize", async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    assert.equal(CARD.serverInfo.version, pkg.version, "the card version is the package version");
    resetHostedCaches();
    const issuer = "https://clerk.example.test";
    const env = {
      GRILL_HOSTED: "on",
      CLERK_ISSUER: issuer,
      CLERK_JWKS_URL: `${issuer}/jwks.json`,
      CLERK_SECRET_KEY: "sk_test_clerk",
      UPSTASH_REDIS_REST_URL: "https://redis.example.test",
      UPSTASH_REDIS_REST_TOKEN: "redis-token",
    };
    const memory = createMemoryRedis();
    const deps = {
      env,
      fetch: async (url) => {
        if (String(url) === env.CLERK_JWKS_URL) return Response.json({ keys: [signing.jwk] });
        throw new Error(`unexpected fetch ${url}`);
      },
      redis: async (args) => memory.command(args),
    };
    const token = signJwt({ iss: issuer, sub: "user_card", aud: ENDPOINT, exp: Math.floor(Date.now() / 1000) + 3600 });
    const res = await handleMcp(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": "card-test" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "card-test", version: "1" } },
        }),
      }),
      deps,
    );
    assert.equal(res.status, 200);
    const { result } = await res.json();
    assert.equal(result.serverInfo.name, CARD.serverInfo.name);
    assert.equal(result.serverInfo.title, CARD.serverInfo.title);
    assert.equal(result.serverInfo.version, CARD.serverInfo.version);
    resetHostedCaches();
  });

  it("the site build writes exactly the card, valid JSON, with no trailing newline", () => {
    const dir = mkdtempSync(join(tmpdir(), "grill-server-card-"));
    scratchDirs.push(dir);
    cpSync(join(ROOT, "site"), join(dir, "site"), { recursive: true });
    cpSync(join(ROOT, "data"), join(dir, "data"), { recursive: true });
    for (const file of withImports("scripts/build-site.mjs")) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      cpSync(join(ROOT, file), join(dir, file));
    }
    execFileSync(process.execPath, [join(dir, "scripts", "build-site.mjs")], { stdio: "pipe" });
    const body = readFileSync(join(dir, "_site", ".well-known", "mcp", "server-card.json"));
    assert.equal(body.toString("utf8"), BODY);
    assert.equal(body.length, Buffer.byteLength(BODY));
    assert.deepEqual(JSON.parse(body.toString("utf8")), CARD);
    assert.equal(body.toString("utf8"), body.toString("utf8").trim(), "no leading or trailing whitespace");
  });
});
