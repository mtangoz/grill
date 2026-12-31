/**
 * Grill Pro: account pages for a managed key. They do not see a decision.
 * The in-chat account is separate, in api/_hosted.mjs, and off unless GRILL_HOSTED=on.
 *
 * It does four things:
 *   1. starts a Stripe checkout for Grill Pro, applying the early-access coupon when one is configured;
 *   2. checks a Stripe checkout session was paid;
 *   3. creates the buyer a spending-capped key on Grill's model-router account and shows it once;
 *   4. switches that key off or on when their subscription changes.
 * The buyer's write-ups still go straight from their Claude to the router, using that key.
 *
 * Stripe is the billing record. Each key's hash is stored on the Stripe customer as its own
 * metadata entry, so two browser tabs racing each other both leave a tracked key (never an
 * orphan the cancel path can't reach). Pro accounts, which exist only for people on Pro,
 * live in api/_account.mjs. They store the hash again, never the key.
 *
 * Files in api/ whose names start with "_" are not deployed as functions; api/checkout.js,
 * api/welcome.js and api/stripe-webhook.js import this one. Nothing here is shipped in the
 * Desktop extension.
 *
 * Early access is GRILL_PRO_COUPON: a Stripe coupon id (50% off, duration forever). Set, checkout
 * applies it and the built site says so. Unset, or not a plain coupon id, checkout charges full
 * price and the site does not mention the offer. No database: Stripe keeps the discount on the
 * subscription for as long as that subscription lasts. Ending the offer is unsetting the variable
 * and redeploying; people who already subscribed keep what they started with.
 * GRILL_PRO_PRICE_MONTH and GRILL_PRO_PRICE_YEAR are the Stripe price ids ($9/month, $90/year).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const STRIPE_API = "https://api.stripe.com";
export const ROUTER_API = "https://openrouter.ai/api/v1";
export const DEFAULT_LIMIT_USD = 3;
export const DEFAULT_STARTER_USD = 0.5;
export const LINK_TTL_SECONDS = 24 * 60 * 60;
export const SIGNATURE_TOLERANCE_SECONDS = 300;
export const CONTACT = "support@grillyour.ai";
export const DOWNLOAD_URL = "https://github.com/mtangoz/grill/releases/latest/download/grill.mcpb";
export const SITE_URL = "https://grillyour.ai";
export const COUPON_ENV = "GRILL_PRO_COUPON";

/** List price, and the early-access price (half). The Stripe Price objects carry the real amounts. */
export const PLANS = Object.freeze({
  month: { env: "GRILL_PRO_PRICE_MONTH", list: "$9", offer: "$4.50" },
  year: { env: "GRILL_PRO_PRICE_YEAR", list: "$90", offer: "$45" },
});

const COUPON_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PRICE_RE = /^price_[A-Za-z0-9]{8,80}$/;

const KEY_FIELD_PREFIX = "grill_key_"; // + the first 24 characters of the hash: Stripe keys max 40
const LIVE_STATUSES = new Set(["active", "trialing", "past_due"]); // past_due keeps working while Stripe retries the card
const SESSION_RE = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;
const CLIENT_REFERENCE_RE = /^(?:acct_[a-f0-9]{8,64}|cus_[A-Za-z0-9]{6,64})$/;

/** An account id safe to put on a Checkout Session. Anything else is dropped. */
export function checkoutClientReference(raw) {
  const id = typeof raw === "string" ? raw.trim() : "";
  return CLIENT_REFERENCE_RE.test(id) ? id : "";
}
const CUSTOMER_RE = /^cus_[A-Za-z0-9]{6,64}$/;

/** Something upstream (Stripe or the router) failed; the caller shows "try again", never a key. */
export class UpstreamError extends Error {}

/** The monthly allowance per paid key, in dollars. GRILL_PRO_KEY_LIMIT overrides it, within reason. */
export function limitUsd(env = {}) {
  const n = Number(env.GRILL_PRO_KEY_LIMIT);
  return Number.isFinite(n) && n > 0 && n <= 50 ? n : DEFAULT_LIMIT_USD;
}

/**
 * Dollars of judge spend on a free starter key. It does not refill.
 * GRILL_STARTER_ALLOWANCE_USD overrides it. A bad value keeps the default.
 */
export function starterAllowanceUsd(env = {}) {
  const raw = env.GRILL_STARTER_ALLOWANCE_USD;
  if (raw == null || String(raw).trim() === "") return DEFAULT_STARTER_USD;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 50 ? Math.round(n * 100) / 100 : DEFAULT_STARTER_USD;
}

/** "subscription" shows the paywall. Anything else, including unset, is off. */
export function billingMode(env = {}) {
  return String(env.GRILL_PRO_BILLING ?? "").trim() === "subscription" ? "subscription" : "off";
}

/**
 * The early-access coupon id, or "" when the offer is off.
 * Anything that isn't a plain coupon id is treated as unset, so a bad value can't change the price.
 */
