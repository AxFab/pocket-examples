/**
 * Command-line entry point: fetch URLs through the persistent cache.
 *
 *   node dist/cli.js https://example.com [more URLs...]
 *
 * Run it twice: the second run is served from `fetch-cache.pdb`.
 * Override the file with `FETCH_CACHE_DB`, the TTL (seconds) with `FETCH_CACHE_TTL`.
 */
import { initDatabase } from "./db.js";
import { FetchCache } from "./fetch-cache.js";

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.log("Usage: node dist/cli.js <url> [url...]");
  process.exit(1);
}

const { db, pages } = initDatabase(process.env.FETCH_CACHE_DB ?? "fetch-cache.pdb");
const ttlSeconds = Number(process.env.FETCH_CACHE_TTL ?? 3600);
const cache = new FetchCache(db, pages, { ttlMs: ttlSeconds * 1000 });

try {
  const evicted = cache.evictExpired();
  if (evicted > 0) console.log(`Evicted ${evicted} expired entr${evicted === 1 ? "y" : "ies"}`);

  for (const url of urls) {
    const { status, body, fromCache } = await cache.get(url);
    console.log(`${fromCache ? "HIT " : "MISS"} ${status} ${url} (${body.length} characters)`);
  }
  console.log(`${cache.size()} entr${cache.size() === 1 ? "y" : "ies"} in cache`);
} finally {
  // Always release the file lock.
  db.close();
}
