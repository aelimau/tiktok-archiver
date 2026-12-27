"""Spike: how to read TikTok profile + video metadata outside flat yt-dlp playlist rows.

Tries several fetch/parse paths and prints a comparison table. Read-only unless
--save-fixtures writes redacted JSON under out/.

Usage (from this directory):
  python probe_metadata.py
  python probe_metadata.py --profile https://www.tiktok.com/@khaby.lame \\
      --video https://www.tiktok.com/@khaby.lame/video/7721813467463978271
  python probe_metadata.py --save-fixtures
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlparse

from _lib import (
    DEFAULT_OUT,
    PLUGIN_DIR,
    compare_video_sources,
    ensure_ytdlp,
    load_urls,
    normalize_profile_detail,
    normalize_video_item,
    normalize_ytdlp_video,
    netscape_cookie_header,
    parse_sigi_state,
    parse_universal_scope,
    redact_json_blob,
    resolve_cookies,
    run_ytdlp,
    short,
    slug_for_url,
    traverse,
)

HERE = pathlib.Path(__file__).resolve().parent
TARGETS_FILE = HERE / "test_targets.example"

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def method_ytdlp_playlist_shell(profile_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    args = ["-J", "--flat-playlist", "--playlist-items", "0", "--no-warnings", "--skip-download"]
    if cookies:
        args += ["--cookies", str(cookies)]
    if PLUGIN_DIR.is_dir():
        args += ["--plugin-dirs", str(PLUGIN_DIR)]
    args.append(profile_url)
    proc = run_ytdlp(args)
    if proc.returncode != 0:
        return {"ok": False, "error": short(proc.stderr or f"exit {proc.returncode}")}
    info = json.loads(proc.stdout)
    keys = sorted(info.keys())
    return {
        "ok": True,
        "top_level_keys": keys,
        "playlist_count": info.get("playlist_count"),
        "title": info.get("title"),
        "id": info.get("id"),
        "extractor": info.get("extractor"),
        "has_profile_stats": any(
            k in info for k in ("follower_count", "description", "channel_follower_count")
        ),
    }


def method_ytdlp_profile_info_json(profile_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    """Full -J on profile URL (may enumerate entries — slow)."""
    args = ["-J", "--flat-playlist", "--playlist-end", "1", "--no-warnings", "--skip-download"]
    if cookies:
        args += ["--cookies", str(cookies)]
    if PLUGIN_DIR.is_dir():
        args += ["--plugin-dirs", str(PLUGIN_DIR)]
    args.append(profile_url)
    proc = run_ytdlp(args)
    if proc.returncode != 0:
        return {"ok": False, "error": short(proc.stderr or f"exit {proc.returncode}")}
    info = json.loads(proc.stdout)
    first_entry = None
    entries = info.get("entries") or []
    if entries:
        first_entry = {k: entries[0].get(k) for k in sorted(entries[0])[:25]}
    return {
        "ok": True,
        "shell_title": info.get("title"),
        "shell_playlist_count": info.get("playlist_count"),
        "first_entry_sample_keys": sorted(entries[0].keys()) if entries else [],
        "first_entry_sample": first_entry,
    }


def method_ytdlp_webpage(profile_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    """Use yt-dlp's TikTok extractor webpage download (impersonate + blockbuster headers)."""
    try:
        from yt_dlp import YoutubeDL
        from yt_dlp.extractor.tiktok import TikTokUserIE
    except ImportError as exc:
        return {"ok": False, "error": f"yt_dlp Python package missing: {exc}"}

    handle = profile_url.rstrip("/").split("@")[-1].split("/")[0]
    opts: dict[str, Any] = {"quiet": True, "no_warnings": True, "skip_download": True}
    if cookies:
        opts["cookiefile"] = str(cookies)

    with YoutubeDL(opts) as ydl:
        ie = TikTokUserIE(ydl)
        webpage = ie._download_webpage(  # noqa: SLF001 — spike only
            f"https://www.tiktok.com/@{handle}",
            handle,
            note="profile webpage (yt-dlp impersonate)",
            fatal=False,
            impersonate=True,
            headers=ie._generate_blockbuster_headers(),  # noqa: SLF001
        ) or ""

    scope = parse_universal_scope(webpage)
    detail = scope.get("webapp.user-detail") if isinstance(scope.get("webapp.user-detail"), dict) else {}
    normalized = normalize_profile_detail(detail) if detail else None
    return {
        "ok": bool(detail),
        "html_bytes": len(webpage),
        "has_universal_script": "__UNIVERSAL_DATA_FOR_REHYDRATION__" in webpage,
        "scope_keys": sorted(scope.keys())[:20],
        "status_code": detail.get("statusCode") if detail else None,
        "normalized_profile": normalized,
        "error": None if detail else "webapp.user-detail missing (blocked, challenge, or empty webpage)",
    }


