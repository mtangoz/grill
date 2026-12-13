// Glama, the MCP Registry and awesome-lists show the top of this README.
// The one-click ChatGPT plugin link has to be in that first screen, ahead of
// every other setup link. The demo and the listing badges are not setup links.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = "https://chatgpt.com/plugins/plugin_asdk_app_6aef6b791f688191b96b9f4c2c0b1cf5";

function read(path) {
  return readFileSync(join(ROOT, path), "utf8");
}

/** The Claude one-click connector URL, as site/start.html already publishes it. */
function claudeConnectorUrl(startHtml) {
  const match = startHtml.match(/<a href="(https:\/\/claude\.ai\/customize\/connectors\?[^"]+)">Add Grill to Claude<\/a>/);
  assert.ok(match, "site/start.html publishes the Claude one-click connector link");
  return match[1].replaceAll("&amp;", "&");
}

/**
 * Index of url where the next character ends it. A shorter address must not
 * match a longer path: https://grillyour.ai is the setup guide, not the demo.
 */
function indexOfUrl(text, url) {
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(url, from);
    if (at === -1) return -1;
    const next = text[at + url.length] ?? "";
    if (next === "" || /[\s).,;]/.test(next)) return at;
    from = at + url.length;
  }
  return -1;
}

describe("README top links", () => {
  it("puts the ChatGPT plugin URL in the first 12 lines, before any other setup link", () => {
    const readme = read("README.md");
    const head = readme.split("\n").slice(0, 12).join("\n");
    const claude = claudeConnectorUrl(read("site/start.html"));
    const pluginAt = indexOfUrl(head, PLUGIN);
    assert.ok(pluginAt !== -1, "the first 12 lines contain the ChatGPT plugin URL");

    // Setup links connect or install Grill. The demo, the logo and the badges do not.
    const setup = [
      ["ChatGPT plugin", PLUGIN, false],
      ["Claude connector", claude, false],
      ["Connect", "#set-up", false],
      ["hosted connector", "https://grillyour.ai/mcp", false],
      ["start page", "https://grillyour.ai/start", false],
      ["setup guide", "https://grillyour.ai", false],
      // Query strings follow these prefixes, so the address does not end at the prefix.
      ["Cursor install", "https://cursor.com/en/install-mcp", true],
      ["VS Code install", "https://insiders.vscode.dev/redirect/mcp/", true],
    ]
      .map(([name, url, prefix]) => ({ name, url, at: prefix ? head.indexOf(url) : indexOfUrl(head, url) }))
      .filter((link) => link.at !== -1)
      .sort((a, b) => a.at - b.at);

    assert.ok(setup.length > 0, "the first 12 lines contain a setup link");
    assert.equal(
      setup[0].url,
      PLUGIN,
      `the first setup link is ${setup[0].name}, and the ChatGPT plugin URL has to come first`,
    );
    assert.ok(
      setup.every((link) => link.at >= pluginAt),
      "the ChatGPT plugin URL appears before any other setup link",
    );

    const claudeAt = indexOfUrl(head, claude);
    const demoAt = indexOfUrl(head, "https://grillyour.ai/demo/");
    const connectAt = indexOfUrl(head, "#set-up");
    assert.ok(claudeAt > pluginAt, "the Claude one-click link follows the ChatGPT plugin link");
    assert.ok(demoAt > claudeAt && connectAt > demoAt, "the demo and Connect stay after the ChatGPT and Claude links");

    const claudeBullet = readme.split("\n").find((line) => line.startsWith("- **Claude.ai**")) ?? "";
    const chatgptBullet = readme.split("\n").find((line) => line.startsWith("- **ChatGPT**")) ?? "";
    assert.ok(claudeBullet.includes(claude), "the Set up Claude bullet keeps the same one-click URL");
    assert.ok(chatgptBullet.includes(`[Add Grill to ChatGPT](${PLUGIN})`), "the Set up ChatGPT bullet keeps the plugin link");
  });
});
