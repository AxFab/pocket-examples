# 05_nedb_migration — from NeDB to pocket-db

Migrates [NeDB](https://github.com/louischatriot/nedb) / [@seald-io/nedb](https://github.com/seald/nedb) datafiles into a single [`@axfab/pocket-db`](https://github.com/AxFab/pocket-db) file. It is the tested, ready-to-run companion of the pocket-db guide [Migrating from NeDB](https://github.com/AxFab/pocket-db/blob/develop/docs/migrating-from-nedb.md).

## What it does

- **Replays the NeDB log** — later lines replace earlier ones, `$$deleted` removes documents, `$$indexCreated` / `$$indexRemoved` track indexes. The NeDB files are only read.
- **One collection per datafile** — `users.db` becomes the `users` collection; several datafiles go into one `.pdb` file.
- **Keeps old ids** — pocket-db generates ObjectId-style `_id`s; the NeDB `_id` is kept in `nedbId`, with a unique index.
- **Recreates indexes** — the index type (`string` or `number`) is inferred from the data; `unique` carries over; `sparse` becomes a partial index on `{ field: { $exists: true } }`. Fields with mixed values are reported instead.
- **Converts dates** — `{ "$$date": ms }` becomes an ISO string (or a number with `NEDB_DATES=epoch`).
- **Atomic** — each collection is written with one `insertMany`, a single atomic batch in pocket-db.

## Run it

```bash
npm install
npm run build

node dist/cli.js app.pdb path/to/users.db path/to/orders.db
npm test
```

## Layout

```
src/nedb-reader.ts      datafile parsing, log replay, date conversion (pure, unit-tested)
src/migrate.ts          insertion into pocket-db and index migration (unit-tested)
src/cli.ts              argv parsing and output
src/tests/              node:test suite
```