export function couponId(env = {}) {
  const v = typeof env[COUPON_ENV] === "string" ? env[COUPON_ENV].trim() : "";
  return COUPON_RE.test(v) ? v : "";
}

/** The Stripe price id for "month" or "year", or "" when that plan isn't configured. */
export function priceId(plan, env = {}) {
  const spec = PLANS[plan];
  if (!spec) return "";
  const v = typeof env[spec.env] === "string" ? env[spec.env].trim() : "";
  return PRICE_RE.test(v) ? v : "";
}

/** Stripe must see the {CHECKOUT_SESSION_ID} braces literally; URLSearchParams would escape them. */
function formBody(form) {
  return new URLSearchParams(form).toString().replaceAll("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}");
}

/** Every key hash recorded on a Stripe customer's metadata. */
export function keyHashes(metadata) {
  if (!metadata || typeof metadata !== "object") return [];
  return Object.entries(metadata)
    .filter(([k, v]) => k.startsWith(KEY_FIELD_PREFIX) && typeof v === "string" && v)
    .map(([, v]) => v);
}

function clients(env, fetchImpl) {
  const need = (name) => {
    const v = typeof env[name] === "string" ? env[name].trim() : "";
    if (!v) throw new UpstreamError(`${name} is not set`);
    return v;
  };
  async function call(url, init, what) {
    let res;
    try {
      res = await fetchImpl(url, { ...init, redirect: "error" });
    } catch (e) {
      throw new UpstreamError(`${what}: ${e.message}`);
    }
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: res.status, ok: res.ok, body };
  }
  const stripeAuth = () => ({ Authorization: `Bearer ${need("STRIPE_SECRET_KEY")}` });
  const routerAuth = () => ({
    Authorization: `Bearer ${need("OPENROUTER_MANAGEMENT_KEY")}`,
    "Content-Type": "application/json",
    "HTTP-Referer": SITE_URL,
    "X-Title": "Grill",
  });
  return {
    stripe: {
      get: (path) => call(`${STRIPE_API}${path}`, { headers: stripeAuth() }, `Stripe GET ${path.split("?")[0]}`),
      post: (path, form, extraHeaders = {}) =>
        call(
          `${STRIPE_API}${path}`,
          {
            method: "POST",
            headers: { ...stripeAuth(), "Content-Type": "application/x-www-form-urlencoded", ...extraHeaders },
            body: formBody(form),
          },
          `Stripe POST ${path}`,
        ),
    },
    router: {
      create: (body) => call(`${ROUTER_API}/keys`, { method: "POST", headers: routerAuth(), body: JSON.stringify(body) }, "router: create key"),
      get: (hash) => call(`${ROUTER_API}/keys/${encodeURIComponent(hash)}`, { headers: routerAuth() }, "router: read key"),
      update: (hash, body) =>
        call(`${ROUTER_API}/keys/${encodeURIComponent(hash)}`, { method: "PATCH", headers: routerAuth(), body: JSON.stringify(body) }, "router: update key"),
      remove: (hash) => call(`${ROUTER_API}/keys/${encodeURIComponent(hash)}`, { method: "DELETE", headers: routerAuth() }, "router: delete key"),
    },
  };
}

/** Stripe and router calls. Account code uses the same clients, so the two can't drift. */
export function proClients(env, fetchImpl) {
  return clients(env, fetchImpl);
}

export function isStripeCustomerId(id) {
  return typeof id === "string" && CUSTOMER_RE.test(id);
}

/** Metadata key for one key hash. Stripe keys are at most 40 characters. */
export function keyMetadataField(hash) {
  return `${KEY_FIELD_PREFIX}${String(hash).slice(0, 24)}`;
}

/**
 * Start Grill Pro checkout and return Stripe's hosted page.
 * The coupon is applied only after Stripe confirms it is 50% off with duration forever,
 * so a mis-typed coupon can't advertise one price and charge another.
 * @returns {Promise<{state: "invalid"|"unconfigured"|"redirect", url?: string}>}
 */
export async function startCheckout(plan, { env, fetch: fetchImpl, clientReferenceId = "" }) {
  if (!Object.hasOwn(PLANS, plan)) return { state: "invalid" };
  const price = priceId(plan, env);
  if (!price) return { state: "unconfigured" };
  const { stripe } = clients(env, fetchImpl);
  const form = {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    success_url: `${SITE_URL}/welcome?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${SITE_URL}/#pro`,
  };
  const reference = checkoutClientReference(clientReferenceId);
  if (reference) form.client_reference_id = reference;
  const coupon = couponId(env);
  if (coupon) {
    const c = await stripe.get(`/v1/coupons/${encodeURIComponent(coupon)}`);
    if (!c.ok) throw new UpstreamError(`Stripe returned ${c.status} for the coupon`);
    const body = c.body ?? {};
    if (body.percent_off !== 50 || body.duration !== "forever" || body.valid === false) {
      throw new UpstreamError("the early-access coupon is not 50% off forever");
    }
    form["discounts[0][coupon]"] = coupon;
  }
  const created = await stripe.post("/v1/checkout/sessions", form);
  const url = created.body?.url;
  if (!created.ok || typeof url !== "string" || !/^https:\/\/checkout\.stripe\.com\//.test(url)) {
    throw new UpstreamError(`Stripe didn't start checkout (${created.status})`);
  }
  return { state: "redirect", url };
}

