"""Shared helpers for video quality debugging. Not imported by production code."""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_COOKIES = REPO / "data" / "cookies.txt"
HERE = pathlib.Path(__file__).resolve().parent
DEFAULT_OUT = HERE / "out"

# Keep in sync with backend/yt-dlp-options.js
ARCHIVAL_VIDEO_FORMAT = "bv*+ba/b"

# Former production browser-safe selector (debug comparisons only)
LEGACY_BROWSER_VIDEO_FORMAT = "/".join(
    [
        "bestvideo[vcodec^=h264]+bestaudio[acodec^=aac]",
        "best[vcodec^=h264][acodec^=aac]",
        "bestvideo[vcodec^=h264]+bestaudio",
        "best[vcodec^=h264]",
    ]
)

YTDLP_TIMEOUT_S = 300
URL_LINE_RE = re.compile(r"^\s*(?:\w+\s*[:,]\s*)?(https?://\S+)")


def load_urls(path: pathlib.Path) -> list[str]:
    urls: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.lower().startswith("expectations"):
            break
        match = URL_LINE_RE.match(stripped)
        if match:
            urls.append(match.group(1))
    return urls


def resolve_cookies(
    explicit: pathlib.Path | None,
    *,
    use_default: bool,
) -> pathlib.Path | None:
    if explicit is not None:
        return explicit if explicit.exists() and explicit.stat().st_size > 0 else None
    if not use_default:
        return None
    if DEFAULT_COOKIES.exists() and DEFAULT_COOKIES.stat().st_size > 0:
        return DEFAULT_COOKIES
    return None


def run_ytdlp(args: list[str], timeout: int = YTDLP_TIMEOUT_S) -> subprocess.CompletedProcess[str]:
    full = ["yt-dlp", *args]
    return subprocess.run(
        full,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def ytdlp_probe_info(url: str, cookies: pathlib.Path | None) -> dict:
    args = ["-J", "--no-playlist", "--no-warnings", "--skip-download"]
    if cookies:
        args += ["--cookies", str(cookies)]
    args.append(url)
    proc = run_ytdlp(args)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"yt-dlp exited {proc.returncode}")
    return json.loads(proc.stdout)


def ytdlp_simulate_format(url: str, format_selector: str, cookies: pathlib.Path | None) -> dict:
    args = [
        "-J",
        "--no-playlist",
        "--no-warnings",
        "--skip-download",
        "-f",
        format_selector,
    ]
    if cookies:
        args += ["--cookies", str(cookies)]
    args.append(url)
    proc = run_ytdlp(args)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"yt-dlp format simulation failed ({proc.returncode})")
    data = json.loads(proc.stdout)
    if isinstance(data, list):
        return data[0] if data else {}
    return data


def format_row(fmt: dict) -> dict:
    return {
        "id": fmt.get("format_id"),
        "ext": fmt.get("ext"),
        "resolution": fmt.get("resolution") or f"{fmt.get('width') or '?'}x{fmt.get('height') or '?'}",
        "fps": fmt.get("fps"),
        "vcodec": fmt.get("vcodec"),
        "acodec": fmt.get("acodec"),
        "tbr": fmt.get("tbr"),
        "filesize": fmt.get("filesize") or fmt.get("filesize_approx"),
        "format_note": fmt.get("format_note"),
    }


def human_bytes(size: int | float | None) -> str:
    if size is None:
        return "—"
    size = float(size)
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024 or unit == "GB":
            return f"{size:.1f} {unit}" if unit != "B" else f"{int(size)} B"
        size /= 1024
    return f"{size:.1f} GB"


def ffprobe_stats(path: pathlib.Path) -> dict | None:
    if not shutil.which("ffprobe"):
        return None
    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    if proc.returncode != 0:
        return {"error": (proc.stderr or "ffprobe failed").strip()}
    data = json.loads(proc.stdout)
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    fmt = data.get("format", {})
    bitrate = fmt.get("bit_rate")
    if bitrate is None and video and video.get("bit_rate"):
        bitrate = video.get("bit_rate")
    return {
        "size_bytes": path.stat().st_size,
        "duration_s": float(fmt.get("duration") or 0) or None,
        "container": fmt.get("format_name"),
        "video_codec": video.get("codec_name") if video else None,
        "width": video.get("width") if video else None,
        "height": video.get("height") if video else None,
        "fps": video.get("avg_frame_rate") if video else None,
        "audio_codec": audio.get("codec_name") if audio else None,
        "bit_rate": int(bitrate) if bitrate else None,
    }


def print_format_table(formats: list[dict], title: str) -> None:
    print(f"\n=== {title} ({len(formats)} formats)")
    header = f"{'id':<8}{'res':<12}{'fps':<6}{'vcodec':<14}{'acodec':<10}{'tbr':<8}{'size':<12}note"
    print(header)
    print("-" * len(header))
    for row in formats:
        print(
            f"{str(row['id']):<8}"
            f"{str(row['resolution']):<12}"
            f"{str(row['fps'] or '—'):<6}"
            f"{str(row['vcodec'] or '—'):<14}"
            f"{str(row['acodec'] or '—'):<10}"
            f"{str(row['tbr'] or '—'):<8}"
            f"{human_bytes(row['filesize']):<12}"
            f"{row.get('format_note') or ''}"
        )


def describe_ytdlp_selection(info: dict, label: str) -> None:
    print(f"\n--- yt-dlp would download ({label}) ---")
    if info.get("requested_formats"):
        for part in info["requested_formats"]:
            row = format_row(part)
            print(
                f"  part {row['id']}: {row['resolution']} {row['vcodec']}/{row['acodec']} "
                f"tbr={row['tbr']} size≈{human_bytes(row['filesize'])}"
            )
        merged = info.get("format") or info.get("format_id")
        print(f"  merge note: {merged}")
    else:
        row = format_row(info)
        print(
            f"  {row['id']}: {row['resolution']} {row['vcodec']}/{row['acodec']} "
            f"tbr={row['tbr']} size≈{human_bytes(row['filesize'])} ext={row['ext']}"
        )


def ensure_utf8_stdout() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")