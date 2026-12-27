# Personal File Finder — working agreement

Before starting any task, the lead and every subagent must read knowledge/README.md
and the five documents it links. Check git status and the actual deployment base
before editing; never discard unrelated changes or assume the default branch is live.

* Run `mkdir -p scratch` on a fresh checkout. Use `scratch/<task>/` for disposable
  work; Git ignores the entire directory. Use synthetic data only. Never save
  credentials, personal listings, callback URLs with codes, or raw cloud responses.
* Keep the finder single-owner and read-only. No content downloads, cloud writes,
  new scopes, persistent private data or paid resources without owner approval.
* Drive routine design, tests, branches, PRs and documentation independently.
  Ask only for consequential approvals, consent, or missing access. Treat a push
  to the live branch as a deployment. Do not publish private data in this public repo.
* Run `.venv/bin/python -m unittest -v` and `git diff --check`. Record changed
  behavior, tests, known gaps and the next action in knowledge/ before handoff.
  Distinguish mock results, live checks and releases. Never mark unrun work done.