/**
 * Where a checkout session stands, without changing anything.
 * @returns {Promise<{state: "invalid"|"unpaid"|"expired"|"already"|"ready", customerId?: string}>}
 */
export async function checkSession(sessionId, { env, fetch: fetchImpl, now = Date.now() }) {
  if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) return { state: "invalid" };
  const { stripe } = clients(env, fetchImpl);
  const s = await stripe.get(`/v1/checkout/sessions/${sessionId}`);
  if (s.status === 404) return { state: "invalid" };
  if (!s.ok) throw new UpstreamError(`Stripe returned ${s.status} for the checkout session`);
  const session = s.body ?? {};
  const paid = session.mode === "subscription" && session.status === "complete" && session.payment_status === "paid";
  if (!paid || typeof session.customer !== "string" || !CUSTOMER_RE.test(session.customer)) return { state: "unpaid" };
  if (!Number.isFinite(session.created) || now / 1000 - session.created > LINK_TTL_SECONDS) return { state: "expired" };
  const c = await stripe.get(`/v1/customers/${session.customer}`);
  if (!c.ok) throw new UpstreamError(`Stripe returned ${c.status} for the customer`);
  if (keyHashes(c.body?.metadata).length > 0) return { state: "already", customerId: session.customer };
  return { state: "ready", customerId: session.customer };
}

/**
 * Create one spending-capped key. The raw key is returned to the caller and stored nowhere.
 * Paid keys ask for a monthly reset. A starter key passes reset null, so the cap is the whole allowance.
 * @returns {Promise<{key: string, hash: string, limitUsd: number}>}
 */
export async function createCappedKey({ env, fetch: fetchImpl, name, limit, reset = "monthly" }) {
  const { router } = clients(env, fetchImpl);
  const cap = Number.isFinite(limit) && limit > 0 && limit <= 50 ? limit : limitUsd(env);
  const createBody = { name, limit: cap };
  // A lifetime or starter key must say so on create. Omitting the field leaves the reset to the router's default.
  if (reset !== "monthly") createBody.limit_reset = null;
  const created = await router.create(createBody);
  const key = created.body?.key;
  const data = created.body?.data;
  if (!created.ok || typeof key !== "string" || !key || typeof data?.hash !== "string" || !data.hash) {
    throw new UpstreamError(`the router didn't create a key (${created.status})`);
  }
  const hash = data.hash;
  if (reset === "monthly" && data.limit_reset !== "monthly") {
    const fixed = await router.update(hash, { limit_reset: "monthly" });
    if (!fixed.ok) {
      await router.remove(hash).catch(() => {});
      throw new UpstreamError(`the router didn't accept a monthly reset (${fixed.status})`);
    }
  }
  return { key, hash, limitUsd: cap };
}

/**
 * Set a key's cap. `reset: "monthly"` makes it refill each month.
 * `reset: "none"` clears a monthly reset, so the cap is the whole allowance.
 */
export async function setKeyLimit(hash, limit, { env, fetch: fetchImpl, reset = "monthly" }) {
  const { router } = clients(env, fetchImpl);
  const body = reset === "monthly" ? { limit, limit_reset: "monthly" } : { limit, limit_reset: null };
  const r = await router.update(hash, body);
  if (!r.ok) throw new UpstreamError(`the router didn't accept the key limit (${r.status})`);
}

/** Set a key's cap and make it reset monthly. Used to move a one-off starter key to a monthly allowance. */
export async function setMonthlyLimit(hash, limit, opts) {
  await setKeyLimit(hash, limit, { ...opts, reset: "monthly" });
}

/** Switch every listed key off. A key the router has already forgotten is fine. */
export async function disableManagedKeys(hashes, { env, fetch: fetchImpl }) {
  const { router } = clients(env, fetchImpl);
  await setKeys(router, hashes, true);
}

/** Delete a key we couldn't record. Failure here is swallowed by the caller. */
export async function removeManagedKey(hash, { env, fetch: fetchImpl }) {
  const { router } = clients(env, fetchImpl);
  await router.remove(hash);
}

/**
 * Spend already on a managed key. Null when the read is missing or the number
 * cannot be trusted. Zero is a real zero, not a stand-in for a failed read.
 */
