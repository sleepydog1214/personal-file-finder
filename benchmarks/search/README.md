# Offline search benchmark (S0 + S1)

Does ranking by file descriptions beat misleading filenames? This is a retrieval
experiment, **not** an image reader, OCR system, AI quality test or web feature.
It accepts no files, credentials or database URL. Nothing imports it from Flask.
Run only on the generated examples. No model, hosted service or live drive needed.

## Reproduce

From the repository root, use Node 24.2+ (tested with Node 25), npm and the
existing Python environment. npm needs the registry for the initial dependency
install unless the two locked packages are already cached. No global install,
Docker, server credentials or changes to the production requirements.

```sh
mkdir -p scratch
.venv/bin/python -m unittest -v
cd benchmarks/search
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run benchmark
npm run compare  # optional S1, fresh processes; allow several GiB locally
node scale.js  # optional, allow ~2 GiB process memory
```

After install the runs are local. PGlite runs WebAssembly PostgreSQL with
pgvector; 001.sql, inventory.sql and incremental.sql are applied to a disposable instance, never a configured DB.
The restart test creates its own ignored scratch directory, closes and opens
the database, then removes the directory. All other catalogs live in memory.
If interrupted, discard the temporary search-db-* under scratch after exit.

## What gets scored

* [Corpus](corpus.js): two synthetic providers, 108 rows. For each of the
  three text families there are 12 relevant locations (11 distinct descriptions)
  and 24 distinct near misses. The two drives share remote IDs; one copy per
  family has the same description on both. Score provider + ID once, not page
  or filename. Separate copies can both count; this is not unique-content recall.
  Relevant photos have opaque names. Misleading names and dates deliberately
  favor the wrong files. The metadata score is a stress case, not a general
  estimate of Dropbox or OneDrive search quality.
* [Analyzer and ranker](catalog.js): prepared descriptions stand in for model
  output. A tiny vocabulary maps text to eight binary features. No trained
  model, images, financial records or secret evaluation labels enter SQL.
  Compare (1) filename and modified year, (2) descriptions, tags and document
  fields with filename fallback, and (3) the same enriched search fused with
  exact cosine neighbors. An explicit form type and subject year outrank mere
  upload year in both enriched modes. A hit does not establish ownership.
* [Scorer](benchmark.js): family 1 = still life, 2 = outdoor scene, 3 = tax
  document. Variant 0 is the anchor; 1–2 are development paraphrases. Variants
  3–4 are extra evaluation phrasings added after the initial vocabulary was
  set. They share the same corpus; these are regression fixtures, not a blind
  or independent evaluation. Precision@5 is the number of distinct expected
  file IDs returned divided by **five**, including missing slots. First = 0
  means no relevant result in five. Tests enforce an anchor hit and at least
  4/5 on each evaluation query. Add fresh fixtures before tuning against misses.
* A separate [video control](../../test_search_video.py) exercises the existing
  Python scorer on metadata alone. It deliberately does not ask AI for a
  caption or assume an exact part count. Report separately from precision@5.

## Interpreting results

See the [test ledger](../../knowledge/tests.md) for measured results. A photo
caption can name two objects without capturing how they relate. A document's
effective year here is supplied, not extracted. Next compare a real analyzer
against these same judgments and additional unseen scenes, subject to approval.

The [scale smoke](scale.js) adds SQL-generated distractors up to 10k then
100k rows. It checks whether a relevant result stays in the top five on each
anchor, measures the first query after loading, then the nearest-rank p95 of
30 warm searches. The second size reuses the same instance. Bulk insertion
excludes annotation, transport and filesystem sync. Bytes include indexes;
peak RSS covers the whole Node/WASM process, not a Render database instance.
This tiny-vector run cannot size real embeddings, predict hosting costs, or
establish native Postgres concurrency and crash durability.

## S1: synthetic inventory

`npm test` also runs the [change-feed simulator](INVENTORY.md). It uses
provider-shaped synthetic pages and inert cursors. Only S0 uses numeric
checkpoints. No production credentials, browser routes or background workers.
Remove this directory and the video control to drop the experiment; no app
migration or rollback is needed.

## B07 local preview

After the locked install above, run `npm run preview` from `benchmarks/search`.
Open the printed loopback address in **one tab**. Use sample text only. Ctrl+C
stops the preview and discards the in-memory database. No Flask route, provider
request, file transfer, credential, API key or model is involved. Do not expose
the listener through a tunnel or put real listings or private queries into it.

1. Try **Bowl of fruit**, **Flowers in a backyard** or **My tax return from
   2023**. The top five preserve the existing ranking, including weaker
   alternatives. The evidence is hand-written, not vision, OCR or tax analysis.
   Try **Reel** for a name-only hit. Check drive, folder, evidence and year.
2. With **Bowl of fruit** selected, **Pause** Dropbox. Open **More OneDrive
   controls** and choose **Disconnect & clear**. Expect **Search unavailable**,
   not an empty result. **Reconnect** OneDrive, then **Resume** Dropbox. The
   same search should recover one match, then both.
3. On either drive, **Start update** under the extra controls. Pause and resume
   to finish from the saved page. Try **Rebuild** then **Finish**, or **Mark
   out of date** then **Refresh**. Search for **xylophone** with one and then
   both ready. A partial miss is not a complete miss.
4. Open or Download performs a simulated eligibility check only. No file, signed
   redirect, attachment, preview bytes or original is generated. Try an old
   form after another search. A failed check refreshes the results.
5. Run `npm test` for the two-source fixtures, replay and purge controls,
   escaping, local form requests and stale action tests. The HTTP smoke test
   needs permission to bind an ephemeral IPv4 loopback port.

The viewer uses one transient session for the whole process, not authentication
or per-browser isolation. A new search or page load replaces its result set.
Only generated drives are loaded. **Disconnect & clear** removes that sample
drive's staged and published data. Reconnecting seeds a new sample connection.
Drive controls rerun the last submitted query, not unsubmitted edits. Staleness
is a fixture flag, not a measured synchronization age.
