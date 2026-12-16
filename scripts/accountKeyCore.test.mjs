// CI key shape, peppered hash, and constant-time compare. No network.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACCOUNT_KEY_LIMIT,
  acceptStoredHash,
  accountKeyPepper,
  accountKeyShape,
  bearerAccountKey,
  hashAccountKey,
  hashesEqual,
  mintAccountKey,
  reviewKeyPublic,
  reviewKeyRecord,
} from "./accountKeyCore.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PEPPER = "pepper-for-tests-0123456789";

describe("account CI keys", () => {
  it("mints a grill_ key, stores only a prefix, and hashes it with the pepper", () => {
    const minted = mintAccountKey();
    assert.match(minted.key, /^grill_[A-Za-z0-9_-]{43}$/);
    assert.equal(minted.prefix, minted.key.slice(0, 12));
    assert.equal(minted.prefix.length < minted.key.length, true);
    assert.equal(accountKeyShape(minted.key), true);
    assert.equal(accountKeyShape("sk-or-v1-not-a-grill-key"), false);
    assert.equal(accountKeyShape("grill_short"), false);
    assert.equal(accountKeyPepper({}), "");
    assert.equal(accountKeyPepper({ GRILL_ACCOUNT_KEY_PEPPER: "too-short" }), "");
    const hash = hashAccountKey(minted.key, PEPPER);
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.equal(hash.includes(minted.key), false);
    assert.notEqual(hashAccountKey(minted.key, `${PEPPER}x`), hash);
    assert.equal(hashAccountKey(minted.key, ""), "");
    assert.equal(reviewKeyRecord(hash), `grill:hosted:reviewkey:${hash}`);
    const pub = reviewKeyPublic({ id: minted.id, prefix: minted.prefix, createdAt: "2026-12-15T00:00:00.000Z", lastUsedAt: "" });
    assert.equal(pub.prefix, minted.prefix);
    assert.equal(JSON.stringify(pub).includes(minted.key), false);
    assert.equal(ACCOUNT_KEY_LIMIT, 3);
  });

  it("compares hashes in constant time and rejects a miss", () => {
    const hash = hashAccountKey(mintAccountKey().key, PEPPER);
    assert.equal(acceptStoredHash(hash, hash), true);
    const miss = `${hash.slice(0, -1)}${hash.endsWith("0") ? "1" : "0"}`;
    assert.notEqual(miss, hash);
    assert.equal(acceptStoredHash(hash, miss), false);
    assert.equal(acceptStoredHash(hash, ""), false);
    assert.equal(acceptStoredHash("", hash), false);
    assert.equal(hashesEqual("ab", "ab"), true);
    assert.equal(hashesEqual("ab", "abc"), false);
    const source = readFileSync(join(ROOT, "scripts/accountKeyCore.mjs"), "utf8");
    assert.match(source, /createHmac\("sha256", pepper\)/);
    assert.match(source, /timingSafeEqual/);
    assert.doesNotMatch(source, /=== key|== key/);
  });

  it("reads a bearer grill key and nothing else", () => {
    const key = mintAccountKey().key;
    assert.equal(bearerAccountKey(`Bearer ${key}`), key);
    assert.equal(bearerAccountKey(`bearer ${key}`), key);
    assert.equal(bearerAccountKey(`Bearer ${key} extra`), "");
    assert.equal(bearerAccountKey("Bearer not-a-key"), "");
    assert.equal(bearerAccountKey("Basic abc"), "");
    assert.equal(bearerAccountKey(""), "");
  });
});
