# TikTok share link resolver

Turns TikTok data-export share URLs into canonical profile links **without a browser**.

**Archiver:** production port of this logic lives in `backend/tiktok-export-resolver.js` (see `plans/completed/tiktok-export-import.plan.md`). This folder remains the reference CLI and behavior spec. Do not shell out to `resolve.py` from the app.

**Input (share):** `https://www.tiktokv.com/share/video/7689854558083894561`

**Output (canonical):** `https://www.tiktok.com/@melyssamaggi/video/7689854558083894561`

Resolution uses the server-rendered video page and the `__UNIVERSAL_DATA_FOR_REHYDRATION__` JSON blob (`author.uniqueId`).

## Setup

```bash
cd resolver2
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

## Usage

```bash
# One JSON export (writes new.resolved.json)
python resolve.py new.json

# Plain-text Like List (writes Like List.resolved.txt)
python resolve.py "Like List.txt"

# Multiple files in one run (shared cache)
python resolve.py new.json "Like List.txt"

# Custom output path (single input only)
python resolve.py new.json -o out.json

# Faster/slower pacing, custom cache location
python resolve.py new.json --delay 0.5 --cache my-cache.json

# No cache (every run hits TikTok)
python resolve.py new.json --no-cache

# Logged-in session (Netscape cookie export from browser extension)
python resolve.py new.json -c tiktok_cookies.txt
python resolve.py new.json -c tiktok_cookies.txt --cookies-ignore-expires
```

### Cookies (Netscape format)

Export cookies for `tiktok.com` from your browser (e.g. “Get cookies.txt LOCALLY”, Cookie-Editor → export Netscape). Pass the file with **`-c` / `--cookies`**.

The file must be **tab-separated** Netscape format, usually starting with:

```
# Netscape HTTP Cookie File
.tiktok.com	TRUE	/	TRUE	1735689600	sessionid	…
```

Do not commit cookie files; they are session secrets. If cookies are skipped as expired, add **`--cookies-ignore-expires`**.

### Supported input formats

| Format | Recognized fields / lines |
|--------|---------------------------|
| **JSON** (TikTok export) | `Link` / `link` on share URLs; adds `ResolvedLink` / `resolvedLink` on success, or `ResolveError` / `resolveError` with the failure reason |
| **Text** (`Like List.txt`) | Blocks with `Link: https://…`; adds `Resolved: …` or `Resolve error: …` (e.g. `video unavailable (statusCode=10222)`) |

Progress is logged to the terminal (fetch per unique video id, cache hits, failures). A JSON cache (default `.resolve-cache.json`) avoids re-fetching the same video id across runs.

### Resume and graceful stop

Large exports can take hours. The resolver keeps **persistent progress** per input file (default `new.resolve-progress.json`), and checkpoints **output**, **cache**, and **progress** every `--checkpoint-every` unique video IDs (default `25`).

- **Ctrl+C** once: finish the current step, save everything, exit `130` (re-run the same command to resume).
- **Ctrl+C** twice: quit immediately without waiting for another save.
- Resume uses the cache for already-fetched IDs; the progress file tracks counts and validates the input file (path, size, mtime).

```bash
# Resume after interrupt (same input path)
python resolve.py new.json -c cookies.txt

# Discard prior progress counters (cache still used)
python resolve.py new.json --fresh

# More frequent disk checkpoints (slower, safer)
python resolve.py new.json --checkpoint-every 5
```

Exit code `1` if any link could not be resolved; `130` if stopped early with Ctrl+C.

## Other tools

| Script | Purpose |
|--------|---------|
| [`count.py`](count.py) | Valid / invalid / unresolved link counts; JSON exports also show **Favorite Videos** vs **Like List** breakdown |
| [`export.py`](export.py) | One canonical URL per line for **valid** links only (`<input>.valid.txt`) |
| [`cross-check.py`](cross-check.py) | Compare valid **Like List** rows in an export to live **yt-dlp** liked discovery (needs cookies) |

### yt-dlp plugins

The liked-list extractor and how to load it from the CLI or from Python (directory layout, API pitfalls, verification) are documented in **[YTDLP_PLUGINS.md](YTDLP_PLUGINS.md)**. Prototype source: [`../external_examples/tiktok_liked.py`](../external_examples/tiktok_liked.py).

```bash
pip install -r requirements.txt
python cross-check.py new.resolved.json YOUR_USER -c tiktok_cookies.txt
```