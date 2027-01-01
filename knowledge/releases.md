# Release list and operator checklist

| Version | Status | Evidence |
| --- | --- | --- |
| 0.1.0-alpha (baseline label, not a Git tag) | Live at takeover | Render reported the `02907a9` (personal OneDrive endpoint fix) live on render-hosting. Existing eight offline tests passed. Cloud login and file coverage not independently verified. |
| 0.2.0-alpha | Previous Render build (e682784) | Agent handoff, video size discovery, progress, format preference, OneDrive subtree cleanup, 22 passing offline Python tests and synthetic JS checks. No migration, additional scopes or new services. |
| 0.2.1-alpha | Previous Render build (PR #3) | Image thumbnails and direct downloads on both result lists. Optional read-only Dropbox file permission; no OneDrive scope change. Live provider verification pending. |
| 0.2.2-alpha | Previous Render build (`56b6a05`, PR #11) | POST keyword search, video recovery, pinned Gunicorn. Owner login, provider checks and rollback unverified. |
| 0.2.3-alpha | Previous Render build (`1cd2c38`, PRs #12 and #13) | Per-browser drive connections (A08), OneDrive preview hosts and nearby size range (A03d). The deploy was started separately about 15 minutes after the merges; no automatic deploy was seen. |
| 0.2.4-alpha | Live (`12598a2`, PR #14), deployed by hand 2026-12-30 16:38 UTC | OneDrive sign-in from Chromium browsers (A03e): `form-action` allows `login.live.com`. Owner connected OneDrive from Edge on Android. No new scope, setting or migration. Roll back to `1cd2c38`. |

**Auto-deploy, 2026-12-30:** merges of PRs #12, #13 and #14 started no deploy. Render's docs say
auto-deploys need a connected Git provider. The owner linked GitHub in Render the same day.
This notes-only change is the first merge after that; record whether it deployed by itself.
| 0.3.0-beta | Planned | Both providers verified, larger drives measured, failure recovery and more metadata clues. |
| 1.0.0 | Planned | Production checks, owner sign-off and tested rollback. |

## A08 release note

After deployment every browser must connect its own drives. A connection made on
a laptop no longer appears on a phone. Restarting drops existing connections.
Merging to `render-hosting` may deploy; use the promotion, verification and
rollback steps below. Roll back to `56b6a05`, which shares connections again.

**Status check, 2026-12-28 Central:** the [PR #11 release
comment](https://github.com/sleepydog1214/personal-file-finder/pull/11#issuecomment-8163206081)
records `56b6a05` live after a manual deploy. An anonymous GET / on the public
service returned 401, a Basic challenge and no-store. The live SHA was not
rechecked: the available Render login cannot see this service.

**Failed deploy email, 2026-12-26 20:22 Central:** it was for `55b1ef1`, the first
hosted commit, not current code. `02907a9` was live afterwards. Cause unconfirmed,
because the build log was not accessible.

## PR 11 release window

**Candidate only, 2026-12-28 Central.** The clean review used PR #11 against
`render-hosting`, **not** the default `master`. [Offline evidence](tests.md#pr-11-preflight)
does not authorize a release. No deployment, environment edit, SQL, credentials,
provider requests, paid service or scope change is needed for this review.

**Release note:** Old keyword bookmarks open a blank form. Re-enter the terms;
the app does not forward the bookmarked query. New searches POST to /search.
Existing URLs can still be present in history or proxy logs. Video search also
gains PR #10's independent drive retry and cancellation. Restarting drops
in-memory connections, sessions and scans. Reconnect when prompted.

1. **Before merging:** compare GitHub base, reviewed head and Render live SHA
   again. The last observed successful build was PR #3 (manual); GitHub had
   already merged #10. Treat #4–#11 as the release range, not just the PR diff.
   We found no subsequent build, deploy or skipped-commit event explaining the
   gap. Verify the repository integration and branch in Render; do not assume
   that automatic deploys either work or are safe to ignore. Obtain a monitored
   window. Identify the last healthy deploy in the dashboard and confirm it
   can be restored. Do not proceed without a recovery option.
2. **Preflight:** require checks on the current head. Review the cumulative
   diff. Confirm hosted origin, owner guard, existing callback registrations,
   one worker, four threads, app root, requirements build and Gunicorn config.
   Last build used the Render default Python 3.14.10 and Gunicorn 23; candidate
   pins Gunicorn 27. Check the actual build output. Do not enable verbose access
   logging. No database connection, catalog migration, Node service or new scope.
3. **Promote once:** merge only during the approved window. Record the resulting
   merge SHA, not the PR head. If Render starts a build, monitor it; do not send
   a second trigger. If no matching deployment appears, compare the event feed,
   repo authorization and branch tip. Only when explicitly cleared for manual
   promotion, deploy the verified SHA, not a newer unreviewed tip. Stop on drift.
4. **Verify:** require that exact commit live. An anonymous GET / must yield 401,
   Basic challenge and no-store, not a public page. Check an owner login, the
   clean form, old URL redirect and both searches with synthetic terms. Check
   paging, pause/resume, cancel and disconnect. Verify provider results only
   with owner consent and authorized fixtures. Check only synthetic markers in
   application and upstream logs; never use personal query text or callback
   codes. If request logs are unavailable, record the gap, not a privacy pass.
5. **Abort/rollback:** stop on exposed access, broken authentication, startup
   loops, sensitive logs or broken results. Do not submit actual queries.
   Restore the prior known-good artifact using Render's Deploys page, check the
   restored revision, owner gate and no-store again. Dashboard rollback disables
   auto-deployment; leave it paused pending diagnosis. No database rollback.
   Reverting #11 alone would retain #10 and would not restore #3. Correct the
   tracked branch deliberately before resuming automated releases. Older builds
   may send keyword searches by GET, so avoid private terms after rollback.

[Render deploys](https://render.com/docs/deploys) · [Rollback](https://render.com/docs/rollbacks)
· [Python version](https://render.com/docs/python-version) · [Logging](https://render.com/docs/logging)

## A03d candidate and second service

2026-12-28 Central, read-only Render check: `personal-file-finder-pgw1` was
created in the owner's workspace and `56b6a05` is live there from render-hosting,
with deploy on commit enabled. Its first deploy failed because HOSTED_BASE_URL was
not an HTTPS origin; the next succeeded. Merging may now release to this service
as well as the original one. The workspace has no Postgres instance.

A03d adds two OneDrive content hosts, failure reasons in logs and a 25% size
range. No new scope, setting, dependency or migration. Roll back to `56b6a05`.

## Prior checks

**2026-12-28 (Central), A07 / B09a candidate:** PR #10 verified merged into the
tracked branch. Render reported PR #3 live at the read-only check. Auto deploy
on commit was enabled despite this gap; treat merging as a potential production
release. No Render change, migration, provider connection, AI call or purchase.
[Local candidate checks](tests.md#a07-candidate-checks) include hosted-mode smoke.
The web build moves from Gunicorn 23.x to a pinned 27.x with access logs off.
Check the supported Python runtime and app-root config before any promotion.

Rollback rehearsal: extracted the actual live PR #3 source into ignored scratch,
installed its original requirements separately, passed 34 tests and Gunicorn's
config check. Flask's hosted fixture returned 401 without login and 200/no-store
with synthetic owner credentials. This proves source startup only, not recovery
on Render. Keep the last known-good deploy until hosted checks pass. Reverting
this PR restores keyword GET URLs. No live schema exists to undo.

**2026-12-27 (Central), A06 candidate:** PR #9 verified merged on the tracked
branch. Render still reported PR #3 live (read-only). The [video recovery
changes](tests.md#a06-video-search-recovery) affect Flask and browser code,
unlike the standalone preview. Not deployed. No additional scope, migration,
service or spend. For a future rollback, redeploy the recorded prior known-good
build; in-memory searches and grants are lost on restart. Rollback not rehearsed.

**2026-12-27 (Central), B08:** Verified PR #8 merged on the tracked branch.
Render still reported PR #3 live (read-only check). [Recovery controls](tests.md#b08-offline-recovery)
are local only; [A04](tests.md#a04-manual-paging) used mock providers. No Flask,
permissions, database service or deployment change. Stop the preview to discard
the sample catalog. Revert the preview changes to return to the previous viewer.

**2026-12-27 (Central), B07:** GitHub confirmed PR #7 merged on the tracked
branch. Render still reported PR #3 live at this read-only check. The new
preview runs separately on loopback and is not a web release. No paid resource,
service change, deployment, provider access or new permission. Stop the preview
to discard the catalog; revert the offline changes to remove the tool.

**2026-12-27 (Central), B06:** Verified PR #6 merged on the tracked branch;
Render still reported PR #3 live. The bounded runner, measurements and handoff
are offline only. No service settings, provider permissions, migration, hosted
database, deployment or release. Revert the benchmark changes to undo; use a
new disposable catalog, never a service database.

**2026-12-27 (Central), S1 recheck:** GitHub confirmed PR #5 merged into the
tracked branch. Render still reported PR #3 live at inspection. S0 and S1 are
offline experiments, not new web releases. No service configuration change,
manual deployment, paid resource or live drive validation for this slice.

**2026-12-27 (Central):** Render reported the manual deployment of PR #3
as live. PR #4 merged into the hosted branch as documentation only.
S0 is offline tooling, not a new web release. No deployment or configuration
changes during S0. Check the live revision before future changes.

**2026-12-26 (Central):** PR #2 merged to `render-hosting` at `e68278428f320731bf28bf37e9e8f8c2ba603696`.
No automatic build was visible at the first check. With owner approval, a
manual deployment of the branch tip went live at 22:26 Central. Render confirmed
the merge SHA, one worker and automatic deployment still enabled. Anonymous
checks passed (see tests.md); hosted provider searches remain unverified.
Recheck the deploy history on the next merge. Reconnect drives after restart.

Last verified Render baseline: [personal account endpoint fix](https://github.com/sleepydog1214/personal-file-finder/commit/02907a900067679095e0b89df33f412fcfd850e5).
Before relying on it, resolve the SHA from GitHub and Render again.

**Deployment trap:** GitHub defaults to master, but Render tracks render-hosting
with automatic deployment enabled at takeover. Always recheck the branch, build,
worker count and live commit before merging. Do not change the default branch or
merge the default branch over hosted safeguards. Use a separate branch and
target render-hosting in the PR. Local Git history may lag GitHub; fetch and
compare before working. Never push the checkout blindly.

1. Test the exact candidate, review the full PR diff for secrets, private paths,
   scope changes and unintended files. Record the current live commit for rollback.
2. Ensure the hosted origin, single worker, authentication, callback registrations
   and no-store controls still hold. Follow the gates in tests.md. Do not use
   production as an unattended test fixture.
3. Merge only when ready for an automatic release. Verify Render reports the
   intended SHA live. Confirm an unauthenticated request receives 401; verify
   both searches, progress and disconnect with the owner. Expect reauthorization
   after process replacement. Record date, SHA, smoke results and limitations.
4. For a regression, pause promotion, restore the last known-good Render deploy,
   and revert the offending commit in GitHub to prevent redeployment. Verify
   authentication and search again. Never roll back to an unguarded public build.
   No schema rollback is required for this alpha.
