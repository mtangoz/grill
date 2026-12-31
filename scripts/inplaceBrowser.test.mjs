// Headless browser check: the real /decisions and /account pages, with their CSP,
// save through the inline script and do not reload.
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { createHash, createSign, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { handleAccount, handleDecisions, handleMcp, resetHostedCaches } from "../api/_hosted.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import { CLAUDE_WEB_REDIRECT, createMemoryRedis } from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";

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
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      return Response.json({
        id: "user_invitee",
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: "invitee@example.com", verification: { status: "verified" } }],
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
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory };
}

function sessionCookie() {
  return signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 });
}

function storedAccount(ctx) {
  const scan = ctx.memory.command(["SCAN", "0", "MATCH", "grill:hosted:acct:*", "COUNT", "100"]);
  const key = scan?.[1]?.[0];
  return key ? JSON.parse(ctx.memory.command(["GET", key])) : null;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function startApp(ctx) {
  const server = createServer(async (req, res) => {
    try {
      const host = req.headers.host || "127.0.0.1";
      const url = `http://${host}${req.url}`;
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value == null || key === "host") continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
      const request = new Request(url, { method: req.method, headers, body });
      const path = new URL(url).pathname;
      const response = path === "/account" ? await handleAccount(request, ctx) : await handleDecisions(request, ctx);
      res.statusCode = response.status;
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie") res.appendHeader("set-cookie", value);
        else res.setHeader(key, value);
      });
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.statusCode = 500;
      res.end(String(error?.message || error));
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function waitForDebugger(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return res.json();
    } catch {
      // Chrome is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Chrome debugger did not start");
}

function openSocket(url) {
  if (typeof WebSocket === "function") return Promise.resolve(new WebSocket(url));
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: parsed.hostname, port: Number(parsed.port) });
    const listeners = { open: [], message: [], error: [], close: [] };
    let buffer = Buffer.alloc(0);
    let opened = false;
    const api = {
      addEventListener(type, fn) {
        listeners[type]?.push(fn);
      },
      removeEventListener(type, fn) {
        if (!listeners[type]) return;
        listeners[type] = listeners[type].filter((item) => item !== fn);
      },
      send(text) {
        const payload = Buffer.from(String(text));
        const mask = randomBytes(4);
        const masked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
        let header;
        if (payload.length < 126) {
          header = Buffer.from([0x81, 0x80 | payload.length]);
        } else if (payload.length < 65536) {
          header = Buffer.alloc(4);
          header[0] = 0x81;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(payload.length, 2);
        } else {
          header = Buffer.alloc(10);
          header[0] = 0x81;
          header[1] = 0x80 | 127;
          header.writeBigUInt64BE(BigInt(payload.length), 2);
        }
        socket.write(Buffer.concat([header, mask, masked]));
      },
      close() {
        socket.end();
      },
    };
    const emit = (type, event) => {
      for (const fn of listeners[type] || []) fn(event);
    };
    socket.on("error", (error) => {
      emit("error", error);
      if (!opened) reject(error);
    });
    socket.on("connect", () => {
      const key = randomBytes(16).toString("base64");
      socket.write(
        `GET ${parsed.pathname}${parsed.search} HTTP/1.1\r\nHost: ${parsed.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
      const expected = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!opened) {
          const end = buffer.indexOf("\r\n\r\n");
          if (end < 0) return;
          const head = buffer.subarray(0, end).toString("utf8");
          buffer = buffer.subarray(end + 4);
          if (!head.includes(" 101 ") || !head.toLowerCase().includes(expected.toLowerCase())) {
            reject(new Error("Chrome debugger refused the websocket"));
            socket.destroy();
            return;
          }
          opened = true;
          emit("open", {});
          resolve(api);
        }
        while (buffer.length >= 2) {
          const opcode = buffer[0] & 0x0f;
          const masked = (buffer[1] & 0x80) !== 0;
          let length = buffer[1] & 0x7f;
          let offset = 2;
          if (length === 126) {
            if (buffer.length < 4) return;
            length = buffer.readUInt16BE(2);
            offset = 4;
          } else if (length === 127) {
            if (buffer.length < 10) return;
            length = Number(buffer.readBigUInt64BE(2));
            offset = 10;
          }
          const maskOffset = masked ? 4 : 0;
          if (buffer.length < offset + maskOffset + length) return;
          let payload = buffer.subarray(offset + maskOffset, offset + maskOffset + length);
          if (masked) {
            const mask = buffer.subarray(offset, offset + 4);
            payload = Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]));
          }
          buffer = buffer.subarray(offset + maskOffset + length);
          if (opcode === 1) emit("message", { data: payload.toString("utf8") });
          else if (opcode === 8) {
            emit("close", {});
            socket.end();
          } else if (opcode === 9) {
            const mask = randomBytes(4);
            const masked = Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]));
            socket.write(Buffer.concat([Buffer.from([0x8a, 0x80 | payload.length]), mask, masked]));
          }
        }
      });
    });
  });
}

async function withBrowser(run) {
  const profile = mkdtempSync(join(tmpdir(), "grill-chrome-"));
  const port = 9400 + Math.floor(Math.random() * 400);
  const child = spawn(
    "google-chrome",
    ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  try {
    const version = await waitForDebugger(port);
    const socket = await openSocket(version.webSocketDebuggerUrl);
    if (typeof WebSocket === "function" && socket instanceof WebSocket) {
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve);
        socket.addEventListener("error", reject);
      });
    }
    let seq = 0;
    const send = (method, params = {}, sessionId = "") =>
      new Promise((resolve, reject) => {
        const id = ++seq;
        const onMessage = (event) => {
          const message = JSON.parse(String(event.data));
          if (message.id !== id) return;
          socket.removeEventListener("message", onMessage);
          if (message.error) reject(new Error(`${method}: ${message.error.message}`));
          else resolve(message.result);
        };
        socket.addEventListener("message", onMessage);
        socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });
    await run(send);
    socket.close();
  } finally {
    child.kill("SIGKILL");
    await new Promise((resolve) => {
      if (child.exitCode != null) resolve();
      else child.once("exit", resolve);
    });
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      // Chrome can leave the profile busy for a moment after exit.
    }
  }
}

async function visit(send, url, cookie) {
  const target = await send("Target.createTarget", { url: "about:blank" });
  const attached = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
  const sessionId = attached.sessionId;
  const page = (method, params = {}) => send(method, params, sessionId);
  await page("Network.enable");
  await page("Page.enable");
  await page("Runtime.enable");
  await page("Network.setCookie", { name: "__session", value: cookie, url: new URL(url).origin, path: "/" });
  await page("Page.navigate", { url });
  await page("Runtime.evaluate", {
    expression:
      "document.readyState === 'complete' ? true : new Promise((resolve) => window.addEventListener('load', () => resolve(true)))",
    awaitPromise: true,
  });
  return page;
}

async function evaluate(page, expression) {
  const result = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "evaluate failed");
  return result.result?.value;
}

describe("in-place saves in a browser", { concurrency: false }, () => {
  it("posts urlencoded fields through the inline script, under the page CSP, without a reload", async () => {
    resetHostedCaches();
    const ctx = world();
    const server = await startApp(ctx);
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    const cookie = sessionCookie();
    try {
      const decisions = await fetch(`${origin}/decisions`, { headers: { cookie: `__session=${cookie}` } });
      assert.equal(decisions.status, 200);
      assert.match(decisions.headers.get("content-security-policy") || "", /default-src 'none'/);
      assert.match(decisions.headers.get("content-security-policy") || "", /connect-src 'self'/);
      const account = await fetch(`${origin}/account`, { headers: { cookie: `__session=${cookie}` } });
      assert.equal(account.status, 200);
      assert.match(account.headers.get("content-security-policy") || "", /connect-src 'self'/);
      assert.match(await account.clone().text(), /name="page"/);

      await withBrowser(async (send) => {
        const decisionsPage = await visit(send, `${origin}/decisions`, cookie);
        const decisionsSaved = await evaluate(
          decisionsPage,
          `(() => {
            window.__grillLoads = (window.__grillLoads || 0) + 1;
            const settings = document.querySelector("details.settings");
            if (settings) settings.open = true;
            const form = document.querySelector('form input[name="action"][value="records"]')?.form;
            const button = form && form.querySelector('button[name="value"][value="keep"]');
            if (!form || !button) return Promise.resolve("missing decisions form");
            button.click();
            return new Promise((resolve) => {
              const start = Date.now();
              const tick = () => {
                const text = document.querySelector("main")?.innerText || "";
                if (text.includes("Saved.")) resolve("saved");
                else if (Date.now() - start > 8000) resolve(text.slice(0, 400));
                else setTimeout(tick, 100);
              };
              tick();
            });
          })()`,
        );
        assert.equal(decisionsSaved, "saved");
        assert.equal(await evaluate(decisionsPage, "window.__grillLoads"), 1);
        assert.equal(storedAccount(ctx)?.records, "keep");
        const recordsLine = await evaluate(
          decisionsPage,
          `(() => { const settings = document.querySelector("details.settings"); if (settings) settings.open = true; return document.querySelector("main")?.innerText || ""; })()`,
        );
        assert.match(recordsLine, /Records are on/);

        const accountPage = await visit(send, `${origin}/account`, cookie);
        assert.match(await evaluate(accountPage, "location.pathname + ' ' + (document.querySelector('h1')?.textContent || '')"), /\/account/);
        assert.equal(await evaluate(accountPage, "document.querySelector('#records form').getAttribute('action')"), "/account");
        const accountSaved = await evaluate(
          accountPage,
          `(() => {
            window.__grillLoads = (window.__grillLoads || 0) + 1;
            const form = document.querySelector("#records form");
            const button = form && form.querySelector('button[name="value"][value="off"]');
            if (!form || !button) return Promise.resolve("missing account form");
            if (!form.querySelector('input[name="page"]')) return Promise.resolve("missing page field");
            button.click();
            return new Promise((resolve) => {
              const start = Date.now();
              const tick = () => {
                const text = document.querySelector("main")?.innerText || "";
                if (text.includes("Decision records are off")) resolve("saved");
                else if (Date.now() - start > 8000) resolve(document.title + " | " + location.href + " | " + (form.getAttribute("action") || "") + " | " + text.slice(0, 500));
                else setTimeout(tick, 100);
              };
              tick();
            });
          })()`,
        );
        assert.equal(accountSaved, "saved");
        assert.equal(await evaluate(accountPage, "window.__grillLoads"), 1);
        assert.equal(storedAccount(ctx)?.records, "off");
      });
    } finally {
      server.close();
    }
  });

  it("shows the look-back card layout and saves Win in place", async () => {
    resetHostedCaches();
    const fake = await startFakeOpenRouter();
    const ctx = world();
    const server = await startApp(ctx);
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    const cookie = sessionCookie();
    const token = signJwt({
      iss: "https://clerk.example.test",
      sub: "user_invitee",
      aud: "https://mcp.example/mcp",
      exp: Math.floor(Date.now() / 1000) + 3600,
      redirect_uri: CLAUDE_WEB_REDIRECT,
    });
    const chat = async (name, args) => {
      const res = await handleMcp(
        new Request("https://mcp.example/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        }),
        { ...ctx, judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now: Date.parse("2026-01-01T15:00:00Z") },
      );
      return res.json();
    };
    try {
      const grilled = await chat("grill", {
        subject: "Decision: Should the team hire a contractor or keep the work in house?\n1. Hire a contractor\n2. Keep the work in house\nI'm 60% sure.",
        keep_records: true,
        quality_check: false,
      });
      assert.equal(grilled.result?.isError, false, grilled.result?.content?.[0]?.text || "");
      const decided = await chat("grill_decided", { decided: "Hire a contractor, because the trial finished" });
      assert.equal(decided.result?.isError, false, decided.result?.content?.[0]?.text || "");
      await withBrowser(async (send) => {
        const page = await visit(send, `${origin}/decisions`, cookie);
        const layout = await evaluate(
          page,
          `(() => {
            const card = document.querySelector("details.grill-card");
            if (card) card.open = true;
            const text = document.querySelector("main")?.innerText || "";
            const titles = document.querySelectorAll("details.grill-card > summary .record-title").length;
            const note = document.querySelector('input[name="note"]');
            return {
              titles,
              text,
              note: Boolean(note),
              held: text.includes("Held up"),
              how: text.includes("How did it go?"),
              more: Boolean(document.querySelector("details.card-more")),
            };
          })()`,
        );
        assert.equal(layout.titles, 1);
        assert.equal(layout.how, true);
        assert.equal(layout.more, true);
        assert.equal(layout.held, false);
        assert.equal(layout.note, false);
        assert.match(layout.text, /Decision/);
        assert.match(layout.text, /Options/);
        assert.match(layout.text, /Why/);
        const saved = await evaluate(
          page,
          `(() => {
            window.__grillLoads = (window.__grillLoads || 0) + 1;
            const button = document.querySelector('form input[name="action"][value="result"]')?.form?.querySelector('button[name="value"][value="win"]');
            if (!button) return Promise.resolve("missing win");
            button.click();
            return new Promise((resolve) => {
              const start = Date.now();
              const tick = () => {
                const note = document.querySelector('input[name="note"]');
                if (note) resolve("saved");
                else if (Date.now() - start > 8000) resolve(document.querySelector("main")?.innerText?.slice(0, 400) || "timeout");
                else setTimeout(tick, 100);
              };
              tick();
            });
          })()`,
        );
        assert.equal(saved, "saved");
        assert.equal(await evaluate(page, "window.__grillLoads"), 1);
      });
    } finally {
      server.close();
      await fake.close();
    }
  });
});
