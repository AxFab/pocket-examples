import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pocketDb, type Database } from "@axfab/pocket-db";
import { convertDates, readNedbDatafile } from "../nedb-reader.js";
import { inferIndexType, migrateCollection, NEDB_ID_FIELD } from "../migrate.js";

/** A datafile as a running NeDB process leaves it: updates, a delete, indexes. */
const DATAFILE = [
  '{"name":"Ada","email":"ada@example.com","age":36,"_id":"aaaaaaaaaaaaaaaa"}',
  '{"name":"Bob","email":"bob@example.com","age":41,"_id":"bbbbbbbbbbbbbbbb"}',
  '{"$$indexCreated":{"fieldName":"email","unique":true,"sparse":false}}',
  '{"$$indexCreated":{"fieldName":"age","unique":false,"sparse":true}}',
  '{"$$indexCreated":{"fieldName":"tags","unique":false,"sparse":false}}',
  '{"name":"Ada","email":"ada@example.com","age":37,"joined":{"$$date":0},"tags":["x",1],"_id":"aaaaaaaaaaaaaaaa"}',
  '{"$$deleted":true,"_id":"bbbbbbbbbbbbbbbb"}',
  '{"name":"Cy","email":"cy@example.com","_id":"cccccccccccccccc"}',
  ""
].join("\n");

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "nedb-migration-"));
  db = pocketDb(path.join(dir, "app.pdb"));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("readNedbDatafile replays updates and deletes", () => {
  const { documents, indexes } = readNedbDatafile(DATAFILE);
  assert.deepEqual([...documents.keys()], ["aaaaaaaaaaaaaaaa", "cccccccccccccccc"]);
  assert.equal(documents.get("aaaaaaaaaaaaaaaa")?.age, 37);
  assert.deepEqual([...indexes.keys()], ["email", "age", "tags"]);
});

test("readNedbDatafile honours $$indexRemoved and rejects malformed lines", () => {
  const { indexes } = readNedbDatafile('{"$$indexCreated":{"fieldName":"a"}}\n{"$$indexRemoved":"a"}');
  assert.equal(indexes.size, 0);
  assert.throws(() => readNedbDatafile('{"_id":"a"}\nnot json'), /line 2/);
});

test("convertDates handles nested values in both modes", () => {
  const value = { at: { $$date: 0 }, list: [{ $$date: 1000 }] };
  assert.deepEqual(convertDates(value, "iso"), { at: "1970-01-01T00:00:00.000Z", list: ["1970-01-01T00:00:01.000Z"] });
  assert.deepEqual(convertDates(value, "epoch"), { at: 0, list: [1000] });
});

test("inferIndexType reads scalar and array values", () => {
  assert.equal(inferIndexType([{ a: "x" }, { a: ["y"] }, {}], "a"), "string");
  assert.equal(inferIndexType([{ a: { b: 1 } }], "a.b"), "number");
  assert.equal(inferIndexType([{ a: "x" }, { a: 1 }], "a"), null);
});

test("migrateCollection copies live documents, keeps old ids and recreates indexes", () => {
  const report = migrateCollection(db, "users", readNedbDatafile(DATAFILE));
  const users = db.collection("users");

  assert.equal(report.documents, 2);
  assert.deepEqual(report.indexes, ["email:string", "age:number"]);
  assert.equal(report.skippedIndexes.length, 1); // tags holds strings and numbers

  const ada = users.findOne({ [NEDB_ID_FIELD]: "aaaaaaaaaaaaaaaa" });
  assert.equal(ada?.age, 37);
  assert.equal(ada?.joined, "1970-01-01T00:00:00.000Z");
  assert.match(String(ada?._id), /^[0-9a-f]{24}$/);

  // The unique email index came over: a duplicate is rejected.
  assert.throws(() => users.insertOne({ email: "ada@example.com" }));
  // The sparse age index became partial: a document without age is accepted.
  assert.equal(users.countDocuments({ age: { $gte: 30 } }), 1);
});

test("migrateCollection refuses a non-empty target", () => {
  db.collection("users").insertOne({ name: "existing" });
  assert.throws(() => migrateCollection(db, "users", readNedbDatafile(DATAFILE)), /not empty/);
});
