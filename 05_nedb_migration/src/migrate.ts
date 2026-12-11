/**
 * Migration of one NeDB datafile into one pocket-db collection.
 *
 * Differences handled here (see the pocket-db guide "Migrating from NeDB"):
 * - **`_id`**: NeDB ids are 16-character alphanumeric strings, pocket-db ids
 *   are 24-hex ObjectIds. pocket-db generates a new `_id`; the old one is kept
 *   in `nedbId`, with a unique index so references can still be resolved.
 * - **Indexes**: NeDB indexes are untyped, pocket-db indexes are typed
 *   (`string` or `number`). The type is inferred from the values found;
 *   `sparse` becomes a partial index on `{ field: { $exists: true } }`.
 *   Fields with mixed or non-scalar values are reported, not indexed.
 * - **Atomicity**: all documents go in with one `insertMany`, which pocket-db
 *   writes as a single atomic batch: a crash mid-migration leaves no partial
 *   collection behind.
 */
import type { Database } from "@axfab/pocket-db";
import type { NedbData, NedbIndex } from "./nedb-reader.js";

/** Field holding the original NeDB `_id` after migration. */
export const NEDB_ID_FIELD = "nedbId";

/** Outcome of {@link migrateCollection}. */
export interface MigrationReport {
  collection: string;
  documents: number;
  /** Indexes created in pocket-db, as `field:type`. */
  indexes: string[];
  /** NeDB indexes that could not be carried over, with the reason. */
  skippedIndexes: string[];
}

/**
 * Infers the pocket-db index type of a field from the values it holds.
 * Array elements count individually, as pocket-db indexes arrays per element.
 * @returns `"string"`, `"number"`, or `null` when values are mixed or absent.
 */
export function inferIndexType(documents: Iterable<Record<string, unknown>>, field: string): "string" | "number" | null {
  const types = new Set<string>();
  for (const document of documents) {
    const value = field.split(".").reduce<unknown>(
      (current, key) => (current !== null && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined),
      document
    );
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined && item !== null) types.add(typeof item);
    }
  }
  if (types.size !== 1) return null;
  const [type] = types;
  return type === "string" || type === "number" ? type : null;
}

/**
 * Creates the pocket-db equivalent of one NeDB index.
 * @returns The created `field:type`, or a skip reason.
 */
function migrateIndex(
  db: Database,
  collectionName: string,
  index: NedbIndex,
  documents: Record<string, unknown>[]
): { created?: string; skipped?: string } {
  if (index.fieldName === "_id") {
    return {}; // the primary index already covers `_id`
  }
  const type = inferIndexType(documents, index.fieldName);
  if (!type) {
    return { skipped: `${index.fieldName}: mixed, non-scalar or no values` };
  }
  db.collection(collectionName).createIndex(index.fieldName, {
    type,
    unique: index.unique,
    ...(index.sparse ? { partialFilterExpression: { [index.fieldName]: { $exists: true } } } : {})
  });
  return { created: `${index.fieldName}:${type}` };
}

/**
 * Inserts the live documents of a NeDB datafile into a pocket-db collection
 * and recreates its indexes.
 * @param db Open pocket-db database.
 * @param collectionName Target collection; should be empty.
 * @param data Output of `readNedbDatafile()`.
 */
export function migrateCollection(db: Database, collectionName: string, data: NedbData): MigrationReport {
  const collection = db.collection(collectionName);
  if (collection.countDocuments() > 0) {
    throw new Error(`Collection "${collectionName}" is not empty`);
  }

  const documents = [...data.documents.values()].map(({ _id, ...rest }) => ({ ...rest, [NEDB_ID_FIELD]: _id }));
  if (documents.length > 0) {
    collection.insertMany(documents);
  }
  collection.createIndex(NEDB_ID_FIELD, { type: "string", unique: true });

  const report: MigrationReport = { collection: collectionName, documents: documents.length, indexes: [], skippedIndexes: [] };
  for (const index of data.indexes.values()) {
    const { created, skipped } = migrateIndex(db, collectionName, index, documents);
    if (created) report.indexes.push(created);
    if (skipped) report.skippedIndexes.push(skipped);
  }
  return report;
}
