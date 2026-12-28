# PostgreSQL pilot: search the evidence, not the original

**Offline only.** The test harness creates an empty database, rolls back
the [first migration](migrations/001_metadata.sql), applies it again, commits
two invented drives and checks [the same SQL contract](../benchmarks/postgres/contract.sql)
on both engines. The Flask app has no database configuration. Do not run this
prototype against a service, pass credentials, or load your own listings.

- From the repository root run `bash benchmarks/postgres/check.sh` on a non-root
  machine with PostgreSQL 16+ server tools on PATH. It uses a new directory
  and private Unix socket, ignores inherited client configuration, accepts no TCP
  connections and discards the test cluster. The schema is created once per
  empty database and deliberately fails if already present.
- Without native tools: from `benchmarks/search` run
  `npm ci --ignore-scripts --no-audit --no-fund` then
  `node --test postgres.test.js` (embedded PostgreSQL). This does not certify
  native startup, Render permissions, backups or hosted performance.

## What the contract covers

A source is one Dropbox namespace or OneDrive drive for one account. A new grant
must use a fresh internal source ID. Only the single owner is in scope. Never
accept an allowlist from a browser; it comes from the server's current grants.
The fixture role owns the schema. The function is not an authorization layer.

File identity uses source plus provider ID, not the name or path. Keep a revision
for revalidation, not an actionable URL. Metadata, descriptions, tags, keywords
and a subject year feed a weighted text index and an optional exact year filter.
No extensions, provider tokens, original bytes, embeddings or model requests.
The test assigns descriptions by hand. These examples are not semantic search:

| Input | Expected behavior on generated records |
| --- | --- |
| bowl of fruit | Find the generically named image from its description. |
| flowers backyard | Match across a keyword and a description. |
| tax return + year 2023 | Reject the 2022 return even though both descriptions match. |

Unfinished or stale drives are withheld. A failed checkpoint update must undo
the page. Deleting a source must purge its item rows and leave the other drive
alone. This is logical deletion, not immediate erasure of backups. Future sync
must clear outdated annotations on revision changes and validate the source
grant before committing. This schema does not implement that worker, lease
handling, cursor protection, the provider adapters, retention or the results UI.
The existing fixture inventory and vector tests are separate experiments.

## Small Render budget, no purchase yet

The owner accepts modest database hosting costs. As of 2026-12-28, the pilot
target is **$6.30/month incremental**: $6 entry Postgres compute (256 MB) plus
1 GB at $0.30. Keep the existing free Flask tier; no paid worker, cron, replicas,
storage autoscaling, AI or web upgrade. Check the actual checkout quote before
creating anything. This is an estimate, not a billing cap or capacity guarantee.
Do not automatically upgrade if the fit is poor. See [compute](https://render.com/docs/compute-plans),
[pricing](https://render.com/hosting/postgresql) and [storage](https://render.com/docs/postgresql-creating-connecting).

First require native CI, a sample-only reader/writer and size measurements
including indexes and updates. If the instance is justified, use the same Render
workspace and Ohio region as Flask, disable external access and use the internal
URL in a secret setting only. Never put a URL in a PR, log, test, preview,
shell history or build argument. No credentials for PRs. Keep DDL privileges
separate from the web reader. Verify backups, purge and a non-destructive rollback
with synthetic records before approving any real roots, scopes or retention.
No content analysis without a separate decision.
