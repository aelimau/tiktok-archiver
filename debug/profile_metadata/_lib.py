"""Shared helpers for profile/video metadata spikes. Not imported by production code."""

from __future__ import annotations

import json
import pathlib
import re
import shutil
import subprocess
import sys
from typing import Any
from urllib.parse import urlparse

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_COOKIES = REPO / "data" / "cookies.txt"
HERE = pathlib.Path(__file__).resolve().parent
DEFAULT_OUT = HERE / "out"
PLUGIN_DIR = REPO / "backend" / "yt-dlp-plugins"

YTDLP_TIMEOUT_S = 120
URL_LINE_RE = re.compile(r"^\s*(?:\w+\s*[:,]\s*)?(https?://\S+)")

UNIVERSAL_SCRIPT_RE = re.compile(
    r'<script[^>]+\bid="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(?P<body>\{.*?\})</script>',
    re.DOTALL,
)
SIGI_SCRIPT_RE = re.compile(
    r'<script[^>]+\bid="(?:SIGI_STATE|sigi-persisted-data)"[^>]*>(?P<body>\{.*?\})</script>',
    re.DOTALL,
)

PROFILE_FIELD_PATHS = {
    "display_name": ("userInfo", "user", "nickname"),
    "unique_id": ("userInfo", "user", "uniqueId"),
    "bio": ("userInfo", "user", "signature"),
    "sec_uid": ("userInfo", "user", "secUid"),
    "follower_count": ("userInfo", "stats", "followerCount"),
    "following_count": ("userInfo", "stats", "followingCount"),
    "heart_count": ("userInfo", "stats", "heartCount"),
    "video_count": ("userInfo", "stats", "videoCount"),
    "follower_count_v2": ("userInfo", "statsV2", "followerCount"),
    "heart_count_v2": ("userInfo", "statsV2", "heartCount"),
    "video_count_v2": ("userInfo", "statsV2", "videoCount"),
    "avatar_larger": ("userInfo", "user", "avatarLarger"),
    "status_code": ("statusCode",),
    "is_private_hint": ("statusMsg",),
}

VIDEO_STRUCT_PATHS = {
    "description": ("desc",),
    "create_time": ("createTime",),
    "view_count": ("stats", "playCount"),
    "like_count": ("stats", "diggCount"),
    "comment_count": ("stats", "commentCount"),
    "share_count": ("stats", "shareCount"),
    "save_count": ("stats", "collectCount"),
    "repost_count": ("stats", "repostCount"),
    "author_unique_id": ("author", "uniqueId"),
    "author_nickname": ("author", "nickname"),
    "music_title": ("music", "title"),
}

YTDLP_VIDEO_KEYS = (
    "id",
    "title",
    "description",
    "uploader",
    "channel",
    "channel_id",
    "duration",
    "timestamp",
    "view_count",
    "like_count",
    "comment_count",
    "repost_count",
    "save_count",
)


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
            continue
        if ":" in stripped and stripped.split(":", 1)[0].isalpha():
            _label, rest = stripped.split(":", 1)
            rest = rest.strip()
            if rest.startswith("http"):
                urls.append(rest.split()[0])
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


def netscape_cookie_header(cookie_file: pathlib.Path, url: str) -> dict[str, str]:
    """Build a Cookie header from a Netscape cookie file for one URL."""
    host = (urlparse(url).hostname or "").lower()
    jar: dict[str, str] = {}
    for line in cookie_file.read_text(encoding="utf-8", errors="replace").splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) < 7:
            continue
        domain, _flag, _path, _secure, _expiry, name, value = parts[:7]
        domain = domain.lstrip(".").lower()
        if domain == host or host.endswith("." + domain) or domain.endswith(host):
            jar[name] = value
    if not jar:
        return {}
    return {"Cookie": "; ".join(f"{k}={v}" for k, v in jar.items())}


