# Architecture and decisions

## Boundaries

Single owner, one Flask process and one Gunicorn worker. Jinja renders HTML.
Local requests require loopback; hosted requests require the configured HTTPS
host and owner authentication. POSTs require CSRF. OAuth uses state and PKCE;
provider tokens live in the process, never in HTML. The session cookie is signed,
not encrypted. It carries a random browser ID; tokens are stored in memory under
that ID. A connection works only in the browser that made it, so each browser
connects separately and the owner password alone does not open a connected drive.
Tabs share a cookie and a connection. Clearing the cookie orphans the token until
it expires; expired leftovers are dropped at the next successful connection.
There is still one active video scan per process: starting one in another browser
replaces it, but connecting or disconnecting there does not.
This is **not** a multi-user system. Restarting loses sessions, tokens and scans.

## Two different searches

* GET / renders the form. POST /search delegates keyword searches to provider indexes,
  then applies a strict extension filter. At most five pages per provider.
* POST /videos: a size estimate and optional format hint start a new metadata
  scan. No filename, expected number of parts, file bytes, AI service or new
  OAuth scopes required. The next request supplies an opaque random scan ID;
  the server checks the browser session, CSRF and expiry. One active job, one
  page per selected, connected provider per request. No background cloud reads.
  static/videos.js follows the next form or pauses after the current request;
  the same form works without JavaScript. Back to search does not revoke access.
* discovery.py: Dropbox recursively lists the root with list_folder and continues
  with an opaque cursor. OneDrive Personal uses Microsoft Graph root delta,
  follows Graph next links and requires a final delta link. Folder IDs resolve
  paths even if parent folders arrive later. An ellipsis denotes an unresolved
  path. Only the signed-in drive and accessible Dropbox namespace are covered.
  No assumptions about every shared folder, vault or organization.
* Size is an integer number of bytes. Skip videos more than 25% above or below
  the target, inclusive of the limit. Score = absolute difference from target
  minus 5% of target for a matching format. Lower wins. Ties use distance,
  name and provider. Recognize common video extensions and Graph video MIME
  types; skip unknown sizes. Expose location, source, size difference and
  modification date. Return up to 100 candidates. Show progress, failures
  and the 100,000-entry safety cap separately for each selected provider.

### A06 video paging and retry

A paged video scan has one cursor and retry budget per drive. A failed read
does not advance the cursor or clear prior matches. Each accepted page resets
its failure count. Only listing timeouts, connection interruptions, short reads
and HTTP 408/429/500/502/503/504 are retried. Invalid pages and permission
failures are terminal. No changes to keyword, OAuth, preview or download calls.

- Use the longer of Retry-After (seconds or HTTP date) and exponential delays
  of 2, 4 and 8 seconds plus less than one second of jitter. After the fourth
  failure, wait at least 16 seconds and offer a single explicit attempt for the
  same page. Stop if the wait reaches the 15-minute idle window. Keep a monotonic
  deadline per connected drive across replacement searches until grant change or
  process exit. No worker sleeps or background provider reads.
- The server returns the shortest wait among automatically paging drives. A
  ready peer continues. The tab can pause the timer; forms still work without
  scripts. Manual retries and cancels require the session, CSRF, scan ID and
  an eligible drive. They do not request a page from the other drive.
- Cancel discards the selected drive's cursor, candidate rows and folder map.
  It is not disconnect, revocation of prior result links or transport abort.
  A browser action during a request waits for that page to finish. A separate
  state lock lets disconnect invalidate the scan while provider I/O is in flight.
  Reject a late response before reading the peer or returning its results.

## Data lifecycle and storage decision

Use live reads for now. Most entries can be discarded immediately. Video matches,
OneDrive folder references and continuation state remain in RAM while paging.
Completion, replacement, successful reconnect, disconnect, 15 minutes of idle
time or process exit clear the scan. Browser results already rendered may
remain visible. No database, saved queries, refresh tokens or media copies.
Repeat searches start over; benchmark before accepting database cost and
longer retention of personal paths. See the [beta design](implementation-plan.md).

Treat listings as untrusted. Escape text, restrict external links and pagination,
reject API redirects, and never log raw provider errors. Search fields are CSRF-protected POST bodies.
GET / with a query redirects to the clean form without dispatching a search.
App exceptions record a static endpoint only, with no traceback. The direct
local entry point suppresses Werkzeug's request logger. Launch Gunicorn from
the repo root: access logs default off, with a status and duration only format
if enabled. No admin control socket is needed. Never turn on debug mode.

These controls do not erase historical logs or control a reverse proxy.
OAuth callback query strings, expiring action paths, redirects, provider requests
and search POST bodies remain sensitive. Keep them out of upstream logs,
exceptions, traces and alerts. Do not export real request logs to this repo.