export function managedKeySpendUsd(live, { total = false } = {}) {
  if (!live || typeof live !== "object") return null;
  const n = Number(total ? live.usageTotalUsd : live.usageUsd);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Usage and cap for one key, from the management API. Null when the router has forgotten it. */
export async function readManagedKey(hash, { env, fetch: fetchImpl }) {
  const { router } = clients(env, fetchImpl);
  const r = await router.get(hash);
  if (r.status === 404) return null;
  if (!r.ok) throw new UpstreamError(`the router didn't return the key (${r.status})`);
  const d = r.body?.data ?? {};
  const monthly = Number(d.usage_monthly ?? d.usage ?? 0);
  const total = Number(d.usage ?? d.usage_monthly ?? 0);
  const limit = Number(d.limit);
  return {
    hash: typeof d.hash === "string" ? d.hash : hash,
    disabled: Boolean(d.disabled),
    limitUsd: Number.isFinite(limit) ? limit : null,
    usageUsd: Number.isFinite(monthly) ? monthly : 0,
    usageTotalUsd: Number.isFinite(total) ? total : 0,
  };
}

/**
 * Create the buyer's key, record it on their Stripe customer, and return it. The key string is
 * returned exactly once and never stored or logged anywhere.
 * @returns {Promise<{state: string, key?: string, hash?: string, limitUsd?: number, customerId?: string}>}
 */
export async function issueKey(sessionId, { env, fetch: fetchImpl, now = Date.now() }) {
  const checked = await checkSession(sessionId, { env, fetch: fetchImpl, now });
  if (checked.state !== "ready") return checked;
  const { stripe } = clients(env, fetchImpl);
  const made = await createCappedKey({ env, fetch: fetchImpl, name: `grill-pro-${checked.customerId}` });
  const saved = await stripe.post(`/v1/customers/${checked.customerId}`, {
    [`metadata[${keyMetadataField(made.hash)}]`]: made.hash,
    "metadata[grill_issued_at]": new Date(now).toISOString(), // outside the key prefix on purpose
  });
  if (!saved.ok) {
    // An unrecorded key is one the cancel path could never switch off, so it doesn't survive.
    await removeManagedKey(made.hash, { env, fetch: fetchImpl }).catch(() => {});
    throw new UpstreamError(`couldn't record the key on the customer (${saved.status})`);
  }
  return { state: "issued", key: made.key, hash: made.hash, limitUsd: made.limitUsd, customerId: checked.customerId };
}

/**
 * Verify a Stripe-Signature header: "t=<unix>,v1=<hex hmac-sha256 of `${t}.${payload}`>".
 */
export function verifyStripeSignature(payload, header, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof payload !== "string" || typeof header !== "string" || typeof secret !== "string" || !secret) return false;
  let t = NaN;
  const candidates = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = Number(v);
    else if (k === "v1") candidates.push(v);
  }
  if (!Number.isInteger(t) || Math.abs(nowSec - t) > SIGNATURE_TOLERANCE_SECONDS || candidates.length === 0) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`, "utf8").digest("hex"), "utf8");
  return candidates.some((c) => {
    const got = Buffer.from(c, "utf8");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

async function setKeys(router, hashes, disabled) {
  for (const h of hashes) {
    const r = await router.update(h, { disabled });
    if (!r.ok && r.status !== 404) throw new UpstreamError(`the router didn't update a key (${r.status})`);
  }
}

/**
 * Act on a verified Stripe event. Keys follow the customer's subscriptions as they are NOW,
 * read back from Stripe, never the event alone: Stripe doesn't promise events arrive in order.
 */
export async function handleEvent(event, { env, fetch: fetchImpl }) {
  const type = event?.type;
  const object = event?.data?.object ?? {};
  const { stripe, router } = clients(env, fetchImpl);

  if (type === "customer.deleted") {
    const hashes = keyHashes(object.metadata);
    if (hashes.length === 0) return { action: "no-key" };
    await setKeys(router, hashes, true);
    return { action: "disabled", keys: hashes.length };
  }
  if (!["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(type)) {
    return { action: "ignored" };
  }
  const customerId = object.customer;
  if (typeof customerId !== "string" || !CUSTOMER_RE.test(customerId)) return { action: "ignored" };
  const c = await stripe.get(`/v1/customers/${customerId}`);
  if (c.status === 404) return { action: "ignored" };
  if (!c.ok) throw new UpstreamError(`Stripe returned ${c.status} for the customer`);
  const hashes = keyHashes(c.body?.metadata);
  if (hashes.length === 0) return { action: "no-key" };
  const subs = await stripe.get(`/v1/subscriptions?customer=${customerId}&status=all&limit=100`);
  if (!subs.ok) throw new UpstreamError(`Stripe returned ${subs.status} for the subscriptions`);
  const live = (subs.body?.data ?? []).some((s) => LIVE_STATUSES.has(s?.status));
  await setKeys(router, hashes, !live);
  return { action: live ? "enabled" : "disabled", keys: hashes.length };
}

// ── The welcome page ─────────────────────────────────────────────────────────

export const WELCOME_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'",
};

