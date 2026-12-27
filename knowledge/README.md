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

**Hosting:** PR #3 (previews and downloads) was live at the last Render
check. PR #4 is a design only. Real provider behavior still needs owner consent.

**Search track:** [S0 results](tests.md#s0-offline-search) and
[offline reproduction](../benchmarks/search/README.md). Next: S1 on synthetic
change pages, not a hosted import. The alpha browser checks remain open.
See the release ledger before any deployment.

Use the repository as the source of truth. Check the working tree, GitHub base,
and Render commit separately. See [setup](../README.md) and [agent rules](../AGENTS.md).
Do not paste provider metadata into issues, docs or screenshots.

Design for review: [Private catalog, visual and document search, and ChatGPT handoff](ai-search.md).
This proposal does not enable content access, retention or paid services.
