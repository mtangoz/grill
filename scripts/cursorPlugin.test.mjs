// Cursor Marketplace plugin. A single-plugin repo keeps one manifest at
// .cursor-plugin/plugin.json and does not add .cursor-plugin/marketplace.json.
// Spec read for this test:
//   https://cursor.com/docs/plugins
//   https://cursor.com/docs/reference/plugins
//   https://cursor.com/docs/mcp
//   https://github.com/cursor/plugin-template (README, plugins/starter-advanced)
//   https://github.com/cursor/plugins/blob/main/schemas/plugin.schema.json
// The schema rejects unknown manifest keys. Published remote plugins (gmail, nansen)
// name the HTTP transport "http" and point mcpServers at ./mcp.json. Cursor's docs
// call that same URL transport Streamable HTTP. The Agent Plugins mcp schema's
// "streamable-http" type is the other plugin format, so this test does not require it.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOSTED = "https://grillyour.ai/mcp";
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// plugin.schema.json sets additionalProperties: false. A key outside this list fails review.
const MANIFEST_KEYS = new Set([
  "name",
  "displayName",
  "description",
  "version",
  "minClientVersions",
  "author",
  "publisher",
  "homepage",
  "repository",
  "license",
  "logo",
  "keywords",
  "category",
  "tags",
  "commands",
  "agents",
  "skills",
  "rules",
  "hooks",
  "variables",
  "mcpServers",
]);
// Fields that would put a key, token, header or env secret in the plugin.
const SECRET_KEYS = /^(headers|env|envfile|auth|apikey|api_key|api-key|token|authorization|secret|password|bearer|variables|client_secret)$/i;

const read = (path) => readFileSync(join(ROOT, path), "utf8");
const json = (path) => JSON.parse(read(path));

/** YAML frontmatter fields. Skill files in this repo keep each field on one line. */
function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, "SKILL.md opens with YAML frontmatter");
  const fields = {};
  for (const line of match[1].split("\n")) {
    const sep = line.indexOf(":");
    if (sep === -1) continue;
    fields[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
  }
  return fields;
}

/** Manifest path, resolved inside the repo. Rejects absolute paths and "..". */
function repoPath(value) {
  assert.equal(typeof value, "string");
  assert.equal(value.startsWith("http://") || value.startsWith("https://"), false);
  const relative = value.replace(/^\.\//, "");
  const resolved = normalize(join(ROOT, relative));
  assert.equal(resolved === ROOT || resolved.startsWith(`${ROOT}/`), true, value);
  return resolved;
}

function walkKeys(value, path, hits) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => walkKeys(item, `${path}[${i}]`, hits));
    return;
  }
  for (const [key, inner] of Object.entries(value)) {
    if (SECRET_KEYS.test(key)) hits.push(`${path}.${key}`);
    walkKeys(inner, `${path}.${key}`, hits);
  }
}

