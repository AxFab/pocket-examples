import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { initDatabase, type CacheDatabase } from "../db.js";
import { FetchCache, type Fetcher } from "../fetch-cache.js";

let dir: string;
let dbPath: string;
let database: CacheDatabase;
let clock: number;
let calls: string[];

/** Fake network: answers `body of <url> #<n>` and records each call. */
const fetcher: Fetcher = async (url) => {
  calls.push(url);
  return { status: 200, text: async () => `body of ${url} #${calls.length}` };
};

/** Builds a cache with a 1000 ms TTL on the fake clock. */
function makeCache(): FetchCache {
  return new FetchCache(database.db, database.pages, { ttlMs: 1000, fetcher, now: () => clock });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "fetch-cache-"));
  dbPath = path.join(dir, "cache.pdb");
  database = initDatabase(dbPath);
  clock = 10_000;
  calls = [];
});

afterEach(() => {
  database.db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("first get fetches, second get is served from the cache", async () => {
  const cache = makeCache();
  const first = await cache.get("https://a.test");
  const second = await cache.get("https://a.test");
  assert.equal(first.fromCache, false);
  assert.equal(second.fromCache, true);
  assert.equal(second.body, first.body);
  assert.deepEqual(calls, ["https://a.test"]);
});

test("an expired entry is refetched and replaced, keeping one document per URL", async () => {
  const cache = makeCache();
  await cache.get("https://a.test");
  clock += 1000; // exactly at expiry: stale
  const refreshed = await cache.get("https://a.test");
  assert.equal(refreshed.fromCache, false);
  assert.equal(refreshed.body, "body of https://a.test #2");
  assert.equal(cache.size(), 1);
});

test("the cache survives a close and reopen", async () => {
  await makeCache().get("https://a.test");
  database.db.close();
  database = initDatabase(dbPath);
  const again = await makeCache().get("https://a.test");
  assert.equal(again.fromCache, true);
  assert.equal(calls.length, 1);
});

test("evictExpired removes only expired entries", async () => {
  const cache = makeCache();
  await cache.get("https://old.test");
  clock += 600;
  await cache.get("https://new.test");
  clock += 500; // old expired (1100 ms), new still fresh (500 ms)
  assert.equal(cache.evictExpired(), 1);
  assert.equal(cache.size(), 1);
  assert.equal((await cache.get("https://new.test")).fromCache, true);
});

test("the url index is unique", () => {
  database.pages.insertOne({ url: "https://a.test", status: 200, body: "", expiresAt: 0 });
  assert.throws(() => database.pages.insertOne({ url: "https://a.test", status: 200, body: "", expiresAt: 0 }));
});
