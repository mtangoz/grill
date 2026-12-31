// Weekly metrics lines for paid intent and free-to-paid. Counts only. Made-up numbers.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FUNNEL_KEYS as HOSTED_FUNNEL_KEYS, MCP_CONNECT_KEY as HOSTED_MCP_CONNECT_KEY, MCP_SIGNED_IN_KEY as HOSTED_MCP_SIGNED_IN_KEY, mcpDayKey } from "./hostedCore.mjs";
import { IMPACT_LOOKBACKS_KEY, IMPACT_UNSUB_KEY } from "./impactDigest.mjs";
import { normalizeRef } from "../api/_start.mjs";
import { FOUNDING_COUNT_KEY, FREE_TO_PAID_KEY, FUNNEL_KEYS, IMPACT_EMAIL_KEYS, INSTALL_PINGS_KEY, MCP_CONNECT_KEY, MCP_SIGNED_IN_KEY, PAID_INTENT_KEYS, START_REF_LABELS, START_VIEWS_KEY, WAITLIST_SIGNUPS_KEY, emailTestLines, mcpSignedInDayTotals, readWeeklyMetrics, startRefLine, weeklyMetricLines } from "./weeklyMetricsCore.mjs";
import * as weekly from "./weeklyMetricsCore.mjs";

/** The bounds of the label scan. Pinned here, so a change to them is a change to this test. */
const SCAN = { match: "grill:metric:start_ref:*", count: 1000, maxCalls: 100, maxLabels: 100 };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENV = {
  UPSTASH_REDIS_REST_URL: "https://redis.example.test",
  UPSTASH_REDIS_REST_TOKEN: "redis-token",
};

/**
 * A fake store that answers GET of one key, and SCAN of the start_ref keys in one page.
 * Upstash's REST reply to SCAN is [nextCursor, [keys]]. Anything else is refused.
 */
function fetchFor(values) {
  return async (url, init) => {
    assert.equal(String(url), ENV.UPSTASH_REDIS_REST_URL);
    const args = JSON.parse(init.body);
    if (args[0] === "SCAN") {
      assert.deepEqual(args, ["SCAN", "0", "MATCH", SCAN.match, "COUNT", String(SCAN.count)]);
      return Response.json({ result: ["0", Object.keys(values).filter((key) => key.startsWith("grill:metric:start_ref:"))] });
    }
    const [op, key] = args;
    assert.equal(op, "GET");
    assert.equal(args.length, 2);
    return Response.json({ result: values[key] ?? null });
  };
}

