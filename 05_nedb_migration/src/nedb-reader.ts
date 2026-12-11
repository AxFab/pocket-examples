/**
 * Reader for NeDB datafiles (NeDB and its maintained fork @seald-io/nedb).
 *
 * A NeDB datafile is newline-delimited JSON written in append-only fashion:
 * - a document line holds the whole document; a later line with the same
 *   `_id` replaces the earlier one (that is how NeDB persists updates);
 * - `{ "$$deleted": true, "_id": ... }` removes a document;
 * - `{ "$$indexCreated": { fieldName, unique, sparse } }` records an index,
 *   and `{ "$$indexRemoved": "field" }` drops one.
 * NeDB compacts the file on load, but a file written by a running process can
 * hold any number of superseded lines, so the log must be replayed.
 *
 * Dates are serialized as `{ "$$date": <epoch ms> }`. pocket-db stores plain
 * JSON, where field names starting with `$` are not ordinary data, so dates
 * are converted while reading.
 */

/** An index definition found in a NeDB datafile. */
export interface NedbIndex {
  fieldName: string;
  unique: boolean;
  sparse: boolean;
}

/** Live content of a NeDB datafile after replaying its log. */
export interface NedbData {
  /** Live documents, keyed by their NeDB `_id`. */
  documents: Map<string, Record<string, unknown>>;
  /** Indexes still defined at the end of the log, keyed by field name. */
  indexes: Map<string, NedbIndex>;
}

/** How `{ "$$date": ms }` values are converted. */
export type DateMode = "iso" | "epoch";

/**
 * Recursively replaces NeDB `{ "$$date": ms }` values.
 * @param value Any JSON value from a NeDB line.
 * @param mode `"iso"` for ISO-8601 strings, `"epoch"` for millisecond numbers.
 */
export function convertDates(value: unknown, mode: DateMode): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => convertDates(item, mode));
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 1 && keys[0] === "$$date" && typeof record.$$date === "number") {
      return mode === "iso" ? new Date(record.$$date).toISOString() : record.$$date;
    }
    return Object.fromEntries(keys.map((key) => [key, convertDates(record[key], mode)]));
  }
  return value;
}

/**
 * Replays the lines of a NeDB datafile and returns what is still live.
 * Blank lines are ignored; a malformed line throws with its line number,
 * since silently skipping it could drop a document.
 * @param content Whole text of the datafile.
 * @param dateMode Conversion applied to `$$date` values.
 */
export function readNedbDatafile(content: string, dateMode: DateMode = "iso"): NedbData {
  const documents = new Map<string, Record<string, unknown>>();
  const indexes = new Map<string, NedbIndex>();

  content.split("\n").forEach((line, position) => {
    if (!line.trim()) return;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line);
    } catch {
      throw new Error(`Malformed NeDB line ${position + 1}`);
    }

    if (record.$$indexCreated) {
      const definition = record.$$indexCreated as Partial<NedbIndex>;
      if (typeof definition.fieldName === "string") {
        indexes.set(definition.fieldName, {
          fieldName: definition.fieldName,
          unique: definition.unique === true,
          sparse: definition.sparse === true
        });
      }
    } else if (typeof record.$$indexRemoved === "string") {
      indexes.delete(record.$$indexRemoved);
    } else if (record.$$deleted === true) {
      documents.delete(String(record._id));
    } else {
      documents.set(String(record._id), convertDates(record, dateMode) as Record<string, unknown>);
    }
  });

  return { documents, indexes };
}
