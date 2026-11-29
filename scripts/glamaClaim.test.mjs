// Glama claims the hosted connector by fetching this public JSON from under /mcp. The body is
// the claim and nothing else, served as application/json with no auth and no redirect. The
// route has to answer before the /mcp rewrite and its OAuth discovery, and leave both as they were.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PATHNAME = "/mcp/.well-known/glama.json";
const BODY = '{"$schema":"https://glama.ai/mcp/schemas/connector.json","claim":"glama_claim_u8q92pgpzX_SmH4dkc5wJaj5Jr9LQBxK"}';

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

describe("Glama connector claim at /mcp/.well-known/glama.json", () => {
  it("routes the claim path to its built file as application/json, with no auth, before the page routes", () => {
    const routes = config.routes;
    assert.ok(Array.isArray(routes));
    const errorAt = routes.findIndex((route) => route.handle === "error");
    assert.ok(errorAt > 0, "error handle");

    const before = routes.slice(0, errorAt).filter((route) => typeof route.src === "string" && new RegExp(route.src).test(PATHNAME));
    assert.equal(before.length, 1, "exactly one route before the error handle matches the claim path");
    const [route] = before;
    assert.equal(routes.indexOf(route), routes.findIndex((r) => r.src === route.src), "it is the first route that matches");
    assert.equal(route.dest, PATHNAME, "served from the static build, not a function");
    assert.doesNotMatch(route.dest, /^\/api\//, "no function, so no auth runs");
    assert.equal(route.status ?? 200, 200, "200, not a redirect");
    assert.equal(header(route, "location"), undefined, "no redirect");
    assert.equal(route.has, undefined, "not conditional on a header or cookie");
    assert.equal(route.missing, undefined, "not conditional on a missing header or cookie");
    assert.equal(header(route, "content-type"), "application/json");
    assert.equal(route.check, true, "the route serves the built file");
  });

  it("is not caught by the /mcp rewrite or the OAuth discovery rewrites, which stay as they were", () => {
    const hits = config.rewrites.filter((rewrite) => sourceMatches(rewrite.source, PATHNAME));
    assert.deepEqual(hits, [], "no rewrite sends the claim path to a function");
    const mcp = config.rewrites.filter((rewrite) => rewrite.destination.includes("__route=mcp"));
    assert.deepEqual(mcp, [{ source: "/mcp", destination: "/api/hosted?__route=mcp" }]);
    assert.ok(sourceMatches("/mcp", "/mcp") && !sourceMatches("/mcp", PATHNAME));
    for (const [source, route] of [
      ["/.well-known/oauth-protected-resource", "prm"],
      ["/.well-known/oauth-protected-resource/:extra*", "prm"],
      ["/.well-known/oauth-authorization-server", "oauth"],
      ["/.well-known/oauth-authorization-server/:extra*", "oauth"],
      ["/.well-known/openid-configuration", "oidc"],
      ["/.well-known/openid-configuration/:extra*", "oidc"],
    ]) {
      assert.ok(
        config.rewrites.some((rewrite) => rewrite.source === source && rewrite.destination === `/api/hosted?__route=${route}`),
        `${source} still goes to ${route}`,
      );
    }
    assert.ok(sourceMatches("/.well-known/oauth-protected-resource/:extra*", "/.well-known/oauth-protected-resource/mcp"));
    // /mcp itself matches no static route before the error handle, so it still reaches the rewrite.
    const errorAt = config.routes.findIndex((route) => route.handle === "error");
    const mcpRoutes = config.routes.slice(0, errorAt).filter((route) => typeof route.src === "string" && new RegExp(route.src).test("/mcp"));
    assert.deepEqual(mcpRoutes, []);
  });

  it("the site build writes exactly the claim, valid JSON, with no trailing whitespace", () => {
    const dir = mkdtempSync(join(tmpdir(), "grill-glama-claim-"));
    scratchDirs.push(dir);
    cpSync(join(ROOT, "site"), join(dir, "site"), { recursive: true });
    cpSync(join(ROOT, "data"), join(dir, "data"), { recursive: true });
    for (const file of withImports("scripts/build-site.mjs")) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      cpSync(join(ROOT, file), join(dir, file));
    }
    execFileSync(process.execPath, [join(dir, "scripts", "build-site.mjs")], { stdio: "pipe" });
    const body = readFileSync(join(dir, "_site", "mcp", ".well-known", "glama.json"));
    assert.equal(body.toString("utf8"), BODY);
    assert.equal(body.length, Buffer.byteLength(BODY));
    assert.deepEqual(JSON.parse(body.toString("utf8")), {
      $schema: "https://glama.ai/mcp/schemas/connector.json",
      claim: "glama_claim_u8q92pgpzX_SmH4dkc5wJaj5Jr9LQBxK",
    });
    assert.equal(/\s/u.test(body.toString("utf8")), false);
  });
});
