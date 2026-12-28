# TikTok Archiver

TikTok Archiver is a self-hosted media archive for TikTok profiles, individual videos, and photo slideshows. It provides a React web interface, an Express API, a SQLite catalog, and a background queue that calls `yt-dlp` and `gallery-dl` to collect media into a local `downloads/` directory.

## What It Does

- Monitor TikTok profiles listed in the web UI or `data/channels.txt`.
- Scan monitored profiles and queue newly discovered posts. A source is rescanned once its last finished scan is more than six hours old, so restarts do not trigger scans.
- Download individual TikTok video, photo slideshow, gallery, and generic supported URLs on demand.
- Import TikTok data-export Like List / Favorite Videos (`.txt` or `user_data_tiktok.json`) from the Download tab Export mode.
- Store archive metadata in SQLite at `data/tiktok.db`.
- Store media files on disk under `downloads/username/`.
- Browse, filter, preview, and download archived media from the web UI.
- Save TikTok cookies in Netscape `cookies.txt` format for authenticated downloads.

## Repository Layout

```text
.
|-- backend/
|   |-- index.js        # Composition root and Express adapters
|   |-- database.js     # SQLite adapter, migrations, and database healing
|   |-- download-queue.js # Queue lifecycle, retries, cancellation, and dispatch
|   |-- acquisition.js  # Duplicate check, provider fallback chain, staging, and commit
|   |-- commit-download.js # Shared archive layout, dates, thumbnails, and catalog save
|   |-- providers/      # Provider registry: ytdlp, musicaldown, and gallery-dl adapters
|   |-- downloader.js   # yt-dlp profile scans
|   |-- channels.js     # Monitored Profiles reconciliation and scheduling
|   |-- archive-catalog.js # Catalog-to-filesystem invariant and maintenance
|   |-- validation.js   # API query/body parsing and standardized errors
|   `-- status.js       # health, queue, tool, and storage checks
|-- frontend/
|   |-- src/App.jsx
|   |-- src/components/
|   |   |-- SystemOverview.jsx
|   |   |-- MediaBrowser.jsx
|   |   |-- ChannelManager.jsx
|   |   |-- DownloaderForm.jsx
|   |   |-- CookieEditor.jsx
|   |   `-- LogQueue.jsx
|   |-- src/utils/       # Shared API, formatting, and media helpers
|   `-- vite.config.js
|-- data/               # Runtime state, ignored by git
|-- downloads/          # Archived media, ignored by git
|-- Dockerfile
|-- docker-compose.yml
`-- docs/               # Documentation
    |-- API.md              # API Overview
    |-- CONTEXT.md          # Domain language
    `-- ARCHITECTURE.md     # Current module design and test surfaces
```

## Runtime Requirements

For local non-Docker use:

- Node.js 20 or newer is recommended.
- `ffmpeg` must be available on `PATH`.
- `yt-dlp` must be available on `PATH`.
- `gallery-dl` must be available on `PATH`.

The Docker image installs `python3`, `pip`, `ffmpeg`, `yt-dlp`, and `gallery-dl` for you.

## Quick Start With Docker

```bash
docker compose pull
docker compose up -d
```

The app is exposed on the standard application port:

```text
http://localhost:8080
```

Port `18080` remains available as a compatibility alias.

Persistent runtime files are mounted from the host:

```text
./data      -> /app/data
./downloads -> /app/downloads
```

The image defines a Docker healthcheck against `/api/status`, so `docker compose ps` reports whether the API, queue state, tool checks, and storage checks are reachable.

## Local Development

Install backend and frontend dependencies:

```bash
npm run install:all
```

Start the backend API:

```bash
npm run dev:backend
```

Start the frontend dev server in another terminal:

```bash
npm run dev:frontend
```

Development URLs:

```text
Frontend: http://localhost:3000
Backend:  http://localhost:8080
```

The Vite dev server proxies `/api` and `/media` to the backend.

## Configuration

The backend uses these environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | Express listen port |
| `DATA_DIR` | `./data` relative to repo root in local mode | Stores SQLite DB, `channels.txt`, and `cookies.txt` |
| `DOWNLOADS_DIR` | `./downloads` relative to repo root in local mode | Stores downloaded media |
| `NODE_ENV` | unset locally, `production` in Docker | Runtime mode |

Copy `.env.example` when you want a documented starting point for container or reverse-proxy deployments.

## Persistent Files

### `data/channels.txt`

One monitored profile per line. Accepted formats:

```text
@username
username
https://www.tiktok.com/@username
```

Blank lines and lines beginning with `#` are ignored. On startup and every background scan, the backend syncs this file into the `channels` table. Changes made through the web UI rewrite this file from database state.

