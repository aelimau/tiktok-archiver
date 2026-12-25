# Architecture

## Design Vocabulary

This repository uses the following terms consistently:

- **module**: implementation hidden behind an interface.
- **interface**: the behavior callers depend on and tests exercise.
- **depth**: the amount of implementation hidden by an interface.
- **seam**: a place where one implementation can be replaced.
- **adapter**: an implementation connected at a seam.
- **locality**: related decisions and invariants live together.
- **leverage**: one interface supports many callers.

Deep modules are preferred. A new seam requires two real adapters or a clear
operational reason; test-only indirection is not sufficient.

## Runtime Shape

```text
React presentation
        |
   Express routes
        |
  +-----+----------------------+--------------------+
  |                            |                    |
Download Queue         Monitored Profiles     Archive Catalog
  |                            |                    |
Acquisition            file + SQLite       SQLite + filesystem
  |
Provider registry: yt-dlp / musicaldown / gallery-dl
  |
ffmpeg (thumbnails)
```

`backend/index.js` is the composition root. It creates concrete modules and
connects route adapters. It must not contain domain persistence or process
lifecycle logic.

## Deep Backend Modules

### Download Queue

Files:

- `backend/download-queue.js`
- `backend/repositories/job-repository.js`

The Download Queue owns:

- durable enqueue/requeue behavior;
- single-worker state;
- retry classification and delayed wake-up;
- progress and log persistence;
- cancellation of active child processes;
- conversion of profile scans into post jobs, copying the profile's Download Policy onto each new post job;
- dispatch to Acquisition, with each post job's Download Policy.

Routes, status checks, and the profile monitor use the queue interface. They do
not receive database helper functions.

The job repository is internal persistence implementation. Repository tests
protect SQL details; `download-queue.test.js` protects lifecycle behavior
through the real queue interface.

### Acquisition

Files:

- `backend/acquisition.js`: orchestration and the Fallback chain
- `backend/commit-download.js`: the shared commit step and archive layout
- `backend/providers/index.js`: the Provider registry
- `backend/providers/{ytdlp,musicaldown,gallery-dl}.js`: Provider adapters
- `backend/providers/shared.js`, `backend/providers/vsco.js`: process and VSCO helpers used by adapters
- `backend/download-policy.js`: the per-kind policy shape and its defaults
- `backend/media-kind.js`: URL kind detection and the policy column a URL uses
- `backend/identity.js`: URL-first post identity
- `backend/downloader.js`: profile scans (yt-dlp)
- `backend/yt-dlp-options.js`, `backend/musicaldown.js`, `backend/thumbnails.js`

The queue receives two acquisition operations: profile scan and post download.
`backend/index.js` builds the acquisition from the default registry and passes
`downloadPost` to the queue. Acquisition runs the duplicate check, detects the
kind from the URL, picks that kind's Download Policy, and builds the Fallback
chain. Each attempt runs in its own staging directory under
`DOWNLOADS_DIR/.staging`. The first successful attempt goes through the shared
commit step, which moves its files into the archive layout, sets dates and
thumbnails, and saves the catalog row. Staging directories are removed on every
outcome.

Providers are the seam, recorded in
[ADR-0002](adr/0002-provider-acquisition-seam.md). Each adapter declares its
kinds and URL support, so the form, the policy validation, and the chain read
one declaration. Profile scans stay on yt-dlp and do not use the seam.

### Monitored Profiles

Files:

- `backend/channels.js`
- `backend/repositories/channel-repository.js`
- `backend/routes/channel-routes.js`

This module owns profile mutations, Profile Reconciliation, monitor timing,
last-scan updates, requests to the Download Queue, and each profile's Download
Policy. The policy is stored in SQLite only. `channels.txt` holds URLs and
nothing else.

`channels.txt` and SQLite are intentionally both operational state. The policy
is recorded in [ADR-0001](docs/adr/0001-dual-profile-state.md).

### Archive Catalog

Files:

- `backend/archive-catalog.js`
- `backend/archive-runtime.js`
- `backend/repositories/post-repository.js`
- `backend/utils/media-files.js`
- `backend/utils/path-utils.js`

The Archive Catalog owns the database-to-filesystem invariant. Search, detail,
safe file resolution, thumbnails, statistics, orphan detection, cleanup, and
deduplication cross one interface.

HTTP route modules contain request parsing and response adaptation only.

## Database Adapter

`backend/database.js` exports one stable `database` adapter with `run`, `get`,
and `all`. Compatibility function exports remain for migrations and repository
tests. Deep modules receive the adapter rather than three unrelated function
arguments.

SQLite remains appropriate for the single-process deployment model. The queue,
monitor, API, and static file server intentionally run in one Node process.

## Frontend Presentation

`frontend/src/App.jsx` owns application navigation and system status.

The Archive workspace is split into:

- `MediaBrowser.jsx`: query state, pagination, and Archive Item selection;
- `archive/ArchiveFilters.jsx`: filter controls;
- `archive/ArchiveViewer.jsx`: media viewing, keyboard control, metadata, and
  per-file download behavior.

Styles have explicit ownership:

- `app-shell.css`: app shell, navigation, dashboard, archive workspace, and
  installed/mobile shell states;
- `media-viewer.css`: viewer layout and responsive viewer behavior;
- `queue.css`: queue layout and responsive queue behavior;
- remaining files: shared variables, controls, and feature presentation.

`index.css` is only an import manifest. It contains no late responsive
overrides.

## Test Surfaces

The interface is the primary test surface:

- Download Queue lifecycle: `backend/download-queue.test.js`, including profile policy copying and retry overrides
- Acquisition chain, fallback, staging, and commit: `backend/acquisition.test.js`
- Provider registry declarations: `backend/providers/registry.test.js`
- Monitored Profile reconciliation: `backend/channels.test.js`
- Archive Catalog row/file invariant: `backend/archive-catalog.test.js`
- SQL implementation: `backend/tests/repositories/*`
- identity, kind detection, policy, validation, naming, migration, tool options: focused module tests
- frontend: production build plus browser smoke/interaction checks

## Change Rules

1. Keep route modules free of SQL and filesystem policy.
2. Keep database helpers out of public module interfaces.
3. Add a seam only for real adapters.
4. Test orchestration through the deep module interface.
5. Update `CONTEXT.md` when domain terminology changes.
6. Record durable architecture choices in `docs/adr/`.
