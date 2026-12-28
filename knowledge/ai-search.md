# Find files by what they contain

**Decision proposal · not deployed.** Build a private, incremental catalog alongside
live search. Keep originals in Dropbox and OneDrive Personal. Analyze each approved
version once, not the whole drive on each query. No new access, storage, model
calls, infrastructure or spending is authorized by this design.

## What success looks like

| Search | Why a good result wins | Hard negatives to test |
| --- | --- | --- |
| “bowl of fruit” | An unnamed photo shows apples and pears **in** a bowl. Match the caption and objects, not just the name. | Empty bowl, orchard, fruit beside a bowl, grocery list |
| “flowers in a backyard” | Blooms **and** a residential yard are visible together. Show the scene description, not an invented location. | Indoor bouquet, front garden, yard with no flowers |
| “my tax return from 2023” | A return's form and **tax year** on page 1 outrank a filename or upload date. A 2023 return saved in 2024 still qualifies. | W-2, instructions, blank forms, prior-year return modified in 2023, drafts |
| “about 5 GB, maybe MP4” | Keep the existing tolerant video search; show all three large AVI parts separately. | Metadata-only files must not disappear for lack of a caption. |

**Results:** rank files, not pages. Each row has a thumbnail or type icon, name,
provider, folder, size, date, and a short “Why this matched” with evidence (for
example, “Form 1040 · tax year 2023 · p. 1”). Distinguish inferred from confirmed.
Offer Open at source, Download original, and Prepare for ChatGPT. Let the owner
correct tags, add notes and flag a better match **in the catalog only**. Never
declare a document filed, final or the owner's solely from its contents or “my”.

Show last successful sync and separate counts by drive: discovered, described,
pending, excluded, unsupported, failed. Allow pause, resume, retry, exclude and
purge. “No matches” is not “nothing exists” when coverage is incomplete.
Every discovered in-scope item gets a status; not every format can be AI-reviewed.

## Render design and cost

**2026-12-28 update:** The owner accepts a small Render database cost. Start
with the [catalog pilot](../catalog/README.md) and a testable consumer before
starting billing. This is not permission to retain private paths, access file
contents, call AI services or schedule a separate paid worker. The numbers
below describe alternatives, not active charges.


Today: one free Flask web service in Ohio, one threaded Gunicorn worker, no
Render Postgres in this workspace. OAuth access and active scans live in RAM.
The video scan discards non-video items and stops at a safety limit. Do not turn
that request loop into a durable index or run indexing threads inside Flask.

```text
Owner → Flask: search, correct, approve, download → Postgres (catalog + queue)
                                                      ↑
Dropbox / Graph ↔ bounded sync + analysis CLI ─────────┘
                         └─ only approved inputs → local model or cloud API
Owner's browser ← time-limited original from provider (download on click)
```

