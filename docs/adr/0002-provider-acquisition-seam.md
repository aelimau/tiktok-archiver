# ADR-0002: Provider seam for post acquisition

## Status

Accepted.

## Context

Post downloads used to run through one long cascade in `downloader.js`. It
tried musicaldown, yt-dlp, and gallery-dl in a fixed order, and each path wrote
its own copy of the commit logic: dates, thumbnails, catalog save, and archive
layout. Users could not choose a tool for a post. The only choices were Auto and an
explicit gallery-dl job type that skipped the rest.

Three real download tools now sit behind the same job: yt-dlp, musicaldown, and
gallery-dl. The architecture rule is that a new seam needs two real adapters or
a clear operational reason. This seam has three.

## Decision

- A Provider is an adapter `{ id, label, kinds, supports(url, kind), acquire({ url, kind, stagingDir, identity, onProgress, onProcess}) }`. `acquire` returns `{ files, kind, metadata }`. Adapters write only into the staging directory.
- `backend/providers/index.js` is the registry. It lists providers for a kind and checks that a provider serves a kind. The HTTP API and the policy validation read the same declaration.
- `backend/acquisition.js` owns the Fallback chain. It runs the duplicate check, detects the kind from the URL, selects that kind's Download Policy, builds the chain, and commits the first successful attempt. Staging directories are removed on every outcome.
- `backend/commit-download.js` is the only code that writes to the archive.
- Post identity comes from the URL first, so the same video reached through a different Provider keeps one ID.
- The Download Policy is stored per Download Job and per Monitored Profile. It is not stored in `channels.txt`.
- Profile scans keep using yt-dlp directly and are not part of this seam.

## Consequences

- Every post goes through a staging directory first, then a move into the archive. Moves stay inside `DOWNLOADS_DIR`, so they are renames rather than copies.
- The default path for TikTok videos changes from musicaldown-first to yt-dlp-first. Fallback on keeps the other providers as a safety net.
- With fallback off, a failure ends the job with that provider's error. The user retries with another provider from the queue.
- Adding a provider means writing one adapter and registering it. Routes, validation, the form, and the fallback order follow from its declaration.
- Test fakes plug in through `createAcquisition({ registry, catalog, downloadsDir })`, so the chain can be tested without external tools.
