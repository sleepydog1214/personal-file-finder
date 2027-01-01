# Task list

Lead owns execution, test evidence, PRs and rollback. Keep this list small.
Check off only verified work and move shipped changes into the release ledger.

## Handoff

PR #11 (`56b6a05`) is recorded as manually deployed to Render on 2026-12-28.
Recheck both the branch and live SHA before the next release. Start from a clean copy of the remote
tip, not the original dirty deployment checkout. Preserve unrelated local edits.

## Alpha · now

- [x] A01 Establish the hosted baseline, ignored scratch area, agent instructions and handoff.
- [x] A02 Keep strict search and add approximate video size ranking across both providers.
- [x] A03 Cover a wrong format and count, pagination, partial coverage and expiry offline.
- [x] A03a Reproduce PR #2's stale OneDrive videos and verify the existing folder
  deletion fix with synthetic paging, moves and missing-parent regression tests.
- [x] A03b Add lazy image previews, file and video downloads, metadata-only
  Dropbox fallback, bounded result handles and synthetic regression tests.
- [ ] A03d [Preview hosts and size range](tests.md#a03d-previews-and-size-range):
  fixed offline after the owner's report on the hosted site. **Next:** release,
  then confirm OneDrive previews and a download, and read the failure reason
  in the application log if one still fails.
- [ ] A03c With owner consent, verify one expendable image and non-image per
  provider, missing previews, reconnect, download names and bytes in private.
- [x] A04 [Synthetic keyboard and browser checks](tests.md#a04-manual-paging):
  manual paging without scripts, stale tabs, late paths and partial errors.
- [ ] A05 Test the release candidate with the owner's existing grants on a private
  environment. Verify real provider payloads and consent, especially OneDrive
  Personal, Graph path reconstruction, and Dropbox list permissions. Record only
  pass/fail, timings and aggregate counts.
- [x] A06 [Offline recovery](tests.md#a06-video-search-recovery): per-drive
  cooldown, bounded retries, cancel at page boundaries, slow read/disconnect
  fencing and a reproducible 100,000-entry cap check. Live testing stays in A05.
- [x] A07a [PR check definitions, pinned versions, app logging and candidate
  smoke](tests.md#a07-candidate-checks). Local rollback source tested.
- [x] A07b [PR #11 preflight](tests.md#pr-11-preflight): verify GitHub's offline
  checks, including native SQL, and reproduce hosted smoke on the observed patch.
- [ ] A07c [Release gates](releases.md#pr-11-release-window): inspect upstream
  logging with synthetic requests only, confirm owner access and rehearse rollback
  on authorized hosting. An open or green PR does not close these checks.
- [x] A08 [Per-browser connections](tests.md#a08-per-browser-connections):
  Copilot's PR #1 finding. Tested offline; not merged or deployed.
- [x] A03e [OneDrive sign-in on Chromium](tests.md#a03e-onedrive-sign-in-on-chromium):
  live in `12598a2`; the owner connected OneDrive from Edge on Android.
- [ ] A09 Confirm auto-deploy: the next merge to `render-hosting` should start a
  Render deploy by itself. Then the owner retires the original service.
- [ ] A08b PR #12 is live (`1cd2c38`). **Next:**
  Ask the owner to connect in two browsers and confirm they are independent.
- [x] B09a [Catalog SQL pilot](../catalog/README.md): synthetic lexical retrieval,
  source scoping, rollback, stale coverage and isolated deletion on PGlite.
- [ ] B09b After the go-live gates: implement a small fixture-only
  Python importer/search with atomic checkpoint, stale revision rejection and
  measured footprint. Recheck price and privacy gates before provisioning.

## Beta · after A04–A07

- [ ] B01 Generalize video ranking to photos, documents and archives. Add date,
  folder and duration hints, explain matches and group possible multipart sets
  without hiding singletons. Show additional pages beyond the first 100 hits.
- [ ] B02 Use measured latency and memory to decide whether to index. If approved,
  implement incremental sync and deletion first, then resilience and recovery.
- [ ] B03 Validate keyboard and phone use, owner isolation, provider outages,
  accessible locations and the relevance corpus in the plan.
- [x] B04 [Private catalog and AI search](ai-search.md): S0 synthetic retrieval
  comparison, restart/replay controls and local scale smoke. See [evidence](tests.md#s0-offline-search).
- [x] B05 S1 fixture inventory: opaque checkpoints, source identity, recovery,
  moves, tombstones, search visibility, late annotations and purge. [Evidence](tests.md#s1-offline-inventory).
- [x] B06 S1 continuation, offline: compare bounded incremental changes with the
  [oracle](../benchmarks/search/INVENTORY.md) on seeded moves, rename storms,
  uncertain parents and exclusions. Measure memory, ingest and filtered search
  at 10k/100k. [Results](tests.md#b06-incremental-inventory). No hosting approval.
- [x] B07 [Fixture results and actions](tests.md#b07-offline-results): show
  coverage, location, evidence and alternative years. Check keyboard and narrow
  layouts, revalidate mock actions and reject references after purge.
- [x] B08 [Offline drive recovery](tests.md#b08-offline-recovery): independent
  pause, resume, rebuild, stale refresh and disconnect. Verify partial, empty and
  unavailable results, isolation, removal of staged and published data, and
  rejection of old forms, references and workers after reconnect. B02 stays closed.

## Production

- [ ] P01 Close all beta gates; test rollback, alerting without private paths,
  reconnect and cold starts. Obtain production approval and tag the verified SHA.
- [ ] P02 Maintain release notes, dependencies, provider compatibility and the
  regression corpus. No automatic expansion to multiple owners or write access.

Ask the owner only for required account consent, irreversible changes, spending,
new access or retention, and first production promotion. Routine branches and
test improvements do not require owner decisions.
