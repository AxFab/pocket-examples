/**
 * Command-line entry point: migrate NeDB datafiles into one pocket-db file.
 *
 *   node dist/cli.js <target.pdb> <datafile.db> [more datafiles...]
 *
 * Each NeDB datafile becomes one collection named after the file
 * (`users.db` -> `users`). The NeDB files are only read, never modified.
 * Set `NEDB_DATES=epoch` to store dates as numbers instead of ISO strings.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { pocketDb } from "@axfab/pocket-db";
import { readNedbDatafile, type DateMode } from "./nedb-reader.js";
import { migrateCollection } from "./migrate.js";

const [target, ...sources] = process.argv.slice(2);
if (!target || sources.length === 0) {
  console.log("Usage: node dist/cli.js <target.pdb> <datafile.db> [datafile.db...]");
  process.exit(1);
}

const dateMode: DateMode = process.env.NEDB_DATES === "epoch" ? "epoch" : "iso";
const db = pocketDb(target);
try {
  for (const source of sources) {
    const name = path.basename(source, path.extname(source));
    const report = migrateCollection(db, name, readNedbDatafile(readFileSync(source, "utf8"), dateMode));
    console.log(`${name}: ${report.documents} documents, indexes [${report.indexes.join(", ")}]`);
    for (const skipped of report.skippedIndexes) console.log(`  index not migrated: ${skipped}`);
  }
} finally {
  db.close();
}
