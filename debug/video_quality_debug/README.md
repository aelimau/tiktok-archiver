# Video quality debug (yt-dlp vs musicaldown)

Compare what **yt-dlp** can see and download against **musicaldown**’s hd / normal / watermark links for the same TikTok post.

Production yt-dlp uses the archival format string in `backend/yt-dlp-options.js` (`bv*+ba/b` — best quality, including HEVC). The archive viewer shows a thumbnail + download when the browser cannot decode the stored codec (see `metadata_json.playback` from ffprobe at commit). This harness prints that string, simulates legacy H.264 selection for comparison, lists every format twice (anonymous vs `data/cookies.txt`), and optionally downloads samples for ffprobe comparison.

## Prerequisites

- `yt-dlp` and `ffprobe` on `PATH` (ffmpeg bundle)
- `pip install curl_cffi` for musicaldown downloads
- Optional: `data/cookies.txt` for authenticated yt-dlp runs (same as the app)

## Quick start

From this directory:

```bash
# Formats only (no downloads) — good first step
python compare_quality.py "https://www.tiktok.com/@user/video/123" --formats-only

# Full compare: musicaldown variants + yt-dlp production (anon + cookies if present)
python compare_quality.py "https://www.tiktok.com/@user/video/123"
```

Outputs go under `out/<post_id>/`:

| Artifact | Meaning |
|----------|---------|
| `ytdlp_formats_anonymous.json` / `ytdlp_formats_cookies.json` | Raw format list from `yt-dlp -J` |
| `ytdlp_selected_production_*.json` | What `-f` production string resolves to |
| `musicaldown_links.json` | Parsed hd/normal/watermark URLs |
| `musicaldown_*_<id>.mp4` | Downloaded musicaldown files |
| `ytdlp_production_*_<id>.mp4` | Files using the same args as `backend/providers/ytdlp.js` |
| `comparison_summary.json` | ffprobe stats for downloaded files |

## Flags

| Flag | Effect |
|------|--------|
| `--formats-only` | Skip all downloads |
| `--no-cookies` | Do not pass `data/cookies.txt` to yt-dlp |
| `--cookies PATH` | Use another Netscape cookie file |
| `--skip-musicaldown` | yt-dlp only |
| `--skip-ytdlp-download` | List formats but do not save yt-dlp MP4s |
| `--url-file FILE` | Batch URLs (see `test_urls.example`) |

## How to read the results

1. **Format table** — Check whether cookies unlock higher bitrates or different codecs (e.g. HEVC-only without cookies).
2. **Production simulation** — This is what the archiver’s yt-dlp provider would merge/remux; compare `tbr` and resolution to musicaldown `hd`.
3. **ffprobe table** — Compare file size, resolution, `video`/`audio` codecs, and bitrate. Musicaldown `hd` is the usual baseline; `normal` and `watermark` show what you give up or gain.

If archival yt-dlp still picks a lower resolution than musicaldown hd, missing cookies or manifest limits are the usual cause; the legacy H.264 format simulation in the log shows what the old browser-safe filter would have chosen.