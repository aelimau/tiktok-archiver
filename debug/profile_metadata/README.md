# Profile & video metadata spike

`yt-dlp` profile scans (`scanProfile`, `--flat-playlist --dump-json`) list post ids but **do not** expose profile bio, follower counts, or avatar URLs. TikTok embeds that data in the profile HTML under `webapp.user-detail` inside `__UNIVERSAL_DATA_FOR_REHYDRATION__` (same tree yt-dlp’s `TikTokUserIE` reads).

This folder is **test-only**: compare fetch/parse methods before implementing `backend/profile-metadata.js`.

## Prerequisites

- `yt-dlp` on `PATH` (same as production)
- Python 3.10+
- `pip install yt-dlp` (Python module — used for impersonated webpage fetch)
- Optional: `pip install curl_cffi` (plain HTTP with browser TLS fingerprint)
- Optional: `data/cookies.txt` (Netscape format) for private/restricted profiles

## Quick start

From this directory:

```bash
python probe_metadata.py --save-fixtures
```

Or explicit URLs:

```bash
python probe_metadata.py --profile "https://www.tiktok.com/@khaby.lame" \
  --video "https://www.tiktok.com/@khaby.lame/video/7721813467463978271" \
  --save-fixtures
```

Edit `test_targets.example` (or copy to `test_targets.local`) for your handles. Use `--no-cookies` to force anonymous probes.

## Methods exercised

| Method | What it tests |
|--------|----------------|
| `ytdlp_playlist_shell` | `-J --flat-playlist --playlist-items 0` — playlist shell only (what plan calls “no bio/followers”) |
| `ytdlp_profile_end1` | Playlist JSON with at most one entry — shows per-post fields on flat rows |
| `ytdlp_impersonate_webpage` | yt-dlp `TikTokUserIE` webpage + parse `webapp.user-detail` (**likely production path**) |
| `urllib_plain` | Node-style `fetch` without TLS impersonation — often blocked or empty |
| `curl_cffi_chrome` | `curl_cffi` impersonate + optional cookies |
| `ytdlp_dump_json` | Production `getMetadata()` path for a **single video** |
| `ytdlp_item_struct` | `webapp.video-detail` → `itemInfo.itemStruct` from video HTML |

Artifacts (with `--save-fixtures`) land in `out/<handle>/` as redacted JSON plus `probe_summary.json`.

## Video metadata — same spike?

**Yes, but different job:**

| Layer | Source | Use in archiver |
|-------|--------|------------------|
| **Post** | `getMetadata` / `yt-dlp -J` on `/video/…` | Already used at download time — description, view/like/comment counts, uploader |
| **Post (HTML)** | `webapp.video-detail.itemStruct` | Cross-check yt-dlp fields; fallback if extractor lags TikTok changes |
| **Profile** | `webapp.user-detail` | **New** — bio, totals (followers/hearts/videos), avatar |

The probe’s **VIDEO · comparison** section lines up yt-dlp JSON keys with `itemStruct` stats so you can see whether HTML parsing buys anything beyond today’s `getMetadata`.

## Reading results

1. If **`ytdlp_impersonate_webpage`** or **`curl_cffi_chrome`** returns `normalized_profile` with counts → wire production fetch that way (subprocess or Node + impersonation), reusing `cookieArgs()` / `data/cookies.txt`.
2. If **only urllib fails** but impersonate works → do not rely on plain `fetch()` in Node without impersonation or yt-dlp.
3. If **all HTML methods fail** → try cookies, different network, or TikTok challenge; check stderr in console output.
4. For **video**, if comparison shows all matches → keep using `getMetadata` for posts; profile metadata remains a separate HTML parse.

## Related

- Plan: `plans/profile-metadata.plan.md`
- Production scan: `backend/downloader.js` (`scanProfile`)
- Production post metadata: `backend/providers/shared.js` (`getMetadata`)