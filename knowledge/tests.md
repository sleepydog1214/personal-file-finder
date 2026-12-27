# Test list and acceptance evidence

From repository root after README setup:

```sh
.venv/bin/python -m unittest -v
node --check static/videos.js
node test_videos.js
git check-ignore -v scratch/example.tmp
git diff --check
```

## Automated (synthetic; no provider login)

| Suite | What it protects |
| --- | --- |
| test_app.py | Local guards, OAuth state/exchange, provider pagination, strict extension filtering, escaping, failures. |
| test_hosted.py | Hosted credential and host checks, configuration fails closed, CSRF and response controls. |
| test_discovery.py | Approximate video ranking; provider selection and pagination; ID/path updates and deletion; partial errors; expired tokens, idle state and cross-browser continuation; entry and display caps; cursor validation, redirect policy and escaping. |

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
- [ ] Advance manually without JavaScript. Test stale tabs, late folder paths,
  partial failures on mobile and full keyboard navigation.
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