describe("weekly metrics", () => {
  it("prints paid-intent and free-to-paid lines, and does not call them users", async () => {
    const report = await readWeeklyMetrics(
      ENV,
      fetchFor({
        [PAID_INTENT_KEYS.pricing]: "4",
        [PAID_INTENT_KEYS.checkout]: "2",
        [PAID_INTENT_KEYS.notify]: "7",
        [FREE_TO_PAID_KEY]: "1",
        [WAITLIST_SIGNUPS_KEY]: "3",
        [FOUNDING_COUNT_KEY]: "7",
        [FUNNEL_KEYS.grills]: "11",
        [FUNNEL_KEYS.choices]: "6",
        [FUNNEL_KEYS.lookbacksSet]: "5",
        [FUNNEL_KEYS.lookbacksDone]: "2",
        [IMPACT_EMAIL_KEYS.lookbacks]: "4",
        [IMPACT_EMAIL_KEYS.unsubscribes]: "1",
        [START_VIEWS_KEY]: "9",
        "grill:metric:start_ref:home": "5",
        "grill:metric:start_ref:askgrill": "2",
        [MCP_CONNECT_KEY]: "4",
        [MCP_SIGNED_IN_KEY]: "1",
      }),
    );
    assert.equal(report.label, "Weekly metrics");
    assert.equal(report.countsAsUsers, false);
    assert.equal(report.users, undefined);
    const lines = weeklyMetricLines(report);
    assert.deepEqual(lines.slice(0, 4), [
      "paid-intent pricing: 4",
      "paid-intent checkout: 2",
      "paid-intent notify: 7",
      "free-to-paid: 1",
    ]);
    assert.equal(lines[4], "waitlist: 3");
    assert.equal(lines[5], "founding members: 7/100");
    assert.equal(lines[6], "start views: 9");
    assert.equal(lines[7], "start refs: home 5 · askgrill 2");
    assert.equal(lines[8], "signup refs: none");
    assert.equal(lines[9], "first grills: none");
    assert.equal(lines[10], "connect attempts: 4");
    assert.equal(lines[11], "signed-in connects: 1");
    assert.deepEqual(lines.slice(12, 19), ["grills: 11", "choices logged: 6", "choices within 24h: 0 of 11 verdicts", "look-backs set: 5", "look-backs done: 2", "email look-backs: 4", "email unsubscribes: 1"]);
    assert.equal(IMPACT_EMAIL_KEYS.lookbacks, IMPACT_LOOKBACKS_KEY);
    assert.equal(IMPACT_EMAIL_KEYS.unsubscribes, IMPACT_UNSUB_KEY);
    assert.equal(JSON.parse(lines.at(-1)).lookbacksDone, 2);
    assert.doesNotMatch(lines.at(-1), /decision|title|verdict/);
    assert.deepEqual(HOSTED_FUNNEL_KEYS, FUNNEL_KEYS);
    assert.equal(JSON.parse(lines.at(-1)).freeToPaid, 1);
    assert.equal(JSON.parse(lines.at(-1)).waitlist, 3);
    assert.equal(JSON.parse(lines.at(-1)).founding, 7);
    assert.equal(MCP_CONNECT_KEY, HOSTED_MCP_CONNECT_KEY);
    assert.equal(MCP_SIGNED_IN_KEY, HOSTED_MCP_SIGNED_IN_KEY);
    assert.equal(MCP_CONNECT_KEY, "grill:metric:mcp_connect");
    assert.equal(MCP_SIGNED_IN_KEY, "grill:metric:mcp_signed_in");
    assert.equal(JSON.parse(lines.at(-1)).connectAttempts, 4);
    assert.equal(JSON.parse(lines.at(-1)).signedInConnects, 1);
    assert.doesNotMatch(lines.at(-1), /user_invitee|@example|user-agent|decision text/i);
    const missing = await readWeeklyMetrics(ENV, fetchFor({}));
    assert.equal(missing.paidIntentPricing, 0);
    assert.equal(missing.freeToPaid, 0);
    assert.equal(missing.connectAttempts, 0);
    assert.equal(missing.signedInConnects, 0);
    await assert.rejects(readWeeklyMetrics({}, fetchFor({})), (err) => err.code === "unconfigured");
  });

  it("dates the JSON line, reads the newer ref labels, and adds one line for opt-in install pings", async () => {
    const now = Date.parse("2026-11-13T23:59:00Z");
    const seen = [];
    const values = {
      [START_VIEWS_KEY]: "40",
      "grill:metric:start_ref:home": "9",
      "grill:metric:start_ref:demo": "3",
      "grill:metric:start_ref:readme": "6",
      "grill:metric:start_ref:notify": "2",
      "grill:metric:start_ref:data-flow": "4",
      "grill:metric:start_ref:how-we-test": "1",
      "grill:metric:signup_ref:askgrill": "2",
      "grill:metric:first_grill_ref:askgrill": "1",
      // A tag off the fixed list is found by one bounded SCAN, and listed after the fixed labels.
      "grill:metric:start_ref:someone-else": "50",
      [INSTALL_PINGS_KEY]: "12",
      [FUNNEL_KEYS.grills]: "11",
    };
    const report = await readWeeklyMetrics(
      ENV,
      async (url, init) => {
        seen.push(JSON.parse(init.body));
        return fetchFor(values)(url, init);
      },
      now,
    );
    assert.deepEqual(START_REF_LABELS, ["home", "askgrill", "hn", "smithery", "demo", "x", "readme", "notify", "data-flow", "how-we-test", "team-pilot", "grilled-plan", "mcpso", "pulsemcp", "lobehub", "cursordir"]);
    assert.equal(INSTALL_PINGS_KEY, "grill:ping:unique");
    assert.equal(report.date, "2026-11-13");
    assert.equal(report.installPings, 12);
    assert.equal(report.users, undefined);
    // Each read is a GET of one key, plus one SCAN of the start_ref keys. The fake fetch refuses anything else.
    assert.deepEqual(seen.filter((args) => args[1] === INSTALL_PINGS_KEY), [["GET", INSTALL_PINGS_KEY]]);
    for (const label of START_REF_LABELS) {
      assert.deepEqual(seen.filter((args) => args[1] === `grill:metric:start_ref:${label}`), [["GET", `grill:metric:start_ref:${label}`]], label);
    }
    assert.deepEqual(seen.filter((args) => args[0] === "SCAN"), [["SCAN", "0", "MATCH", SCAN.match, "COUNT", String(SCAN.count)]]);
    assert.deepEqual(seen.filter((args) => String(args[1]).includes("someone-else")), [
      ["GET", "grill:metric:start_ref:someone-else"],
      ["GET", "grill:metric:signup_ref:someone-else"],
      ["GET", "grill:metric:first_grill_ref:someone-else"],
    ]);
    assert.equal(seen.some((args) => /^(KEYS|HGETALL|PFCOUNT)$/.test(args[0])), false);

    const lines = weeklyMetricLines(report);
    // Start views and start refs keep their places. The two connect lines sit after them.
    assert.equal(lines[6], "start views: 40");
    assert.equal(lines[7], "start refs: home 9 · demo 3 · readme 6 · notify 2 · data-flow 4 · how-we-test 1 · someone-else 50");
    assert.equal(lines[8], "signup refs: askgrill 2");
    assert.equal(lines[9], "first grills: askgrill 1");
    assert.deepEqual(seen.filter((args) => args[1] === "grill:metric:signup_ref:askgrill"), [["GET", "grill:metric:signup_ref:askgrill"]]);
    assert.deepEqual(seen.filter((args) => args[1] === "grill:metric:first_grill_ref:askgrill"), [["GET", "grill:metric:first_grill_ref:askgrill"]]);
    assert.equal(lines[10], "connect attempts: 0");
    assert.equal(lines[11], "signed-in connects: 0");
    assert.equal(lines[12], "grills: 11");
    assert.equal(lines[18], "email unsubscribes: 0");
    // The new line sits after them, just above the JSON line.
    assert.equal(lines.at(-2), "opt-in install pings: 12");
    assert.equal(lines.indexOf("opt-in install pings: 12") > 13, true);
    const json = JSON.parse(lines.at(-1));
    assert.equal(json.date, "2026-11-13");
    assert.equal(json.installPings, 12);
    assert.equal(json.startRefs.readme, 6);
    assert.equal(json.startRefs["how-we-test"], 1);
    assert.equal(json.startRefs["someone-else"], 50);
    assert.equal(json.startRefScan, "complete");
    assert.doesNotMatch(lines.at(-1), /decision|title|verdict/);
    assert.equal(startRefLine({ readme: 2, notify: 0 }), "start refs: readme 2");
    // A report made before these fields existed still prints.
    assert.equal(weeklyMetricLines({ paidIntentPricing: 0, paidIntentCheckout: 0, paidIntentNotify: 0, freeToPaid: 0 }).at(-2), "opt-in install pings: 0");
    // With no clock passed in, the date is today's UTC day.
    const today = await readWeeklyMetrics(ENV, fetchFor({}));
    assert.match(today.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(today.date, new Date().toISOString().slice(0, 10));
  });

  it("lists a label off the fixed list when it has a count, leaves out a zero one, and skips a key that is not a label", async () => {
    const seen = [];
    const values = {
      "grill:metric:start_ref:home": "5",
      "grill:metric:start_ref:glama": "3",
      "grill:metric:start_ref:uneed": "0",
      "grill:metric:start_ref:reddit-mcp": "2",
      "grill:metric:start_ref:x-premortem": "1",
      "grill:metric:signup_ref:glama": "1",
      "grill:metric:first_grill_ref:glama": "1",
    };
    // Keys no writer makes. normalizeRef never returns any of these labels.
    const invalid = ["Glama", "pat@example.com", "", "a b", "x".repeat(41), "glama:extra", "-lead"].map((label) => `grill:metric:start_ref:${label}`);
    for (const key of invalid) values[key] = "4";
    const report = await readWeeklyMetrics(ENV, async (url, init) => {
      seen.push(JSON.parse(init.body));
      return fetchFor(values)(url, init);
    });
    const lines = weeklyMetricLines(report);
    assert.equal(lines[7], "start refs: home 5 · glama 3 · reddit-mcp 2 · x-premortem 1", "the fixed labels first, as before, then the others in order");
    assert.equal(lines[8], "signup refs: glama 1");
    assert.equal(lines[9], "first grills: glama 1");
    assert.equal(report.startRefScan, "complete");
    assert.equal(report.startRefs.uneed, undefined, "a zero count is not listed");
    assert.deepEqual(Object.keys(report.startRefs).slice(START_REF_LABELS.length), ["glama", "reddit-mcp", "x-premortem"]);
    assert.deepEqual(seen.filter((args) => String(args[1]).endsWith(":uneed")), [["GET", "grill:metric:start_ref:uneed"]], "a zero label costs one read");
    assert.deepEqual(seen.filter((args) => invalid.includes(args[1])), [], "a key that is not a label is never read");
    for (const key of invalid) assert.equal(lines.slice(0, -1).some((line) => line.includes(key.slice("grill:metric:start_ref:".length) || "\u0000")), false, key);
    assert.equal(JSON.parse(lines.at(-1)).startRefs.glama, 3);
    assert.equal(JSON.parse(lines.at(-1)).startRefScan, "complete");
  });

  it("checks a label the same way normalizeRef does", () => {
    for (const label of ["home", "glama", "reddit-mcp", "x_premortem", "a", "9lives", "x".repeat(40), "Glama", "", "a b", "-lead", "_lead", "x".repeat(41), "a@b.com", "glama:extra", "lead\nx"]) {
      assert.equal(weekly.isRefLabel(label), label !== "" && normalizeRef(label) === label, JSON.stringify(label));
    }
  });

  it("stops the scan after a fixed number of calls, and says so on the start refs line", async () => {
    assert.deepEqual({ ...weekly.START_REF_SCAN }, SCAN);
    const seen = [];
    const report = await readWeeklyMetrics(ENV, async (url, init) => {
      const args = JSON.parse(init.body);
      seen.push(args);
      if (args[0] === "SCAN") {
        const at = Number(args[1]);
        // A store that never says it is done.
        return Response.json({ result: [String(at + 1), at === 0 ? ["grill:metric:start_ref:glama"] : []] });
      }
      return Response.json({ result: args[1] === "grill:metric:start_ref:glama" ? "3" : null });
    });
    assert.equal(seen.filter((args) => args[0] === "SCAN").length, SCAN.maxCalls);
    assert.equal(report.startRefScan, "capped");
    const lines = weeklyMetricLines(report);
    assert.equal(lines[7], "start refs: glama 3 (label scan capped: some labels not read)");
    assert.equal(JSON.parse(lines.at(-1)).startRefScan, "capped");
  });

  it("lists at most a fixed number of labels, in the same order whatever order the store gives", async () => {
    const labels = Array.from({ length: 150 }, (_, i) => `lbl${String(i).padStart(3, "0")}`);
    const run = async (keys, cursor = "0") => {
      const seen = [];
      const report = await readWeeklyMetrics(ENV, async (url, init) => {
        const args = JSON.parse(init.body);
        seen.push(args);
        if (args[0] === "SCAN") return Response.json({ result: [cursor, keys.map((label) => `grill:metric:start_ref:${label}`)] });
        return Response.json({ result: String(args[1]).startsWith("grill:metric:start_ref:lbl") ? "1" : null });
      });
      return { report, seen, line: weeklyMetricLines(report)[7] };
    };
    const forward = await run(labels);
    const backward = await run([...labels].reverse(), "7");
    const want = `start refs: ${labels.slice(0, SCAN.maxLabels).map((label) => `${label} 1`).join(" · ")} (label scan capped: some labels not read)`;
    assert.equal(forward.line, want);
    assert.equal(backward.line, want, "the same line from another order");
    assert.equal(forward.report.startRefScan, "capped");
    assert.equal(backward.seen.filter((args) => args[0] === "SCAN").length, 1, "the scan stops once the label cap is passed");
    assert.equal(forward.seen.filter((args) => args[0] === "GET" && String(args[1]).startsWith("grill:metric:start_ref:lbl")).length, SCAN.maxLabels);
  });

  it("still prints the fixed labels when the scan fails, and says so", async () => {
    const values = { "grill:metric:start_ref:home": "5" };
    const report = await readWeeklyMetrics(ENV, async (url, init) => {
      const args = JSON.parse(init.body);
      if (args[0] === "SCAN") return Response.json({ error: "NOPERM" }, { status: 400 });
      return Response.json({ result: values[args[1]] ?? null });
    });
    assert.equal(report.startRefScan, "failed");
    const lines = weeklyMetricLines(report);
    assert.equal(lines[7], "start refs: home 5 (label scan failed: only the fixed labels read)");
    assert.equal(lines[8], "signup refs: none");
    assert.equal(startRefLine({ home: 2 }, "complete"), "start refs: home 2");
    assert.equal(startRefLine({}, "capped"), "start refs: none (label scan capped: some labels not read)");
  });

  it("sums the last 7 UTC days of signed-in MCP funnel counts", async () => {
    const now = Date.parse("2026-12-27T15:04:00Z");
    const values = {
      [mcpDayKey("2026-12-27", "initialize")]: "3",
      [mcpDayKey("2026-12-21", "initialize")]: "2",
      [mcpDayKey("2026-12-20", "initialize")]: "9",
      [mcpDayKey("2026-12-26", "tools_list")]: "4",
      [mcpDayKey("2026-12-27", "tools_call")]: "1",
      [mcpDayKey("2026-12-22", "new_account")]: "1",
      [mcpDayKey("2026-12-27", "initialize_no_account")]: "2",
      [mcpDayKey("2026-12-25", "tools_list_no_account")]: "5",
    };
    const seen = [];
    const totals = await mcpSignedInDayTotals(async (args) => {
      seen.push(args);
      assert.equal(args[0], "GET");
      assert.equal(args.length, 2);
      return values[args[1]] ?? null;
    }, now);
    assert.deepEqual(totals, {
      initialize: 5,
      tools_list: 4,
      tools_call: 1,
      new_account: 1,
      initialize_no_account: 2,
      tools_list_no_account: 5,
    });
    assert.equal(seen.length, 7 * 6);
    assert.equal(seen.some((args) => String(args[1]).includes("2026-12-20")), false);
    assert.equal(mcpDayKey("2026-12-27", "initialize"), "grill:metric:mcp:day:2026-12-27:initialize");
    const lines = weeklyMetricLines(await readWeeklyMetrics(ENV, fetchFor({})));
    assert.equal(lines[10], "connect attempts: 0");
    assert.equal(lines[11], "signed-in connects: 0");
  });

  it("snapshot.sh appends the weekly lines after the Pro-interest line", () => {
    const snapshot = readFileSync(join(ROOT, "scripts/snapshot.sh"), "utf8");
    assert.match(snapshot, /notify-interest\.mjs/);
    assert.match(snapshot, /weekly-metrics\.mjs >> metrics\.jsonl/);
  });

  it("prints waiting-only email weeks apart from other eligible weeks", () => {
    const empty = { weeks: 0, returned: 0, activity: 0, tapOnly: 0 };
    const lines = emailTestLines({
      recipients: 2,
      sends: 2,
      ready: false,
      guardrail: "ok",
      clicks: 0,
      send: { weeks: 2, returned: 1, activity: 1, tapOnly: 0 },
      holdout: { weeks: 2, returned: 0, activity: 0, tapOnly: 0 },
      waitingSend: { weeks: 1, returned: 1, activity: 1, tapOnly: 0 },
      waitingHoldout: { weeks: 1, returned: 0, activity: 0, tapOnly: 0 },
      otherSend: { weeks: 1, returned: 0, activity: 0, tapOnly: 0 },
      otherHoldout: empty,
    });
    assert.equal(lines.length, 3);
    assert.equal(
      lines[2],
      "email test waiting-only: sent 1/1 returned (1 grill or look-back, 0 tap only) · held out 0/1 returned (0 grill or look-back, 0 tap only) · other weeks sent 0/1 returned (0 grill or look-back, 0 tap only) · held out 0/0 returned (0 grill or look-back, 0 tap only)",
    );
    assert.equal(emailTestLines({ recipients: 0, sends: 0, ready: false, guardrail: "ok", clicks: 0, send: empty, holdout: empty }).length, 2);
  });

});
