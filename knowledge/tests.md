# Test list and acceptance evidence

From repository root after README setup:

```sh
.venv/bin/python -m unittest -v
node --check static/videos.js
node test_videos.js
git check-ignore -v scratch/example.tmp
git diff --check
```

For the optional local alpha size probe, run each drive in a new process
from the repository root (macOS/Linux; local mode, no credentials):

```sh
.venv/bin/python -m benchmarks.video_scan dropbox
.venv/bin/python -m benchmarks.video_scan onedrive
```

## A08 per-browser connections

2026-12-28 Central, based on `56b6a05`. Synthetic grants only. Before the fix,
test_browser_grants.py showed a second browser searching with, and disconnecting,
the first browser's drive. After it, 53 Python tests passed (47 updated, six new):
search, video scan, status and disconnect stay within one browser; two browsers
hold different accounts; another browser's connection change leaves a running
scan alone; tokens stay out of pages and cookies; expired leftovers are dropped.
Hosted Gunicorn smoke, both 100k probes, JS syntax and synthetic paging passed on
macOS Python 3.14.3. [PR #12 CI](https://github.com/sleepydog1214/personal-file-finder/actions/runs/52386758151)
passed on `5f172f5`, including the Node fixture and native PostgreSQL suites and
the Python 3.14.10 hosted smoke. Not run: real consent, real browsers, or the
hosted service.

## PR 11 preflight

2026-12-28 Central. The local IDE clone started on master (PR #1, six tests).
Used an isolated checkout from that clone and checked the exact GitHub PR head
against the tracked base. The [original PR check](https://github.com/sleepydog1214/personal-file-finder/actions/runs/52350473286)
passed, including the native PostgreSQL migration, rollback and synthetic search
contract. That database was temporary and unrelated to the service.

Local candidate code: 47 tests, pip consistency and hosted Gunicorn smoke passed
on macOS Python 3.14.3 and separately on the last Render Python build patch
(3.14.10). Verified status-only access log output using synthetic values.
Node checks, paging controls, both 100k probes, 42 fixture tests and the 0/24/27
out of 30 ranking baseline passed. No hosted provider or user data was used.
The web service and database were not changed. No new public auth, proxy log,
live drive, hosted rollback or deploy claim. The next commit changes CI and
operator instructions only; verify its checks separately.

The normal GitHub job requests Python 3.14, which can select different patches.
Keep the extra hosted smoke in sync with the last successful Render build log.
Do not infer the next build version from a prior default. Install only reviewed
wheels in a fresh environment. If the observed version changes, repeat both
the root tests and the hosted smoke there before accepting the new build.

## A03d previews and size range

2026-12-28 Central, based on `56b6a05`. The owner reported no thumbnails, and
0.01 GB files in a 75 GB search. Hosted logs (status and duration only) showed
22 previews ending in 404 and two downloads in 502 after 0.4 to 1.4 s, so the
provider was contacted and its answer rejected. The log cannot say which provider
or why. OneDrive Personal's current content host was missing from the allowlist,
which is a likely cause, not a confirmed one.

New tests failed first, then passed: both newer OneDrive hosts for previews and
downloads without forwarding the bearer, lookalike hosts refused, a preview
returned without a redirect, private-free failure logs, and a 75 GB search that
lists 60 and 90 GB but not 0.01, 37 or 200 GB. 51 Python tests passed. The older
ranking control now counts 18 candidates, not 30; its top ten is unchanged.
Not run: a live preview or download from either provider.

**Live, 2026-12-30:** Render shows `1cd2c38` (PRs #12 and #13) live since
2026-12-28 22:50 UTC. Request logs show previews returning 200 after that deploy.

## A03e OneDrive sign-in on Chromium

2026-12-30 Central, on `1cd2c38`. The owner could connect OneDrive from Safari on
a Mac (Dec 28 and 29) but not from Edge on Android. Request logs (path and status
only) show POST /connect/onedrive answering 302 and no OneDrive callback after it.
An anonymous request to the `/consumers` authorize endpoint with a dummy client
answered 302 to `login.live.com`. The page's `form-action` allowed only
`login.microsoftonline.com`. Chromium checks `form-action` on each redirect after
a form submit, so it stops at that second hop. Safari did not, which matches.

Fix: add `https://login.live.com` to `form-action`. The new test failed first,
then passed: the policy lists all three sign-in hosts and Connect still sends
OneDrive to its authorize URL. 58 Python tests passed.

**Live, 2026-12-30:** `12598a2` deployed by hand at 16:38 UTC. At 16:39 UTC the
request log shows the OneDrive callback returning from Edge on Android, and the
owner confirmed OneDrive showed as connected. No application errors were logged.

## A07 candidate checks

Run in a clean virtual environment after installing requirements. In addition to
the root tests above, use these on macOS/Linux with Node and npm installed:

```sh
.venv/bin/python -m pip check
.venv/bin/python -m benchmarks.hosted_smoke
node --check static/previews.js
(cd benchmarks/search && npm ci --ignore-scripts --no-audit --no-fund && npm test && npm run benchmark)
bash benchmarks/postgres/check.sh  # requires pg_config and the server binaries; never run as root
```

2026-12-28 Central, based on merged PR #10. Clean environment: pinned Python
3.14 stack installed from wheels, pip check passed. 47 Python tests passed.
Legacy query URLs were redirected without calling a provider; missing and invalid
CSRF rejected. Simulated provider exceptions emitted the endpoint alone.
Loopback Gunicorn with one worker, four threads and synthetic credentials passed
401, sign-in, no-store, invalid callback, expired download, CSRF and both forms.
Even with access logging explicitly enabled, captured output contained the
expected statuses but no fixture query, callback marker, result handle, password,
authorization value, cookie or CSRF. No real registrations or network providers.
This is not evidence for upstream logs, all HTTP parser errors or a hosted release.

Synthetic video controls, JS syntax and both 100k entry checks passed. Clean npm
install with scripts disabled, 42 Node tests passed including the SQL migration
contract on PGlite. Benchmark unchanged at 0/24/27 hits out of 30 for metadata,
descriptions and hybrid respectively. Local native initdb could not allocate
shared memory in the sandbox; the native workflow step is required before any
hosted test. No hosted Actions result claimed by this local record.

## Automated (synthetic; no provider login)

| Suite | What it protects |
| --- | --- |
| test_app.py | Local guards, OAuth state/exchange, provider pagination, strict extension filtering, escaping, failures. |
| test_hosted.py | Hosted credential and host checks, configuration fails closed, CSRF and response controls. |
| test_browser_grants.py | Connections, searches, scans and disconnects stay with the browser that connected. |
| test_discovery.py | Approximate video ranking; provider selection and pagination; ID/path updates and deletion; partial errors; expired tokens, idle state and cross-browser continuation; entry and display caps; cursor validation, redirect policy and escaping. |

## A06 video search recovery

2026-12-27 Central, based on merged PR #9. Synthetic fixtures only.

- Python: 45 passed, including transient versus terminal errors, retry hints,
  exact continuation replay, cooldown across restart of a search, a bounded
  manual retry and progress resetting the budget. Verified owner/CSRF checks,
  single-drive cleanup, concurrent page rejection and disconnect while a mock
  read was blocked. The old response returned 409 without reading the peer.
- Node: syntax and synthetic form harness passed (pause while waiting, resume,
  automatic paging, queued cancel, interrupted transport and manual retry).
  Unchanged offline search suite: 41 passed; ranking hits on 30 cases: 0
  metadata, 24 described, 27 hybrid.
- Loopback browser with mock listings: a 5 GB search got a 45-second Dropbox
  throttle. OneDrive finished. Pause, keyboard resume and keyboard cancellation
  during the wait left both OneDrive matches, removing the one Dropbox match.
  Did not open or download any result.
- Boundary probe: 101 simulated pages per drive, 1,000 entries per page then a
  single extra record. Both reported incomplete at exactly 100,000 checked,
  with 1,000 video matches each and no retained active scan. Local macOS,
  Python 3.14.3, Flask test client: Dropbox 0.166 s / 45.70 MiB process peak
  RSS; OneDrive 0.222 s / 46.48 MiB. Single runs, no network latency or real
  path depth. Not a worst case, Render sizing estimate or provider throughput.

No live throttling, consent, physical device, restart, deployment or rollback
test. Next: A07 offline automation. The live checks below remain separate.

**Regression case:** search for a 5 GB video with a suggested MP4 extension,
no title and an unreliable count. Two mock drives return three differently
cased AVI names (4.85, 5.10, 5.40 GB), a much smaller MP4 and a similarly
sized archive. Expect all three AVIs above the MP4, no archive and usable paths.
Do not add a result limit based on a remembered number of files. Do not use
real filenames, logins or file data in tests.

## Result actions · offline candidate

34 Python tests passed; JS syntax for previews and videos, simulated paging
controls and staged whitespace checks passed. test_media.py uses fake grants and listings. It covers image detection,
both APIs, opt-in permissions, session matching, expiration, invalid targets,
byte limits, disconnect, interrupted calls and downloads on paged video rows.
The local browser fixture showed two synthetic previews, an unavailable image
falling back to its extension, and four download actions. At 390 px there was
no page overflow. A local attachment redirect triggered a browser download
event and kept the results visible. This was not a real cloud transfer.

Pending with owner consent: check the actual Dropbox permissions and Graph
redirect hosts, compare a known benign photo and document on each drive,
verify attachment names and file sizes, try a large video, and confirm expired
links fail. Do not save signed URLs, file data or provider listings here.

## Candidate evidence · 2026-12-26

20 Python tests passed (8 inherited, 12 new). JavaScript syntax and the
test_videos.js simulated DOM checks for automatic continuation, pause/resume
and interruption passed. This is not a real browser check: the local listener
was unavailable in the restricted workspace. Documentation links resolved,
the ignore probe matched and the tracked diff passed whitespace checks.

Synthetic Dropbox pages of 1,000 entries, 10% video, reranking after each
page: 10,000 and 100,000 entries both completed, returning 100 of 1,000 and
100 of 10,000 candidates respectively. No network, template rendering, OAuth
or real drive latency in this measurement. Not a hosted performance claim.

## Access recheck · 2026-12-26

Verified the connected login against the repository owner and the live Render
branch and SHA against GitHub. This was a read-only configuration check, not
a deployment or a cloud drive test. All 20 Python tests, JavaScript syntax,
synthetic paging controls and tracked diff checks passed again. No runtime
behavior changed. GitHub now includes this repository in the selected
installation. Branch creation succeeded against the verified hosted base.
No deployment, cloud drive listing or live OAuth exchange was performed.

## PR #2: deleted OneDrive folders

Two synthetic regressions failed on `f968584` and passed with the existing
autofix at `c7ba5af`. No additional runtime changes were required.

* Start a paged listing with videos directly under a folder and several levels
  below it. Move one match to a similarly named sibling, then report only the
  original folder deleted. Check the returned rows, count, paths and folder IDs:
  only the sibling and moved videos should survive.
* Deliver a video and its folder before the parent folder is known. Repeat the
  missing parent's deletion marker. No descendant folder or video should remain.

All 22 Python tests, JavaScript syntax, simulated DOM controls and whitespace
checks passed offline. No real drive, browser or deployment was exercised for
this review. Next: A04, synthetic browser pagination and interruption.

## Render release · 2026-12-26 Central

On `e682784`, all 22 offline tests, Node syntax and simulated paging controls
passed again. After Render reported the exact SHA live, anonymous HTTPS GETs
to / and /videos both returned 401 with a Basic challenge and no-store.
No application error-level or higher entries were returned during the release
check. No credentials used, no provider access and no rollback exercise. Next:
finish the synthetic browser cases, then verify authenticated searches with
owner consent. An anonymous request alone does not verify search behavior.

## Manual or integration gates — not implied by unit tests

- [x] PR #2 merge `e682784` (2026-12-26 Central): clean checkout, 22 Python
  tests, Node syntax and simulated controls passed. Local Flask app in a browser
  with mock drives: a 5 GB query with MP4 preferred found AVI files and finished
  with 17 candidates (16 Dropbox entries, 3 OneDrive entries checked). In a
  separate run keyboard pause settled after the current page, then keyboard
  resume reached the same count. Results had no page overflow at 390 px.
  No live provider requests. The fixture was local, not a shipped test runner.
- [x] [A04](#a04-manual-paging): keyboard paging without page scripts, stale
  tabs, late folder paths and partial failures at narrow viewport widths.
- [ ] With owner consent, connect Dropbox and OneDrive Personal separately, then
  both. Use already-known test files and compare the shown paths and sizes in
  each provider. A 5 GB file upload is not necessary.
- [ ] Check cancellation, expiry during a page, disconnect/reconnect, account
  changes, empty results, nested folders, repeated IDs, throttles and outages.
  Verify incomplete scans never imply a file does not exist.
- [ ] Check authentication without credentials, no-store, redirects, cache and
  access logs for sensitive metadata. Inspect only synthetic data. Check memory
  and time at 10k, 100k and above the configured per-provider cap.
- [ ] On the approved release, verify both search modes, disconnect and rollback.
  Record only environment, commit, outcome and aggregate measurements.

## S0 offline search

[Reproduce](../benchmarks/search/README.md) from the repository root. Development
tools only: 35 offline Python tests (including the movie control), 4 local
database tests, preview/video JS syntax and synthetic DOM paging passed.
A clean offline npm install from cache worked. Embedded WebAssembly Postgres
with pgvector ran locally; the sandbox blocked native Postgres shared memory.
No real drive, live AI, browser, native database, Render workload or deployment
was used for these measurements.

**Final run:** relevant results among five per query. Each evaluation column
combines two additional phrasings; the three original anchor queries and six
development phrasings are excluded from those 30 slots. Higher is better.

| Retrieval mode | Still life | Outdoor flowers | Return and year | Evaluation total |
| --- | ---: | ---: | ---: | ---: |
| Name and modified year | 0/10 | 0/10 | 0/10 | 0/30 |
| Full text, tags and document fields | 7/10 | 7/10 | 10/10 | 24/30 |
| Same plus mock vectors and rank fusion | 9/10 | 8/10 | 10/10 | 27/30 |

Hybrid anchors: 4/5, 4/5 and 5/5, first correct at rank 1, 2 and 1.
The extra variants each reached at least 4/5. These scores measure retrieval
with hand-authored evidence on intentionally misleading names, **not** how well
a real model sees a scene or reads a form. Objects in the wrong relationship
can still outrank true matches. Preserve these cases and use new examples
before evaluating an actual analyzer. The separate metadata control recovered
all ten synthetic movies ahead of 20 distracting videos; all three planted AVI
segments came first despite the wrong format hint. Archives were excluded.

**Reliability:** a second write failure rolled back both rows and progress.
A committed close/reopen and duplicate replay required zero new analyses.
Covered skipped pages, provider ID collisions, metadata-only rename, stale
revisions, analysis refusal, clearing obsolete evidence, per-source cascade,
empty searches and filename-only fallback. No power-loss, real OAuth revocation,
multiworker races, production backup recovery or actual provider cursor tests.

**Local scale smoke, one run:** in-memory engine startup 542 ms. All three
anchors still had a relevant result in five at each size. First query after
load and p95 of 30 subsequent hybrid queries, rounded milliseconds:

| Rows | First / warm p95 | Bulk rows/s | Total bytes (index subset) | Peak process KiB |
| ---: | ---: | ---: | ---: | ---: |
| 10,000 | 12 / 6 | 108,370 | 4,431,872 (1,966,080) | 1,416,624 |
| 100,000 | 45 / 44 | 104,484 | 43,450,368 (18,644,992) | 1,477,136 |

No paid calls. Eight mock dimensions, short repeated captions, SQL bulk load and
one process. Do not extrapolate to Render, real vectors, OCR or drive ingestion.
Next: S1 synthetic inventory changes. Keep the live-access and cost gates.

## S1 offline inventory

[Run the suite](../benchmarks/search/README.md) · [fixture contract](../benchmarks/search/INVENTORY.md).
On the branch based on merged PR #5, 35 offline Python tests, JS syntax checks
for both browser scripts, simulated DOM paging and 15 embedded Postgres tests
(4 S0 + 11 S1) passed. No real drive, AI, deployment, cloud job or paid access.

* Simulated ordered Dropbox path removals/replacements, prefix safety, folder
  moves, opaque revisions and empty terminal cursors. Graph covered late
  parents, folder rename, move out of a removed tree, repeated IDs, deletions
  and final delta reuse. Rejected malformed pages, bad links and folder cycles.
* Closed and reopened after a staged page. Forced the terminal SQL checkpoint
  update to fail after changes were written; verified rollback, retry without
  skipping a deletion and rejection of the old ticket. Tested lease takeover,
  retry delay, reset during paging and no reanalysis on unchanged replay.
* Verified that a changed file loses mock terms, evidence and vector; a rename
  keeps evidence. Tested stale annotations, disconnect/reconnect, purging five
  tables, cross-account/namespace copies, partial coverage and pre-ranking
  isolation against 120 unauthorized distractors.
* Repeated the S0 evaluation: 0/30 metadata, 24/30 described, 27/30 hybrid.
  The S0 size smoke still found all three anchors in five at 10k and 100k
  rows (local warm p95 7 and 50 ms). **Not an S1 import measurement** or
  hosting estimate. No real provider schema, file bytes, concurrent servers,
  power loss, UI or backup restoration verified. Next: B06, not live access.

## B06 incremental inventory

From the merged PR #6 base: 35 Python tests, browser JS syntax and simulated
paging, 30 JS database tests (4 retrieval, 11 inventory contracts per runner,
4 additional comparisons/limits) passed. Retrieval controls stayed at 0/30
metadata, 24/30 described, 27/30 hybrid. Both providers exercised seeded renames
across pages, moves, late/invalid parents, recovery, slash boundaries and
exclusion re-entry. The Dropbox collision case preserves explicitly delivered
children while giving the moved subtree priority at the same destination.

[Reproduce](../benchmarks/search/INVENTORY.md#compare-the-runners) with
`npm run compare`. One local run, synthetic OneDrive only, 100 folders, 1%
excluded. Both runners admitted 9,900 and 99,000 files, matched the aggregate
logical fingerprint at each size and returned only the permitted, relocated hit.

| Files | Runner | Initial ms | 25 edits ms | Replay ms | Folder move ms | Warm p95 ms | Sampled JS growth MiB | Max RSS MiB |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10000 | oracle | 258.1 | 24.1 | 21.2 | 23.5 | 2.4 | 28.4 | 1398.4 |
| 10000 | incremental | 581.9 | 9 | 3.5 | 17.3 | 2.4 | 15 | 1397.2 |
| 100000 | oracle | 2715.3 | 222.7 | 199 | 226.8 | 10.1 | 248.5 | 1495.7 |
| 100000 | incremental | 8444.4 | 49.4 | 6.6 | 117.7 | 11.1 | 15.5 | 1774 |

**Decision:** retain the incremental path for fixture deltas, not as a Render
sizing recommendation. At 100k, edits were faster and JS retained less at
sample points, but first load was slower and process high-water memory was
higher. Both met the 2 s repeat-query goal for a single selective mock query.
This is not a dense vector benchmark. No provider throughput, long-running
churn, private data, model, production Postgres, concurrent worker, UI or
deployment test. Next: B07 with synthetic results and coverage only.

## B07 offline results

Based on merged PR #7. [Run the local preview](../benchmarks/search/README.md#b07-local-preview).
35 offline Python tests, both browser script syntax checks, synthetic DOM
paging, benchmark JS syntax and 36 Node tests passed (previous 30 plus six).
Retrieval stayed at 0/30 metadata, 24/30 described, 27/30 hybrid. The preview
uses a separate tiny catalog; do not treat its examples as evaluation queries.

* Checked both sources, partial/empty/unavailable coverage, year conflicts,
  location, metadata/text vs mock similarity, output escaping, bounded requests,
  same-origin form restriction and no transfer or redirect. The stale flag is
  simulated; interrupted, paging and purge use the inventory implementation.
* Checked valid mock actions and rejection of unknown, expired, replayed or
  replaced tickets, foreign sessions, renames, edits, exclusions, deletes,
  hidden pages, reset, stale sources, disconnect and reconnect with repeated IDs.
* Local in-app browser: Tab from search field to submit, keyboard activation
  of the tax example, 2023 before 2022, mock download confirmation and stale
  OneDrive leaving only the explicitly different year with a partial warning.
  Rechecked that warning at 320 CSS px. At 320 and 390 px the tested pages
  had no horizontal overflow and buttons measured at least 44 CSS px high.

Synthetic evidence and a local browser only. No physical phone, screen reader,
provider I/O, AI, real authorization, file transfer, service deployment or cost.

## A04 manual paging

2026-12-27 Central, merged PR #8 base. Local Flask video search with temporary
mock providers and scripts blocked by a response policy. Using the keyboard at
390 CSS px, a 5 GB search returned two candidates. A second scan in another tab
expired the first tab's Continue form. At 320 px, continuing the newer scan
resolved the missing OneDrive parent path. A simulated Dropbox failure showed
incomplete coverage without hiding the two results; OneDrive finished. Tabbed
through result actions without opening or downloading, then returned to search.
No horizontal overflow observed. Local fixture only, not a real phone, assistive
technology audit, signed-in test, provider request or live download.

## B08 offline recovery

2026-12-27 Central, based on merged PR #8. [Run the viewer](../benchmarks/search/README.md#b07-local-preview).
35 Python tests and 41 Node tests (11 viewer tests) passed. JavaScript syntax,
synthetic video DOM and whitespace checks passed. Ranking unchanged on 30 cases:
metadata 0, described 24, hybrid 27. Not a measurement of personal files.

- For both drives, interrupt a two-page update and resume at the saved page.
  Check withheld results during rebuild, explicit staleness, refresh and recovery.
- Disconnect with staged rows and an outstanding worker. Compare every source
  table with the schema and assert zero rows for the old source and unchanged
  rows for the peer. Reconnect with a fresh grant. Reject delayed writes, old
  file actions and replayed control forms. These are logical deletion checks
  in memory, not durable media erasure or provider revocation.
- Loopback tests distinguish a complete miss, a partial miss and neither drive
  available. At 320 CSS px, used the keyboard to pause Dropbox, disconnect
  OneDrive, reconnect it and resume Dropbox. The same fruit search changed from
  two matches to one, then unavailable, then one and two. No horizontal overflow.

No AI or provider calls, hosting change or credential use. Next: A06 offline
throttle, retry and cancel tests. Live file and consent checks are separate.
