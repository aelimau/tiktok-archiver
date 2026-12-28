# TikTok Archiver — API Reference

Base URL: `http://localhost:8080`

## Channels

### GET /api/channels

List channels with download counts.

- Query params: `page`, `limit` (default 24, max 100), `monitored=1` (only profiles with a monitored source). With `page` or `limit`, responds `{ "channels": [...], "total", "page", "limit" }`, one page at a time (the Monitored profiles page uses `monitored=1&page&limit`).
- Without `page` or `limit`, responds with a plain array of every channel (the Archive profile filters use this).

### POST /api/channels

Add a profile URL for monitoring.

- Body: `{ "url": "https://www.tiktok.com/@username", "sources"?: ["profile"|"likes"|"reposts"], "provider"?: "auto"|"musicaldown"|"yt-dlp"|"gallery-dl" }`
- `provider` applies to each listed source. Without it, new sources default to `auto` and existing sources keep their provider.

### PUT /api/channels/:id/sources/:source/provider

Set the download provider of one monitored source (`profile`, `likes`, or `reposts`). Posts that later scans queue for this source take it. Posts already queued keep theirs. The provider is stored in SQLite only and is not written to `channels.txt`.

- Body: `{ "provider": "auto"|"musicaldown"|"yt-dlp"|"gallery-dl" }`
- Responds with the saved provider.

## Users

### GET /api/users

List channels with `posts_count` (archived posts), `likes_count` (saved likes list entries), `last_archived_at`, and `sources.profile` / `sources.likes` / `sources.reposts` monitoring flags. Monitored channels come first.

- Query params: `page` (default 1), `limit` (default 24, max 100)
- Responds `{ "users": [...], "total", "page", "limit" }`.

### GET /api/users/:id

Get one user. Responds 404 for an unknown channel.

### GET /api/users/:id/likes

Page through the user's saved likes list, newest post ID first.

- Query params: `page` (default 1), `limit` (default 24, max 100)
- Each entry has `post_id`, `url` (from the likes scan), `author_channel_id`, `media_kind`, `is_stale` (always `false`; entries are never flagged or removed), `archived`, and `post` (`id`, `type`, `title`, `url`, `thumbnail_path`, `has_file`) when archived — prefer `post.url` for “open source” links when present (canonical commit URL).

### DELETE /api/channels/:id

Stop monitoring a channel.

## Posts

### GET /api/posts

List posts with pagination, filtering, and sorting.

- Query params: `page`, `limit`, `sort`, `direction`, `channel_id`, `type`, `search`, `date_from`, `date_to`, `missing_thumbnail`

### GET /api/posts/:id

Get post details with media file listing.

- `post` may include `video_codec`, `audio_codec`, and `browser_playable` (boolean or `null`) for single-file video posts when commit-time ffprobe stored `metadata_json.playback.by_path`.
- `post` may include download provenance when `metadata_json.acquisition` is set (or legacy `downloader` only for older rows): `download_provider` (registry id), `download_provider_label`, `download_failed_attempts` (`{ provider, provider_label, error }[]`), `musicaldown_quality`, `download_private_rescue`, and `download_policy` (`{ kind, provider, fallback }`).
- `post.url` is the canonical source page URL stored at commit time (TikTok post/profile link or original download URL for other sources). Use it for “open in browser” links in the UI.
- Each `media` item with `kind: "video"` may include the same playback fields when a matching path exists in `playback.by_path`.
- `browser_playable: false` means the app expects Chromium/Firefox not to decode the file in `<video>`; use download instead. `null` means unknown — the UI may try playback and fall back on error.

### GET /api/posts/:id/download

Download the primary media file.

### GET /api/posts/:id/files/:index/download

Download a specific media file by index.

## Queue

### GET /api/queue

List active and historical jobs, one page of each.

- Query params: `status`, `type` (`channel` or `post`), `active_page` and `history_page` (default 1), `limit` (default 25, max 100)
- Responds with `active` and `history` (only the requested page of each), plus `activeTotal` and `historyTotal` for the pagers.
- Each item includes `kind` (`video` or `photo`), the policy column its URL routes to, and `status_message` when set (e.g. completed post jobs: `Completed via …` with the winning download provider).

### GET /api/queue/:id/logs

Get job logs.

### POST /api/queue/:id/cancel

Cancel an active job.

### POST /api/queue/:id/retry

Retry a failed or cancelled job.

- Body (optional): `{ "policy": { "video"?: {...}, "photo"?: {...} } }`. The kinds sent replace the job's provider choice for that kind.

### DELETE /api/queue/:id

Delete a completed/failed job.

### DELETE /api/queue/history/completed

Clear all completed and cancelled jobs.

### POST /api/queue/pause

Pause the queue processor.

### POST /api/queue/resume

Resume the queue processor.

## Download

### GET /api/providers

List download providers and the kinds each one serves.

- Query params: `kind` (optional, `video` or `photo`). With `kind`, only providers that serve that kind are listed.
- Response: `{ "providers": [{ "id": "ytdlp", "label": "ytdlp", "kinds": ["video"] }, ...] }`

Current providers: `ytdlp` (video), `musicaldown` (video and photo, TikTok URLs only), `gallery-dl` (video and photo, any HTTP URL).

### POST /api/download-url

Submit a URL for downloading.

- Body: `{ "url": "...", "policy"?: Policy }`
- `Policy` is `{ "video"?: {"provider"?, "fallback"?}, "photo"?: {"provider"?, "fallback"?} }`. A photo-only provider cannot be chosen for the video column, and the reverse is rejected with `400 INVALID_BODY`. Omitted fields use the defaults: `ytdlp` with fallback for video, `gallery-dl` with fallback for photo. With `fallback: false`, a failed video attempt on a non-`ytdlp` provider is retried once on `ytdlp` (with cookies) only when yt-dlp reports the post as private.
- URLs with a `/photo/` path use the photo column. Every other URL uses the video column.
- Response includes the resolved `policy` and the queued `job`. It replaces the former `downloader` field.