export const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

/** The subscription-management link, only if it's Stripe's own customer-portal address. */
export function portalUrl(env) {
  const u = typeof env.GRILL_PORTAL_URL === "string" ? env.GRILL_PORTAL_URL.trim() : "";
  return /^https:\/\/billing\.stripe\.com\/[A-Za-z0-9/_-]+$/.test(u) ? u : "";
}

const STYLE = `
  :root { color-scheme: light; --paper:#f7f4ef; --ink:#1c1b19; --muted:#4a4742; --quiet:#6a655e; --rule:#ddd6cb; --code-bg:#ece6dc;
    --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; --mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; }
  @media (prefers-color-scheme: dark) { :root { color-scheme: dark; --paper:#161513; --ink:#ece7df; --muted:#b4ada2; --quiet:#938c81; --rule:#34312c; --code-bg:#24221f; } }
  html, body { background: var(--paper); }
  body { margin: 0; padding: 0 20px; color: var(--ink); font-family: var(--sans); line-height: 1.55; }
  main { max-width: 36rem; margin: 0 auto; padding: 2.5rem 0 3.5rem; }
  a { color: var(--ink); text-underline-offset: 3px; }
  .mark { font-weight: 700; font-size: 1.1rem; text-decoration: none; }
  h1 { font-size: clamp(1.8rem, 5vw, 2.4rem); line-height: 1.12; letter-spacing: -0.02em; margin: 2.4rem 0 0.8rem; }
  h2 { font-size: 0.78rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--quiet); margin: 2rem 0 0.7rem; }
  .record-title { display: block; font-size: 1.15rem; font-weight: 650; letter-spacing: normal; text-transform: none; color: var(--ink); margin: 0 0 0.35rem; }
  p, li { color: var(--muted); }
  ol { padding-left: 1.25rem; } li { margin: 0.4rem 0; }
  .key { display: flex; gap: 8px; margin: 1.2rem 0; flex-wrap: wrap; }
  .key input { flex: 1 1 16rem; min-width: 0; font: 0.9rem var(--mono); padding: 10px 12px; border: 1px solid var(--rule); border-radius: 8px; background: var(--code-bg); color: var(--ink); }
  button, .button { font: 600 0.95rem var(--sans); padding: 10px 18px; border: 0; border-radius: 999px; background: var(--ink); color: var(--paper); cursor: pointer; text-decoration: none; display: inline-block; box-sizing: border-box; min-height: 44px; }
  input, select { box-sizing: border-box; min-height: 44px; }
  .small { font-size: 0.9rem; color: var(--quiet); }
  label { display: block; font-weight: 600; margin: 1rem 0 0.35rem; }
  input[type="email"], input[type="text"], textarea, select { width: 100%; box-sizing: border-box; font: 0.95rem var(--sans); padding: 10px 12px; border: 1px solid var(--rule); border-radius: 8px; background: transparent; color: var(--ink); }
  textarea, pre.config { font-family: var(--mono); font-size: 0.82rem; white-space: pre-wrap; }
  textarea { min-height: 7rem; }
  pre.config { background: var(--code-bg); padding: 12px; border-radius: 8px; }
  fieldset { border: 1px solid var(--rule); border-radius: 8px; margin: 1rem 0; }
  .choice { font-weight: 400; margin: 0.35rem 0; }
  .banner { border: 1px solid var(--rule); border-radius: 8px; padding: 10px 12px; margin: 1rem 0; overflow-wrap: anywhere; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin: 1rem 0; }
  :focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }`;