def method_fetch_urllib(profile_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        "Accept-Language": "en-US,en;q=0.9",
    }
    if cookies:
        headers.update(netscape_cookie_header(cookies, profile_url))

    req = urllib.request.Request(profile_url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            html = resp.read().decode("utf-8", errors="replace")
            final_url = resp.geturl()
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": f"HTTP {exc.code}: {short(str(exc))}"}
    except urllib.error.URLError as exc:
        return {"ok": False, "error": short(str(exc.reason))}

    scope = parse_universal_scope(html)
    detail = scope.get("webapp.user-detail") if isinstance(scope.get("webapp.user-detail"), dict) else {}
    login_wall = "/login" in urlparse(final_url).path
    return {
        "ok": bool(detail) and not login_wall,
        "html_bytes": len(html),
        "final_url": final_url,
        "login_wall": login_wall,
        "has_universal_script": "__UNIVERSAL_DATA_FOR_REHYDRATION__" in html,
        "has_sigi": "SIGI_STATE" in html or "sigi-persisted-data" in html,
        "normalized_profile": normalize_profile_detail(detail) if detail else None,
        "error": None
        if detail and not login_wall
        else "no user-detail (likely needs impersonation or cookies)",
    }


def method_fetch_curl_cffi(profile_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    try:
        from curl_cffi import requests as cffi_requests
    except ImportError:
        return {"ok": False, "skipped": True, "error": "curl_cffi not installed (pip install curl_cffi)"}

    headers = {"Accept-Language": "en-US,en;q=0.9"}
    if cookies:
        headers.update(netscape_cookie_header(cookies, profile_url))
    try:
        resp = cffi_requests.get(
            profile_url,
            headers=headers,
            impersonate="chrome131",
            timeout=60,
        )
    except Exception as exc:  # noqa: BLE001 — debug spike
        return {"ok": False, "error": short(str(exc))}

    html = resp.text
    scope = parse_universal_scope(html)
    detail = scope.get("webapp.user-detail") if isinstance(scope.get("webapp.user-detail"), dict) else {}
    return {
        "ok": bool(detail),
        "status_code_http": resp.status_code,
        "html_bytes": len(html),
        "normalized_profile": normalize_profile_detail(detail) if detail else None,
        "error": None if detail else "webapp.user-detail missing",
    }


def method_ytdlp_video(video_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    args = ["-J", "--no-playlist", "--no-warnings", "--skip-download"]
    if cookies:
        args += ["--cookies", str(cookies)]
    args.append(video_url)
    proc = run_ytdlp(args)
    if proc.returncode != 0:
        return {"ok": False, "error": short(proc.stderr or f"exit {proc.returncode}")}
    info = json.loads(proc.stdout)
    return {"ok": True, "normalized": normalize_ytdlp_video(info), "key_count": len(info)}


def method_ytdlp_video_webpage(video_url: str, cookies: pathlib.Path | None) -> dict[str, Any]:
    try:
        from yt_dlp import YoutubeDL
        from yt_dlp.extractor.tiktok import TikTokIE
    except ImportError as exc:
        return {"ok": False, "error": f"yt_dlp Python package missing: {exc}"}

    video_id = video_url.rstrip("/").split("/")[-1]
    opts: dict[str, Any] = {"quiet": True, "no_warnings": True, "skip_download": True}
    if cookies:
        opts["cookiefile"] = str(cookies)

    with YoutubeDL(opts) as ydl:
        ie = TikTokIE(ydl)
        video_data, status = ie._extract_web_data_and_status(video_url, video_id, fatal=False)  # noqa: SLF001

    item = video_data if isinstance(video_data, dict) else {}
    normalized = normalize_video_item(item) if item else None
    return {
        "ok": bool(item),
        "status": status,
        "normalized_item_struct": normalized,
        "item_keys": sorted(item.keys())[:30] if item else [],
        "error": None if item else "itemStruct missing from webapp.video-detail",
    }


def method_parse_html_file(html: str) -> dict[str, Any]:
    scope = parse_universal_scope(html)
    profile = scope.get("webapp.user-detail")
    video_detail = scope.get("webapp.video-detail")
    out: dict[str, Any] = {"scope_key_count": len(scope)}
    if isinstance(profile, dict):
        out["normalized_profile"] = normalize_profile_detail(profile)
    if isinstance(video_detail, dict):
        item = traverse(video_detail, "itemInfo", "itemStruct")
        if isinstance(item, dict):
            out["normalized_video"] = normalize_video_item(item)
        out["video_status_code"] = video_detail.get("statusCode")
    sigi = parse_sigi_state(html)
    if sigi:
        out["sigi_top_keys"] = sorted(sigi.keys())[:15]
    return out


def save_fixtures(out_dir: pathlib.Path, label: str, payload: dict[str, Any]) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{label}.json"
    path.write_text(
        json.dumps(redact_json_blob(payload), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def print_section(title: str) -> None:
    print(f"\n{'=' * 72}")
    print(title)
    print("=" * 72)


def run_profile_spike(profile_url: str, cookies: pathlib.Path | None, out_dir: pathlib.Path | None) -> dict[str, Any]:
    results: dict[str, Any] = {"profile_url": profile_url}
    methods = [
        ("ytdlp_playlist_shell", lambda: method_ytdlp_playlist_shell(profile_url, cookies)),
        ("ytdlp_profile_end1", lambda: method_ytdlp_profile_info_json(profile_url, cookies)),
        ("ytdlp_impersonate_webpage", lambda: method_ytdlp_webpage(profile_url, cookies)),
        ("urllib_plain", lambda: method_fetch_urllib(profile_url, cookies)),
        ("curl_cffi_chrome", lambda: method_fetch_curl_cffi(profile_url, cookies)),
    ]

    for name, fn in methods:
        print_section(f"PROFILE · {name}")
        try:
            result = fn()
        except Exception as exc:  # noqa: BLE001
            result = {"ok": False, "error": short(str(exc))}
        results[name] = result
        if result.get("skipped"):
            print(f"  skipped: {result.get('error')}")
            continue
        print(f"  ok: {result.get('ok')}")
        if result.get("error"):
            print(f"  note: {result['error']}")
        if result.get("normalized_profile"):
            print("  normalized:", json.dumps(result["normalized_profile"], ensure_ascii=False))
        else:
            for key in ("top_level_keys", "playlist_count", "html_bytes", "shell_playlist_count"):
                if key in result:
                    print(f"  {key}: {result[key]}")
        if out_dir is not None and result.get("normalized_profile"):
            save_fixtures(out_dir, f"profile_{name}", result)

    return results


def run_video_spike(
    video_url: str | None,
    cookies: pathlib.Path | None,
    out_dir: pathlib.Path | None,
) -> dict[str, Any] | None:
    if not video_url:
        return None

    results: dict[str, Any] = {"video_url": video_url}
    methods = [
        ("ytdlp_dump_json", lambda: method_ytdlp_video(video_url, cookies)),
        ("ytdlp_item_struct", lambda: method_ytdlp_video_webpage(video_url, cookies)),
    ]

    ytdlp_norm: dict[str, Any] | None = None
    web_norm: dict[str, Any] | None = None

    for name, fn in methods:
        print_section(f"VIDEO · {name}")
        try:
            result = fn()
        except Exception as exc:  # noqa: BLE001
            result = {"ok": False, "error": short(str(exc))}
        results[name] = result
        print(f"  ok: {result.get('ok')}")
        if result.get("error"):
            print(f"  note: {result['error']}")
        norm = result.get("normalized") or result.get("normalized_item_struct")
        if norm:
            print("  normalized:", json.dumps(norm, ensure_ascii=False))
        if name == "ytdlp_dump_json" and result.get("normalized"):
            ytdlp_norm = result["normalized"]
        if name == "ytdlp_item_struct" and result.get("normalized_item_struct"):
            web_norm = result["normalized_item_struct"]
        if out_dir is not None and norm:
            save_fixtures(out_dir, f"video_{name}", result)

    if ytdlp_norm and web_norm:
        print_section("VIDEO · ytdlp vs webapp.itemStruct")
        comparison = compare_video_sources(ytdlp_norm, web_norm)
        results["comparison"] = comparison
        for field, row in comparison.items():
            mark = "✓" if row.get("match") else "≠"
            print(f"  {mark} {field}: yt-dlp={row.get('ytdlp')!r}  web={row.get('webapp_item_struct')!r}")
        if out_dir is not None:
            save_fixtures(out_dir, "video_comparison", comparison)

    return results


def recommend_profile_methods(results: dict[str, Any]) -> list[str]:
    order = []
    for name in ("ytdlp_impersonate_webpage", "curl_cffi_chrome", "urllib_plain"):
        row = results.get(name, {})
        if row.get("ok") and row.get("normalized_profile"):
            order.append(name)
    if not order:
        order.append("none — all profile HTML parsers failed; try cookies or wait out IP block")
    return order


def main() -> int:
    parser = argparse.ArgumentParser(description="Spike TikTok profile/video metadata fetch paths")
    parser.add_argument("--profile", help="Profile URL (@handle)")
    parser.add_argument("--video", help="Optional companion video URL for comparison")
    parser.add_argument("--targets", default=str(TARGETS_FILE), help="File with profile URL on first line, optional video on second")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--no-cookies", action="store_true")
    group.add_argument("--cookies", type=pathlib.Path)
    parser.add_argument("--save-fixtures", action="store_true", help="Write redacted JSON under out/<slug>/")
    parser.add_argument("--summary-out", type=pathlib.Path, help="Write combined JSON summary")
    args = parser.parse_args()

    if not ensure_ytdlp():
        return 1

    profile_url = args.profile
    video_url = args.video
    if not profile_url:
        urls = load_urls(pathlib.Path(args.targets))
        if not urls:
            print(f"No URLs in {args.targets}")
            return 1
        profile_url = urls[0]
        if len(urls) > 1 and not video_url:
            video_url = urls[1]

    cookies = resolve_cookies(args.cookies, use_default=not args.no_cookies)
    print(f"profile: {profile_url}")
    print(f"video:   {video_url or '(none)'}")
    print(f"cookies: {cookies or 'none (anonymous)'}")

    out_dir = None
    if args.save_fixtures:
        out_dir = DEFAULT_OUT / slug_for_url(profile_url)
        print(f"fixtures: {out_dir}")

    summary: dict[str, Any] = {
        "profile_url": profile_url,
        "video_url": video_url,
        "cookies": str(cookies) if cookies else None,
    }

    summary["profile"] = run_profile_spike(profile_url, cookies, out_dir)
    summary["video"] = run_video_spike(video_url, cookies, out_dir)

    winners = recommend_profile_methods(summary["profile"])
    print_section("RECOMMENDATION (profile)")
    print("  Prefer production fetch path(s):", " → ".join(winners))
    print(
        "  yt-dlp playlist shell (scanProfile) does NOT include bio/followers; "
        "use webapp.user-detail from HTML (yt-dlp impersonate or curl_cffi + cookies)."
    )

    if summary.get("video"):
        print_section("RECOMMENDATION (video)")
        print(
            "  Post downloads already get rich metadata via yt-dlp --dump-json (getMetadata). "
            "HTML webapp.video-detail itemStruct is useful to validate fields or bypass yt-dlp gaps."
        )
        comp = (summary["video"] or {}).get("comparison") or {}
        mismatches = [k for k, v in comp.items() if not v.get("match")]
        if mismatches:
            print(f"  Field mismatches in this run: {', '.join(mismatches)}")
        elif comp:
            print("  yt-dlp and itemStruct agree on compared fields for this URL.")

    summary["recommendation"] = {"profile_methods": winners}

    summary_path = args.summary_out or (out_dir / "probe_summary.json" if out_dir else None)
    if summary_path:
        summary_path.parent.mkdir(parents=True, exist_ok=True)
        summary_path.write_text(json.dumps(redact_json_blob(summary), indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\nWrote summary: {summary_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())