describe("Cursor Marketplace plugin", () => {
  it("plugin.json is valid, named grill, and matches package.json", () => {
    const manifestPath = join(ROOT, ".cursor-plugin/plugin.json");
    assert.equal(existsSync(manifestPath), true, ".cursor-plugin/plugin.json is missing");
    const plugin = json(".cursor-plugin/plugin.json");
    const pkg = json("package.json");
    for (const key of Object.keys(plugin)) assert.equal(MANIFEST_KEYS.has(key), true, `unknown manifest key ${key}`);
    assert.equal(plugin.name, "grill");
    assert.match(plugin.name, KEBAB);
    assert.equal(plugin.displayName, "Grill");
    assert.equal(plugin.version, pkg.version);
    assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
    assert.equal(plugin.license, "MIT");
    assert.equal(typeof plugin.description, "string");
    assert.ok(plugin.description.length > 0);
    assert.ok(Array.isArray(plugin.keywords) && plugin.keywords.length > 0);
    assert.ok(plugin.keywords.every((word) => typeof word === "string" && word.length > 0));
    assert.equal(typeof plugin.author?.name, "string");
    assert.ok(plugin.author.name.length > 0);
    assert.equal(plugin.repository, "https://github.com/mtangoz/grill");
    assert.equal(plugin.homepage, "https://grillyour.ai");
    // A published Cursor plugin is also listed for Grok Bot. Do not hide that client.
    for (const client of ["grokbot", "sand"]) {
      assert.notEqual(plugin.minClientVersions?.[client], "never", client);
    }
    assert.equal(plugin.variables, undefined, "the hosted server takes no API key variable");
  });

  it("the description names an independent judge and does not overclaim", () => {
    const { description } = json(".cursor-plugin/plugin.json");
    assert.ok(description.includes("independent judge that isn't grading its own work"));
    assert.doesNotMatch(description, /catches more/i);
    assert.doesNotMatch(description, /always from a different company/i);
    // Grill excludes the assistant's company only when it can tell which that is.
    for (const sentence of description.split(/(?<=[.!?])\s+/)) {
      if (/different company/i.test(sentence)) assert.match(sentence, /when Grill can tell/);
    }
  });

  it("mcp.json is one hosted grill server and holds no key, token, header or env secret", () => {
    const plugin = json(".cursor-plugin/plugin.json");
    // A string replaces default discovery. Published plugins use ./mcp.json.
    assert.equal(plugin.mcpServers, "./mcp.json");
    const mcpPath = repoPath(plugin.mcpServers);
    assert.equal(existsSync(mcpPath), true);
    const mcp = JSON.parse(readFileSync(mcpPath, "utf8"));
    assert.deepEqual(Object.keys(mcp.mcpServers), ["grill"]);
    const server = mcp.mcpServers.grill;
    // Marketplace remote plugins set type "http". That is Cursor's Streamable HTTP URL transport.
    assert.equal(server.type, "http");
    assert.equal(server.url, HOSTED);
    assert.deepEqual(Object.keys(server).sort(), ["type", "url"]);
    const hits = [];
    walkKeys(mcp, "mcp", hits);
    walkKeys(plugin, "plugin", hits);
    assert.deepEqual(hits, []);
    assert.doesNotMatch(JSON.stringify(server), /api[_-]?key|token|authorization|bearer|secret/i);
  });

  it("a logo path in the manifest points at a file in the repo", () => {
    const plugin = json(".cursor-plugin/plugin.json");
    if (plugin.logo === undefined) return;
    const logo = repoPath(plugin.logo);
    assert.equal(existsSync(logo) && statSync(logo).isFile(), true, plugin.logo);
  });

  it("references skills/, and each skill has the spec frontmatter", () => {
    // Skills are spec-conformant: each subdirectory has SKILL.md with a kebab-case name and a description.
    // Official plugins reference that folder as ./skills/, which replaces folder discovery with the same folder.
    const plugin = json(".cursor-plugin/plugin.json");
    assert.equal(plugin.skills, "./skills/");
    const dir = repoPath(plugin.skills);
    assert.equal(statSync(dir).isDirectory(), true);
    const children = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    assert.ok(children.length > 0);
    for (const child of children) {
      const text = readFileSync(join(dir, child.name, "SKILL.md"), "utf8");
      const fields = frontmatter(text);
      assert.equal(fields.name, child.name);
      assert.match(fields.name, KEBAB);
      assert.equal(typeof fields.description, "string");
      assert.ok(fields.description.length > 0);
    }
  });

  it("does not publish the Claude Code hook as a Cursor hook", () => {
    // Omitting hooks would load hooks/hooks.json. That file is Claude Code's PreToolUse hook
    // (nested matcher, ${CLAUDE_PLUGIN_ROOT}), not Cursor's hooks.json (version 1, command entries).
    // Setting hooks replaces that discovery. The Claude file stays where Claude Code reads it.
    const plugin = json(".cursor-plugin/plugin.json");
    assert.equal(typeof plugin.hooks, "string");
    assert.equal(plugin.hooks.includes("hooks/hooks.json"), false);
    const config = JSON.parse(readFileSync(repoPath(plugin.hooks), "utf8"));
    assert.equal(config.version, 1);
    assert.deepEqual(config.hooks, {});
    const text = JSON.stringify(config);
    assert.equal(text.includes("ExitPlanMode"), false);
    assert.equal(text.includes("planOffer"), false);
    assert.equal(text.includes("CLAUDE_PLUGIN_ROOT"), false);
    assert.equal(text.includes("PreToolUse"), false);
  });
});