/** Pitchfork from site/brand/favicon-32.png. Inlined so the signed-in pages keep img-src data:. */
const PITCHFORK =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAHLUExURRgWFRcVFBkXFhcWFBMREBUTEhYUEzEvLhgXFSgmJCUjIhMSEBQSESclI767tyUkIhYVFAYFA4uJhX98eQYFBC4tKx8dHBoYFwwKCU5MSv//+kxKRw0MCg8ODMrHw725tgwLCgwLCVlXVUJAPg4MCwsJCVFPTf/9+E1LShEPDru5tQ0MC1tZV//8+ERCQQ0LCgsKCVBOTP/++U1LSRAPDby5tVpYVkRBQA0LC1tZVkRCQP/9+by5thAPDsvIxL26txEQDhAODf/89wsJCP//+0lHRQAAAMjFwbi2slhWVP/++hIQDy0rKfPv68nGwnZ0cXh1c9vY1NTQzXVzcXd1ctPPy+nm4iQiIV1bWeLf2/f07/Xy7u/s6PDt6fby7t3Z1VNRThsZGCwqKCEgHs3KxsG+uh4dGxkYFhUUExIREAgHBbu4tAQDAhMSEQ8NDL26thoZFwoJBwoJCA4NCxgVFRQTEgcGBbm2swQCAX57eNHNyuzo5Onl4c/MyHNwbgUEA66sqKKgnUA+PD89PK6rqKCemwQDAZ+dmZmWk6iloZCOijk3NeXi3qqno7Ctqt/b1y8tKxEQDxcWFTQyMZWSj5CNiy4sKhoXFgUDAvfMDQQAAAABYktHRACIBR1IAAAAB3RJTUUH6goLAyE5N2YuVgAAAZ5JREFUOMtjYIABRgYmEMHAyMzAxMiABTAysAAxKyuUgUWejZ2Ng4WTi5uBmZ0VmwoeXj5+AUEhYRFWUT4xVkx5cQlJKWkZWTl5BUUlKWUVcUwFqmrqGgqaclraEjq6evpYFBgYGhnrm8iZykiYqZtb4FGgL2GpboVdgTVIgY0MUAFWEyQM1SVteezsHRwtnbAqcFZzcXVzc/dwc/P0MsfiSCZvH18//4DAoOCQ0LBwHibMkBTXjoiMio6JjYuKT1ARxxbWTAqJSckpqWk+HDLYYouZgTE9IzPLLzsnly2dEcjFooCZIT1PLt+ggIERmwJGoDAjh4qcTWE6IyMOE4DiKnKmRenMuExgZiaggBGkwAaigBGbAgGoFSCVOByJMAGXL4rlbJxBJpTgcCRTnpypszgubzIzMpeWuZdXsOF0ZLpEZVV1TW0d0AzsCgrqGxqbmltacxKxuQEoltjW3uHm1tlVgUsBk0l3T29f/4SJHNgUTCphZkxXmTxl6rQ8Jqy+AKpgYJyumTPDG5RaJjFgAZOAEcqUmAiUZ0bSDwDk9U+6pn3KnAAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMC0xMVQwMzozMzozMiswMDowMOTL+uAAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTAtMTFUMDM6MzM6MzIrMDA6MDCVlkJcAAAAKHRFWHRkYXRlOnRpbWVzdGFtcAAyMDI2LTEwLTExVDAzOjMzOjU3KzAwOjAwVtRFowAAAABJRU5ErkJggg==";

/** Sticky bar for a signed-in page. `nav` is "account", "decisions", or "other". */
const HEADER_STYLE = `
  body.app { padding: 0; }
  body.app main { padding: 0.2rem max(16px, env(safe-area-inset-right)) calc(3.5rem + env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); }
  body.app h1 { margin-top: 1.15rem; }
  .site-header { position: sticky; top: 0; z-index: 2; background: var(--paper); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: nowrap; box-sizing: border-box; margin: 0; padding: env(safe-area-inset-top) max(10px, env(safe-area-inset-right)) 0 max(10px, env(safe-area-inset-left)); border-bottom: 1px solid var(--rule); min-height: calc(44px + env(safe-area-inset-top)); }
  .site-header .mark { min-height: 44px; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; flex: 0 0 auto; }
  .site-header .mark img { width: 24px; height: 24px; border-radius: 5px; display: block; }
  .site-header nav { display: flex; flex-wrap: nowrap; align-items: center; gap: 0; min-width: 0; }
  .site-header nav a { font-weight: 650; text-decoration: none; white-space: nowrap; min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; justify-content: center; padding: 0 8px; box-sizing: border-box; }
  .site-header nav a[aria-current="page"] { text-decoration: underline; text-underline-offset: 4px; }
  @media (max-width: 390px) {
    .site-header { gap: 4px; padding-right: max(8px, env(safe-area-inset-right)); padding-left: max(8px, env(safe-area-inset-left)); }
    .site-header .mark { gap: 4px; font-size: 1rem; }
    .site-header .mark img { width: 22px; height: 22px; }
    .site-header nav a { padding: 0 5px; font-size: 0.82rem; }
  }`;

function signedInHeader(nav) {
  const item = (href, label, key) => `<a href="${href}"${nav === key ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<header class="site-header"><a class="mark" href="/"><img src="${PITCHFORK}" alt="" width="24" height="24">grill</a><nav aria-label="Account">${item("/decisions", "Your grills", "decisions")} ${item("/account", "Account", "account")}</nav></header>`;
}

const INPLACE_STYLE = `
  .brief-title { display: block; font-size: 1.2rem; font-weight: 700; letter-spacing: normal; text-transform: none; color: var(--ink); margin: 0 0 0.35rem; }
  .full-decision { margin: 0.2rem 0 0.5rem; }
  .full-decision summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; }
  .pick-help { margin: 0.15rem 0 0.6rem; }
  .form-status { margin: 0.4rem 0; }
  button[aria-busy="true"] { opacity: 0.7; }`;