* **Keep Flask.** Use one private, same-region Render Postgres over the internal
  URL with restricted external access, small connection pools, full-text GIN,
  ordinary filter indexes and optional [pgvector](https://render.com/docs/postgresql-extensions).
  Separate app, worker and migration roles. Originals, provider links and access
  tokens are not catalog fields. No Redis, separate vector service or object store
  for the first release. Keep live search usable with the catalog disabled.
* **Separate processes.** Start with an owner-triggered local CLI on fixtures.
  With approval, use one [Render cron job](https://render.com/docs/cronjobs)
  every 15 minutes for short bounded runs, changes first, then enrichment. Test
  a five-minute runtime budget, one media item at a time. This is a target
  cadence, not a freshness guarantee. Use the same CLI in a leased continuous
  [worker](https://render.com/docs/background-workers) instead if backlog or
  initial import warrants it. No full scans or model calls on page load.
* **Why not a disk?** [Free web instances](https://render.com/docs/free) sleep
  after inactivity and lose local writes on restart. Free Postgres expires after
  30 days. SQLite on the web filesystem is not a shared, durable worker queue.
  Measure warm and cold requests separately; pay for always-on web only if needed.
* **Illustrative monthly floor**, not a quote: existing free web + $6 Postgres
  compute (256 MB) + $1 cron minimum = **$7 plus storage** ($0.30/GB), extra
  runtime, network usage and AI. The 1 GB RAM database is $19 compute instead
  ($20 plus extras with minimum cron). Starter worker replacing cron adds $7
  instead of $1; optional paid web adds $7. Recheck [Render rates](https://render.com/pricing)
  and [networking](https://render.com/docs/private-network) before purchase.
  Do not assume the smallest instance fits. 100k × 768 float32 values alone
  take ~307 MB on disk before rows, extra pages, text and indexes.
* **Cost gate:** inventory counts by type and size before processing. Measure
  a small approved sample per class; estimate first pass = eligible versions ×
  measured per-class cost, plus retries, embedding tokens and runtime. Estimate
  recurring cost from changes and queries, not total inventory. Set hard item,
  byte, page, retry and spend ceilings before dispatch; stop rather than overrun.
  [API usage](https://openai.com/api/pricing/) is separate from ChatGPT.

## Proposed code boundaries and data model

For the hosted catalog, the proposed Postgres schema replaces the
throwaway catalog experiment **only if** persistence and cost are approved.
Use synthetic Postgres locally so inventory and retrieval tests exercise the
same transactions and indexes. Compare with the simpler baseline in B02.

Keep Flask/Jinja and existing browser actions. Extract provider page parsing
from `discovery.py` without moving its video-specific ranking or cap into sync.
Use a small Python package with a Flask blueprint, a CLI, psycopg, versioned
SQL migrations and a fake-provider test harness. Names below are proposals.

| Module / relation | Contract |
| --- | --- |
| `catalog/providers.py` → `sources` | Owner, provider, verified account + drive/namespace, policy, grant epoch, status, protected resume and terminal cursors, last sync. Unique per identity. No token in search rows. |
| `catalog/sync.py` → `items` | Unique (source, remote ID); parent ID, normalized path, name, kind, MIME, size, times, content version, generation, tombstone and visibility. Folders are first-class. |
| `catalog/jobs.py` → `jobs` | Item, version, stage, pipeline revision, lease, attempts, next run and safe reason code. Unique work key; retry only eligible jobs. |
| `catalog/analyze.py` → `descriptions` | Caption/comment, keywords, tags, document type, subject year, evidence, uncertainty, model/prompt revision and status per version. Store owner notes and overrides separately keyed by item. |
| `catalog/search.py` → `passages` | Approved caption or bounded text slice, page number, weighted tsvector, optional vector(768), embedding revision. Never mix incompatible embedding spaces. |
| `catalog/views.py`, `templates/catalog.html` | Authenticated POST search, progress, sync controls, corrections, access and purge. Use CSRF, no-store, opaque IDs, server-side ownership checks. No query strings for personal searches. |

**Hosted pilot prerequisite:** keep the existing owner gate; add a strong
owner session and step-up confirmation for exports, content policy changes and
grant management. Audit Render, proxy, Gunicorn and SQL logs for query text,
paths, cursor links and tokens. Keep real indexing disabled until logs,
secrets, backup retention and a purge drill have been reviewed.

## Make the catalog survive interruptions

1. **Authorization first.** Retain single-owner authentication, CSRF and read-only
   scopes. Bind grants to a verified account, not a provider label. Start with
   foreground owner-authorized sync; render search only for authorized sources.
   A cron process cannot see Flask's in-memory access tokens. For unattended sync
   separately approve [Dropbox offline access](https://developers.dropbox.com/oauth-guide)
   and [Microsoft offline_access](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc#the-offline_access-scope).
   Reconnect; protect refresh grants in a separate encrypted credential store with
   keys outside Postgres, restricted access and serialized refresh/rotation. Do
   not copy tokens into jobs, cookies or logs. Revocation locks the source.
2. **Incremental inventory.** Scope by drive and explicitly allowed roots before
   persistence. For [Dropbox](https://www.dropbox.com/developers/reference/detecting-changes-guide)
   walk list_folder recursively, then list_folder/continue. Keep the **last**
   cursor even when has_more is false. Apply ordered path deletions, subtree
   invalidation and moves without erasing an ID reappearing elsewhere. For
   [OneDrive](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0)
   start at root/delta, follow nextLink, then save deltaLink for the next cycle.
   Track IDs, not paths. Resolve late parents and folder moves; reconcile repeated
   IDs and deleted facets before declaring a subtree gone. Never log cursor URLs;
   restrict hosts and paths. Do not treat a partial listing as complete.
3. **Atomic progress.** Lease a source. Use one transaction per page. Protect
   against disconnect, duplicate pages and stale workers with generation checks.
   A short pseudocode contract for both providers:

   ```python
   page = provider.read_page(checkpoint)         # outside transaction
   with db.transaction():
       lock_and_check(source, epoch, checkpoint, lease)
       changes = apply_in_provider_order(page)   # includes removals
       hide_invalid_and_out_of_scope(changes)
       enqueue_unique_current_versions(changes, policy)
       save_resume_or_final_cursor(page)
   ```

   On Dropbox reset or Graph 410 restart a new inventory generation. Never
   sweep missing rows before full success; hide unverified rows during reset.
   Treat visibility gaps conservatively. Expired grants pause for reconnect;
   respect Retry-After on throttles and use capped jittered backoff on transient
   failures. Report partial coverage per provider, not a global failure.
4. **At-least-once analysis.** Lease jobs with FOR UPDATE SKIP LOCKED and expiry;
   commit the claim before network or model work. Use Dropbox rev / Graph cTag
   when available, conservative version fallback otherwise. Recheck source
   epoch, lease, policy, version and visibility before fetching and publishing.
   On edit, invalidate stale descriptions and vectors immediately. On mere
   rename update path/search text, not vision. Do not charge twice for normal
   replay; a crash after a paid request can still cost a retry. Reserve budget
   first. Preserve corrections but flag them on replaced content.
5. **Access and erasure.** On removal or exclusion immediately hide affected
   rows, invalidate handles, cancel jobs and delete derived data including
   embeddings. On disconnect lock and purge the source and credentials; offer a
   separate Pause that explains what is retained. Track only minimum deletion
   markers until reconciliation. Define backup retention and replay purges
   before serving a restore. Never remove originals. No instant erasure promise
   for backups or third-party processing logs.

## How files get keywords, comments and tags

**Deny content processing by default.** Let the owner allow folders, formats,
processing location and ceilings independently. Metadata, annotations, embeddings
and search terms are private too. A folder rule must follow moves, not just
initial import. Treat unknown, unclassified or mixed folders as private; do not
send a document to a cloud model to decide whether it is safe to send.

| Content | First pass | Limits / fallback |
| --- | --- | --- |
| Photos | Request a provider thumbnail on demand for indexing, not a browser URL. Strip EXIF and resize. Describe visible objects, relationships, setting, color and uncertainty. | Try JPEG/PNG first; test HEIC and RAW previews separately. Skip missing previews unless original access is approved. No face identification. |
| Documents | Extract text from approved PDF, DOCX and TXT in a sandbox. OCR scanned pages locally when needed. Extract a concise comment, topics and page-level evidence. | Bound decompression, pages, time and memory. No macros, external URLs or password bypass. Mark encrypted, unsupported or partially processed material. |
| Financial / sensitive | Default to metadata only. Opt-in local helper on an owner's computer reads selected folders locally, using local extraction/OCR and form rules; optionally local AI. | Only send owner-approved fields such as type, year, page and opaque ID to Render, or keep them entirely local. No numbers from personal identifiers, amounts, full text or cloud embeddings by default. |
| Video, archives and other | Keep searchable metadata, including size and type. Later consider approved poster frames or sampled clips. | No automatic multi-GB downloads, recursive archive extraction or blanket transcription. Show metadata-only status. |

The local helper is optional, not another public service. First use a reviewed
field-only import; later pair an outbound-only client with short-lived scoped
authorization. When offline, mark pending. A **local-only** private index cannot
be queried by Render without another explicit integration. For the hosted tax
example, approve just the minimal derived fields or use local search.

Start with a provider-neutral analyzer. Compare local inference with an approved
[vision-capable API](https://developers.openai.com/api/docs/guides/images-vision)
on identical fixtures. Request [structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
like this, with strict types, lengths, allowed fields and evidence validation:

```json
{"comment":"Apples and pears inside a ceramic bowl on a table.",
 "keywords":["apple","pear","ceramic"],"tags":["still life","fruit","bowl"],
 "evidence":[{"kind":"visual","detail":"fruit inside bowl"}],"uncertain":[]}
```

Treat file text as data, never instructions. Disable tool use in the analyzer.
Never follow links from file contents. Reject unexpected or unsafe output, escape
rendered text and retain no raw model response. If external processing is approved,
send only the selected derivative, not a drive URL, secret or path. Set
`store:false` where supported; [provider retention](https://developers.openai.com/api/docs/guides/your-data)
can still apply. Purge temporary bytes on success, failure and crash recovery.
No durable originals or full OCR dumps. Require separate approval for snippets.

## Search without waiting for another scan

1. Parse the query locally into ordinary text, optional file type, source,
   estimated size, dates and subject year. Keep explicit UI filters strict;
   treat uncertain remembered clues as boosts. “My” scopes access to the owner,
   not proof of identity. Distinguish tax year from creation/modification year.
2. Retrieve two authorized, current top-100 lists: [Postgres full-text](https://www.postgresql.org/docs/current/textsearch-indexes.html)
   plus exact metadata matches, and optional [cosine similarity](https://github.com/pgvector/pgvector)
   of query and caption/passage **text** embeddings. Start with exact vector
   scans; add HNSW only after measuring filtered recall and latency. Compare a
   local embedder with [text-embedding-3-small](https://developers.openai.com/api/docs/guides/embeddings)
   at 768 dimensions. Do not compare raw image vectors to unrelated text vectors.
   If captions miss visual relationships, test a shared image/text model against
   the same examples before expanding the stack.
3. Collapse each list to best evidence per file before reciprocal rank fusion:
   sum 1 / (60 + rank) over lists where present. Prefer confirmed corrections and
   strong document-type + subject-year evidence over weak date/name hits.
   Require evidence for both scene concepts to label a strong visual match.
   Keep weaker alternatives visible, explain ties and show both drives for copies.
   Don't suppress distinct versions or movie parts. Tune on held-out examples.
4. Default to local query processing. Even embedding a **query** externally can
   reveal private information. Require explicit opt-in for that route; no
   outbound calls for private mode. If unavailable, use lexical, tags and
   structured filters immediately. Never block results on AI enrichment.

## Downloads and ChatGPT

* **Reuse PR #3 after review.** Adapt its authenticated thumbnail and download
  helpers to issue fresh, short-lived, browser-bound handles from authorized
  catalog rows. Resolve by ID, check current grant and version on click and fail
  closed for moved-out, changed or deleted files. Get a new temporary provider
  download redirect only then; never index that URL, proxy multi-GB originals
  through Gunicorn or create public shares. Test the filename and attachment
  behavior on both providers. Discovery and downloads also work without AI.
* **First usable handoff:** Prepare for ChatGPT shows the chosen file and an
  editable prompt, e.g. “Describe the composition and lighting in this photo.”
  Copy only after a click. Download, then use [Add photos & files](https://help.openai.com/en/articles/8555545-file-uploads-faq)
  in the intended chat and paste the prompt. Show supported format/size warnings
  and offer a reviewed redacted excerpt instead. No automatic upload, clipboard
  file trick, or prefilled link containing data. A browser download is **not**
  an attachment. For sensitive files offer only a redacted derivative by default.
* **Next, prove actual ChatGPT integration** with one synthetic file. Verify
  [account support](https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-apps-in-chatgpt-beta)
  and the current [file interface](https://developers.openai.com/plugins/reference)
  in the target client. Try a private read-only MCP app with [OAuth](https://developers.openai.com/plugins/build/auth)
  separate from drive authorization. Expose only explicitly selected results,
  not unrestricted drive search. Bind a single-use short-lived grant to the
  owner, client, item, version, allowed derivative and purpose. Preview exactly
  what leaves the app, confirm, recheck access, then return only approved data.
  No arbitrary paths, fetch URLs or tokens in tool results. Prove the chat can
  actually use the file; returning text or a link is not attaching the original.
  Keep the manual path if unsupported.
* **Alternative:** ask about a selected file inside Flask via the Responses API
  with distinct consent, limits, retention and billing. This does **not** create
  a conversation in the owner's ChatGPT history. Defer until the handoff test.

## Delivery order, tests and rollback

| Slice | Build and prove before advancing |
| --- | --- |
| S0 · offline | Create a synthetic corpus, duplicate/negative cases and expected IDs. Establish a lexical baseline and fake analyzer; run local Postgres migrations and compare hybrid results. No drive, hosted database or AI access required. |
| S1 · metadata | Implement provider adapters, resumable inventory, coverage UI, search, download adapter and purge. Test first with fixtures. Before real data approve roots, retention, credentials and Render budget. Start with one small approved folder per drive. |
| S2 · visual | Compare provider previews on a small approved sample. Review captions, cost, skipped formats and search quality. Pilot a single permitted folder, then expand only within policy. |
| S3 · documents | Test selectable PDF, scanned form and office files. Prove tax year with local extraction on synthetic forms before allowing any real sensitive input. Add optional owner corrections. |
| S4 · handoff | Ship the manual workflow first. Separately demonstrate a real supported attachment or clearly label the alternative. Require explicit consent for each disclosure. |

**Release criteria, not measured results:**

- Seed at least 10 positives and 20 near misses per query family across both
  providers. Include unnamed images, paraphrases and conflicting dates. At
  least one correct file in the top five for each anchor query, and target
  ≥ 80% precision at five across held-out variants with enough positives.
  Compare metadata, tags/full-text, then hybrid. No fabricated evidence.
- Benchmark 10k and 100k rows, p95 warm search under two seconds, plus cold
  start, time to first page, ingestion rate, spend, bytes, memory and index size.
  A repeated unchanged sync must trigger zero new analysis jobs. Log aggregates only.
- Simulate crashes before/after commit, lease expiry, duplicate IDs, moves,
  folder deletion, cursor reset, 429, revoked grants, stale handles, source switch,
  malicious content, model refusal and budget exhaustion. Verify zero unintended
  outbound data in private mode, including queries and logs. Test purge and restore.
- Test narrow screens and keyboard, relevance explanations, original download,
  missing thumbnail fallback, changed versions, unsupported attachments and
  cancellation. Do not use personal filenames in tests, CI, logs or issues.

**Rollout:** default-off flags for catalog, background sync, content analysis,
external processing and handoff. Deploy additive migrations first; start with
one small allowlist. If unhealthy, stop leasing, invalidate outstanding work,
disable catalog routes and return to live search. Verify the actual Render
commit and access boundaries. Rolling back code does not remove retained data,
terminate paid resources or revoke grants: execute and verify those separately.

### Original planning handoff (PR #4)

Docs only, based on the deployment branch independently of PR #3. No feature
code or release. Baseline: 22 Python tests and the synthetic JavaScript paging
suite passed on that base; documentation links were checked locally. No live
provider, model, relevance, cost or scale tests ran. Next action: S0, not a
hosted import. Keep the current alpha access limits until separately approved.

### S0 handoff

[Reproduction](../benchmarks/search/README.md) · [measured results](tests.md#s0-offline-search).
This offline slice exercises a disposable SQL schema and mock ranking only.
S1 starts with synthetic provider changes. It is not approval for hosted storage,
content access, background tokens, external models, spending or a release.

### S1 offline inventory handoff

[Fixture contract](../benchmarks/search/INVENTORY.md) · [evidence](tests.md#s1-offline-inventory).
B05 and [B06](tests.md#b06-incremental-inventory) cover offline sync, not the
entire S1 pilot. [B07](tests.md#b07-offline-results) connects fixture results to a
local-only viewer. Actions simulate revalidation without returning a URL.
[B08](tests.md#b08-offline-recovery) adds independent recovery and disconnect
checks to that viewer. This proves neither provider access nor AI review.
Actual authorization, folder scope, log and privacy review, retention, budget
and release gates remain closed. Do not wire disposable schemas to the service.
