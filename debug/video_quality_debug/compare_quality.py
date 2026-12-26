#!/usr/bin/env python3
"""Compare yt-dlp format selection vs musicaldown downloads for one TikTok URL.

Workflow (matches debug/video_quality_debug/README.md):
  1. List all yt-dlp formats anonymously and with cookies (when available).
  2. Show what the production archival format string would pick (and legacy H.264 for comparison).
  3. Optionally download musicaldown hd/normal/watermark + yt-dlp production outputs.
  4. Compare files with ffprobe (size, resolution, codecs, bitrate).

Examples:
  python compare_quality.py "https://www.tiktok.com/@user/video/123"
  python compare_quality.py --url-file test_urls.example --formats-only
  python compare_quality.py URL --no-download
  python compare_quality.py URL --no-cookies
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import shutil
import sys
import time

from _lib import (
    ARCHIVAL_VIDEO_FORMAT,
    LEGACY_BROWSER_VIDEO_FORMAT,
    DEFAULT_OUT,
    describe_ytdlp_selection,
    ensure_utf8_stdout,
    ffprobe_stats,
    format_row,
    human_bytes,
    load_urls,
    print_format_table,
    resolve_cookies,
    run_ytdlp,
    ytdlp_probe_info,
    ytdlp_simulate_format,
)
from musicaldown_fetch import MusicaldownError, download_media_url, fetch_page, parse_video_links, save_links_json

POST_ID_RE = re.compile(r"/video/(\d+)")


def slug_from_url(url: str) -> str:
    match = POST_ID_RE.search(url)
    return match.group(1) if match else "post"


def run_formats(url: str, out_dir: pathlib.Path, cookies_modes: list[tuple[str, pathlib.Path | None]]) -> None:
    for label, cookies in cookies_modes:
        info = ytdlp_probe_info(url, cookies)
        formats = [format_row(f) for f in info.get("formats") or []]
        print_format_table(formats, f"yt-dlp formats ({label})")
        (out_dir / f"ytdlp_formats_{label}.json").write_text(
            json.dumps(info.get("formats") or [], indent=2),
            encoding="utf-8",
        )

        try:
            selected = ytdlp_simulate_format(url, ARCHIVAL_VIDEO_FORMAT, cookies)
            describe_ytdlp_selection(selected, f"production archival format, {label}")
            (out_dir / f"ytdlp_selected_production_{label}.json").write_text(
                json.dumps(selected, indent=2),
                encoding="utf-8",
            )
        except RuntimeError as error:
            print(f"\n--- production format simulation failed ({label}): {error} ---")

        try:
            legacy = ytdlp_simulate_format(url, LEGACY_BROWSER_VIDEO_FORMAT, cookies)
            describe_ytdlp_selection(legacy, f"legacy browser H.264 format, {label}")
        except RuntimeError as error:
            print(f"\n--- legacy browser format simulation failed ({label}): {error} ---")


def download_ytdlp_production(url: str, dest: pathlib.Path, cookies: pathlib.Path | None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    args: list[str] = []
    if cookies:
        args += ["--cookies", str(cookies)]
    args += [
        "--format",
        ARCHIVAL_VIDEO_FORMAT,
        "--merge-output-format",
        "mp4",
        "--remux-video",
        "mp4",
        "--no-playlist",
        "--no-warnings",
        "-o",
        str(dest),
        url,
    ]
    proc = run_ytdlp(args)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"yt-dlp download failed ({proc.returncode})")


def download_musicaldown_variants(url: str, out_dir: pathlib.Path) -> list[pathlib.Path]:
    page = fetch_page(url)
    if page["status"] != 200:
        raise MusicaldownError(f"musicaldown page HTTP {page['status']}")
    links = parse_video_links(page["html"])
    if not links:
        raise MusicaldownError("no musicaldown video links on result page")
    save_links_json(out_dir / "musicaldown_links.json", links)
    (out_dir / "musicaldown_result.html").write_text(page["html"], encoding="utf-8")

    slug = slug_from_url(url)
    paths: list[pathlib.Path] = []
    for quality, media_url in links.items():
        dest = out_dir / f"musicaldown_{quality}_{slug}.mp4"
        print(f"  musicaldown {quality}: downloading...")
        nbytes = download_media_url(media_url, dest)
        print(f"    -> {dest.name} ({human_bytes(nbytes)})")
        paths.append(dest)
        time.sleep(1.0)
    return paths


def print_comparison_table(rows: list[tuple[str, pathlib.Path, dict | None]]) -> None:
    print("\n=== file comparison (ffprobe)")
    if not shutil.which("ffprobe"):
        print("ffprobe not on PATH — install ffmpeg to compare bitrate and codecs.")
        for label, path, _ in rows:
            print(f"  {label}: {path.name} size={human_bytes(path.stat().st_size)}")
        return

    header = (
        f"{'source':<28}{'bytes':<12}{'resolution':<12}{'video':<10}{'audio':<8}{'bitrate':<12}{'duration'}"
    )
    print(header)
    print("-" * len(header))
    for label, path, stats in rows:
        if stats is None:
            stats = ffprobe_stats(path)
        if stats and stats.get("error"):
            print(f"{label:<28}{'ERROR':<12}{stats['error']}")
            continue
        res = f"{stats.get('width')}x{stats.get('height')}" if stats else "—"
        br = human_bytes(stats.get("bit_rate")) + "/s" if stats and stats.get("bit_rate") else "—"
        dur = f"{stats.get('duration_s'):.1f}s" if stats and stats.get("duration_s") else "—"
        print(
            f"{label:<28}"
            f"{human_bytes(stats.get('size_bytes') if stats else path.stat().st_size):<12}"
            f"{res:<12}"
            f"{(stats or {}).get('video_codec') or '—':<10}"
            f"{(stats or {}).get('audio_codec') or '—':<8}"
            f"{br:<12}"
            f"{dur}"
        )


def main() -> int:
    ensure_utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", nargs="?", help="TikTok video URL")
    parser.add_argument("--url-file", type=pathlib.Path, help="File with one URL per line (see test_urls.example)")
    parser.add_argument("--out", type=pathlib.Path, default=DEFAULT_OUT, help="Output directory")
    parser.add_argument("--no-cookies", action="store_true", help="Skip data/cookies.txt for yt-dlp")
    parser.add_argument("--cookies", type=pathlib.Path, help="Alternate Netscape cookies file for yt-dlp")
    parser.add_argument(
        "--formats-only",
        action="store_true",
        help="List formats and simulated selections only (no downloads)",
    )
    parser.add_argument(
        "--no-download",
        action="store_true",
        help="Alias for --formats-only",
    )
    parser.add_argument(
        "--skip-musicaldown",
        action="store_true",
        help="Only run yt-dlp side (formats and/or downloads)",
    )
    parser.add_argument(
        "--skip-ytdlp-download",
        action="store_true",
        help="List formats but do not download yt-dlp production files",
    )
    args = parser.parse_args()

    if not shutil.which("yt-dlp"):
        print("yt-dlp is not on PATH")
        return 1

    urls: list[str] = []
    if args.url:
        urls = [args.url]
    elif args.url_file:
        urls = load_urls(args.url_file)
    else:
        parser.error("provide a URL argument or --url-file")

    cookie_file = resolve_cookies(args.cookies, use_default=not args.no_cookies)
    cookie_modes: list[tuple[str, pathlib.Path | None]] = [("anonymous", None)]
    if cookie_file:
        cookie_modes.append(("cookies", cookie_file))

    formats_only = args.formats_only or args.no_download

    for index, url in enumerate(urls, 1):
        slug = slug_from_url(url)
        out_dir = args.out / slug
        out_dir.mkdir(parents=True, exist_ok=True)
        print(f"\n{'=' * 72}")
        print(f"URL [{index}/{len(urls)}]: {url}")
        print(f"out: {out_dir}")
        print(f"production yt-dlp -f: {ARCHIVAL_VIDEO_FORMAT}")
        print(f"cookies file: {cookie_file or 'none'}")

        run_formats(url, out_dir, cookie_modes)

        if formats_only:
            continue

        compare_rows: list[tuple[str, pathlib.Path, dict | None]] = []

        if not args.skip_musicaldown:
            try:
                import curl_cffi  # noqa: F401
            except ImportError:
                print("\nmusicaldown: skipped (pip install curl_cffi)")
            else:
                print("\n=== musicaldown downloads")
                try:
                    md_paths = download_musicaldown_variants(url, out_dir)
                    for path in md_paths:
                        quality = path.name.split("_")[1]
                        compare_rows.append((f"musicaldown:{quality}", path, None))
                except MusicaldownError as error:
                    print(f"  musicaldown failed: {error}")

        if not args.skip_ytdlp_download:
            print("\n=== yt-dlp production downloads")
            for label, cookies in cookie_modes:
                dest = out_dir / f"ytdlp_production_{label}_{slug}.mp4"
                print(f"  yt-dlp ({label}) -> {dest.name}")
                try:
                    download_ytdlp_production(url, dest, cookies)
                    compare_rows.append((f"ytdlp:production:{label}", dest, None))
                except RuntimeError as error:
                    print(f"    failed: {error}")

        if compare_rows:
            print_comparison_table(compare_rows)
            summary_path = out_dir / "comparison_summary.json"
            summary = []
            for label, path, _ in compare_rows:
                if not path.exists():
                    continue
                stats = ffprobe_stats(path)
                summary.append({"label": label, "path": path.name, "stats": stats})
            summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
            print(f"\nWrote {summary_path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())