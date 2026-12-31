// Weekly impact email. Opt-out, on for a signed-in account. Counts match the Your grills page.
import { createSign, randomBytes } from "node:crypto";
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleAccount, handleDecisions, handleMcp, resetHostedCaches, runImpactDigest } from "../api/_hosted.mjs";
import { startFakeOpenRouter } from "./fixtures/fake-openrouter.mjs";
import { CLAUDE_WEB_REDIRECT, createMemoryRedis, dueForLookBack, grillImpact, lookbackStatus } from "./hostedCore.mjs";
import { testSigningKey } from "./testSigningKey.mjs";
import {
  IMPACT_EMAIL_SUBJECT,
  digestForAccount,
  emailReturnWeek,
  impactDigestKind,
  impactDigestRows,
  impactLookbackRows,
  impactDigestText,
  waitingDigestRows,
  waitingImpactLine,
  impactDigestWeek,
  impactEmailOn,
  impactSentKey,
  newlyDueLookbacks,
  readEmailExperiment,
  openImpactToken,
  sealImpactToken,
  weekGrills,
} from "./impactDigest.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RESOURCE = "https://mcp.example/mcp";
const FRIDAY = Date.parse("2027-01-08T19:00:00Z");
const WINDOW = impactDigestWeek(FRIDAY);

let privateKey;
let jwk;
before(async () => {
  ({ privateKey, jwk } = await testSigningKey());
});

function signJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", kid: "test-key", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const data = `${header}.${body}`;
  const sig = createSign("RSA-SHA256").update(data).sign(privateKey).toString("base64url");
  return `${data}.${sig}`;
}

function row(extra = {}) {
  return {
    id: extra.id || "rec1",
    title: extra.title || "Hire the contractor",
    createdAt: extra.createdAt || "2026-11-12T12:00:00.000Z",
    review: extra.review || "",
    verdict: extra.verdict || "",
    supersedes: extra.supersedes || "",
    impact: extra.impact || "",
    challengeKinds: extra.challengeKinds || [],
    lookback: extra.lookback || null,
    block: extra.block || "",
    stakes: extra.stakes || "",
    noLookback: extra.noLookback === true,
    revisesId: extra.revisesId || "",
    date: extra.date || "",
  };
}

const DIGEST_URLS = {
  outcome: (id, value) => `https://grillyour.ai/decisions?confirm=outcome&id=${id}&value=${value}&from=email`,
  decisions: "https://grillyour.ai/decisions",
  unsubscribe: "https://grillyour.ai/account?unsubscribe=token",
  settings: "https://grillyour.ai/account",
};

