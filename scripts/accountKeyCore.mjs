// CI keys for a Grill account. Pure: no network, no store.
// The full key is shown once. The store keeps an HMAC of it, keyed by a server pepper.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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
  return createHmac("sha256", pepper).update(key).digest("hex");
}

/**
 * Last-used update. Writes only when the record is still there and the hash is still
 * in the account's list. A revoke that lands first is not undone. Returns the new
 * record, or 0.
 */
export const TOUCH_REVIEW_KEY_SCRIPT =
  "local raw = redis.call('GET', KEYS[1]) if not raw then return 0 end if redis.call('SISMEMBER', KEYS[2], ARGV[1]) == 0 then return 0 end local ok, row = pcall(cjson.decode, raw) if not ok or type(row) ~= 'table' or row.hash ~= ARGV[1] then return 0 end row.lastUsedAt = ARGV[2] local encoded = cjson.encode(row) redis.call('SET', KEYS[1], encoded) return encoded";

/** Take a running-job slot only while the set is under the limit. Returns 1, or 0. */
export const RESERVE_RUNNING_SCRIPT =
  "if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 0 end redis.call('SADD', KEYS[1], ARGV[2]) redis.call('EXPIRE', KEYS[1], ARGV[3]) return 1";

/** Take one daily and one monthly check only while both are under their limits. A month limit of 0 means no month cap. Returns 1, or 0. */
export const RESERVE_CHECKS_SCRIPT =
  "local day = tonumber(redis.call('GET', KEYS[1]) or '0') local month = tonumber(redis.call('GET', KEYS[2]) or '0') if day >= tonumber(ARGV[1]) then return 0 end if tonumber(ARGV[2]) > 0 and month >= tonumber(ARGV[2]) then return 0 end redis.call('INCR', KEYS[1]) redis.call('EXPIRE', KEYS[1], ARGV[3]) redis.call('INCR', KEYS[2]) redis.call('EXPIRE', KEYS[2], ARGV[4]) return 1";

/** Give back one reserved check on each counter, and never below zero. */
export const RELEASE_CHECKS_SCRIPT =
  "local day = tonumber(redis.call('GET', KEYS[1]) or '0') if day > 0 then redis.call('DECR', KEYS[1]) end local month = tonumber(redis.call('GET', KEYS[2]) or '0') if month > 0 then redis.call('DECR', KEYS[2]) end return 1";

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