/** Progressive enhancement for Your grills and Account. Forms still post without it. */
const INPLACE_SCRIPT = `<script>
(function () {
  function openHashCard() {
    var raw = String(window.location.hash || "").replace(/^#/, "");
    if (!raw) return;
    var id = raw;
    try { id = decodeURIComponent(raw); } catch (error) { return; }
    var node = document.getElementById(id) || document.getElementById("grill-" + id) || document.getElementById("draft-" + id);
    if (!node) return;
    var card = node.matches && node.matches("details.grill-card") ? node : node.querySelector && node.querySelector("details.grill-card");
    if (!card && node.closest) {
      var item = node.closest("li.decision");
      card = item && item.querySelector("details.grill-card");
    }
    if (card) card.open = true;
    if (node.scrollIntoView) node.scrollIntoView({ block: "start" });
  }
  openHashCard();
  window.addEventListener("hashchange", openHashCard);
  if (!window.fetch || !window.FormData) return;
  var live = document.createElement("p");
  live.className = "form-status";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  function say(form, text) {
    var note = form.parentNode && form.parentNode.querySelector(":scope > .form-status");
    if (!note) {
      note = live.cloneNode(false);
      form.insertAdjacentElement("afterend", note);
    }
    note.textContent = text;
  }
  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!(form instanceof HTMLFormElement) || form.getAttribute("data-full") === "1") return;
    if ((form.getAttribute("method") || "get").toLowerCase() !== "post") return;
    event.preventDefault();
    var submitter = event.submitter;
    var submitName = submitter && submitter.name ? submitter.name : "";
    var submitValue = submitter && submitter.name ? String(submitter.value || "") : "";
    var button = submitter || form.querySelector("button");
    var y = window.scrollY;
    var label = button ? button.textContent : "";
    var params = new URLSearchParams();
    var fields = new FormData(form);
    fields.forEach(function (value, key) {
      if (typeof value === "string") params.append(key, value);
    });
    if (submitName) params.set(submitName, submitValue);
    if (button) { button.disabled = true; button.setAttribute("aria-busy", "true"); }
    say(form, "Saving…");
    fetch(form.getAttribute("action") || window.location.pathname, {
      method: "POST",
      body: params.toString(),
      credentials: "same-origin",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "X-Grill-InPlace": "1" },
      redirect: "manual"
    }).then(function (res) {
      if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
        window.location.assign(window.location.pathname + window.location.search);
        return;
      }
      var type = res.headers.get("content-type") || "";
      if (type.indexOf("application/json") === 0) return res.json().then(function (data) {
        if (data && data.navigate) { window.location.assign(data.navigate); return; }
        throw new Error("bad");
      });
      if (!res.ok) throw new Error("bad");
      return res.text().then(function (html) {
        var doc = new DOMParser().parseFromString(html, "text/html");
        var next = doc.querySelector("main");
        var main = document.querySelector("main");
        if (!next || !main) throw new Error("bad");
        main.innerHTML = next.innerHTML;
        window.scrollTo(0, y);
        var again = document.querySelector("main .form-status");
        var said = again && again.textContent ? again.textContent : "";
        if (!again) {
          again = live.cloneNode(false);
          main.insertBefore(again, main.firstChild);
        }
        again.textContent = said || "Saved.";
        again.setAttribute("tabindex", "-1");
        again.focus({ preventScroll: true });
        window.scrollTo(0, y);
      });
    }).catch(function () {
      var current = button && document.contains(button) ? button : null;
      if (current) { current.disabled = false; current.removeAttribute("aria-busy"); current.textContent = label; }
      if (document.contains(form)) say(form, "That did not save. Try again.");
    });
  });
  document.addEventListener("click", function (event) {
    var button = event.target && event.target.closest ? event.target.closest("button.copy-dig") : null;
    if (!button) return;
    var field = document.getElementById(button.getAttribute("data-target") || "");
    if (!field) return;
    var text = field.value || "";
    var done = function () { button.textContent = "Copied"; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { field.select(); document.execCommand("copy"); done(); });
    } else {
      field.select();
      document.execCommand("copy");
      done();
    }
  });
})();
</script>`;

export function page(title, inner, { nav = "" } = {}) {
  const viewport = nav ? "width=device-width, initial-scale=1, viewport-fit=cover" : "width=device-width, initial-scale=1";
  const inplace = nav === "decisions" || nav === "account";
  const style = nav ? STYLE + HEADER_STYLE + (inplace ? INPLACE_STYLE : "") : STYLE;
  const script = inplace ? INPLACE_SCRIPT : "";
  const shell = nav
    ? `<body class="app">${signedInHeader(nav)}<main>\n${inner}\n</main>${script}</body>`
    : `<body><main><a class="mark" href="https://grillyour.ai/">grill</a>\n${inner}\n</main></body>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="${viewport}">
<meta name="robots" content="noindex"><title>${esc(title)}</title><style>${style}</style></head>
${shell}</html>`;
}

/**
 * The HTML for each state. "ready" shows a button that POSTs back, so the key is only created
 * when the buyer asks for it (a browser preloading the link can't create one).
 */
