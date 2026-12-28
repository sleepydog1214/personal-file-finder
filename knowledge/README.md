# Personal File Finder | Start here

**Stage:** private, single-owner alpha. **First outcome:** find unusually large
videos across personal Dropbox and OneDrive even with a wrong format and file
count. Show why a file came up and where to find it. Do not guess its contents.

Read these in order before each task:

1. [Architecture](architecture.md) — running components, data boundaries and decisions.
2. [Implementation plan](implementation-plan.md) — sequence and exit criteria.
3. [Tasks](tasks.md) — current priorities, dependencies and next action.
4. [Tests](tests.md) — reproduction, coverage and live checks.
5. [Releases](releases.md) — what is actually running and how to roll back.

**Hosting:** PR #11 (`56b6a05`) is recorded as live since 2026-12-28. Real
provider behavior still needs owner consent. [Per-browser
connections](tests.md#a08-per-browser-connections) are a candidate, not released.

**Search track:** [S0 retrieval and S1 inventory evidence](tests.md#s1-offline-inventory)
and the [offline runner](../benchmarks/search/INVENTORY.md). [B07 local search preview](../benchmarks/search/README.md#b07-local-preview)
and [independent drive recovery](tests.md#b08-offline-recovery) use sample data only.
[A06 video recovery](tests.md#a06-video-search-recovery) was tested on fixtures.
[A07](tests.md#pr-11-preflight) passed native PostgreSQL CI on the original PR #11
head. Use the [release checklist](releases.md#pr-11-release-window) before merging.
Next: release A08, then the owner checks A03c, A05 and A07c. The synthetic catalog
importer (B09b) follows. Small database spend is acceptable when needed. No paid
resource, retained personal data or new access was enabled.
See the release ledger before any deployment.

Use the repository as the source of truth. Check the working tree, GitHub base,
and Render commit separately. See [setup](../README.md) and [agent rules](../AGENTS.md).
Do not paste provider metadata into issues, docs or screenshots.

Design for review: [Private catalog, visual and document search, and ChatGPT handoff](ai-search.md).
This proposal does not enable content access, retention or paid services.
