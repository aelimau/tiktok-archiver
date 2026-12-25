# TikTok Archiver — API Reference

Base URL: `http://localhost:8080`

## Channels

### GET /api/channels

List all channels with download counts.

### POST /api/channels

Add a profile URL for monitoring.

- Body: `{ "url": "https://www.tiktok.com/@username", "sources"?: ["profile"|"likes"], "policy"?: Policy }`
- `policy` is optional. Without it the profile keeps its current policy, which defaults to `ytdlp` for video and `gallery-dl` for photo, both with fallback on.

### PUT /api/channels/:id/download-policy

Set the provider policy for a monitored profile. Posts that later scans queue for this profile take the policy. Posts already queued keep theirs. The policy is stored in SQLite only and is not written to `channels.txt`.

- Body: `{ "policy": { "video"?: {"provider"?, "fallback"?}, "photo"?: {"provider"?, "fallback"?} } }`
- Only the kinds and fields sent change. Responds with the full stored policy.

### DELETE /api/channels/:id

Stop monitoring a channel.

## Posts

### GET /api/posts

List posts with pagination, filtering, and sorting.

- Query params: `page`, `limit`, `sort`, `direction`, `channel_id`, `type`, `search`, `date_from`, `date_to`, `missing_thumbnail`

### GET /api/posts/:id

Get post details with media file listing.

### GET /api/posts/:id/download

Download the primary media file.

### GET /api/posts/:id/files/:index/download

Download a specific media file by index.

## Queue

### GET /api/queue

List active and historical jobs.

- Query params: `status`, `type` (`channel` or `post`)
- Each item includes `kind` (`video` or `photo`), the policy column its URL routes to.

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
- `Policy` is `{ "video"?: {"provider"?, "fallback"?}, "photo"?: {"provider"?, "fallback"?} }`. A photo-only provider cannot be chosen for the video column, and the reverse is rejected with `400 INVALID_BODY`. Omitted fields use the defaults: `ytdlp` with fallback for video, `gallery-dl` with fallback for photo.
- URLs with a `/photo/` path use the photo column. Every other URL uses the video column.
- Response includes the resolved `policy` and the queued `job`. It replaces the former `downloader` field.

## System

### GET /api/status

System status including server, queue, monitor, tools, and storage.

### GET /api/cookies

Get current cookies file content.

### POST /api/cookies

Save cookies file content.

- Body: `{ "cookies": "..." }`

## Archive

### GET /api/archive/stats

Archive statistics (total posts, by type, by channel, storage breakdown).

### GET /api/archive/orphans

List files in downloads directory not linked to any post.

### POST /api/archive/orphans/cleanup

Remove orphan files from disk.

### POST /api/archive/deduplicate

Find and merge duplicate posts by URL.