export function renderWelcome(result, env = {}, sessionId = "") {
  const help = `<p class="small">Questions? Email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`;
  const portal = portalUrl(env);
  const manage = portal ? `<p class="small">Manage or cancel anytime: <a href="${esc(portal)}">your subscription</a>.</p>` : "";
  switch (result?.state) {
    case "ready":
      return page(
        "Payment confirmed · Grill Pro",
        `<h1>Payment confirmed. Welcome to Grill Pro.</h1>
<p>Your personal key is ready. We only show it once, so have somewhere safe to keep it, like a password manager.</p>
<form method="post" action="/welcome"><input type="hidden" name="session_id" value="${esc(sessionId)}"><button type="submit">Show my key</button></form>
${help}`,
      );
    case "issued":
      return page(
        "Your key · Grill Pro",
        `<h1>You’re in. Here’s your key.</h1>
<p>Copy it now and keep it somewhere safe. We only show it once, so nobody else can see it.</p>
<div class="key"><input id="k" type="text" readonly value="${esc(result.key)}" aria-label="Your Grill Pro key"><button type="button" id="copy">Copy</button></div>
<h2>Next</h2>
<ol>
<li><a href="${DOWNLOAD_URL}">Download Grill for Claude Desktop</a> and double-click it.</li>
<li>When Claude asks for a “Model router key”, paste this key.</li>
<li>In any chat, say “grill this” and tell it what you’re deciding.</li>
<li>Or open <a href="/pro">your Pro account</a> to pick a judge and copy a config for the assistant you use. Paste this key there if it asks. We don't keep a copy.</li>
</ol>
<p class="small">Each paid key includes a generous monthly allowance of checks. It resets each month and doesn’t roll over.</p>
${manage}${help}
<script>document.getElementById("copy").addEventListener("click",function(){var k=document.getElementById("k");k.select();(navigator.clipboard?navigator.clipboard.writeText(k.value):Promise.reject()).then(function(){document.getElementById("copy").textContent="Copied";},function(){document.execCommand("copy");document.getElementById("copy").textContent="Copied";});});</script>`,
      );
    case "already":
      return page(
        "Key already shown · Grill Pro",
        `<h1>Your key has already been shown.</h1>
<p>For your safety, we only show each key once. Lost it? <a href="/pro">Sign in</a> and rotate it, or email <a href="mailto:${CONTACT}">${CONTACT}</a> from the address you paid with.</p>
${manage}`,
      );
    case "unpaid":
      return page(
        "Payment not found · Grill Pro",
        `<h1>We couldn’t find a finished payment.</h1>
<p>If you just paid, give it a minute and reload this page.</p>
${help}`,
      );
    case "expired":
      return page(
        "Link expired · Grill Pro",
        `<h1>This link has expired.</h1>
<p>For your safety, this page only works for a day after you pay. Email <a href="mailto:${CONTACT}">${CONTACT}</a> from the address you paid with, and we’ll sort it out.</p>`,
      );
    case "invalid":
      return page(
        "Link not recognised · Grill Pro",
        `<h1>This link doesn’t look right.</h1>
<p>Open the page you were sent to after paying, or email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`,
      );
    default:
      return page(
        "Something went wrong · Grill Pro",
        `<h1>Something went wrong on our side.</h1>
<p>Your payment is safe. Reload this page in a minute. If it keeps happening, email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`,
      );
  }
}

/** HTTP status for each welcome-page state. */
export function statusFor(state) {
  return { ready: 200, issued: 200, already: 200, unpaid: 402, expired: 410, invalid: 400 }[state] ?? 503;
}

/** Plain page when checkout can't start. No analytics: this isn't a public marketing page. */
export function renderCheckoutError(state) {
  if (state === "invalid") {
    return page(
      "Link not recognised · Grill Pro",
      `<h1>That link doesn’t look right.</h1>
<p>Go back to <a href="${SITE_URL}/#pro">Grill Pro</a>, or email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`,
    );
  }
  if (state === "unconfigured") {
    return page(
      "Pro isn’t ready · Grill",
      `<h1>Grill Pro isn’t taking payment yet.</h1>
<p>The free ways to use Grill are on <a href="${SITE_URL}/start/">the site</a>. A starter key needs no card: <a href="${SITE_URL}/pro">sign in</a>. Questions? Email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`,
    );
  }
  if (state === "billing-off") {
    return page(
      "No card needed · Grill",
      `<h1>Paid plans are off.</h1>
<p>Sign in and get a starter key. No card. Bring your own key if you want unlimited checks. That stays free. Questions? Email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>
<p><a href="${SITE_URL}/pro">Get a starter key</a></p>`,
    );
  }
  return page(
    "Something went wrong · Grill Pro",
    `<h1>Something went wrong on our side.</h1>
<p>Your card hasn’t been charged. Try again from <a href="${SITE_URL}/#pro">the Pro section</a> in a minute. If it keeps happening, email <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`,
  );
}
