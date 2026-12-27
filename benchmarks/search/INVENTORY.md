# S1 · change feed simulator

**Run** [the offline suite](README.md#reproduce) or, after installing the locked
dependencies, run `node --test sync.test.js` in this directory. Test data is created
in code. No network, credentials, personal data, model or real content needed.
The Flask app does not load this code or apply [inventory.sql](inventory.sql).

## What a search can trust

One source represents one provider, synthetic account and drive/namespace. A
connection gets a fresh random grant. The same remote ID on two drives is two
different results. Use `find` with explicit fixture handles. It reports coverage
in request order and returns the drive position, path and result evidence, not
a checkpoint, raw identity tuple or grant. S0's unscoped search only sees S0.

| Source phase | Eligible for search? | Recovery |
| --- | --- | --- |
| initial | No | Start a fresh listing. |
| paging | No | Continue the staged feed from the saved next page. |
| interrupted | No | Wait for the simulated retry deadline; keep the checkpoint. |
| reset | No | Start a new listing without treating an incomplete scan as a deletion. |
| complete | Yes | Poll again with the terminal checkpoint. |
| disconnected | No | All source rows purged; reconnect with a new grant. |

The coverage rule is deliberately strict: **hide the whole affected source**
during a multi-page update, interruption or reset. Never claim that no files
exist because one drive is missing. Other complete sources still work. A
complete snapshot is as of the last committed batch, not a guarantee that
nothing has changed remotely. Already displayed results are not recalled.
Filter before either text or vector shortlist, not after the top five.

## Simulate an import

1. `connect` binds a synthetic identity. `claim` reserves one read for 30 seconds
   of fixture time and returns an opaque continuation, initially null. There
   is no network read and no loop. Only generated tokens belong here.
2. `commitPage` verifies the grant, lease, deadline,
   epoch and incoming checkpoint under a database lock. It decodes and saves
   normalized changes and the next checkpoint in the **same transaction**.
   A bad page or failed transaction advances neither. Keep the ticket for a
   corrected retry while valid; on expiry reclaim the last committed position.
3. Nonterminal pages stage private changes, not searchable rows. By default
   [reconcile.js](reconcile.js) resolves the entire change set. The transaction
   publishes changed paths and versions, removes missing files, clears staging
   and saves the terminal cursor together. Replay of the same version preserves
   mock annotations. On content replacement discard terms, description and
   vector. A mock annotation can only publish for a visible current revision.
4. Simulate throttling with `defer` and an explicit delay. Map a synthetic
   cursor reset or expired delta to `reset`: abandon pending pages and rebuild
   against an empty tree. Keep the old rows inaccessible until a successful
   final page reconciles them. `disconnect` cascades through both committed and
   pending data. Old tickets cannot write into a reconnected source.

## Provider differences and limits

* [Dropbox](https://developers.dropbox.com/reference/detecting-changes-guide):
  recursive listing fixtures process entries in order. Save even an empty
  final page's cursor. Use stable IDs and rev equality, not revision ordering.
  A deletion removes that exact path and descendants at a slash boundary.
  A folder-only move carrying an ID rekeys known children when the old folder
  still exists. After a deletion, require explicit new records for its children;
  never guess that deleted descendants came back.
* [OneDrive](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0):
  root delta fixtures use inert skip and delta links. The last occurrence of
  each ID wins. Resolve by parent ID, not a stale display path. Reconcile folder
  removals after all moves in the batch. Missing parents or cycles abort
  publication. Use cTag, otherwise conservatively eTag, as an equality key.

Only the documented fixture subset is supported: whole synthetic roots,
explicit file/folder facets, normalized Dropbox paths and a Graph root item.
The parser isn't a live protocol client or a link-following policy. No real
cursors, grants, provider retries, file handles, download adapter or workers.
Mock descriptions are injected explicitly. No originals or credential data.
Hiding staged sources trades availability for correctness; their previous rows
remain on disk until final reconciliation or purge. Purge is logical, not
backup destruction. Reopen and forced SQL rollback do not prove crash durability.

## Compare the runners

The default `oracle` runs the original whole-source [reducer](reconcile.js) at
the end of each nonempty feed. Pass `{runner: 'incremental', exclusions: ['/hidden']}`
to `connect` for the alternative. Use fresh disposable databases, not old
schemas. Both use an indexed table to detect repeated nonterminal checkpoints
(including a loop back to the starting position); completion or reset clears it.
Terminal positions can legitimately be reused. Same grant, lease, publication
and search rules. A page larger than 512 events is rejected by the incremental
runner before decoding. Retry with valid generated pages, never truncate.

* [Staging](incremental.sql) applies Dropbox path changes in order. C collation
  makes slash-bounded ranges independent of case folding or SQL wildcards.
  Explicit children at a move destination survive across pages; a child moved
  from the original subtree wins a path collision.
* [Graph](incremental.js) stages the final event per ID and defers resolution.
  Mark unchanged descendants of affected parents, then propagate paths and
  removals level by level. Unresolved parents and cycles roll back the terminal
  page. Reset discards the working tree; only a complete rescan detects absences.
* Compare dirty IDs to published nodes via keyset paging, 512 keys at a time.
  Apply the same file/version writer to both reducers. Exclusions use exact,
  case-sensitive paths and slash boundaries, fixed at connect. Excluded paths
  **are retained** as synthetic structural metadata, but lose searchable rows
  and evidence. Re-entry gets a fresh revision. Purge to change policy.
* Bounded **row counts in JS**, not bytes, wall time or database memory. The
  working copy, dirty set, token history and SQL transaction can grow. Large
  folder moves and resets can touch a whole drive. Deep trees require repeated
  passes. No arbitrary-depth, long-key, provider-page or durability guarantee.

Run `npm test` for both provider contracts and seeded differential cases.
Run `npm run compare` for the [measurements](../../knowledge/tests.md#b06-incremental-inventory).
Each runner/size gets a fresh Node process and in-memory PGlite. Generate files
one page at a time before their parents. Time import including final publication,
25 edits, unchanged replay, and a folder-only move affecting 1% of files.
Filter a hybrid mock query to one grant with a matching annotation on another
drive. Discard one warmup and use nearest-rank p95 of 30 timed queries. Compare
admitted counts, paths, change counts and a SQL aggregate fingerprint, not
grant UUIDs or sequence values. The fingerprint is a smoke check, not equality
proof; the smaller tests compare rows directly.

Heap growth is the largest post-page or post-query JS heap sample minus the
pre-import baseline after GC. It misses transient allocations. Max RSS covers
the whole child process including WebAssembly/Postgres, setup and verification.
Neither number isolates a standalone worker or predicts a Render plan.
