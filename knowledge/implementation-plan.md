# Implementation plan

## Alpha: find without a name

**Result actions:** show provider-generated previews for probable images and
a per-file Download action in both lists. Scans remain metadata-only. Keep
Dropbox search independent of optional file access. Check both providers on
private fixtures with owner consent before treating downloads as verified.


1. Establish the hosted baseline and a repeatable offline suite. Keep exact
   keyword search; add a separate metadata scan that does not depend on either
   provider indexing a guessed filename.
2. First slice: rank likely videos by distance from a remembered size. An
   extension is a hint, never a veto. Return each part independently with its
   source and path. Make disconnections, caps and unfinished listings explicit.
3. Exercise real consent, pagination, cancellation, throttling and restart on
   both providers. Measure page counts, elapsed time and peak memory using
   synthetic drives first. Keep only aggregate measurements.
4. Extend the same ranking model to other file types, approximate dates, folder
   hints and optional duration when supplied by the provider. Unknown duration
   must not disqualify an otherwise strong candidate. Do not download videos.

**Exit:** recover all three planted AVI clips in the first ten results using
only a 5 GB target and an incorrect MP4 hint, with working locations and
honest per-provider coverage. Verify both live providers before beta.

## Beta: repeated searches on large drives

**Proposed extension:** [Private file catalog and AI search](ai-search.md).
This is a design, not a change to the alpha access policy. It recommends
Postgres for persistent descriptions and resumable work, subject to the
benchmarks and owner approvals below. [S0](tests.md#s0-offline-search) tested ranking and restart on synthetic data
only. PGlite is the throwaway SQL test host, not a Flask or production dependency.
[S1 fixture inventory](tests.md#s1-offline-inventory) now exercises synthetic
provider changes with filtered retrieval. [B06](tests.md#b06-incremental-inventory) compared a
512-row worker with the whole-source reference. Keep the worker for further
offline tests, not hosting: edits improved but first import and 100k process
memory regressed. [B07](tests.md#b07-offline-results) tested coverage,
search evidence and simulated actions in a separate loopback viewer.
[B08](tests.md#b08-offline-recovery) exercised each drive independently, including
clearing one during an update. [A04](tests.md#a04-manual-paging) covered the
manual video workflow. [A06](tests.md#a06-video-search-recovery) verifies transient
failure recovery with mock listings. [A07](tests.md#a07-candidate-checks) adds
PR checks and a local hosted smoke. A small Render Postgres charge is acceptable
to the owner, not a reason to pay for an unused instance. Test the [SQL
candidate](../catalog/README.md) on synthetic data first. No hosted import,
background job, permanent storage of personal metadata or AI access is enabled.

Benchmark 10k and 100k synthetic items; target under two seconds for repeat
queries after indexing. First try a bounded in-memory metadata catalog. If cold
starts, size or repeat latency justify persistence, get approval for retention
and any cost first. Prototype SQLite locally; do not rely on the application
filesystem for durability. For hosted persistence evaluate Postgres, accounting
for backups and deletion. Key by account/provider/item ID, track parent, filename,
size, timestamps, optional duration and sync checkpoint. Apply changes and
checkpoint atomically. Test invalid cursors, rename, deletion, disconnect,
purge and complete rebuild. Never store file bytes or tokens in the index.

**Exit:** measured load and relevance targets, safe partial failures, mobile
and keyboard checks, account isolation and tested data removal (if applicable).

## Production: reliable personal service

Require repeatable builds and CI, reviewed authentication and query-log privacy,
a rehearsed rollback and provider outage recovery. Run the release checklist
against the exact commit. Promote only after owner sign-off. Multi-user hosting,
content analysis and write permissions are outside the current product.