### `data/cookies.txt` and `data/cookies.meta.json`

Optional TikTok session cookies. The Access tab uploads Netscape `cookies.txt` or a JSON array export once; the API does not return stored values afterward (check `GET /api/status` → `cookies` for metadata only). Imports are normalized to Netscape format on disk with mode `0600`. Only `.tiktok.com` cookies are kept.

When the file is present and non-empty, the backend passes it to `yt-dlp` and `gallery-dl`. Experimental browser mode (`POST /api/cookies/browser-mode`) lets yt-dlp read a local Chrome/Firefox/Edge profile instead; gallery-dl still needs a file for photo posts that require login.

Cookie files remain plaintext. If `data/` is synced (e.g. cloud backup), treat it as sensitive.

### `data/tiktok.db`

SQLite database containing channels, posts, and download jobs.

### `downloads/`

Downloaded media is stored by channel:

```text
downloads/
`-- username/
    |-- username2026-06-181234567890.mp4
    |-- username2026-06-181234567890.jpg
    `-- @username_1234567891/
        |-- @username_1234567891_image_1.jpg
        `-- @username_1234567891_image_2.jpg
```

New video downloads are stored as `downloads/username/usernameYYYY-MM-DDpostId.mp4`,
using the post's upload date, without a leading `@` or separators between the fields.
Thumbnails share the video's base filename. Existing downloads keep their stored paths.
Slideshow folders and their files use the
`@username_postId` prefix. The post ID remains in each name because it is TikTok's stable unique key;
numeric TikTok profile IDs are never used as archive names.

## Web UI Usage

### Archive

The Archive tab shows downloaded posts. You can:

- Search titles, descriptions, and profiles.
- Filter by one or more profiles.
- Filter by all media, videos, or slideshows.
- Sort by upload date, download date, profile, type, or title.
- Filter by upload date range or missing thumbnails.
- Change grid density for desktop or mobile scanning.
- Open videos in the player.
- Open slideshows in the lightbox.
- Download individual video files.

### Profiles

The Profiles tab manages monitored TikTok profiles. Adding a profile:

1. Normalizes the input into a TikTok profile URL.
2. Creates or reactivates the channel in SQLite.
3. Rewrites `data/channels.txt`.
4. Queues an immediate profile scan.

Stopping monitoring keeps existing archived media and only sets the profile inactive.
The Profiles tab lists only monitored profiles.

### Users

The Users tab lists every channel with its monitored Profile, Likes, and Reposts state, archived post
count, liked-video count, and last archived time. Select a row or **View** to open that user:

- **Profile posts** shows the videos and slideshows the user authored.
- **Liked videos** shows every like the app has seen for the user. Entries are never removed, so an
  unlike or a hidden list keeps the earlier entries.
- **Reposts** shows the reposted videos the app has found. Tabs appear only for the sources you monitor.

Archived files are stored per author (`<author>/videos/` and `<author>/photos/<post>/`), not per
monitored profile. Files archived before this change stay where they are.

### Download

The Download tab queues a single media URL with a provider choice for each kind. The Video column (default `ytdlp`) handles videos and any link without a `/photo/` path. The Photo column (default `gallery-dl`) handles TikTok `/photo/` posts. Each column has a fallback checkbox, on by default: when a provider fails, the next provider that supports the link is tried, and the job log shows progress such as `Trying gallery-dl (2/3)...`. With fallback off, the first provider's error ends the job and you can retry with another provider from the queue. One exception: if a video fails on a provider other than `ytdlp` and yt-dlp reports the post as private, the job retries once on `ytdlp` using your cookies file. Public failures and photo posts are not retried. TikTok profile URLs still become `channel` jobs.

Each monitored source (a profile's Profile, Likes, or Reposts list) has its own download provider in the Profiles tab: `auto` (the fallback chain), `musicaldown`, `yt-dlp`, or `gallery-dl`. A named provider is tried alone; for photo posts `yt-dlp` cannot serve, the photo default applies. New posts from a source's scans use its provider, and queued posts keep the provider they were queued with. Profile scans always list posts with `yt-dlp`. Downloaded galleries appear in the archive for viewing and per-file downloads.

### Access (cookies)

The Access tab shows whether cookies are configured and when they were last replaced—not the secret values. Paste or drop a Netscape export or JSON cookie array, save once, and the staging area clears. Use **Remove stored cookies** to delete the server file. Optional **browser profile** mode (experimental) uses yt-dlp on the same machine as the backend.

Example JSON import shape (values illustrative):

```json
[
  {
    "domain": ".tiktok.com",
    "name": "sessionid",
    "value": "<from your browser>",
    "path": "/",
    "secure": true,
    "expirationDate": 1716503990
  }
]
```

### Queue

The Queue tab polls queue state and job logs. It supports pause/resume, active job cancellation, retrying failed or cancelled jobs, deleting history entries, and clearing completed entries.

On startup, any interrupted `downloading` jobs are recovered back to `pending` with a recovery log entry. Failed jobs retry with bounded exponential backoff unless the failure is classified as a validation/cancellation error.

## API Overview

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/channels` | List channels with archive counts and each source's provider; `page`, `limit`, `monitored=1` return one page of monitored profiles |
| `GET` | `/api/users` | List users (channels) with monitoring state and counts, one page at a time (`page`, `limit`) |
| `GET` | `/api/users/:id` | Get one user |
| `GET` | `/api/users/:id/likes` | Page through a user's saved likes list (`page`, `limit`) |
| `GET` | `/api/status` | Server, queue, monitor, tool, and storage status |
| `POST` | `/api/channels` | Add or reactivate a monitored profile; accepts optional `provider` for its sources |
| `PUT` | `/api/channels/:id/sources/:source/provider` | Set the download provider of one monitored source |
| `DELETE` | `/api/channels/:id` | Stop monitoring a profile |
| `GET` | `/api/posts` | List archived posts with pagination and filters |
| `GET` | `/api/posts/random` | Pick one random post matching the supplied filters |
| `GET` | `/api/posts/:id` | Get post details and downloaded media file list |
| `GET` | `/api/posts/:id/download` | Download one post media file |
| `GET` | `/api/posts/:id/files/:index/download` | Download one file from a gallery-style archive item |
| `POST` | `/api/download-url` | Queue an arbitrary TikTok profile or media URL; accepts optional per-kind `policy` |
| `POST` | `/api/download-bulk/preview` | Parse a URL list (paste) without enqueueing |
| `POST` | `/api/import-batches` | Create an async import batch (max 10_000 URLs); one `import` job expands to downloads |
| `POST` | `/api/download-bulk` | Same as import batch by default (`?sync=1` for legacy inline enqueue, max 50) |
| `GET` | `/api/providers` | List download providers, optionally filtered with `?kind=video` or `?kind=photo` |
| `GET` | `/api/queue` | List active and recent jobs, one page of each (`active_page`, `history_page`, `limit`) |
| `GET` | `/api/queue/:id/logs` | Read a job log |
| `POST` | `/api/queue/:id/cancel` | Cancel a pending or active job |
| `POST` | `/api/queue/:id/retry` | Requeue a failed or cancelled job; accepts optional `policy` to change its provider |
| `DELETE` | `/api/queue/:id` | Delete a non-active queue entry |
| `POST` | `/api/queue/pause` | Pause queue processing |
| `POST` | `/api/queue/resume` | Resume queue processing |
| `DELETE` | `/api/queue/history/completed` | Clear completed and cancelled history |
| `POST` | `/api/cookies` | Replace stored cookies (Netscape or JSON) |
| `DELETE` | `/api/cookies` | Remove stored cookies |
| `POST` | `/api/cookies/browser-mode` | Toggle experimental yt-dlp browser cookies |

## Operational Notes

- The queue currently runs in-process and processes one job at a time.
- Job logs are kept in `download_job_logs` and the legacy `log_output` field is capped to avoid unbounded row growth.
- A background monitor checks every 10 minutes and queues a scan for each source whose last finished scan is more than six hours old. It also runs once on boot, under the same rule.
- The header shows one health signal from `/api/status`. Activity → System details contains worker, monitor, downloader-tool, storage, and uptime state.
- Navigation uses hash links with browser Back/Forward support. A keyboard skip link moves directly to the current view.
- Activity polls every three seconds while jobs are active and every ten seconds while idle; queue and log polling pause in hidden tabs. Stop, Cancel, Delete, and Clear completed use a confirmation dialog before changing records.
- The Docker image healthcheck also reads `/api/status`.
- The server serves `/media/*` directly from `DOWNLOADS_DIR`.
- Production frontend files are served by the backend when `frontend/dist` exists.
- This app currently has no authentication or authorization layer. Do not expose it directly to the public internet without putting it behind trusted access control.

## Build Frontend

```bash
npm run build:frontend
```

The backend will serve `frontend/dist` automatically when it exists.
