// Packaging checks: the four manifests agree with each other, the extension ships every file its
// server needs, and every file a skill points to exists. Drift here breaks an install, not a test.
import { describe, it } from "node:test";
import { buildSmitheryBundle, listTools } from "./build-smithery-bundle.mjs";
import { stampReleaseDate } from "./releaseDate.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

const plugin = json(".claude-plugin/plugin.json");
const market = json(".claude-plugin/marketplace.json");
const manifest = json("manifest.json");
const mcp = json(".mcp.json");
const pkg = json("package.json");

describe("the manifests agree", () => {
  it("one name and one version everywhere", () => {
    assert.equal(plugin.name, "grill");
    assert.equal(market.name, "grill");
    assert.equal(market.plugins[0].name, plugin.name);
    assert.equal(market.plugins[0].source, ".");
    assert.equal(manifest.name, plugin.name);
    assert.equal(manifest.version, plugin.version);
    assert.equal(pkg.version, plugin.version);
    assert.equal(market.plugins[0].version, plugin.version);
    assert.equal(json("server.json").version, plugin.version);
    assert.match(readFileSync(join(ROOT, "server/index.mjs"), "utf8"), new RegExp(`^const VERSION = "${plugin.version}";$`, "m"));
  });

  it("one license everywhere, and the MIT text beside it", () => {
    for (const m of [pkg, plugin, manifest]) assert.equal(m.license, "MIT");
    assert.match(readFileSync(join(ROOT, "LICENSE"), "utf8"), /^MIT License\n\nCopyright \(c\) \d{4} /);
  });

  it("the code that handles a decision is here, under MIT, with no other license in it", () => {
    // PRINCIPLES.md promises these stay open source under MIT for good. Moving one out of this
    // repository, or giving one its own license, fails here.
    const decisionPaths = [
      "server/index.mjs",
      "scripts/judge.mjs",
      "scripts/judgeCore.mjs",
      "scripts/checkCore.mjs",
      "scripts/apiKey.mjs",
      "scripts/missCore.mjs",
      "prompts/grill.md",
      "skills/grill/SKILL.md",
      "api/hosted.js",
      "api/_hosted.mjs",
      "api/_miss.mjs",
    ];
    for (const p of decisionPaths) {
      assert.ok(existsSync(join(ROOT, p)), `${p} is missing`);
      const text = readFileSync(join(ROOT, p), "utf8");
      for (const m of text.matchAll(/SPDX-License-Identifier:\s*([^\s*]+)/g)) assert.equal(m[1], "MIT", `${p} declares ${m[1]}`);
      assert.doesNotMatch(text, /all rights reserved|proprietary and confidential|business source license|polyform|elastic license|commons clause/i, p);
    }
    const principles = readFileSync(join(ROOT, "docs/PRINCIPLES.md"), "utf8");
    assert.match(principles, /stays open source under the MIT license, for good/);
    assert.match(readFileSync(join(ROOT, "README.md"), "utf8"), /\[TRADEMARKS\.md\]\(TRADEMARKS\.md\)/);
    assert.match(readFileSync(join(ROOT, "TRADEMARKS.md"), "utf8"), /The code is MIT\. The name is not part of that license\./);
  });

  it("the key setting has the same name in the plugin, its MCP config and the extension, and is always sensitive", () => {
    const ref = "${user_config.openrouter_api_key}";
    assert.equal(plugin.userConfig.openrouter_api_key.sensitive, true);
    assert.equal(manifest.user_config.openrouter_api_key.sensitive, true);
    assert.equal(mcp.mcpServers.grill.env.GRILL_API_KEY, ref);
    assert.equal(manifest.server.mcp_config.env.GRILL_API_KEY, ref);
  });

  it("the user_config keys match across manifest.json, plugin.json and .mcp.json", () => {
    // Declared: the same keys, and each the same kind of setting, in the plugin and the extension.
    const keys = Object.keys(manifest.user_config).sort();
    assert.deepEqual(Object.keys(plugin.userConfig).sort(), keys);
    for (const k of keys) {
      for (const field of ["type", "title", "sensitive", "default"]) {
        assert.deepEqual(plugin.userConfig[k][field], manifest.user_config[k][field], `${k}.${field} differs`);
      }
    }
    // Wired: both launchers pass every user setting the same way. GRILL_CLIENT and GRILL_ROUTE
    // are packaging identity (Desktop vs the Claude Code plugin), not a user setting.
    const userEnv = (env) => Object.fromEntries(Object.entries(env).filter(([, value]) => String(value).startsWith("${user_config.")));
    assert.deepEqual(userEnv(mcp.mcpServers.grill.env), userEnv(manifest.server.mcp_config.env));
    const referenced = (env) =>
      Object.values(env)
        .map((v) => String(v).match(/^\$\{user_config\.([a-z0-9_]+)\}$/)?.[1])
        .filter(Boolean)
        .sort();
    assert.deepEqual(referenced(manifest.server.mcp_config.env), keys);
    assert.deepEqual(referenced(mcp.mcpServers.grill.env), keys);
  });

  it("the Jev check is a boolean setting that defaults to ON, says what it sends, and is wired as GRILL_CHECK", () => {
    for (const cfg of [plugin.userConfig.jev_quality_check, manifest.user_config.jev_quality_check]) {
      assert.equal(cfg.type, "boolean");
      assert.equal(cfg.default, true, "on by default (founder decision, 2026-09-26); the description must say what it sends");
      assert.notEqual(cfg.sensitive, true);
      assert.equal(cfg.title, "Quality check with Jev");
      assert.match(cfg.description, /sees the masked write-up/);
      assert.match(cfg.description, /zero-retention/);
      assert.match(cfg.description, /Turn off/);
    }
    assert.equal(manifest.server.mcp_config.env.GRILL_CHECK, "${user_config.jev_quality_check}");
    assert.equal(mcp.mcpServers.grill.env.GRILL_CHECK, "${user_config.jev_quality_check}");
  });

  it("Show Grill news is a boolean setting that defaults to ON and is wired as GRILL_NEWS", () => {
    for (const cfg of [plugin.userConfig.show_news, manifest.user_config.show_news]) {
      assert.equal(cfg.type, "boolean");
      assert.equal(cfg.default, true);
      assert.notEqual(cfg.sensitive, true);
      assert.equal(cfg.title, "Show Grill news");
      assert.match(cfg.description, /sends nothing/);
      assert.match(cfg.description, /Turn off/);
    }
    assert.equal(manifest.server.mcp_config.env.GRILL_NEWS, "${user_config.show_news}");
    assert.equal(mcp.mcpServers.grill.env.GRILL_NEWS, "${user_config.show_news}");
  });

  it("anonymous usage stats are a boolean that defaults to OFF and are wired as GRILL_USAGE_STATS", () => {
    for (const cfg of [plugin.userConfig.usage_stats, manifest.user_config.usage_stats]) {
      assert.equal(cfg.type, "boolean");
      assert.equal(cfg.default, false);
      assert.notEqual(cfg.sensitive, true);
      assert.equal(cfg.title, "Send anonymous usage stats (optional)");
      assert.match(cfg.description, /never the decision/);
      assert.match(cfg.description, /github\.com\/mtangoz\/grill\/blob\/main\/docs\/PRIVACY\.md/);
    }
    assert.equal(manifest.server.mcp_config.env.GRILL_USAGE_STATS, "${user_config.usage_stats}");
    assert.equal(mcp.mcpServers.grill.env.GRILL_USAGE_STATS, "${user_config.usage_stats}");
    assert.equal(manifest.server.mcp_config.env.GRILL_CLIENT, "mcpb");
    assert.equal(manifest.server.mcp_config.env.GRILL_ROUTE, "one_click");
    assert.equal(mcp.mcpServers.grill.env.GRILL_CLIENT, "stdio");
    assert.equal(mcp.mcpServers.grill.env.GRILL_ROUTE, "plugin");
  });

  it("both launch the same server file, which exists", () => {
    assert.equal(manifest.server.entry_point, "server/index.mjs");
    assert.deepEqual(manifest.server.mcp_config.args, ["${__dirname}/server/index.mjs"]);
    assert.deepEqual(mcp.mcpServers.grill.args, ["${CLAUDE_PLUGIN_ROOT}/server/index.mjs"]);
    assert.ok(existsSync(join(ROOT, "server/index.mjs")));
  });

  it("the extension declares exactly the tools the server serves, and a privacy policy", () => {
    assert.deepEqual(manifest.tools.map((t) => t.name), ["grill", "grill_result", "grill_look_back", "grill_feedback"]);
    assert.ok(manifest.privacy_policies.some((u) => u.includes("openrouter.ai")));
  });

  it("manifest tool names match tools/list, and the Desktop manifest has no input schemas", async () => {
    const listed = await listTools(join(ROOT, "server/index.mjs"));
    assert.deepEqual(
      manifest.tools.map((tool) => tool.name),
      listed.map((tool) => tool.name),
    );
    for (const tool of manifest.tools) assert.equal(tool.inputSchema, undefined, tool.name);
  });

  it("the Smithery bundle's tool schemas match tools/list", async () => {
    const dir = mkdtempSync(join(tmpdir(), "grill-smithery-test-"));
    try {
      const stage = join(dir, "stage");
      mkdirSync(stage);
      cpSync(join(ROOT, "manifest.json"), join(stage, "manifest.json"));
      writeFileSync(join(stage, "kept.txt"), "keep\n");
      mkdirSync(join(stage, "server"));
      writeFileSync(join(stage, "server/index.mjs"), 'export const RELEASE_DATE = "1999-01-01";\n');
      const src = join(dir, "grill.mcpb");
      const dest = join(dir, "grill-smithery.mcpb");
      execFileSync("zip", ["-r", "-D", "-X", "-q", src, "."], { cwd: stage });
      await buildSmitheryBundle(src, dest, join(ROOT, "server/index.mjs"), { releaseDate: "2026-04-02" });
      const unpacked = join(dir, "unpacked");
      mkdirSync(unpacked);
      execFileSync("unzip", ["-q", dest, "-d", unpacked]);
      const built = JSON.parse(readFileSync(join(unpacked, "manifest.json"), "utf8"));
      const listed = await listTools(join(ROOT, "server/index.mjs"));
      assert.deepEqual(
        built.tools.map((tool) => tool.name),
        listed.map((tool) => tool.name),
      );
      for (const tool of listed) {
        const declared = built.tools.find((entry) => entry.name === tool.name);
        assert.deepEqual(declared.inputSchema, tool.inputSchema, tool.name);
        assert.equal(declared.description, manifest.tools.find((entry) => entry.name === tool.name).description);
      }
      assert.equal(readFileSync(join(unpacked, "kept.txt"), "utf8"), "keep\n");
      assert.equal(readFileSync(join(unpacked, "server/index.mjs"), "utf8"), 'export const RELEASE_DATE = "2026-04-02";\n');
      assert.equal(JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8")).tools[0].inputSchema, undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the release date stamp", () => {
  const source = 'export const RELEASE_DATE = "2026-09-29";\nconst VERSION = "0.1.1";\n';

  it("rewrites only the constant, and rejects a date that is not a calendar day", () => {
    assert.equal(stampReleaseDate(source, "2026-04-02"), 'export const RELEASE_DATE = "2026-04-02";\nconst VERSION = "0.1.1";\n');
    assert.equal(stampReleaseDate(source, "2024-02-29").includes('"2024-02-29"'), true);
    assert.throws(() => stampReleaseDate(source, "2026-02-29"), /not a calendar day/);
    assert.throws(() => stampReleaseDate(source, "yesterday"), /YYYY-MM-DD/);
    assert.throws(() => stampReleaseDate("const VERSION = \"0.1.1\";\n", "2026-04-02"), /not found/);
  });
});

describe("the extension build", () => {
  it("stages every file the server reaches, keeping the relative layout", () => {
    execFileSync(process.execPath, [join(ROOT, "scripts/build-extension.mjs")], {
      stdio: "pipe",
      env: { ...process.env, GRILL_RELEASE_DATE: "2026-04-02" },
    });
    const staged = join(ROOT, "dist/extension");
    for (const f of ["manifest.json", "server/index.mjs", "scripts/judge.mjs", "scripts/apiKey.mjs", "scripts/judgeCore.mjs", "scripts/checkCore.mjs", "scripts/reflection.mjs", "LICENSE"]) {
      assert.ok(existsSync(join(staged, f)), `missing ${f}`);
    }
    const server = readFileSync(join(ROOT, "server/index.mjs"), "utf8");
    assert.match(server, /new URL\("\.\.\/scripts\/judge\.mjs", import\.meta\.url\)/);
    assert.match(server, /^export const RELEASE_DATE = "2026-09-29";$/m);
    const stagedServer = readFileSync(join(staged, "server/index.mjs"), "utf8");
    assert.match(stagedServer, /^export const RELEASE_DATE = "2026-04-02";$/m);
    assert.doesNotMatch(server, /RELEASE_DATE = "2026-04-02"/);
    // Every staged script's own imports too, not just the judge's: judgeCore imports checkCore,
    // and a module missing one hop down fails at install time just the same.
    for (const f of ["scripts/judge.mjs", "scripts/judgeCore.mjs", "scripts/checkCore.mjs"]) {
      const src = readFileSync(join(ROOT, f), "utf8");
      for (const [, rel] of src.matchAll(/from "\.\/([^"]+)"/g)) {
        assert.ok(existsSync(join(staged, "scripts", rel)), `${f} imports ${rel}, which the build does not stage`);
      }
    }
    for (const [, rel] of server.matchAll(/from "\.\.\/scripts\/([^"]+)"/g)) {
      assert.ok(existsSync(join(staged, "scripts", rel)), `the server imports ${rel}, which the build does not stage`);
    }
  });
});

describe("the skills", () => {
  const skills = readdirSync(join(ROOT, "skills"));

  it("each SKILL.md names itself after its folder and has a description", () => {
    assert.deepEqual(skills.sort(), ["grill", "weekly-review"]);
    for (const s of skills) {
      const text = readFileSync(join(ROOT, "skills", s, "SKILL.md"), "utf8");
      const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
      assert.ok(fm, `${s} has no frontmatter`);
      assert.match(fm[1], new RegExp(`^name: ${s}$`, "m"));
      assert.match(fm[1], /^description: .{80,}$/m);
    }
  });

  it("every file a skill points to exists", () => {
    const refs = {
      grill: ["paste-prompt.md", "reflection.md"],
      "weekly-review": ["the-count.md", "templates/decision-record.md", "templates/weekly-note.md"],
    };
    for (const [skill, files] of Object.entries(refs)) {
      const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
      for (const f of files) {
        assert.ok(text.includes(f.split("/").pop()), `${skill}/SKILL.md no longer mentions ${f}`);
        assert.ok(existsSync(join(ROOT, "skills", skill, f)), `${skill}/${f} is missing`);
      }
    }
  });

  it("the paste prompt keeps both placeholders the skill fills", () => {
    const text = readFileSync(join(ROOT, "skills/grill/paste-prompt.md"), "utf8");
    assert.ok(text.includes("{THE APPROVED SUBJECT}"));
    assert.ok(text.includes("{THE NEUTRAL QUESTION}"));
  });

  // A grill comes back kinder than it should when the write-up leans toward the decision and
  // the judge is told that a missed flaw is the cheap mistake. These pin the guards against it.
  it("the paste-route judge is told who wrote the write-up, prices both mistakes, and runs the swap test", () => {
    const text = readFileSync(join(ROOT, "skills/grill/paste-prompt.md"), "utf8");
    assert.match(text, /The side that made this decision wrote it up/);
    assert.match(text, /tell them what you'd tell a stranger/);
    assert.match(text, /Both mistakes cost the reader/);
    assert.doesNotMatch(text, /worse than a missed one/);
    assert.match(text, /Then swap sides/);
    assert.match(text, /rules out a plain "solid"/);
    assert.match(text, /Grade severity against the decision, not the finish of the plan/);
    assert.match(text, /can be fixed in place, and makes no rejected option look better, is moderate/);
  });

  it("the grill skill sends the decision as stated and relays the short note", () => {
    const text = readFileSync(join(ROOT, "skills/grill/SKILL.md"), "utf8");
    assert.match(text, /Send the decision as stated/);
    assert.match(text, /Do not write your own case against/);
    assert.match(text, /at most one short question/);
    assert.match(text, /Do not wait for an OK/);
    assert.match(text, /never shorten it to "solid"/);
    assert.match(text, /no "overall, the judge agrees with you"/);
    assert.match(text, /Say 'more', 'options', or your call\./);
  });
});

describe("the any-assistant prompt", () => {
  const prompt = readFileSync(join(ROOT, "prompts/grill.md"), "utf8");

  it("carries the paste route's judge prompt word for word, so the two cannot drift", () => {
    const paste = readFileSync(join(ROOT, "skills/grill/paste-prompt.md"), "utf8").split("\n");
    const rules = paste.flatMap((line, i) => (line === "---" ? [i] : []));
    const judge = paste.slice(rules[0] + 1, rules.at(-1)).join("\n").trim();
    assert.ok(judge.length > 1000, "could not find the judge prompt between paste-prompt.md's rules");
    assert.ok(judge.length < 6000, "the one-tap ChatGPT link needs the judge prompt under 6,000 characters");
    assert.ok(prompt.includes(judge), "prompts/grill.md no longer contains paste-prompt.md's judge prompt");
    assert.match(judge, /^Judge: <model name> by <company>$/m);
    assert.match(judge, /Begin your answer with one line, and nothing before it/);
    assert.match(judge, /^\*\*Verdict:\*\* solid \/ solid if \/ shaky \/ doesn't hold up, and one sentence why\.$/m);
  });

  it("the home assistant notes its maker and warns when the judge is not a different company", () => {
    const skill = readFileSync(join(ROOT, "skills/grill/SKILL.md"), "utf8");
    for (const [name, text] of [
      ["prompts/grill.md", prompt],
      ["skills/grill/SKILL.md", skill],
    ]) {
      assert.match(text, /your own maker/i, `${name} does not note the assistant's maker`);
      assert.match(text, /Judge: <model name> by <company>/, `${name} does not read the Judge line`);
      assert.match(text, /NOT independent/, `${name} missing the same-company warning`);
      assert.match(text, /this verdict is unverified/, `${name} missing the missing-line warning`);
      assert.match(text, /Different company from your assistant ✓/, `${name} missing the different-company line`);
      assert.match(text, /only Gemini counts as a different company/, `${name} missing the Copilot rule`);
      assert.match(text, /ChatGPT, Gemini or Grok/, `${name} does not name assistants to paste into`);
    }
  });

  it("sends the decision as stated, in any assistant too", () => {
    assert.match(prompt, /Send the decision as I stated it/);
    assert.match(prompt, /Do not write your own case against/);
    assert.match(prompt, /at most one short question/);
    assert.match(prompt, /Do not wait for an OK/);
  });

  it("names the assistants people start from, and pairs Copilot only with a company it can't run", () => {
    for (const name of ["Claude", "ChatGPT", "Copilot", "DeepSeek", "Gemini", "Grok", "Muse"]) {
      assert.ok(prompt.includes(name), `no mention of ${name}`);
    }
    assert.match(prompt, /^\| Copilot [^\n]*\| Gemini \|$/m);
  });
});

describe("the registry listing", () => {
  const server = json("server.json");

  it("server.json names io.github.mtangoz/grill and lists GRILL_API_KEY, mentioning the other accepted name", () => {
    assert.equal(server.$schema, "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json");
    assert.equal(server.name, "io.github.mtangoz/grill");
    assert.equal(server.version, "0.2.0");
    assert.ok(server.description.length >= 1 && server.description.length <= 100);
    assert.equal(server.repository.url, "https://github.com/mtangoz/grill");
    assert.equal(server.repository.source, "github");
    assert.equal(server.repository.id, "1389543389");
    const pkg = server.packages[0];
    assert.equal(pkg.registryType, "mcpb");
    assert.equal(pkg.identifier, "https://github.com/mtangoz/grill/releases/download/v0.2.0/grill.mcpb");
    assert.match(pkg.identifier, /mcp/i);
    assert.equal(pkg.fileSha256, "00ac43ade50d4cff2342254e0b0eb27648e5c775ab145272fe229a5468ebd675");
    assert.match(pkg.fileSha256, /^[a-f0-9]{64}$/);
    assert.equal(pkg.transport.type, "stdio");
    assert.equal(pkg.registryBaseUrl, undefined);
    const env = pkg.environmentVariables[0];
    assert.equal(env.name, "GRILL_API_KEY");
    assert.equal(env.isSecret, true);
    assert.equal(env.isRequired, false);
    assert.match(env.description, /OPENROUTER_API_KEY/);
    const usage = pkg.environmentVariables.find((item) => item.name === "GRILL_USAGE_STATS");
    assert.ok(usage, "GRILL_USAGE_STATS is listed");
    assert.equal(usage.isRequired, false);
    assert.equal(usage.isSecret, false);
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    assert.match(readme, /GRILL_API_KEY/);
    assert.match(readme, /OPENROUTER_API_KEY/);
  });
});

/** The files the image holds when it runs: every COPY, minus what the build removes again. */
function dockerImageFiles(docker) {
  const files = new Set();
  for (const line of docker.split("\n")) {
    if (!/^COPY\s/.test(line)) continue;
    const parts = line.trim().split(/\s+/).slice(1).filter((part) => !part.startsWith("--"));
    const dest = parts.pop();
    for (const src of parts) files.add(dest.endsWith("/") ? `${dest}${posix.basename(src)}` : dest);
  }
  for (const [, removed] of docker.matchAll(/\brm (\S+)/g)) files.delete(removed);
  return files;
}

/** The repo files one file needs at run time: its relative imports, and a script it starts by path. */
function relativeNeeds(file) {
  const source = readFileSync(join(ROOT, file), "utf8");
  const needs = new Set();
  const add = (rel) => needs.add(posix.join(posix.dirname(file), rel));
  for (const [, rel] of source.matchAll(/^\s*(?:import|export)\b[^"'\n;]*?\bfrom\s*"(\.{1,2}\/[^"]+)"/gm)) add(rel);
  for (const [, rel] of source.matchAll(/^\}\s*from\s*"(\.{1,2}\/[^"]+)"/gm)) add(rel);
  for (const [, rel] of source.matchAll(/^\s*import\s*"(\.{1,2}\/[^"]+)"/gm)) add(rel);
  for (const [, rel] of source.matchAll(/\bimport\(\s*"(\.{1,2}\/[^"]+)"\s*\)/g)) add(rel);
  for (const [, rel] of source.matchAll(/new URL\("(\.{1,2}\/[^"]+\.mjs)", import\.meta\.url\)/g)) add(rel);
  return needs;
}

/** Everything the server reaches, one hop after another, with the file that asked for each. */
function serverClosure() {
  const askedBy = new Map([["server/index.mjs", "the image's entry point"]]);
  const queue = ["server/index.mjs"];
  while (queue.length) {
    const file = queue.shift();
    for (const need of relativeNeeds(file)) {
      if (askedBy.has(need)) continue;
      askedBy.set(need, file);
      queue.push(need);
    }
  }
  return askedBy;
}

describe("Glama listing files", () => {
  it("the README title is line 1, both badges share line 2, and the intro is one line", () => {
    const lines = readFileSync(join(ROOT, "README.md"), "utf8").split("\n");
    const glama =
      "[![mtangoz/grill MCP server](https://glama.ai/mcp/servers/mtangoz/grill/badges/score.svg)](https://glama.ai/mcp/servers/mtangoz/grill)";
    const ci =
      "[![CI](https://github.com/mtangoz/grill/actions/workflows/ci.yml/badge.svg)](https://github.com/mtangoz/grill/actions/workflows/ci.yml)";
    assert.match(lines[0], /^# /, "line 1 is the title");
    assert.match(lines[0], /Grill: grill your AI before you send it to your boss/);
    assert.equal(lines[1], `${glama} ${ci}`);
    assert.equal(lines[2], "");
    assert.equal(
      lines[3],
      "Grill is an independent judge that isn't grading its own work. [Add Grill to ChatGPT](https://chatgpt.com/plugins/plugin_asdk_app_6aef6b791f688191b96b9f4c2c0b1cf5) · [Add Grill to Claude](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Grill&connectorUrl=https%3A%2F%2Fgrillyour.ai%2Fmcp) · [Try the demo](https://grillyour.ai/demo/) · [Connect](#set-up)",
    );
    assert.equal(lines.filter((line) => line === "## Set up").length, 1, "one setup heading, so the GitHub slug is set-up");
    assert.doesNotMatch(lines[3], /price|subscription|\$|\bPro\b|\bcost/i);
  });

  it("glama.json names the maintainer who can claim the listing, and the image starts the server", async () => {
    const glama = json("glama.json");
    assert.equal(glama.$schema, "https://glama.ai/mcp/schemas/server.json");
    assert.deepEqual(glama.maintainers, ["mtangoz"]);
    const docker = readFileSync(join(ROOT, "Dockerfile"), "utf8");
    assert.match(docker, /ENTRYPOINT \["node", "server\/index\.mjs"\]/);
    assert.match(docker, /^USER node$/m);
    assert.match(docker, /stampReleaseDateFile/);
    assert.match(docker, /rm scripts\/releaseDate\.mjs/);

    // Every file the server reaches is in the image: its own relative imports, the judge it
    // starts by path, and what each of those imports in turn. One missing file and the
    // image exits before it answers tools/list.
    const image = dockerImageFiles(docker);
    const closure = serverClosure();
    assert.ok(closure.has("scripts/judge.mjs"), "the server starts the judge by path");
    assert.ok(closure.has("scripts/feedbackCore.mjs"), "the server imports the reaction core");
    assert.ok(closure.has("scripts/checkCore.mjs"), "a second hop is followed");
    for (const [file, asker] of closure) {
      assert.ok(existsSync(join(ROOT, file)), `${asker} needs ${file}, which is not in the repo`);
      assert.ok(image.has(file), `${asker} needs ${file}, which the Dockerfile does not COPY`);
    }
    // The image runs the same code as the Desktop extension and the npm package: no more, no less.
    const build = readFileSync(join(ROOT, "scripts/build-extension.mjs"), "utf8");
    const extension = JSON.parse(build.match(/const FILES = (\[[^\]]+\])/)[1]).filter((file) => file.endsWith(".mjs"));
    assert.deepEqual([...image].sort(), extension.sort());

    // And it does start: the same files, laid out the same way, answer tools/list with no key.
    const dir = mkdtempSync(join(tmpdir(), "grill-image-"));
    try {
      for (const file of image) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        cpSync(join(ROOT, file), join(dir, file));
      }
      const listed = await listTools(join(dir, "server/index.mjs"));
      assert.deepEqual(
        listed.map((tool) => tool.name),
        manifest.tools.map((tool) => tool.name),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Smithery listing file", () => {
  it("smithery.yaml builds the Dockerfile, starts the server over stdio and passes each setting to its env name", () => {
    const yaml = readFileSync(join(ROOT, "smithery.yaml"), "utf8");
    assert.match(yaml, /^  dockerfile: Dockerfile$/m);
    assert.match(yaml, /^  type: stdio$/m);
    assert.match(yaml, /args: \["server\/index\.mjs"\]/);
    for (const env of ["GRILL_API_KEY", "GRILL_CHECK", "JUDGE_MODEL", "GRILL_NEWS", "GRILL_USAGE_STATS"]) {
      assert.ok(env in manifest.server.mcp_config.env, `${env} not in manifest.json`);
      assert.match(yaml, new RegExp(`${env}:`));
    }
    assert.match(yaml, /usageStats:[\s\S]*?default: false/);
    assert.match(yaml, /GRILL_USAGE_STATS: config\.usageStats === true \? "true" : "false"/);
    assert.match(yaml, /GRILL_CLIENT: "smithery"/);
    assert.equal(pkg.dependencies, undefined);
    assert.match(yaml, /Leave it blank for Grill's default, which picks a judge automatically from a different company when Grill can tell which wrote it/);
    assert.doesNotMatch(yaml, /gemini-2\.5-pro/);
    assert.doesNotMatch(manifest.user_config.judge_model.description, /gemini-2\.5-pro/);
    assert.doesNotMatch(plugin.userConfig.judge_model.description, /gemini-2\.5-pro/);
  });
});

describe("the npm package (npx -y grillyour)", () => {
  const build = readFileSync(join(ROOT, "scripts/build-extension.mjs"), "utf8");
  const extension = JSON.parse(build.match(/const FILES = (\[[^\]]+\])/)[1]);

  it("ships the same runnable code as the Desktop extension, and nothing else runnable", () => {
    const runnable = (list) => list.filter((f) => f.endsWith(".mjs")).sort();
    assert.deepEqual(runnable(pkg.files), runnable(extension));
    assert.ok(pkg.files.includes("docs/PRIVACY.md"));
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.optionalDependencies, undefined);
    assert.equal(pkg.scripts.postinstall, undefined, "an install runs no code");
    assert.equal(pkg.scripts.prepare, undefined, "an install from GitHub runs no code");
  });

  it("starts the MCP server, and the registry can tie it to this listing", () => {
    assert.deepEqual(pkg.bin, { grillyour: "server/index.mjs" });
    assert.match(readFileSync(join(ROOT, "server/index.mjs"), "utf8"), /^#!\/usr\/bin\/env node\n/);
    assert.equal(pkg.mcpName, json("server.json").name);
    assert.ok(existsSync(join(ROOT, "docs/ANY-APP.md")));
  });

  it("points browser apps at the hosted connector and drops the unavailable-server claim", () => {
    const doc = readFileSync(join(ROOT, "docs/ANY-APP.md"), "utf8");
    assert.match(doc, /https:\/\/grillyour\.ai\/mcp/);
    assert.match(doc, /README\.md#grill-in-chat/);
    assert.doesNotMatch(doc, /Not here yet/);
    assert.doesNotMatch(doc, /would need a hosted server/);
    assert.doesNotMatch(doc, /not available yet/i);
    assert.doesNotMatch(doc, /goes straight from your computer to the model router/);
    assert.doesNotMatch(doc, /and nowhere else/);
  });
});
