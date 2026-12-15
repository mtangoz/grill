// CI keys for a Grill account. Pure: no network, no store.
// The full key is shown once. The store keeps a SHA-256 of it with a server pepper.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const ACCOUNT_KEY_LIMIT = 3;
export const REVIEW_BODY_MAX = 260_000;
const KEY_RE = /^grill_[A-Za-z0-9_-]{20,80}$/;
const HASH_RE = /^[a-f0-9]{64}$/;

export function accountKeyShape(value) {
  return typeof value === "string" && KEY_RE.test(value);
}

/** Empty when the pepper is missing or too short. Callers then refuse to create or accept a key. */
export function accountKeyPepper(env) {
  const value = typeof env?.GRILL_ACCOUNT_KEY_PEPPER === "string" ? env.GRILL_ACCOUNT_KEY_PEPPER.trim() : "";
  return value.length >= 16 ? value : "";
}

export function hashAccountKey(key, pepper) {
  if (!accountKeyShape(key) || typeof pepper !== "string" || pepper.length < 16) return "";
  return createHash("sha256").update(`${pepper}\n${key}`, "utf8").digest("hex");
}

/** Same-length compare. A length mismatch still runs a compare, then returns false. */
export function hashesEqual(left, right) {
  const a = Buffer.from(String(left), "utf8");
  const b = Buffer.from(String(right), "utf8");
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** True only when both sides are the same 64-hex hash. A miss compares against a stand-in of that length. */
export function acceptStoredHash(computed, stored) {
  const left = HASH_RE.test(computed) ? computed : "f".repeat(64);
  const right = HASH_RE.test(stored) ? stored : "0".repeat(64);
  return hashesEqual(left, right);
}

export function mintAccountKey() {
  const key = `grill_${randomBytes(32).toString("base64url")}`;
  return { key, prefix: key.slice(0, 12), id: randomBytes(8).toString("hex") };
}

export function bearerAccountKey(header) {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(String(header || "").trim());
  if (!match) return "";
  return accountKeyShape(match[1]) ? match[1] : "";
}

export function reviewKeyRecord(hash) {
  return `grill:hosted:reviewkey:${hash}`;
}

export function reviewKeyIndex(accountId) {
  return `grill:hosted:reviewkey:of:${accountId}`;
}

export function reviewKeyLock(accountId) {
  return `grill:hosted:reviewkey:lock:${accountId}`;
}

export function reviewKeyPublic(row) {
  if (!row || typeof row !== "object") return null;
  const id = typeof row.id === "string" ? row.id : "";
  const prefix = typeof row.prefix === "string" ? row.prefix : "";
  if (!/^[a-f0-9]{16}$/.test(id) || !/^grill_[A-Za-z0-9_-]{4,12}$/.test(prefix)) return null;
  return {
    id,
    prefix,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
    lastUsedAt: typeof row.lastUsedAt === "string" ? row.lastUsedAt : "",
  };
}