describe("weekly impact email copy", () => {
  it("uses the page count and never treats a verdict as a changed call", () => {
    const rows = [
      row({ id: "yes", impact: "changed", verdict: "holds up" }),
      row({ id: "after", supersedes: "2026-11-01 Earlier call" }),
      row({ id: "doubt", verdict: "doesn't hold up" }),
      row({ id: "kept", impact: "kept", verdict: "doesn't hold up" }),
      row({ id: "flag", challengeKinds: ["unsupported-claim"] }),
    ];
    const summary = grillImpact(rows);
    assert.equal(summary.changed, 2);
    assert.equal(summary.doubted, 1);
    assert.equal(summary.flagged, 1);
    assert.equal(summary.kept, 1);
    const text = impactDigestText({
      changed: summary.changed,
      count: summary.count,
      unknown: summary.unknown,
      doubted: summary.doubted,
      flagged: summary.flagged,
      lookbacks: [{ label: "Hire the contractor", card: "https://grillyour.ai/decisions#due", held: "https://grillyour.ai/decisions?confirm=outcome&id=due&value=held&from=email", no: "https://grillyour.ai/decisions?confirm=outcome&id=due&value=no&from=email", mixed: "https://grillyour.ai/decisions?confirm=outcome&id=due&value=mixed&from=email" }],
      decisionsUrl: "https://grillyour.ai/decisions",
      unsubscribeUrl: "https://grillyour.ai/account?unsubscribe=token",
      settingsUrl: "https://grillyour.ai/account",
    });
    assert.equal(IMPACT_EMAIL_SUBJECT, "Did Grill change your call?");
    assert.match(text, /^This week: 2 of 5 grills changed your call\./);
    assert.match(text, /1 unknown \(impact not confirmed\) · 1 called out \(not a confirmed change\) · 1 flagged \(not proof\)/);
    assert.match(text, /Look-back due: Hire the contractor\nCard: https:\/\/grillyour\.ai\/decisions#due\nHeld up: https:\/\/grillyour\.ai\/decisions\?confirm=outcome&id=due&value=held&from=email\nDidn't: /);
    assert.match(text, /Mixed: https:\/\/grillyour\.ai\/decisions\?confirm=outcome&id=due&value=mixed&from=email/);
    assert.match(text, /Your grills → https:\/\/grillyour\.ai\/decisions/);
    assert.match(text, /Unsubscribe: https:\/\/grillyour\.ai\/account\?unsubscribe=token/);
    assert.match(text, /Email settings: https:\/\/grillyour\.ai\/account/);
    assert.doesNotMatch(text, /doesn't hold up|changed the call yet|\$|\bspend\b|\bcost\b/i);
    assert.doesNotMatch(text, /Grill Pro is ready|RESEND_UNSUBSCRIBE_URL/);
  });

  it("drops a zero plan count and a zero source count, and a week with neither line", () => {
    const plans = impactDigestText({ changed: 0, count: 2, doubted: 2, flagged: 0, lookbacks: [], decisionsUrl: "https://grillyour.ai/decisions", unsubscribeUrl: "https://grillyour.ai/u", settingsUrl: "https://grillyour.ai/account" });
    assert.match(plans, /This week: 0 of 2 grills changed your call\./);
    assert.match(plans, /2 called out \(not a confirmed change\)/);
    assert.doesNotMatch(plans, /flagged \(not proof\)/);
    assert.doesNotMatch(plans, /unknown/);
    const sources = impactDigestText({ changed: 1, count: 1, doubted: 0, flagged: 3, lookbacks: [], decisionsUrl: "https://grillyour.ai/decisions", unsubscribeUrl: "https://grillyour.ai/u", settingsUrl: "https://grillyour.ai/account" });
    assert.match(sources, /This week: 1 of 1 grills changed your call\./);
    assert.match(sources, /3 flagged \(not proof\)/);
    assert.doesNotMatch(sources, /called out/);
    const neither = impactDigestText({ changed: 0, count: 0, doubted: 0, flagged: 0, lookbacks: [{ label: "Ship Friday", held: "https://h", no: "https://n", mixed: "https://m" }], decisionsUrl: "https://grillyour.ai/decisions", unsubscribeUrl: "https://grillyour.ai/u", settingsUrl: "https://grillyour.ai/account" });
    assert.doesNotMatch(neither, /This week:/);
    assert.doesNotMatch(neither, /flagged/);
    assert.match(neither, /Look-back due: Ship Friday/);
  });

  it("counts only this week's grills, and ranks due look-backs with high-stakes first", () => {
    const rows = [
      row({ id: "old", createdAt: "2026-12-01T12:00:00.000Z", review: "2026-12-20", title: "Old overdue", stakes: "normal" }),
      row({ id: "late-high", createdAt: "2026-12-01T12:00:00.000Z", review: "2026-12-18", title: "Hire the contractor", stakes: "high" }),
      row({ id: "new", createdAt: "2027-01-04T12:00:00.000Z", verdict: "doesn't hold up", title: "New plan" }),
      row({ id: "due", createdAt: "2026-12-01T12:00:00.000Z", review: "2027-01-04", title: "Rename a folder", stakes: "normal" }),
      row({ id: "done", createdAt: "2026-12-01T12:00:00.000Z", review: "2027-01-05", title: "Already read", stakes: "high", lookback: { happened: "Held up." } }),
      row({ id: "later", createdAt: "2027-01-12T12:00:00.000Z", review: "2027-01-12", title: "Next week", stakes: "high" }),
    ];
    assert.deepEqual(weekGrills(rows, WINDOW.startMs, WINDOW.endMs).map((item) => item.id), ["new"]);
    assert.deepEqual(newlyDueLookbacks(rows, WINDOW.startMs, WINDOW.endMs).map((item) => item.id), ["late-high", "due"]);
    const digest = digestForAccount(rows, WINDOW, {
      outcome: (id, value) => `https://grillyour.ai/decisions?confirm=outcome&id=${id}&value=${value}&from=email`,
      decisions: "https://grillyour.ai/decisions",
      unsubscribe: "https://grillyour.ai/account?unsubscribe=token",
      settings: "https://grillyour.ai/account",
    });
    assert.match(digest.text, /This week: 0 of 1 grills changed your call\./);
    assert.match(digest.text, /1 called out \(not a confirmed change\)/);
    assert.match(digest.text, /Look-back due: Hire the contractor/);
    assert.match(digest.text, /Look-back due: Rename a folder/);
    assert.doesNotMatch(digest.text, /Old overdue|Already read|Next week|New plan/);
    assert.equal(digestForAccount([row({ id: "quiet", createdAt: "2026-10-01T00:00:00.000Z", review: "2026-10-20", title: "Rename a folder", stakes: "normal" })], WINDOW, { outcome: () => "", decisions: "", unsubscribe: "", settings: "" }), null);
    const overdueHigh = digestForAccount([row({ id: "quiet-high", createdAt: "2026-10-01T00:00:00.000Z", review: "2026-10-20", title: "Hire the contractor", stakes: "high" })], WINDOW, { outcome: () => "", decisions: "https://grillyour.ai/decisions", unsubscribe: "https://u", settings: "https://s" });
    assert.match(overdueHigh.text, /Look-back due: Hire the contractor/);
  });

  it("includes normal and low look-backs due on the Friday send, once", () => {
    const firstFriday = impactDigestWeek(Date.parse("2027-01-01T18:01:00Z"));
    const nextFriday = impactDigestWeek(Date.parse("2027-01-08T19:00:00Z"));
    const sendAt = Date.parse("2027-01-01T18:01:00Z");
    const rows = [
      row({ id: "high-fri", createdAt: "2026-12-18T12:00:00.000Z", review: "2027-01-01", title: "Hire the contractor", stakes: "high" }),
      row({ id: "normal-fri", createdAt: "2026-12-18T12:00:00.000Z", review: "2027-01-01", title: "Rename a folder", stakes: "normal" }),
      row({ id: "low-fri", createdAt: "2026-12-18T12:00:00.000Z", review: "2027-01-01", title: "Tidy notes", stakes: "low" }),
    ];
    assert.equal(lookbackStatus(rows[0], sendAt).state, "due");
    assert.equal(lookbackStatus(rows[1], sendAt).state, "due");
    assert.equal(lookbackStatus(rows[2], sendAt).state, "due");
    assert.deepEqual(newlyDueLookbacks(rows, firstFriday.startMs, firstFriday.endMs).map((item) => item.id), ["high-fri", "low-fri", "normal-fri"]);
    const firstDigest = digestForAccount(rows, firstFriday, DIGEST_URLS);
    assert.match(firstDigest.text, /Look-back due: Hire the contractor/);
    assert.match(firstDigest.text, /Look-back due: Rename a folder/);
    assert.match(firstDigest.text, /Look-back due: Tidy notes/);
    assert.deepEqual(newlyDueLookbacks(rows, nextFriday.startMs, nextFriday.endMs).map((item) => item.id), ["high-fri"]);
    const nextDigest = digestForAccount(rows, nextFriday, DIGEST_URLS);
    assert.match(nextDigest.text, /Look-back due: Hire the contractor/);
    assert.doesNotMatch(nextDigest.text, /Rename a folder|Tidy notes/);
    const dueThisFriday = [row({ id: "normal-next", createdAt: "2026-12-25T12:00:00.000Z", review: "2027-01-08", title: "Move office", stakes: "normal" })];
    assert.deepEqual(newlyDueLookbacks(dueThisFriday, nextFriday.startMs, nextFriday.endMs).map((item) => item.id), ["normal-next"]);
  });

  it("caps the digest at 3 look-backs, high-stakes first, then newly due by review and id", () => {
    const rows = [
      row({ id: "h3", review: "2026-12-22", title: "Launch later", stakes: "high" }),
      row({ id: "h1", review: "2026-12-10", title: "Hire first", stakes: "high" }),
      row({ id: "h2b", review: "2026-12-15", title: "Price later", stakes: "high" }),
      row({ id: "h2a", review: "2026-12-15", title: "Price earlier id", stakes: "high" }),
      row({ id: "n1", review: "2027-01-03", title: "Rename a folder", stakes: "normal" }),
      row({ id: "low", review: "2027-01-02", title: "Tidy notes", stakes: "low" }),
    ];
    assert.deepEqual(newlyDueLookbacks(rows, WINDOW.startMs, WINDOW.endMs).map((item) => item.id), ["h1", "h2a", "h2b"]);
    const filled = newlyDueLookbacks(
      [
        row({ id: "h1", review: "2026-12-10", title: "Hire first", stakes: "high" }),
        row({ id: "n2", review: "2027-01-06", title: "Move office", stakes: "normal" }),
        row({ id: "n1", review: "2027-01-03", title: "Rename a folder", stakes: "normal" }),
        row({ id: "low", review: "2027-01-02", title: "Tidy notes", stakes: "low" }),
      ],
      WINDOW.startMs,
      WINDOW.endMs,
    );
    assert.deepEqual(filled.map((item) => item.id), ["h1", "low", "n1"]);
  });

  it("sends on Friday evenings and not on any other day", () => {
    assert.equal(impactDigestWeek(Date.parse("2027-01-01T19:00:00Z")).key, "2027-01-01");
    assert.equal(impactDigestWeek(Date.parse("2027-01-22T18:00:00Z")).index, 3);
    assert.equal(impactDigestWeek(Date.parse("2027-01-08T17:59:00Z")), null);
    assert.equal(impactDigestWeek(Date.parse("2027-01-09T19:00:00Z")), null);
    assert.equal(impactDigestWeek(Date.parse("2027-01-04T19:00:00Z")), null);
    assert.equal(emailReturnWeek(Date.parse("2027-01-08T19:00:00Z")), "2027-01-08");
    assert.equal(emailReturnWeek(Date.parse("2027-01-08T17:59:00Z")), "2027-01-01");
    assert.equal(emailReturnWeek(Date.parse("2027-01-11T10:00:00Z")), "2027-01-08");
    assert.equal(impactEmailOn({ email: "a@example.com" }), true);
    assert.equal(impactEmailOn({ email: "a@example.com", impactEmail: false }), false);
    assert.equal(impactEmailOn({ impactEmail: true }), false);
  });

  it("leaves dismissed records out of the weekly count and the look-back list", () => {
    const dismissed = Array.from({ length: 67 }, (_, index) =>
      row({
        id: `dismissed-${index}`,
        createdAt: "2027-01-04T12:00:00.000Z",
        title: `Dismissed ${index}`,
        noLookback: true,
      }),
    );
    assert.deepEqual(impactDigestRows(dismissed), []);
    assert.equal(digestForAccount(dismissed, WINDOW, DIGEST_URLS), null);

    const withReview = [
      row({
        id: "dismissed-due",
        createdAt: "2026-12-01T12:00:00.000Z",
        review: "2027-01-04",
        title: "Hire the contractor",
        stakes: "high",
        noLookback: true,
      }),
    ];
    assert.equal(digestForAccount(withReview, WINDOW, DIGEST_URLS), null);
    assert.deepEqual(newlyDueLookbacks(impactDigestRows(withReview), WINDOW.startMs, WINDOW.endMs), []);
  });

  it("counts mixed and normal records, and counts a record again after the mark is undone", () => {
    const mixed = [
      row({ id: "kept", createdAt: "2027-01-04T12:00:00.000Z", title: "Hire the contractor", verdict: "doesn't hold up" }),
      row({ id: "dismissed", createdAt: "2027-01-05T12:00:00.000Z", title: "Rename a folder", noLookback: true }),
      row({
        id: "dismissed-due",
        createdAt: "2026-12-01T12:00:00.000Z",
        review: "2027-01-04",
        title: "Ship Friday",
        stakes: "high",
        noLookback: true,
      }),
      row({ id: "due", createdAt: "2026-12-01T12:00:00.000Z", review: "2027-01-04", title: "Move office", stakes: "normal" }),
    ];
    const digest = digestForAccount(mixed, WINDOW, DIGEST_URLS);
    assert.match(digest.text, /This week: 0 of 1 grills changed your call\./);
    assert.match(digest.text, /1 called out \(not a confirmed change\)/);
    assert.match(digest.text, /Look-back due: Move office/);
    assert.doesNotMatch(digest.text, /Rename a folder|Ship Friday|Hire the contractor/);

    const normal = [row({ id: "plain", createdAt: "2027-01-04T12:00:00.000Z", title: "Hire the contractor" })];
    assert.match(digestForAccount(normal, WINDOW, DIGEST_URLS).text, /This week: 0 of 1 grills changed your call\./);

    const marked = row({ id: "undo", createdAt: "2027-01-04T12:00:00.000Z", title: "Raise the price", noLookback: true });
    assert.equal(digestForAccount([marked], WINDOW, DIGEST_URLS), null);
    marked.noLookback = false;
    assert.match(digestForAccount([marked], WINDOW, DIGEST_URLS).text, /This week: 0 of 1 grills changed your call\./);
  });

  it("does not let a dismissed revision chain count through an earlier version", () => {
    const chain = [
      row({
        id: "earlier",
        date: "2027-01-04",
        createdAt: "2027-01-04T12:00:00.000Z",
        title: "Ship the beta on Friday",
        review: "2027-01-06",
        stakes: "high",
      }),
      row({
        id: "latest",
        date: "2027-01-05",
        createdAt: "2027-01-05T12:00:00.000Z",
        title: "Ship the beta on Monday",
        revisesId: "earlier",
        noLookback: true,
      }),
    ];
    assert.deepEqual(impactDigestRows(chain).map((item) => item.id), []);
    assert.equal(digestForAccount(chain, WINDOW, DIGEST_URLS), null);

    const openLatest = [
      chain[0],
      row({
        id: "latest-open",
        date: "2027-01-05",
        createdAt: "2027-01-05T12:00:00.000Z",
        title: "Ship the beta on Monday",
        revisesId: "earlier",
      }),
    ];
    const digest = digestForAccount(openLatest, WINDOW, DIGEST_URLS);
    assert.match(digest.text, /This week: 0 of 2 grills changed your call\./);
  });

  it("reminds only the latest saved version of a revision chain", () => {
    const firstFriday = impactDigestWeek(Date.parse("2027-01-01T18:01:00Z"));
    const urls = {
      ...DIGEST_URLS,
      card: (id) => `https://grillyour.ai/decisions#${id}`,
    };
    const answeredLatest = [
      row({
        id: "old1",
        title: "Choose a contractor",
        date: "2026-12-01",
        createdAt: "2026-12-01T15:00:00Z",
        review: "2026-12-30",
        stakes: "high",
      }),
      row({
        id: "new1",
        title: "Choose a different contractor",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2026-12-31",
        stakes: "high",
        revisesId: "old1",
        lookback: { happened: "Held up. It worked." },
      }),
    ];
    assert.deepEqual(dueForLookBack(answeredLatest, Date.parse("2027-01-01T18:01:00Z")), []);
    assert.equal(digestForAccount(answeredLatest, firstFriday, urls), null);

    const answeredSupersedes = [
      answeredLatest[0],
      row({
        id: "new-super",
        title: "Choose a different contractor",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2026-12-31",
        stakes: "high",
        supersedes: "2026-12-01 Choose a contractor",
        lookback: { happened: "Held up. It worked." },
      }),
    ];
    assert.deepEqual(dueForLookBack(answeredSupersedes, Date.parse("2027-01-01T18:01:00Z")), []);
    assert.equal(digestForAccount(answeredSupersedes, firstFriday, urls), null);

    const bothDueRevises = [
      row({
        id: "old-open",
        title: "Choose a contractor",
        date: "2026-12-01",
        createdAt: "2026-12-01T15:00:00Z",
        review: "2026-12-30",
        stakes: "high",
      }),
      row({
        id: "new-open",
        title: "Choose a different contractor",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2026-12-31",
        stakes: "high",
        revisesId: "old-open",
      }),
    ];
    const revisesDigest = digestForAccount(bothDueRevises, firstFriday, urls);
    assert.match(revisesDigest.text, /Look-back due: Choose a different contractor/);
    assert.match(revisesDigest.text, /Card: https:\/\/grillyour\.ai\/decisions#new-open/);
    assert.doesNotMatch(revisesDigest.text, /Choose a contractor|#old-open|id=old-open/);
    assert.equal((revisesDigest.text.match(/Look-back due:/g) || []).length, 1);

    const bothDueSupersedes = [
      bothDueRevises[0],
      row({
        id: "new-super-open",
        title: "Choose a different contractor",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2026-12-31",
        stakes: "high",
        supersedes: "2026-12-01 Choose a contractor",
      }),
    ];
    const supersedesDigest = digestForAccount(bothDueSupersedes, firstFriday, urls);
    assert.match(supersedesDigest.text, /Look-back due: Choose a different contractor/);
    assert.match(supersedesDigest.text, /Card: https:\/\/grillyour\.ai\/decisions#new-super-open/);
    assert.doesNotMatch(supersedesDigest.text, /Choose a contractor|#old-open|id=old-open/);
    assert.equal((supersedesDigest.text.match(/Look-back due:/g) || []).length, 1);

    const latestDue = [
      row({
        id: "earlier-due",
        title: "Ship the beta on Friday",
        date: "2026-12-01",
        createdAt: "2026-12-01T15:00:00Z",
        review: "2026-12-20",
        stakes: "high",
      }),
      row({
        id: "latest-due",
        title: "Ship the beta on Monday",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2027-01-04",
        stakes: "high",
        revisesId: "earlier-due",
      }),
    ];
    const latestDigest = digestForAccount(latestDue, WINDOW, urls);
    assert.match(latestDigest.text, /Look-back due: Ship the beta on Monday/);
    assert.match(latestDigest.text, /Card: https:\/\/grillyour\.ai\/decisions#latest-due/);
    assert.doesNotMatch(latestDigest.text, /Ship the beta on Friday|#earlier-due|id=earlier-due/);

    const dismissedChain = [
      row({
        id: "dismissed-earlier",
        title: "Hire the contractor",
        date: "2026-12-01",
        createdAt: "2026-12-01T15:00:00Z",
        review: "2026-12-30",
        stakes: "high",
      }),
      row({
        id: "dismissed-latest",
        title: "Hire in house",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2026-12-31",
        stakes: "high",
        revisesId: "dismissed-earlier",
        noLookback: true,
      }),
    ];
    assert.deepEqual(impactDigestRows(dismissedChain), []);
    assert.equal(digestForAccount(dismissedChain, firstFriday, urls), null);

    const capped = [
      row({
        id: "chain-old",
        title: "Old chain title",
        date: "2026-12-01",
        createdAt: "2026-12-01T12:00:00Z",
        review: "2026-12-10",
        stakes: "high",
      }),
      row({
        id: "chain-new",
        title: "New chain title",
        date: "2026-12-02",
        createdAt: "2026-12-02T12:00:00Z",
        review: "2026-12-28",
        stakes: "high",
        revisesId: "chain-old",
      }),
      row({ id: "keep-a", title: "Keep A", createdAt: "2026-12-01T12:00:00Z", review: "2026-12-11", stakes: "high" }),
      row({ id: "keep-b", title: "Keep B", createdAt: "2026-12-01T12:00:00Z", review: "2026-12-12", stakes: "high" }),
      row({ id: "keep-c", title: "Keep C", createdAt: "2026-12-01T12:00:00Z", review: "2026-12-13", stakes: "high" }),
    ];
    assert.deepEqual(
      newlyDueLookbacks(impactDigestRows(capped), firstFriday.startMs, firstFriday.endMs).map((item) => item.id),
      ["keep-a", "keep-b", "keep-c"],
    );
    const cappedDigest = digestForAccount(capped, firstFriday, urls);
    assert.match(cappedDigest.text, /Look-back due: Keep A/);
    assert.match(cappedDigest.text, /Look-back due: Keep B/);
    assert.match(cappedDigest.text, /Look-back due: Keep C/);
    assert.doesNotMatch(cappedDigest.text, /Old chain title|New chain title|#chain-old|#chain-new/);

    const weekChain = [
      row({
        id: "week-old",
        title: "Hire the contractor",
        date: "2027-01-04",
        createdAt: "2027-01-04T12:00:00Z",
        review: "2027-01-06",
        stakes: "high",
      }),
      row({
        id: "week-new",
        title: "Hire in house",
        date: "2027-01-05",
        createdAt: "2027-01-05T12:00:00Z",
        review: "2027-01-20",
        stakes: "high",
        revisesId: "week-old",
        supersedes: "2027-01-04 Hire the contractor",
      }),
    ];
    const weekDigest = digestForAccount(weekChain, WINDOW, urls);
    assert.match(weekDigest.text, /This week: 1 of 2 grills changed your call\./);
    assert.doesNotMatch(weekDigest.text, /Look-back due:/);

    const threeNode = [
      row({
        id: "chain-c",
        title: "Choose a different contractor",
        date: "2026-12-03",
        createdAt: "2026-12-03T15:00:00Z",
        review: "2026-12-30",
        stakes: "high",
        revisesId: "chain-b",
      }),
      row({
        id: "chain-a",
        title: "Choose a contractor",
        date: "2026-12-01",
        createdAt: "2026-12-01T15:00:00Z",
        review: "2026-12-28",
        stakes: "high",
      }),
      row({
        id: "chain-b",
        title: "Choose a contractor again",
        date: "2026-12-02",
        createdAt: "2026-12-02T15:00:00Z",
        review: "2026-12-29",
        stakes: "high",
        revisesId: "chain-a",
        noLookback: true,
      }),
    ];
    assert.deepEqual(dueForLookBack(threeNode, Date.parse("2027-01-01T18:01:00Z")).map((item) => item.id), ["chain-c"]);
    assert.deepEqual(impactLookbackRows(threeNode).map((item) => item.id), ["chain-c"]);
    const threeDigest = digestForAccount(threeNode, firstFriday, urls);
    assert.match(threeDigest.text, /Look-back due: Choose a different contractor/);
    assert.match(threeDigest.text, /Card: https:\/\/grillyour\.ai\/decisions#chain-c/);
    assert.doesNotMatch(threeDigest.text, /Look-back due: Choose a contractor\n|Look-back due: Choose a contractor again|#chain-a|#chain-b|id=chain-a|id=chain-b/);
    assert.equal((threeDigest.text.match(/Look-back due:/g) || []).length, 1);
  });

  it("adds a waiting count and link, with no decision details, and leaves counts and look-backs unchanged", () => {
    const waiting = [
      {
        id: "wait-1",
        title: "Hire the contractor",
        createdAt: "2027-01-04T12:00:00.000Z",
        date: "2027-01-04",
        verdict: "doesn't hold up",
        revisesId: "",
        supersedes: "",
      },
    ];
    assert.equal(waitingImpactLine(1, DIGEST_URLS.decisions), "1 grill is waiting for you to say what you decided: https://grillyour.ai/decisions");
    assert.equal(waitingImpactLine(2, DIGEST_URLS.decisions), "2 grills are waiting for you to say what you decided: https://grillyour.ai/decisions");
    const onlyWaiting = digestForAccount([], WINDOW, DIGEST_URLS, waiting);
    assert.equal(onlyWaiting.waitingOnly, true);
    assert.match(onlyWaiting.text, /^1 grill is waiting for you to say what you decided: https:\/\/grillyour\.ai\/decisions\n/);
    assert.match(onlyWaiting.text, /Your grills → https:\/\/grillyour\.ai\/decisions/);
    assert.doesNotMatch(onlyWaiting.text, /Hire the contractor|doesn't hold up|This week:|Look-back due:/);
    assert.equal(impactDigestKind([], WINDOW, waiting), "waiting");
    const supersedesChain = [
      { ...waiting[0], id: "wait-super-old", title: "Ship the beta on Friday" },
      {
        id: "wait-super-new",
        title: "Ship the beta on Monday",
        createdAt: "2027-01-05T12:00:00.000Z",
        date: "2027-01-05",
        verdict: "shaky",
        revisesId: "",
        supersedes: "2027-01-04 Ship the beta on Friday",
      },
    ];
    assert.deepEqual(waitingDigestRows([], supersedesChain).map((item) => item.id), ["wait-super-new"]);
    const savedRevision = digestForAccount(
      [row({ id: "saved-latest", title: "Hire in house", createdAt: "2026-12-01T12:00:00.000Z", date: "2026-12-02", revisesId: "wait-1" })],
      WINDOW,
      DIGEST_URLS,
      waiting,
    );
    assert.equal(savedRevision, null);
    const threeNode = waitingDigestRows(
      [row({ id: "mid", title: "Hire again", createdAt: "2026-12-02T12:00:00.000Z", date: "2026-12-02", revisesId: "wait-1", noLookback: true })],
      [
        waiting[0],
        { id: "latest-wait", title: "Hire later", createdAt: "2026-12-03T12:00:00.000Z", date: "2026-12-03", revisesId: "mid", verdict: "shaky" },
      ],
    );
    assert.deepEqual(threeNode.map((item) => item.id), ["latest-wait"]);

    const revised = [
      waiting[0],
      {
        id: "wait-2",
        title: "Hire in house",
        createdAt: "2027-01-05T12:00:00.000Z",
        date: "2027-01-05",
        verdict: "shaky",
        revisesId: "wait-1",
        supersedes: "",
      },
    ];
    assert.deepEqual(waitingDigestRows([], revised).map((item) => item.id), ["wait-2"]);
    const revisedDigest = digestForAccount([], WINDOW, DIGEST_URLS, revised);
    assert.match(revisedDigest.text, /1 grill is waiting for you to say what you decided/);
    assert.doesNotMatch(revisedDigest.text, /2 grills are waiting|Hire the contractor|Hire in house|shaky/);

    const dismissedDraft = [{ ...waiting[0], noLookback: true }];
    assert.deepEqual(waitingDigestRows([], dismissedDraft), []);
    assert.equal(digestForAccount([], WINDOW, DIGEST_URLS, dismissedDraft), null);

    const dismissedChain = {
      records: [
        row({
          id: "kept-latest",
          title: "Hire in house",
          createdAt: "2026-12-01T12:00:00.000Z",
          date: "2026-12-01",
          revisesId: "wait-old",
          noLookback: true,
        }),
      ],
      drafts: [
        {
          id: "wait-old",
          title: "Hire the contractor",
          createdAt: "2026-11-20T12:00:00.000Z",
          date: "2026-11-20",
          verdict: "doesn't hold up",
        },
      ],
    };
    assert.deepEqual(waitingDigestRows(dismissedChain.records, dismissedChain.drafts), []);
    assert.equal(digestForAccount(dismissedChain.records, WINDOW, DIGEST_URLS, dismissedChain.drafts), null);

    const quiet = [row({ id: "quiet", createdAt: "2026-10-01T00:00:00.000Z", review: "2026-10-20", title: "Rename a folder", stakes: "normal" })];
    assert.equal(digestForAccount(quiet, WINDOW, DIGEST_URLS, []), null);
    assert.equal(impactDigestKind(quiet, WINDOW, []), null);

    const mixed = digestForAccount(
      [row({ id: "week", createdAt: "2027-01-04T12:00:00.000Z", title: "Move office", verdict: "doesn't hold up" })],
      WINDOW,
      DIGEST_URLS,
      waiting,
    );
    assert.equal(mixed.waitingOnly, false);
    assert.match(mixed.text, /This week: 0 of 1 grills changed your call\./);
    assert.match(mixed.text, /1 called out \(not a confirmed change\)/);
    assert.match(mixed.text, /1 grill is waiting for you to say what you decided: https:\/\/grillyour\.ai\/decisions/);
    assert.doesNotMatch(mixed.text, /Hire the contractor|Move office/);

    const due = digestForAccount(
      [row({ id: "due", createdAt: "2026-12-01T12:00:00.000Z", review: "2027-01-04", title: "Rename a folder", stakes: "normal" })],
      WINDOW,
      DIGEST_URLS,
      waiting,
    );
    assert.match(due.text, /Look-back due: Rename a folder/);
    assert.match(due.text, /1 grill is waiting for you to say what you decided/);
    assert.equal((due.text.match(/Look-back due:/g) || []).length, 1);
  });

  it("signs an unsubscribe token that a later week can still open", () => {
    const secret = randomBytes(32);
    const token = sealImpactToken("g_person", secret, Date.parse("2026-12-30T00:00:00Z"));
    const openedAt = Date.parse("2026-12-20T00:00:00Z");
    assert.deepEqual(openImpactToken(token, secret, openedAt), { id: "g_person" });
    assert.equal(openImpactToken(token, secret, Date.parse("2026-12-31T00:00:00Z")), null);
    assert.equal(openImpactToken(`${token}x`, secret, openedAt), null);
    assert.equal(openImpactToken(token, randomBytes(32), openedAt), null);
  });
});

function world() {
  const memory = createMemoryRedis();
  const emails = [];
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
    RESEND_API_KEY: "re_test_key",
    GRILL_PRO_EMAIL_FROM: "Grill <notes@grillyour.ai>",
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === env.CLERK_JWKS_URL) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.clerk.com/v1/users/")) {
      return Response.json({
        id: decodeURIComponent(u.split("/").pop()),
        primary_email_address_id: "idn_1",
        email_addresses: [{ id: "idn_1", email_address: "invitee@example.com", verification: { status: "verified" } }],
      });
    }
    if (u === "https://openrouter.ai/api/v1/keys" && init.method === "POST") {
      return Response.json({ key: "sk-or-v1-hosted-user-key-never-shown-0001", data: { hash: "hash_hosted_1", limit: 1, limit_reset: null } });
    }
    if (u.startsWith("https://openrouter.ai/api/v1/keys/")) {
      return Response.json({ data: { hash: "hash_hosted_1", limit: 1, usage: 0, usage_monthly: 0, disabled: false } });
    }
    if (u === "https://api.resend.com/emails" && init.method === "POST") {
      emails.push(JSON.parse(init.body));
      return Response.json({ id: "email_1" });
    }
    if (u.startsWith("https://api.resend.com/")) throw new Error(`launch list was contacted ${u}`);
    throw new Error(`unexpected fetch ${init.method || "GET"} ${u}`);
  };
  return { env, fetch: fetchImpl, redis: async (args) => memory.command(args), memory, emails, impactArm: () => "send" };
}

function cookie() {
  return `__session=${signJwt({ iss: "https://clerk.example.test", sub: "user_invitee", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
}

async function grillOnly(ctx, fake, title, now) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const res = await handleMcp(
    new Request(RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill", arguments: { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false } } }),
    }),
    { ...ctx, ...deps },
  );
  const grilled = await res.json();
  assert.equal(grilled.result.isError, false, grilled.result?.content?.[0]?.text || "");
}

async function markNoLookback(ctx, fake, now) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const listed = await handleMcp(
    new Request(RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "grill_look_back", arguments: { view: "waiting" } } }),
    }),
    { ...ctx, ...deps },
  );
  const waiting = await listed.json();
  const text = waiting.result?.content?.[0]?.text || "";
  const id = text.trim().split(" · ").pop();
  assert.ok(id, text);
  const marked = await handleMcp(
    new Request(RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "grill_decided", arguments: { pick: "no look-back needed", record_ref: id } } }),
    }),
    { ...ctx, ...deps },
  );
  const done = await marked.json();
  assert.equal(done.result.isError, false, done.result?.content?.[0]?.text || "");
}

async function decide(ctx, fake, title, now) {
  const token = signJwt({
    iss: "https://clerk.example.test",
    sub: "user_invitee",
    aud: RESOURCE,
    exp: Math.floor(Date.now() / 1000) + 3600,
    redirect_uri: CLAUDE_WEB_REDIRECT,
  });
  const deps = { judgeOpenRouterUrl: fake.env.JUDGE_OPENROUTER_URL, judgeDecisionsUrl: fake.env.JUDGE_DECISIONS_URL, now };
  const call = (id, name, args) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
  const send = async (body) => {
    const res = await handleMcp(
      new Request(RESOURCE, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }),
      { ...ctx, ...deps },
    );
    return res.json();
  };
  const grilled = await send(call(1, "grill", { subject: `Decision: ${title}\nI'm 60% sure.`, keep_records: true, quality_check: false }));
  assert.equal(grilled.result.isError, false, grilled.result?.content?.[0]?.text || "");
  await send(call(2, "grill_decided", { decided: `Go with ${title}.` }));
}

describe("weekly impact email batch", () => {
  it("logs a held-out account without sending, and marks a return within the week", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = { ...world(), impactArm: () => "holdout" };
      await decide(ctx, fake, "Hire the contractor", Date.parse("2027-01-04T12:00:00Z"));
      const held = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(held.sent, 0);
      assert.equal(held.held, 1);
      assert.equal(ctx.emails.length, 0);
      const holdout = await ctx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:holdout"]);
      assert.equal(holdout.length, 1);
      await decide(ctx, fake, "Raise the price", Date.parse("2027-01-10T12:00:00Z"));
      const back = await ctx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:grill"]);
      assert.deepEqual(back, holdout);
      const readout = await readEmailExperiment((args) => ctx.memory.command(args), Date.parse("2027-01-11T00:00:00Z"));
      assert.deepEqual(readout.holdout, { weeks: 1, returned: 1, activity: 1, tapOnly: 0 });
      assert.equal(readout.ready, false);
      const sendCtx = world();
      await decide(sendCtx, fake, "Hire the contractor", Date.parse("2027-01-04T12:00:00Z"));
      await runImpactDigest({ ...sendCtx, now: FRIDAY });
      assert.equal((await sendCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:send"])).length, 1);
    } finally {
      await fake.close();
    }
  });

  it("emails a waiting-only account with the count and link, and holds out the same week", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const sendCtx = world();
      await grillOnly(sendCtx, fake, "Hire the contractor", Date.parse("2027-01-04T12:00:00Z"));
      const sent = await runImpactDigest({ ...sendCtx, now: FRIDAY });
      assert.equal(sent.sent, 1);
      assert.equal(sendCtx.emails.length, 1);
      assert.match(sendCtx.emails[0].text, /1 grill is waiting for you to say what you decided: https:\/\/grillyour\.ai\/decisions\?from=email/);
      assert.match(sendCtx.emails[0].text, /Your grills → https:\/\/grillyour\.ai\/decisions\?from=email/);
      assert.doesNotMatch(sendCtx.emails[0].text, /Hire the contractor|This week:|Look-back due:|doesn't hold up|Shaky|Solid/);
      assert.equal((await sendCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:send"])).length, 1);

      resetHostedCaches();
      const holdCtx = { ...world(), impactArm: () => "holdout" };
      await grillOnly(holdCtx, fake, "Hire the contractor", Date.parse("2027-01-04T12:00:00Z"));
      const held = await runImpactDigest({ ...holdCtx, now: FRIDAY });
      assert.equal(held.sent, 0);
      assert.equal(held.held, 1);
      assert.equal(holdCtx.emails.length, 0);
      assert.equal((await holdCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:holdout"])).length, 1);
    } finally {
      await fake.close();
    }
  });

  it("counts a revised waiting chain once, and skips no-look-back or dismissed waiting chains", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const revisedCtx = world();
      await grillOnly(revisedCtx, fake, "Hire a contractor for the launch.", Date.parse("2027-01-04T12:00:00Z"));
      await grillOnly(revisedCtx, fake, "Revised: hire a contractor for the launch.", Date.parse("2027-01-04T12:01:00Z"));
      const revised = await runImpactDigest({ ...revisedCtx, now: FRIDAY });
      assert.equal(revised.sent, 1);
      assert.match(revisedCtx.emails[0].text, /1 grill is waiting for you to say what you decided/);
      assert.doesNotMatch(revisedCtx.emails[0].text, /2 grills are waiting|Hire a contractor|Revised/);

      resetHostedCaches();
      const markedCtx = world();
      await grillOnly(markedCtx, fake, "Rename a folder", Date.parse("2027-01-04T12:00:00Z"));
      await markNoLookback(markedCtx, fake, Date.parse("2027-01-04T13:00:00Z"));
      const marked = await runImpactDigest({ ...markedCtx, now: FRIDAY });
      assert.equal(marked.sent, 0);
      assert.equal(marked.held, 0);
      assert.equal(markedCtx.emails.length, 0);
      assert.deepEqual(await markedCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:send"]), []);
    } finally {
      await fake.close();
    }
  });

  it("does not send or assign an experiment arm when every record is dismissed", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const sendCtx = world();
      await grillOnly(sendCtx, fake, "Rename a folder", Date.parse("2027-01-04T12:00:00Z"));
      await markNoLookback(sendCtx, fake, Date.parse("2027-01-04T13:00:00Z"));
      const skipped = await runImpactDigest({ ...sendCtx, now: FRIDAY });
      assert.equal(skipped.sent, 0);
      assert.equal(skipped.held, 0);
      assert.equal(sendCtx.emails.length, 0);
      assert.deepEqual(await sendCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:send"]), []);
      assert.deepEqual(await sendCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:holdout"]), []);

      resetHostedCaches();
      const holdCtx = { ...world(), impactArm: () => "holdout" };
      await grillOnly(holdCtx, fake, "Rename a folder", Date.parse("2027-01-04T12:00:00Z"));
      await markNoLookback(holdCtx, fake, Date.parse("2027-01-04T13:00:00Z"));
      const held = await runImpactDigest({ ...holdCtx, now: FRIDAY });
      assert.equal(held.sent, 0);
      assert.equal(held.held, 0);
      assert.deepEqual(await holdCtx.memory.command(["SMEMBERS", "grill:exp:weekly-email:2027-01-08:holdout"]), []);
    } finally {
      await fake.close();
    }
  });

  it("emails a signed-in account by default, skips a quiet week, and does not send twice", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const quiet = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(quiet.sent, 0);
      assert.equal(ctx.emails.length, 0);
      await decide(ctx, fake, "Hire the contractor", Date.parse("2027-01-04T12:00:00Z"));
      const first = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(first.sent, 1);
      assert.equal(ctx.emails.length, 1);
      assert.equal(ctx.emails[0].subject, "Did Grill change your call?");
      assert.equal(ctx.emails[0].to, "invitee@example.com");
      assert.match(ctx.emails[0].text, /This week: 0 of 1 grills changed your call\./);
      assert.match(ctx.emails[0].text, /Your grills → https:\/\/grillyour\.ai\/decisions\?from=email/);
      assert.match(ctx.emails[0].text, /Unsubscribe: https:\/\/grillyour\.ai\/account\?unsubscribe=/);
      assert.match(ctx.emails[0].text, /Email settings: https:\/\/grillyour\.ai\/account/);
      assert.equal(ctx.emails[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
      assert.doesNotMatch(ctx.emails[0].text, /\$|spend|doesn't hold up/);
      const again = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(again.sent, 0);
      assert.equal(ctx.emails.length, 1);
      const saturday = await runImpactDigest({ ...ctx, now: Date.parse("2027-01-09T19:00:00Z") });
      assert.equal(saturday.reason, "not-scheduled");
      assert.equal(ctx.emails.length, 1);
    } finally {
      await fake.close();
    }
  });

  it("does not email someone who turned it off, and one click from the email turns it off", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      await decide(ctx, fake, "Hire the contractor", Date.parse("2027-01-04T12:00:00Z"));
      const account = await handleAccount(new Request("https://grillyour.ai/account", { headers: { cookie: cookie() } }), { ...ctx, now: FRIDAY });
      const html = await account.text();
      assert.match(html, /<span class="setting-name">Weekly email<\/span> <span class="state" data-state="on">On<\/span>/);
      assert.match(html, /name="action" value="impact-email"/);
      assert.match(html, /Turn off weekly email/);
      assert.doesNotMatch(html, /Turn on weekly email/);
      assert.match(html, /X-Grill-InPlace/);
      assert.doesNotMatch(html, /<script[^>]+src=/);
      const off = await handleAccount(
        new Request("https://grillyour.ai/account", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
          body: "action=impact-email&value=off",
        }),
        { ...ctx, now: FRIDAY },
      );
      assert.equal(off.status, 303);
      const skipped = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(skipped.sent, 0);
      assert.equal(ctx.emails.length, 0);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_unsubscribes"]), "1");
      const back = await handleAccount(
        new Request("https://grillyour.ai/account", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
          body: "action=impact-email&value=on",
        }),
        { ...ctx, now: FRIDAY },
      );
      assert.equal(back.status, 303);
      const sent = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(sent.sent, 1);
      const link = ctx.emails[0].text.match(/Unsubscribe: (https:\/\/\S+)/)[1];
      const unsub = await handleAccount(new Request(link), { ...ctx, now: FRIDAY });
      const done = await unsub.text();
      assert.equal(unsub.status, 200);
      assert.match(done, /Weekly email is off/);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_unsubscribes"]), "2");
      const repeat = await handleAccount(new Request(link, { method: "POST" }), { ...ctx, now: FRIDAY });
      assert.equal(repeat.status, 200);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_unsubscribes"]), "2");
      await ctx.memory.command(["DEL", impactSentKey("invitee@example.com", "2027-01-08")]);
      const blocked = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(blocked.sent, 0);
      assert.equal(ctx.emails.length, 1);
    } finally {
      await fake.close();
    }
  });

  it("counts a signed-in Card link open and still opens the same card", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const made = Date.parse("2027-01-02T12:00:00Z");
      await decide(ctx, fake, "Price the seats", made);
      const page = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: cookie() } }), { ...ctx, now: made });
      const html = await page.text();
      const id = html.match(/\/decisions\?id=([A-Za-z0-9_-]+)/)[1];
      await handleDecisions(
        new Request("https://grillyour.ai/decisions", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
          body: `action=review&id=${id}&value=set&review=2027-01-04`,
        }),
        { ...ctx, now: made },
      );
      const sent = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(sent.sent, 1);
      const card = ctx.emails[0].text.match(/Card: (https:\/\/\S+)/)[1];
      assert.equal(card, `https://grillyour.ai/decisions?from=email#${id}`);
      assert.equal(await ctx.memory.command(["GET", "grill:exp:weekly-email:2027-01-08:clicks"]), null);
      const opened = new URL(card);
      opened.hash = "";
      const anon = await handleDecisions(new Request(opened), { ...ctx, now: FRIDAY });
      assert.equal(anon.status, 302);
      assert.equal(await ctx.memory.command(["GET", "grill:exp:weekly-email:2027-01-08:clicks"]), null);
      const seen = await handleDecisions(new Request(opened, { headers: { cookie: cookie() } }), { ...ctx, now: FRIDAY });
      const body = await seen.text();
      assert.equal(seen.status, 200);
      assert.match(body, new RegExp(`id="${id}"`));
      assert.match(body, /Price the seats/);
      assert.equal(await ctx.memory.command(["GET", "grill:exp:weekly-email:2027-01-08:clicks"]), "1");
      const again = await handleDecisions(new Request(opened, { headers: { cookie: cookie() } }), { ...ctx, now: FRIDAY });
      assert.equal(again.status, 200);
      assert.equal(await ctx.memory.command(["GET", "grill:exp:weekly-email:2027-01-08:clicks"]), "2");
    } finally {
      await fake.close();
    }
  });

  it("opens a confirm page from an outcome link and records only on an authenticated POST", async () => {
    const fake = await startFakeOpenRouter();
    try {
      resetHostedCaches();
      const ctx = world();
      const made = Date.parse("2027-01-02T12:00:00Z");
      await decide(ctx, fake, "Price the seats", made);
      const page = await handleDecisions(new Request("https://grillyour.ai/decisions", { headers: { cookie: cookie() } }), { ...ctx, now: made });
      const html = await page.text();
      const id = html.match(/\/decisions\?id=([A-Za-z0-9_-]+)/)[1];
      await handleDecisions(
        new Request("https://grillyour.ai/decisions", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
          body: `action=review&id=${id}&value=set&review=2027-01-04`,
        }),
        { ...ctx, now: made },
      );
      const sent = await runImpactDigest({ ...ctx, now: FRIDAY });
      assert.equal(sent.sent, 1);
      assert.match(ctx.emails[0].text, /Look-back due: Price the seats/);
      const held = ctx.emails[0].text.match(/Held up: (https:\/\/\S+)/)[1];
      assert.match(held, /confirm=outcome/);
      assert.match(held, /value=held/);
      assert.match(held, /from=email/);
      const anon = await handleDecisions(new Request(held), { ...ctx, now: FRIDAY });
      assert.equal(anon.status, 302);
      const back = new URL(new URL(anon.headers.get("location")).searchParams.get("redirect_url"));
      assert.equal(back.searchParams.get("confirm"), "outcome");
      assert.equal(back.searchParams.get("id"), id);
      assert.equal(back.searchParams.get("value"), "held");
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_lookbacks"]), null);
      const seen = await handleDecisions(new Request(held, { headers: { cookie: cookie() } }), { ...ctx, now: FRIDAY });
      const confirm = await seen.text();
      assert.equal(seen.status, 200);
      assert.match(confirm, /Record this look-back\?/);
      assert.match(confirm, /Held up/);
      assert.match(confirm, /name="confirm" value="record"/);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_lookbacks"]), null);
      const still = await handleDecisions(new Request(`https://grillyour.ai/decisions?id=${id}`, { headers: { cookie: cookie() } }), { ...ctx, now: FRIDAY });
      assert.doesNotMatch(await still.text(), /It came true/);
      const sneaky = await handleDecisions(
        new Request("https://grillyour.ai/decisions", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
          body: `action=outcome&id=${id}&value=held&from=email`,
        }),
        { ...ctx, now: FRIDAY },
      );
      assert.equal(sneaky.status, 303);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_lookbacks"]), null);
      const unsigned = await handleDecisions(
        new Request("https://grillyour.ai/decisions", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: `action=outcome&id=${id}&value=held&from=email&confirm=record`,
        }),
        { ...ctx, now: FRIDAY },
      );
      assert.equal(unsigned.status, 302);
      assert.match(new URL(unsigned.headers.get("location")).pathname, /sign-in/);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_lookbacks"]), null);
      const recorded = await handleDecisions(
        new Request("https://grillyour.ai/decisions", {
          method: "POST",
          headers: { cookie: cookie(), "content-type": "application/x-www-form-urlencoded" },
          body: `action=outcome&id=${id}&value=held&from=email&confirm=record`,
        }),
        { ...ctx, now: FRIDAY },
      );
      assert.equal(recorded.status, 303);
      assert.equal(await ctx.memory.command(["GET", "grill:metric:impact_email_lookbacks"]), "1");
      const after = await handleDecisions(new Request(`https://grillyour.ai/decisions?id=${id}`, { headers: { cookie: cookie() } }), { ...ctx, now: FRIDAY });
      assert.match(await after.text(), /Held up/);
    } finally {
      await fake.close();
    }
  });

  it("schedules the batch with the existing Vercel project and no new secret", () => {
    const config = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8"));
    assert.deepEqual(config.crons, [{ path: "/api/hosted?__route=digest", schedule: "0 18 * * *" }]);
    assert.equal(config.functions["api/impact-digest.js"], undefined);
    const workflows = readdirSync(join(ROOT, ".github/workflows")).filter((name) => name.endsWith(".yml"));
    for (const name of workflows) {
      assert.doesNotMatch(readFileSync(join(ROOT, ".github/workflows", name), "utf8"), /impact-digest|impact_email/);
    }
    const hostedJs = readFileSync(join(ROOT, "api/hosted.js"), "utf8");
    assert.match(hostedJs, /r === "digest"/);
    assert.doesNotMatch(hostedJs, /CRON_SECRET/);
    assert.equal(readdirSync(join(ROOT, "api")).includes("impact-digest.js"), false);
    assert.match(readFileSync(join(ROOT, "api/_hosted.mjs"), "utf8"), /sendResendEmail/);
    assert.doesNotMatch(readFileSync(join(ROOT, "scripts/impactDigest.mjs"), "utf8"), /clerk/i);
  });
});