def run_ytdlp(args: list[str], timeout: int = YTDLP_TIMEOUT_S) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["yt-dlp", *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def traverse(obj: Any, *keys: str | int) -> Any:
    cur = obj
    for key in keys:
        if cur is None:
            return None
        if isinstance(key, int):
            if not isinstance(cur, (list, tuple)) or key >= len(cur):
                return None
            cur = cur[key]
            continue
        if not isinstance(cur, dict):
            return None
        cur = cur.get(key)
    return cur


def pick_paths(source: dict[str, Any], mapping: dict[str, tuple[Any, ...]]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for label, path in mapping.items():
        value = traverse(source, *path) if path else source
        out[label] = value
    return out


def parse_universal_scope(html: str) -> dict[str, Any]:
    match = UNIVERSAL_SCRIPT_RE.search(html)
    if not match:
        return {}
    try:
        payload = json.loads(match.group("body"))
    except json.JSONDecodeError:
        return {}
    scope = payload.get("__DEFAULT_SCOPE__")
    return scope if isinstance(scope, dict) else {}


def parse_sigi_state(html: str) -> dict[str, Any]:
    match = SIGI_SCRIPT_RE.search(html)
    if not match:
        return {}
    try:
        data = json.loads(match.group("body"))
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def normalize_profile_detail(detail: dict[str, Any]) -> dict[str, Any]:
    picked = pick_paths(detail, PROFILE_FIELD_PATHS)
    follower = picked.get("follower_count_v2") or picked.get("follower_count")
    heart = picked.get("heart_count_v2") or picked.get("heart_count")
    videos = picked.get("video_count_v2") or picked.get("video_count")
    status_code = picked.get("status_code")
    return {
        "display_name": picked.get("display_name"),
        "unique_id": picked.get("unique_id"),
        "bio": picked.get("bio"),
        "follower_count": int(follower) if follower is not None else None,
        "following_count": _int_or_none(picked.get("following_count")),
        "heart_count": int(heart) if heart is not None else None,
        "video_count": int(videos) if videos is not None else None,
        "sec_uid": _redact_sec_uid(picked.get("sec_uid")),
        "avatar_url": _redact_url(picked.get("avatar_larger")),
        "status_code": status_code,
        "is_private": status_code == 10222,
        "status_msg": picked.get("is_private_hint"),
    }


def normalize_video_item(item: dict[str, Any]) -> dict[str, Any]:
    picked = pick_paths(item, VIDEO_STRUCT_PATHS)
    return {
        "description": picked.get("description"),
        "create_time": picked.get("create_time"),
        "view_count": _int_or_none(picked.get("view_count")),
        "like_count": _int_or_none(picked.get("like_count")),
        "comment_count": _int_or_none(picked.get("comment_count")),
        "share_count": _int_or_none(picked.get("share_count")),
        "save_count": _int_or_none(picked.get("save_count")),
        "repost_count": _int_or_none(picked.get("repost_count")),
        "author_unique_id": picked.get("author_unique_id"),
        "author_nickname": picked.get("author_nickname"),
        "music_title": picked.get("music_title"),
    }


def normalize_ytdlp_video(info: dict[str, Any]) -> dict[str, Any]:
    return {key: info.get(key) for key in YTDLP_VIDEO_KEYS}


def compare_video_sources(ytdlp: dict[str, Any], web: dict[str, Any]) -> dict[str, Any]:
    pairs = {
        "description": ("description", "description"),
        "view_count": ("view_count", "view_count"),
        "like_count": ("like_count", "like_count"),
        "comment_count": ("comment_count", "comment_count"),
        # yt-dlp exposes TikTok "share" as repost_count; itemStruct uses stats.shareCount
        "repost_or_share": ("repost_count", "share_count"),
        "save_count": ("save_count", "save_count"),
        "uploader_vs_author": ("uploader", "author_unique_id"),
        "channel_vs_nickname": ("channel", "author_nickname"),
    }
    rows: dict[str, Any] = {}
    for label, (left_key, right_key) in pairs.items():
        left = ytdlp.get(left_key)
        right = web.get(right_key)
        rows[label] = {
            "ytdlp": left,
            "webapp_item_struct": right,
            "match": left == right,
        }
    return rows


def _int_or_none(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _redact_sec_uid(value: Any) -> str | None:
    if not value:
        return None
    text = str(value)
    if len(text) <= 12:
        return text
    return text[:8] + "…" + text[-4:]


def _redact_url(value: Any) -> str | None:
    if not value:
        return None
    text = str(value)
    if "?" in text:
        return text.split("?", 1)[0] + "?…"
    return text


def redact_json_blob(data: Any) -> Any:
    """Shallow redaction for saved fixtures."""
    if isinstance(data, dict):
        out: dict[str, Any] = {}
        for key, value in data.items():
            lower = key.lower()
            if lower in {"avatarlarger", "avatarmedium", "avatarthumb"}:
                out[key] = _redact_url(value)
            elif lower in {"secuid", "id"} and isinstance(value, str) and value.startswith("MS4w"):
                out[key] = _redact_sec_uid(value)
            elif lower.endswith("url") and isinstance(value, str) and value.startswith("http"):
                out[key] = _redact_url(value)
            else:
                out[key] = redact_json_blob(value)
        return out
    if isinstance(data, list):
        return [redact_json_blob(item) for item in data[:50]]
    return data


def short(text: str, limit: int = 240) -> str:
    compact = " ".join(text.split())
    return compact if len(compact) <= limit else compact[:limit] + "…"


def ensure_ytdlp() -> bool:
    if not shutil.which("yt-dlp"):
        print("yt-dlp is not on PATH", file=sys.stderr)
        return False
    return True


def slug_for_url(url: str) -> str:
    path = urlparse(url).path.strip("/").replace("@", "").replace("/", "_")
    return path or "target"