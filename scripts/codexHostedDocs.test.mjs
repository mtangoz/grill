// Codex can add a remote MCP server with no key. Grill has not verified that
// hosted route yet, so the README and the any-app guide have to say so, and
// they have to name the current Codex commands.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");

const ADD = "codex mcp add grill --url https://grillyour.ai/mcp";
const LOGIN = "codex mcp login grill";
const LINE = "No key: hosted connector (not verified)";

function readmeCodexSection(readme) {
  const start = readme.indexOf("### Cursor, VS Code, Codex, Gemini CLI, or any app that runs MCP servers");
  const end = readme.indexOf("### Claude Code");
  assert.ok(start !== -1, "the README has the Cursor, VS Code, Codex section");
  assert.ok(end > start, "the Codex section comes before Claude Code");
  return readme.slice(start, end);
}

describe("Codex hosted connector docs", () => {
  it("pins the Codex hosted commands and the words not verified in the README and ANY-APP", () => {
    const section = readmeCodexSection(read("README.md"));
    const anyApp = read("docs/ANY-APP.md");

    for (const [file, text] of [
      ["README.md Codex section", section],
      ["docs/ANY-APP.md", anyApp],
    ]) {
      assert.ok(text.includes(LINE), `${file} has the no-key hosted connector line`);
      assert.ok(text.includes(ADD), `${file} has ${ADD}`);
      assert.ok(text.includes(LOGIN), `${file} has ${LOGIN}`);
      assert.match(text, /not verified/, `${file} says not verified`);
      assert.match(text, /Independence not verified/, `${file} says Codex verdicts may show Independence not verified`);
      assert.match(text, /email you signed up with/, `${file} says to sign in with the signup email`);
    }
  });

  it("keeps the local Codex npx config, and leaves /start without the unverified Codex commands", () => {
    const anyApp = read("docs/ANY-APP.md");
    assert.match(anyApp, /\[mcp_servers\.grill\]/);
    assert.match(anyApp, /GRILL_AUTHOR = "openai"/);
    const start = read("site/start.html");
    assert.doesNotMatch(start, /codex mcp add/);
    assert.doesNotMatch(start, /codex mcp login/);
    assert.doesNotMatch(start, /No key: hosted connector \(not verified\)/);
  });
});
