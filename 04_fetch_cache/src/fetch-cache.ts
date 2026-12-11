/**
 * A persistent HTTP response cache with a time-to-live.
 *
 * Scrapers and scripts often hit the same URLs over and over across runs.
 * This cache keeps each response body in pocket-db, keyed by URL, and serves
 * it again until it expires. Because pocket-db only keeps indexes in memory,
 * the cache can hold far more pages than would fit in RAM.
 *
 * pocket-db features shown here:
 * - a unique string index used as a lookup key (`url`);
 * - a range query on a number index (`expiresAt: { $gt: now }`);
 * - `replaceOne` to refresh an entry in place, keeping its `_id`;
 * - `deleteMany` + `compact()` to evict expired entries and reclaim space.
 *
 * The network call and the clock are injected so the logic is testable
 * without a network.
 */
import type { Database, Collection } from "@axfab/pocket-db";

/**
 * A response as the cache stores it. A `type` alias rather than an
 * `interface`, so it is assignable to the plain-object document type that
 * `insertOne` accepts.
 */
export type CachedResponse = {
  url: string;
  status: number;
  body: string;
  /** Epoch milliseconds after which the entry is stale. */
  expiresAt: number;
};

/** Result of {@link FetchCache.get}. */
export interface CacheResult {
  status: number;
  body: string;
  /** `true` when the body was served from the cache, `false` when fetched. */
  fromCache: boolean;
}

/** Minimal fetch signature the cache depends on (the global `fetch` fits). */
export type Fetcher = (url: string) => Promise<{ status: number; text(): Promise<string> }>;

/** Options of {@link FetchCache}. */
export interface FetchCacheOptions {
  /** How long a response stays fresh, in milliseconds. Default: one hour. */
  ttlMs?: number;
  /** Network call. Default: the global `fetch`. */
  fetcher?: Fetcher;
  /** Clock, in epoch milliseconds. Default: `Date.now`. */
  now?: () => number;
}

/** Persistent, TTL-based HTTP cache over a pocket-db collection. */
export class FetchCache {
  private readonly ttlMs: number;
  private readonly fetcher: Fetcher;
  private readonly now: () => number;

  /**
   * @param db Database holding `pages` (needed for `compact()`).
   * @param pages Collection created by `initDatabase()`.
   * @param options TTL, fetcher and clock overrides.
   */
  constructor(
    private readonly db: Database,
    private readonly pages: Collection,
    options: FetchCacheOptions = {}
  ) {
    this.ttlMs = options.ttlMs ?? 60 * 60 * 1000;
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /**
   * Returns the response for `url`: from the cache when a fresh copy exists,
   * otherwise from the network, storing the new copy.
   * @param url Absolute URL.
   */
  async get(url: string): Promise<CacheResult> {
    const now = this.now();
    // Both conditions in one query: the unique `url` index narrows to one candidate.
    const fresh = this.pages.findOne({ url, expiresAt: { $gt: now } });
    if (fresh) {
      return { status: fresh.status as number, body: fresh.body as string, fromCache: true };
    }

    const response = await this.fetcher(url);
    const entry: CachedResponse = {
      url,
      status: response.status,
      body: await response.text(),
      expiresAt: now + this.ttlMs
    };

    const stale = this.pages.findOne({ url });
    if (stale) {
      // Keep one document per URL: replace the stale one, same `_id`.
      this.pages.replaceOne({ ...entry, _id: stale._id as string });
    } else {
      this.pages.insertOne(entry);
    }
    return { status: entry.status, body: entry.body, fromCache: false };
  }

  /**
   * Deletes every expired entry and, when something was deleted, compacts the
   * file to reclaim the space of deleted and replaced records.
   * @returns Number of entries removed.
   */
  evictExpired(): number {
    const { deletedCount } = this.pages.deleteMany({ expiresAt: { $lte: this.now() } });
    if (deletedCount > 0) {
      this.db.compact();
    }
    return deletedCount;
  }

  /** Number of entries currently stored, fresh or stale. */
  size(): number {
    return this.pages.countDocuments();
  }
}
