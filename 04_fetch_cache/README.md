# 04_fetch_cache — persistent HTTP cache

A small HTTP response cache with a time-to-live, backed by [`@axfab/pocket-db`](https://github.com/AxFab/pocket-db). Useful for scrapers and scripts that fetch the same URLs across runs. Since pocket-db keeps only its indexes in memory, the cache can hold far more pages than fit in RAM.

## What it showcases

- **Unique index as a lookup key** — `url` is a unique StringIndex: one document per URL, enforced by the database.
- **Range query on a number index** — freshness is `{ url, expiresAt: { $gt: now } }`; eviction is `{ expiresAt: { $lte: now } }`.
- **`replaceOne`** — a stale entry is refreshed in place, keeping its `_id`.
- **`deleteMany` + `db.compact()`** — expired entries are removed and their space reclaimed.
- **Testable design** — the network call and the clock are injected, so the tests run offline.

## Run it

```bash
npm install
npm run build

node dist/cli.js https://example.com
node dist/cli.js https://example.com   # HIT: served from fetch-cache.pdb
npm test
```

`FETCH_CACHE_DB` overrides the database file (default `fetch-cache.pdb`), `FETCH_CACHE_TTL` the TTL in seconds (default 3600).

## Layout

```
src/db.ts               database + index bootstrap
src/fetch-cache.ts      the cache (unit-tested, no CLI concerns)
src/cli.ts              argv parsing and output
src/tests/              node:test suite with a fake fetcher and clock
```
