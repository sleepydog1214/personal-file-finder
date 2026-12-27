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
2. `commitPage` decodes a fixture, then verifies the grant, lease, deadline,
   epoch and incoming checkpoint under a database lock. It saves ordered,
   normalized changes and the next checkpoint in the **same transaction**.
   A bad page or failed transaction advances neither. Keep the ticket for a
   corrected retry while valid; on expiry reclaim the last committed position.
3. Nonterminal pages stage events, not searchable rows. At the terminal page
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

The terminal reducer loads one source and its pending changes in memory, then
writes the changed rows. It is a small-fixture reference, **not** a scalable
worker. Next: compare a bounded incremental implementation with this oracle,
including invalidation, limits and recovery, before attaching any real source.
