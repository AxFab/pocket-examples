/**
 * Database bootstrap for the fetch cache.
 *
 * One `.pdb` file holding one `pages` collection, indexed on the two fields
 * the cache queries by:
 * - `url`       (StringIndex, unique) — the lookup key: one document per URL,
 *               enforced by the database rather than by application code.
 * - `expiresAt` (NumberIndex) — powers the `$lte` range query that finds
 *               expired entries without scanning every cached page.
 *
 * `createIndex` returns the existing definition when called again with the
 * same field and options, so running this at every start is safe.
 */
import { pocketDb, type Database, type Collection } from "@axfab/pocket-db";

/** The open database and its cache collection. */
export interface CacheDatabase {
  db: Database;
  pages: Collection;
}

/**
 * Opens (or creates) the cache database and makes sure its indexes exist.
 * @param dbPath Path of the `.pdb` file.
 */
export function initDatabase(dbPath: string): CacheDatabase {
  const db = pocketDb(dbPath);
  const pages = db.collection("pages");

  pages.createIndex("url", { type: "string", unique: true });
  pages.createIndex("expiresAt", { type: "number" });

  return { db, pages };
}