### POST /api/download-bulk/preview

Parse a pasted or uploaded URL list without enqueueing jobs.

- Body: `{ "text"?: string, "urls"?: string[] }` — at least one required; `text` wins when both are sent.
- Extracts `http(s)` URLs from each line, dedupes, classifies with the same rules as `POST /api/download-url`.
- `tiktokv.com` export links return per-line `EXPORT_IMPORT` errors (use TikTok export import).
- Cap: **10_000** unique URLs per request; bulk text max **1_000_000** characters.
- Response: `{ "targets": [{ "url", "type", "line" }], "errors": [{ "line", "raw", "code", "message" }], "counts": { "post", "channel" }, "stats": { "lines", "rawUrls", "unique", "duplicatesRemoved", "invalid" } }`

### POST /api/import-batches

Create an async import batch and enqueue one **`import`** job that expands the list into `post` / `channel` jobs in the worker.

- Body: `{ "text"?: string, "urls"?: string[], "policy"?: Policy, "label"?: string }`
- Response **201**: `{ "batch": { "id", "total", "invalid" }, "importJob": { "id", "status" }, "errors": [...], "policy" }`
- Errors: `400 NO_URLS` when nothing valid remains; `400 BULK_LIMIT` when more than 10_000 unique URLs.

### GET /api/import-batches/:id

Import batch progress: `{ "id", "status", "total", "importJobId", "enqueued", "skipped", "pending", "pendingResolve", "invalid", "createdAt", ... }`.

### POST /api/export-import/preview

Parse an extracted TikTok data-export `.txt` list or `user_data_tiktok.json` without enqueueing jobs. Preview does **not** resolve share links unless `resolveSample` is set.

- Body: `{ "format": "txt" | "json", "text": string, "sections"?: ["likes","favoriteVideos"], "resolveSample"?: number }`
- JSON sections default to Like List and Favorite Videos. Favorite Sounds are ignored.
- Cross-section duplicate video ids are counted once in `stats.uniqueVideoIds`.
- `resolveSample` (max 3) fetches a few ids to verify cookies; it is not a full resolve.
- Cap: **10_000** unique video ids; export text max **8_000_000** characters.
- Response: `{ "stats": { "refs", "uniqueVideoIds", "duplicatesRemoved", "invalid", "likes", "favoriteVideos" }, "sections": { "likes", "favoriteVideos" }, "errors": [...], "sampleResolutions"?: [{ "videoId", "canonicalUrl"?, "error"? }] }`

### POST /api/export-import/submit

Create an async import batch from parsed export share URLs and enqueue one **`import`** job. The worker resolves `tiktokv.com` links to `https://www.tiktok.com/@user/video/{id}` (cookies, per-id cache, paced fetches), then fans out `post` jobs.

- Body: same as preview, plus `"policy"?: Policy` and optional `"label"` (default `TikTok export`).
- Response **201**: `{ "batch": { "id", "total", "invalid" }, "importJob": { "id", "status" }, "errors": [...], "policy", "stats" }`
- Errors: `400 NO_URLS` when nothing valid remains; `400 BULK_LIMIT` over 10_000 unique videos.
- Resolution can take a long time on large exports; progress is on the parent import job in Activity.

### POST /api/download-bulk

Enqueue many URLs with one download policy (alias for async import batch).

- Body: `{ "text"?: string, "urls"?: string[], "policy"?: Policy }` (same `Policy` shape as `POST /api/download-url`).
- Default: creates an import batch and returns quickly with `{ "batchId", "batch", "importJob", "errors", "policy" }` — the worker enqueues child jobs in chunks.
- Query `?sync=1` (or body `"sync": true`): legacy synchronous enqueue, max **50** unique URLs; response `{ "summary", "results", ... }`.
- Errors: `400 NO_URLS` when nothing valid remains; `400 BULK_LIMIT` when over the cap for the chosen mode.

## System

### GET /api/status

System status including server, queue, monitor, tools, storage, and cookie metadata (never cookie values).

- `cookies`: `{ "configured": boolean, "updatedAt": string | null, "sourceFormat": "netscape" | "json" | null, "mode": "file" | "browser" | "none", "browser"?: string, "profile"?: string }`

### POST /api/cookies

Replace stored TikTok cookies (one-way). Accepts Netscape `cookies.txt` text or a JSON array export; non-TikTok domains are dropped on import. Writes `data/cookies.txt` (mode `0600`) and clears experimental browser mode.

- Body: `{ "cookies": "..." }`
- Errors: `400 INVALID_COOKIES` when the payload cannot be normalized.

### DELETE /api/cookies

Remove `data/cookies.txt` and cookie metadata.

### POST /api/cookies/browser-mode

Experimental: use yt-dlp `--cookies-from-browser` on the host running the backend instead of a cookie file. Mutually exclusive with file mode.

- Body: `{ "enabled": boolean, "browser"?: "chrome" | "firefox" | "edge" | ... , "profile"?: string }`
- Response includes updated `cookies` metadata (same shape as on `GET /api/status`).

## Archive

### GET /api/archive/stats

Archive statistics (total posts, by type, by channel, storage breakdown).

### GET /api/archive/orphans

List files in downloads directory not linked to any post.

### POST /api/archive/orphans/cleanup

Remove orphan files from disk.

### POST /api/archive/deduplicate

Find and merge duplicate posts by URL.
