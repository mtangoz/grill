// Hosted chat only: when the assistant grilled a plan it wrote and the verdict is weak,
// it must give its own updated call after the run note, instead of repeating Grill's
// closing line as a menu. The installed local tool and local server instructions stay as they were.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGrillTools } from "../server/index.mjs";
import {
  HOSTED_INSTRUCTIONS,
  HOSTED_OPENING,
  HOSTED_OWN_PLAN_HANDOFF,
  HOSTED_REQUIRED_QUESTION,
  LOCAL_ONLY_REQUIRED_QUESTION,
  hostedTools,
} from "./hostedCore.mjs";
import { CLOSING_ASK, CLOSING_ASK_DEEPEN, OWN_PLAN_RULE, SCOPE_GUARD, SOLID_LOOP_RULE } from "./judgeCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SERVER = join(ROOT, "server", "index.mjs");

const HOSTED_INSTRUCTIONS_EXCEPTION =
  "Do not add a required question, a fact list, a confidence question, or a line of your own, except your own updated recommendation and What Grill changed section after the run note when the rule above applies.";

const hostedGrill = () => hostedTools().find((tool) => tool.name === "grill").description;

function countOf(text, needle) {
  return String(text).split(needle).length - 1;
}

function wordsBefore(text, needle) {
  const at = String(text).indexOf(needle);
  assert.notEqual(at, -1, needle);
  const before = String(text).slice(0, at).trim();
  return before ? before.split(/\s+/).length : 0;
}

function localInstructions(clientInfo) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: { PATH: process.env.PATH, GRILL_KEY_FILE: join(tmpdir(), "grill-tests-no-key-file", "key") },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("timed out waiting for initialize"));
    }, 4_000);
    child.stderr.on("data", () => {});
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      clearTimeout(timer);
      child.kill();
      try {
        resolve(JSON.parse(buffer.slice(0, nl)).result.instructions);
      } catch (error) {
        reject(error);
      }
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo },
      })}\n`,
    );
  });
}

describe("hosted verdict handoff for a plan the assistant wrote", () => {
  it("keeps the handoff sentence exact, and only on the hosted surfaces", () => {
    assert.equal(
      HOSTED_OWN_PLAN_HANDOFF,
      "If the subject is a plan or recommendation you wrote and the verdict is Shaky or Doesn't hold up: show Grill's text as written, including its closing line once, then after the run note add your own updated recommendation as one clear call (keep it, change it to X, or drop it), labelled as yours, then your What Grill changed section. If you then revise and grill again, still give that updated call first. Revising your own plan is not starting the decision. The closing line is there for the user to use if they want more; do not repeat it back to the user as a menu.",
    );
    const description = hostedGrill();
    assert.equal(countOf(description, HOSTED_OWN_PLAN_HANDOFF), 1);
    assert.equal(countOf(HOSTED_INSTRUCTIONS, HOSTED_OWN_PLAN_HANDOFF), 1);
    assert.ok(description.startsWith(`${HOSTED_OPENING} ${HOSTED_OWN_PLAN_HANDOFF} `), description.slice(0, 200));
    assert.ok(
      HOSTED_INSTRUCTIONS.startsWith(
        `Grill sends the decision as the person stated it to an outside judge picked by openrouter/auto. ${HOSTED_OWN_PLAN_HANDOFF} `,
      ),
      HOSTED_INSTRUCTIONS.slice(0, 200),
    );
    assert.ok(wordsBefore(description, HOSTED_OWN_PLAN_HANDOFF) < 120, wordsBefore(description, HOSTED_OWN_PLAN_HANDOFF));
    assert.ok(wordsBefore(HOSTED_INSTRUCTIONS, HOSTED_OWN_PLAN_HANDOFF) < 120, wordsBefore(HOSTED_INSTRUCTIONS, HOSTED_OWN_PLAN_HANDOFF));
  });

  it("names the exception on each hosted surface, after the handoff", () => {
    const description = hostedGrill();
    assert.equal(HOSTED_REQUIRED_QUESTION, "Do not add a required question, except your own updated recommendation and What Grill changed section after the run note when the rule above applies.");
    assert.equal(countOf(description, HOSTED_REQUIRED_QUESTION), 1);
    assert.equal(countOf(description, LOCAL_ONLY_REQUIRED_QUESTION), 0);
    assert.ok(description.indexOf(HOSTED_OWN_PLAN_HANDOFF) < description.indexOf(HOSTED_REQUIRED_QUESTION));
    assert.equal(countOf(HOSTED_INSTRUCTIONS, HOSTED_INSTRUCTIONS_EXCEPTION), 1);
    assert.equal(
      countOf(HOSTED_INSTRUCTIONS, "Do not add a required question, a fact list, a confidence question, or a line of your own."),
      0,
    );
    assert.ok(HOSTED_INSTRUCTIONS.indexOf(HOSTED_OWN_PLAN_HANDOFF) < HOSTED_INSTRUCTIONS.indexOf(HOSTED_INSTRUCTIONS_EXCEPTION));
  });

  it("keeps the existing own-plan, solid-loop and scope rules word for word on the hosted surfaces", () => {
    const description = hostedGrill();
    for (const [where, text] of [
      ["hosted grill tool", description],
      ["hosted instructions", HOSTED_INSTRUCTIONS],
    ]) {
      assert.ok(text.includes(OWN_PLAN_RULE), where);
      assert.ok(text.includes(SOLID_LOOP_RULE), where);
      assert.ok(text.includes(SCOPE_GUARD), where);
    }
  });

  it("leaves the installed local grill description and local server instructions unchanged", async () => {
    const known = buildGrillTools({ checkOn: true })[0].description;
    const guessed = buildGrillTools({ checkOn: false, authorGuessed: true })[0].description;
    const knownInstructions = await localInstructions({ name: "claude-ai", version: "1.0.0" });
    const guessedInstructions = await localInstructions({ name: "unknown-client", version: "1.0.0" });
    for (const [where, text] of [
      ["installed grill tool", known],
      ["installed grill tool (author guessed)", guessed],
      ["local server instructions (author known)", knownInstructions],
      ["local server instructions (author guessed)", guessedInstructions],
    ]) {
      assert.equal(text.includes(HOSTED_OWN_PLAN_HANDOFF), false, where);
      assert.equal(text.includes(HOSTED_REQUIRED_QUESTION), false, where);
      assert.equal(text.includes(HOSTED_INSTRUCTIONS_EXCEPTION), false, where);
      assert.equal(text.includes("when the rule above applies"), false, where);
    }
    assert.equal(countOf(known, LOCAL_ONLY_REQUIRED_QUESTION), 1);
    assert.equal(countOf(guessed, LOCAL_ONLY_REQUIRED_QUESTION), 1);
    assert.match(knownInstructions, /Do not add a required question, a fact list, or a confidence question\./);
    assert.match(guessedInstructions, /Do not add a required question, a fact list, or a confidence question\./);
  });

  it("leaves the user-facing closing line unchanged", () => {
    assert.equal(CLOSING_ASK, "Say 'more', 'options', or your call.");
    assert.equal(CLOSING_ASK_DEEPEN, "Say 'more', 'options', 'deepen', or your call.");
    assert.ok(hostedGrill().includes(CLOSING_ASK));
    assert.ok(buildGrillTools({ checkOn: true })[0].description.includes(CLOSING_ASK));
  });
});