## File actions · alpha

Both searches use the provider file ID, never a client-supplied path or URL.
The single-worker registry holds at most 2,048 random references per grant in
RAM. Each maps to browser session, stable ID, image flag and monotonic deadline.
Refuse access after 15 minutes (earlier on eviction or token expiry); purge on
lookup/insertion, reconnect, disconnect or exit. Recheck the grant after I/O.
Provider tokens never leave the backend. Expired rows may still be visible.

Only lazy image requests use Dropbox get_thumbnail_v2 or Graph small thumbnails.
Bound the response to 256 KiB and accept only JPEG/PNG signatures. Do not
retrieve originals for previews. Do not follow API redirects with credentials.
Validate Graph's HTTPS 302 and fetch the preview without a bearer or further
redirects. Accept a preview that Graph returns directly; Microsoft plans to stop
redirecting from April 2027, and downloads will need a new design by then.
OneDrive hosts include microsoftpersonalcontent.com and svc.ms. A failed action
logs provider, action and an HTTP code, error type or rejected registered domain,
never a full host, link, ID or name. For downloads, obtain a new Dropbox temporary link or Graph content
Location on click only. Redirect the browser to approved provider hosts. Never
cache, persist or log signed links. They may remain usable after disconnect
until provider expiry. No changes to cloud files, persistent index or workers.
Dropbox file reads require an additional explicit consent choice (README).
No live drive checks or owner grant changes during development.

## References for maintainers

* [Dropbox folder enumeration](https://www.dropbox.com/developers/documentation/http/documentation#files-list_folder)
* [OneDrive delta, ID tracking and pagination](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0)
* [Drive item metadata](https://learn.microsoft.com/en-us/graph/api/resources/driveitem?view=graph-rest-1.0)

## S0: offline only

[Retrieval experiment](../benchmarks/search/README.md): standalone Node runner
with disposable PostgreSQL/pgvector, synthetic rows and mocked annotations.
No import from Flask, runtime migration, live grants or query telemetry.
The fixture's monotone revision numbers are not cloud version semantics.

## S1: fixture inventory, not a runtime service

[Change feed contract](../benchmarks/search/INVENTORY.md). This adds a second
fixture path alongside the original S0 numeric replay. Both use one disposable
PGlite schema. In S1 a random grant is bound to provider, account and drive.
Page events and resume state commit together. Only a terminal page publishes a
searchable tree. Full text and mock vectors use the same authorized candidates
before limits. Purge cascades by source; no new Flask route, real connection,
persistent hosted storage or change to the live video scan.

### B06: incremental comparison

An alternative fixture runner stores a private working tree and page history
alongside the last published snapshot. Changes and cursor commit together;
publication walks dirty IDs in batches of 512 in one final transaction. The
[reference and incremental runners](../benchmarks/search/INVENTORY.md) share
grant checks, exclusion policy and batch writes, not reconciliation. Exclusions
suppress indexing, not structural metadata retention. They are **not** access
control for private roots. More SQL state reduced sampled JS heap growth, not
total memory at 100k. No hosting decision follows from this experiment.

### B07 offline result preview

The [standalone viewer](../benchmarks/search/README.md#b07-local-preview)
uses native HTML forms and a transient PGlite catalog in one local process.
It serves only the page and CSS on a random IPv4 loopback port. Exact Host
and same-origin form checks, no scripts, no caching, no query in the URL.
One session per **process**, not per browser. Never publish or proxy it.

A stale fixture grant is withheld before both candidate lists. Drive coverage
travels separately from the top five. Lexical flags come from the retrieval
predicates; mock similarity alone is not confirmation. Account keys, cursors,
provider IDs, revisions and grants stay out of the form. A random reference
maps to a grant, source, item, revision and location for one result set. Mock
actions consume the reference, check a five-minute deadline and the current
grant, freshness, searchable row, path and revision. They return a yes/no answer
only. Excluded, missing or stale rows fail closed, including a rename with the
same content revision. This does not authorize using the live media helpers.

### B08 independent fixture recovery

Each drive form has a separate random version. Validate it and the operation
against the current coverage before making a change. Rotate it after success,
so a stale disconnect cannot delete a reconnected drive. A transition forgets
that grant's mock actions. Rendering the results replaces the whole result set.

Updates use the incremental runner with two generated pages. Pause preserves a
continuation; resume finishes it. Reset hides the previous inventory until a
rebuild finishes. Disconnect clears source rows and leaves a disconnected slot;
reconnect seeds a new grant even for identical sample IDs. The last submitted
query survives transitions. Zero ready drives means unavailable, never an empty
search. Staleness and interruption are simulated, not timers or provider calls.
