#!/usr/bin/env python3
"""
Resolve TikTok share/export URLs to canonical @username/video links.

Supports TikTok data-export style JSON and plain-text Like List files.
Uses server-rendered HTML (no browser): __UNIVERSAL_DATA_FOR_REHYDRATION__.
"""

from __future__ import annotations

import argparse
import json
import re
import signal
import sys
import time
from http.cookiejar import MozillaCookieJar
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import Enum
from pathlib import Path
from typing import Any, Callable

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

VIDEO_ID_RE = re.compile(r"/video/(\d+)")
TIKTOK_HOST_RE = re.compile(
    r"^https?://(?:www\.)?(?:tiktokv?\.com|tiktok\.com)/",
    re.IGNORECASE,
)
REHYDRATION_RE = re.compile(
    r'<script\s+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>',
    re.DOTALL | re.IGNORECASE,
)

DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

RESOLVED_KEY_FOR = {
    "Link": "ResolvedLink",
    "link": "resolvedLink",
}

FAIL_KEY_FOR = {
    "Link": "ResolveError",
    "link": "resolveError",
}

PROGRESS_VERSION = 1
DEFAULT_CHECKPOINT_EVERY = 25


class GracefulExit(Exception):
    """Raised when the user requests shutdown (Ctrl+C)."""


class Status(str, Enum):
    OK = "ok"
    SKIPPED = "skipped"
    NOT_TIKTOK = "not_tiktok"
    NO_VIDEO_ID = "no_video_id"
    HTTP_ERROR = "http_error"
    PARSE_ERROR = "parse_error"
    NOT_FOUND = "not_found"
    NO_AUTHOR = "no_author"


@dataclass
class ResolveOutcome:
    video_id: str | None
    username: str | None = None
    canonical_url: str | None = None
    status: Status = Status.SKIPPED
    detail: str = ""

    @property
    def ok(self) -> bool:
        return self.status == Status.OK


def format_failure(outcome: ResolveOutcome) -> str:
    if outcome.detail:
        return outcome.detail
    return outcome.status.value.replace("_", " ")


@dataclass
class Stats:
    total_refs: int = 0
    unique_ids: int = 0
    resolved: int = 0
    failed: int = 0
    skipped: int = 0
    cache_hits: int = 0


@dataclass
class Logger:
    verbose: bool = True
    use_color: bool = True

    def _write(self, prefix: str, message: str, color: str | None = None) -> None:
        if color and self.use_color:
            codes = {
                "dim": "\033[2m",
                "green": "\033[32m",
                "yellow": "\033[33m",
                "red": "\033[31m",
                "cyan": "\033[36m",
                "reset": "\033[0m",
            }
            prefix = f"{codes.get(color, '')}{prefix}{codes['reset']}"
        print(f"{prefix} {message}", flush=True)

    def info(self, message: str) -> None:
        if self.verbose:
            ts = datetime.now().strftime("%H:%M:%S")
            self._write(f"[{ts}]", message, "dim")

    def step(self, message: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self._write(f"[{ts}]", message, "cyan")

    def success(self, message: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self._write(f"[{ts}]", message, "green")

    def warn(self, message: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self._write(f"[{ts}]", message, "yellow")

    def error(self, message: str) -> None:
        ts = datetime.now().strftime("%H:%M:%S")
        self._write(f"[{ts}]", message, "red")

    def always(self, message: str) -> None:
        print(message, flush=True)


@dataclass
class ShutdownCoordinator:
    """Handles SIGINT/SIGTERM and runs registered save hooks once."""

    log: Logger
    requested: bool = False
    force_next: bool = False
    _save_hooks: list[Callable[[], None]] = field(default_factory=list)

    def clear_save_hooks(self) -> None:
        self._save_hooks.clear()

    def register_save_hook(self, hook: Callable[[], None]) -> None:
        self._save_hooks.append(hook)

    def check(self) -> None:
        if self.requested:
            raise GracefulExit()

    def on_signal(self, signum: int, _frame: Any) -> None:
        name = signal.Signals(signum).name
        if self.requested or self.force_next:
            self.log.error(f"Forced exit ({name})")
            raise SystemExit(128 + signum)
        self.requested = True
        self.log.warn(
            f"Interrupt ({name}) — finishing current step, then saving "
            f"(press again to quit immediately)"
        )

    def install_handlers(self) -> None:
        signal.signal(signal.SIGINT, self.on_signal)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, self.on_signal)

    def persist(self, *, reason: str) -> None:
        for hook in self._save_hooks:
            hook()
        if reason:
            self.log.info(f"Progress saved ({reason})")


def input_fingerprint(path: Path) -> dict[str, Any]:
    stat = path.stat()
    return {
        "path": str(path.resolve()),
        "mtime": stat.st_mtime,
        "size": stat.st_size,
    }


def fingerprints_match(stored: dict[str, Any] | None, current: dict[str, Any]) -> bool:
    if not stored:
        return False
    return (
        stored.get("path") == current["path"]
        and stored.get("mtime") == current["mtime"]
        and stored.get("size") == current["size"]
    )


@dataclass
class FileProgress:
    path: Path
    input_fp: dict[str, Any]
    output_path: Path
    unique_ids_total: int = 0
    unique_ids_done: int = 0
    refs_resolved: int = 0
    refs_failed: int = 0
    refs_skipped: int = 0
    cache_hits: int = 0
    fetches: int = 0
    last_video_id: str | None = None
    status: str = "in_progress"
    started_at: str = ""
    updated_at: str = ""

    @classmethod
    def load(cls, path: Path) -> FileProgress | None:
        if not path.is_file():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        if raw.get("version") != PROGRESS_VERSION:
            return None
        return cls(
            path=path,
            input_fp=raw.get("input") or {},
            output_path=Path(raw.get("output") or "."),
            unique_ids_total=int(raw.get("unique_ids_total") or 0),
            unique_ids_done=int(raw.get("unique_ids_done") or 0),
            refs_resolved=int(raw.get("refs_resolved") or 0),
            refs_failed=int(raw.get("refs_failed") or 0),
            refs_skipped=int(raw.get("refs_skipped") or 0),
            cache_hits=int(raw.get("cache_hits") or 0),
            fetches=int(raw.get("fetches") or 0),
            last_video_id=raw.get("last_video_id"),
            status=raw.get("status") or "in_progress",
            started_at=raw.get("started_at") or "",
            updated_at=raw.get("updated_at") or "",
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "version": PROGRESS_VERSION,
            "input": self.input_fp,
            "output": str(self.output_path.resolve()),
            "status": self.status,
            "started_at": self.started_at,
            "updated_at": self.updated_at,
            "unique_ids_total": self.unique_ids_total,
            "unique_ids_done": self.unique_ids_done,
            "refs_resolved": self.refs_resolved,
            "refs_failed": self.refs_failed,
            "refs_skipped": self.refs_skipped,
            "cache_hits": self.cache_hits,
            "fetches": self.fetches,
            "last_video_id": self.last_video_id,
        }

    def save(self) -> None:
        self.updated_at = datetime.now(UTC).isoformat(timespec="seconds").replace(
            "+00:00",
            "Z",
        )
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(self.path.suffix + ".tmp")
        tmp.write_text(
            json.dumps(self.to_dict(), indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        tmp.replace(self.path)


def default_progress_path(input_path: Path) -> Path:
    return input_path.with_name(f"{input_path.stem}.resolve-progress.json")


def extract_video_id(url: str) -> str | None:
    match = VIDEO_ID_RE.search(url)
    return match.group(1) if match else None


def is_tiktok_url(url: str) -> bool:
    return bool(TIKTOK_HOST_RE.match(url.strip()))


def canonical_url_for(username: str, video_id: str) -> str:
    return f"https://www.tiktok.com/@{username}/video/{video_id}"


def interruptible_sleep(
    seconds: float,
    shutdown: ShutdownCoordinator | None,
) -> None:
    if seconds <= 0:
        return
    remaining = seconds
    while remaining > 0:
        if shutdown:
            shutdown.check()
        step = min(0.25, remaining)
        time.sleep(step)
        remaining -= step


def attach_netscape_cookies(
    session: requests.Session,
    cookie_path: Path,
    log: Logger,
    *,
    ignore_expires: bool,
) -> None:
    """Load a Netscape-format cookie file exported from a browser or extension."""
    if not cookie_path.is_file():
        raise FileNotFoundError(f"Cookie file not found: {cookie_path}")

    jar = MozillaCookieJar()
    try:
        jar.load(
            str(cookie_path),
            ignore_discard=True,
            ignore_expires=ignore_expires,
        )
    except OSError as exc:
        raise OSError(
            f"Could not parse cookie file (Netscape format, tab-separated): "
            f"{cookie_path}"
        ) from exc

    session.cookies = jar

    all_cookies = list(jar)
    tiktok_cookies = [
        cookie
        for cookie in all_cookies
        if "tiktok" in cookie.domain.lower()
    ]
    log.step(
        f"Cookies loaded from {cookie_path} "
        f"({len(all_cookies)} total, {len(tiktok_cookies)} tiktok-related)"
    )
    if ignore_expires:
        log.info("Cookie expiry ignored (--cookies-ignore-expires)")
    if not all_cookies:
        log.warn(
            "Cookie file is empty or unreadable — expected Netscape format "
            "(see README)"
        )
    elif not tiktok_cookies:
        log.warn(
            "No .tiktok.com cookies found; file may be for another site or domain"
        )
    elif log.verbose:
        names = ", ".join(sorted({c.name for c in tiktok_cookies})[:12])
        suffix = "…" if len({c.name for c in tiktok_cookies}) > 12 else ""
        log.info(f"TikTok cookie names: {names}{suffix}")


def create_session(timeout: float) -> requests.Session:
    session = requests.Session()
    retry = Retry(
        total=3,
        backoff_factor=0.6,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=("GET",),
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update(
        {
            "User-Agent": DEFAULT_UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
        }
    )
    session.request_timeout = timeout  # type: ignore[attr-defined]
    return session


def parse_author_from_html(html: str, video_id: str) -> tuple[str | None, str]:
    match = REHYDRATION_RE.search(html)
    if not match:
        return None, "rehydration script not found in HTML"

    try:
        payload = json.loads(match.group(1))
    except json.JSONDecodeError as exc:
        return None, f"invalid JSON in rehydration script: {exc}"

    scope = payload.get("__DEFAULT_SCOPE__") or {}
    detail = scope.get("webapp.video-detail") or {}
    status_code = detail.get("statusCode")
    item_info = detail.get("itemInfo") or {}
    item = item_info.get("itemStruct") or {}

    if status_code not in (None, 0) and not item:
        return None, f"video unavailable (statusCode={status_code})"

    author = item.get("author") or {}
    username = author.get("uniqueId") or author.get("unique_id")
    if not username:
        return None, "author uniqueId missing in itemStruct"

    item_id = str(item.get("id") or video_id)
    if item_id != video_id:
        return username, f"warning: item id {item_id} differs from requested {video_id}"

    return username, ""


def fetch_and_resolve(
    session: requests.Session,
    video_id: str,
    timeout: float,
) -> ResolveOutcome:
    page_url = f"https://www.tiktok.com/@/video/{video_id}"
    try:
        response = session.get(page_url, timeout=timeout)
    except requests.RequestException as exc:
        return ResolveOutcome(
            video_id=video_id,
            status=Status.HTTP_ERROR,
            detail=str(exc),
        )

    if response.status_code != 200:
        return ResolveOutcome(
            video_id=video_id,
            status=Status.HTTP_ERROR,
            detail=f"HTTP {response.status_code}",
        )

    username, note = parse_author_from_html(response.text, video_id)
    if not username:
        status = Status.NOT_FOUND if "unavailable" in note else Status.PARSE_ERROR
        return ResolveOutcome(
            video_id=video_id,
            status=status,
            detail=note,
        )

    return ResolveOutcome(
        video_id=video_id,
        username=username,
        canonical_url=canonical_url_for(username, video_id),
        status=Status.OK,
        detail=note,
    )


def load_cache(path: Path | None) -> dict[str, dict[str, Any]]:
    if not path or not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return {}


def save_cache(path: Path | None, cache: dict[str, dict[str, Any]]) -> None:
    if not path:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(cache, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    tmp.replace(path)


def write_json_atomic(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    tmp.replace(path)


def write_text_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def outcome_from_cache_entry(entry: dict[str, Any]) -> ResolveOutcome:
    return ResolveOutcome(
        video_id=entry.get("video_id"),
        username=entry.get("username"),
        canonical_url=entry.get("canonical_url"),
        status=Status(entry.get("status", Status.SKIPPED.value)),
        detail=entry.get("detail") or "",
    )


def cache_entry_from_outcome(outcome: ResolveOutcome) -> dict[str, Any]:
    return {
        "video_id": outcome.video_id,
        "username": outcome.username,
        "canonical_url": outcome.canonical_url,
        "status": outcome.status.value,
        "detail": outcome.detail,
        "updated_at": datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z"),
    }


@dataclass
class UrlRef:
    label: str
    original_url: str
    apply: Callable[[ResolveOutcome], None]


def collect_from_json(data: Any, path: str = "$") -> list[UrlRef]:
    refs: list[UrlRef] = []

    def walk(node: Any, node_path: str) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                child_path = f"{node_path}.{key}"
                if (
                    key in RESOLVED_KEY_FOR
                    and isinstance(value, str)
                    and value.strip()
                ):
                    url = value.strip()
                    source_key = key

                    def make_apply(
                        parent: dict[str, Any],
                        src_key: str,
                    ) -> Callable[[ResolveOutcome], None]:
                        resolved_key = RESOLVED_KEY_FOR[src_key]
                        error_key = FAIL_KEY_FOR[src_key]

                        def apply(outcome: ResolveOutcome) -> None:
                            if outcome.ok:
                                parent[resolved_key] = outcome.canonical_url
                                parent.pop(error_key, None)
                            else:
                                parent.pop(resolved_key, None)
                                parent[error_key] = format_failure(outcome)

                        return apply

                    refs.append(
                        UrlRef(
                            label=child_path,
                            original_url=url,
                            apply=make_apply(node, source_key),
                        )
                    )
                else:
                    walk(value, child_path)
        elif isinstance(node, list):
            for index, item in enumerate(node):
                walk(item, f"{node_path}[{index}]")

    walk(data, path)
    return refs


@dataclass
class TextBlock:
    start: int
    end: int
    lines: list[str]
    link_line_index: int | None
    url: str | None


def parse_text_blocks(text: str) -> list[TextBlock]:
    lines = text.splitlines()
    blocks: list[TextBlock] = []
    block_start: int | None = None
    block_lines: list[str] = []

    def flush(end_index: int) -> None:
        nonlocal block_start, block_lines
        if not block_lines:
            return
        link_idx: int | None = None
        url: str | None = None
        for i, line in enumerate(block_lines):
            match = re.match(r"^Link:\s*(\S+)\s*$", line, re.IGNORECASE)
            if match:
                link_idx = i
                url = match.group(1).strip()
                break
        blocks.append(
            TextBlock(
                start=block_start or 0,
                end=end_index,
                lines=list(block_lines),
                link_line_index=link_idx,
                url=url,
            )
        )
        block_start = None
        block_lines = []

    for index, line in enumerate(lines):
        if line.strip() == "":
            if block_lines:
                flush(index)
            continue
        if not block_lines:
            block_start = index
        block_lines.append(line)

    if block_lines:
        flush(len(lines))

    return blocks


def collect_from_text(text: str) -> tuple[list[UrlRef], list[TextBlock]]:
    blocks = parse_text_blocks(text)
    refs: list[UrlRef] = []

    for block_index, block in enumerate(blocks):
        if not block.url:
            continue
        label = f"block[{block_index + 1}]"

        def upsert_block_line(prefix: str, value: str, b: TextBlock) -> None:
            pl = prefix.lower()
            line = f"{prefix}: {value}"
            for i, existing in enumerate(b.lines):
                if existing.lower().startswith(f"{pl}:"):
                    b.lines[i] = line
                    return
            insert_at = (b.link_line_index or 0) + 1
            b.lines.insert(insert_at, line)

        def remove_block_line(prefix: str, b: TextBlock) -> None:
            pl = prefix.lower()
            b.lines[:] = [
                line
                for line in b.lines
                if not line.lower().startswith(f"{pl}:")
            ]

        def make_apply(b: TextBlock) -> Callable[[ResolveOutcome], None]:
            def apply(outcome: ResolveOutcome) -> None:
                if outcome.ok:
                    remove_block_line("Resolve error", b)
                    upsert_block_line("Resolved", outcome.canonical_url or "", b)
                else:
                    remove_block_line("Resolved", b)
                    upsert_block_line("Resolve error", format_failure(outcome), b)

            return apply

        refs.append(
            UrlRef(
                label=label,
                original_url=block.url,
                apply=make_apply(block),
            )
        )

    return refs, blocks


def detect_input_kind(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".json":
        return "json"
    return "text"


def default_output_path(input_path: Path) -> Path:
    return input_path.with_name(f"{input_path.stem}.resolved{input_path.suffix}")


def resolve_all(
    refs: list[UrlRef],
    session: requests.Session,
    cache: dict[str, dict[str, Any]],
    delay: float,
    timeout: float,
    log: Logger,
    stats: Stats,
    *,
    shutdown: ShutdownCoordinator | None = None,
    file_progress: FileProgress | None = None,
    cache_path: Path | None = None,
    checkpoint_every: int = DEFAULT_CHECKPOINT_EVERY,
    on_checkpoint: Callable[[], None] | None = None,
) -> dict[str, ResolveOutcome]:
    stats.total_refs = len(refs)

    by_id: dict[str, list[UrlRef]] = {}
    for ref in refs:
        if not is_tiktok_url(ref.original_url):
            stats.skipped += 1
            log.warn(f"{ref.label} skip (not a TikTok URL): {ref.original_url}")
            ref.apply(
                ResolveOutcome(
                    video_id=None,
                    status=Status.NOT_TIKTOK,
                    detail="not a TikTok URL",
                )
            )
            continue
        video_id = extract_video_id(ref.original_url)
        if not video_id:
            stats.skipped += 1
            log.warn(f"{ref.label} skip (no video id): {ref.original_url}")
            ref.apply(
                ResolveOutcome(
                    video_id=None,
                    status=Status.NO_VIDEO_ID,
                    detail="no video id in URL",
                )
            )
            continue
        by_id.setdefault(video_id, []).append(ref)

    stats.unique_ids = len(by_id)
    if file_progress:
        file_progress.unique_ids_total = stats.unique_ids

    outcomes: dict[str, ResolveOutcome] = {}
    position = 0
    steps_since_checkpoint = 0

    def sync_progress() -> None:
        if not file_progress:
            return
        file_progress.unique_ids_done = position
        file_progress.refs_resolved = stats.resolved
        file_progress.refs_failed = stats.failed
        file_progress.refs_skipped = stats.skipped
        file_progress.cache_hits = stats.cache_hits

    def maybe_checkpoint(*, force: bool = False) -> None:
        nonlocal steps_since_checkpoint
        sync_progress()
        if not force and steps_since_checkpoint < checkpoint_every:
            return
        if file_progress:
            file_progress.save()
        if cache_path:
            save_cache(cache_path, cache)
        if on_checkpoint:
            on_checkpoint()
        steps_since_checkpoint = 0

    for video_id, id_refs in by_id.items():
        if shutdown:
            shutdown.check()

        position += 1
        prefix = f"({position}/{stats.unique_ids})"
        from_cache = False

        if video_id in cache:
            outcome = outcome_from_cache_entry(cache[video_id])
            stats.cache_hits += 1
            from_cache = True
            outcomes[video_id] = outcome
            if outcome.ok:
                stats.resolved += len(id_refs)
                log.info(
                    f"{prefix} CACHE HIT {video_id} -> @{outcome.username} "
                    f"({len(id_refs)} ref(s))"
                )
                for ref in id_refs:
                    ref.apply(outcome)
            else:
                stats.failed += len(id_refs)
                log.warn(
                    f"{prefix} CACHE HIT {video_id} prior failure: "
                    f"{format_failure(outcome)}"
                )
                for ref in id_refs:
                    ref.apply(outcome)
        else:
            log.step(f"{prefix} FETCH {video_id} …")
            outcome = fetch_and_resolve(session, video_id, timeout)
            outcomes[video_id] = outcome
            cache[video_id] = cache_entry_from_outcome(outcome)
            if file_progress:
                file_progress.fetches += 1

            if outcome.ok:
                stats.resolved += len(id_refs)
                log.success(
                    f"{prefix} OK {video_id} -> {outcome.canonical_url} "
                    f"({len(id_refs)} ref(s))"
                )
                if outcome.detail:
                    log.warn(f"{prefix} note: {outcome.detail}")
                for ref in id_refs:
                    ref.apply(outcome)
            else:
                stats.failed += len(id_refs)
                log.error(
                    f"{prefix} FAIL {video_id} [{outcome.status.value}] "
                    f"{format_failure(outcome)}"
                )
                for ref in id_refs:
                    ref.apply(outcome)

        if file_progress:
            file_progress.last_video_id = video_id
            sync_progress()

        steps_since_checkpoint += 1
        maybe_checkpoint()

        if not from_cache and delay > 0 and position < stats.unique_ids:
            if shutdown:
                shutdown.check()
            log.info(f"{prefix} sleep {delay:.2f}s")
            interruptible_sleep(delay, shutdown)

    maybe_checkpoint(force=True)
    return outcomes


def render_text_output(text: str, blocks: list[TextBlock]) -> str:
    out_lines: list[str] = []
    source_lines = text.splitlines()
    cursor = 0
    for block in blocks:
        while cursor < block.start:
            out_lines.append(source_lines[cursor])
            cursor += 1
        out_lines.extend(block.lines)
        cursor = block.end
        if cursor < len(source_lines) and source_lines[cursor].strip() == "":
            out_lines.append("")
            cursor += 1
    while cursor < len(source_lines):
        out_lines.append(source_lines[cursor])
        cursor += 1
    body = "\n".join(out_lines)
    if text.endswith("\n"):
        body += "\n"
    return body


def init_file_progress(
    input_path: Path,
    output_path: Path,
    progress_path: Path,
    log: Logger,
    *,
    use_progress: bool,
    fresh: bool,
) -> FileProgress | None:
    if not use_progress:
        return None

    if fresh and progress_path.is_file():
        progress_path.unlink()
        log.info(f"Cleared progress file: {progress_path}")

    fingerprint = input_fingerprint(input_path)
    loaded = FileProgress.load(progress_path)

    if loaded and fingerprints_match(loaded.input_fp, fingerprint):
        if loaded.status == "completed":
            log.info(
                f"Prior run completed ({loaded.unique_ids_done} unique IDs); "
                "re-running will use cache for speed"
            )
        elif loaded.unique_ids_done > 0:
            log.step(
                f"Resuming: {loaded.unique_ids_done}/"
                f"{loaded.unique_ids_total or '?'} unique video IDs "
                f"({loaded.refs_resolved} refs resolved)"
            )
        loaded.output_path = output_path
        loaded.status = "in_progress"
        return loaded

    if loaded and not fingerprints_match(loaded.input_fp, fingerprint):
        log.warn("Existing progress ignored (input file changed)")

    now = datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")
    return FileProgress(
        path=progress_path,
        input_fp=fingerprint,
        output_path=output_path,
        started_at=now,
        status="in_progress",
    )


def process_json_file(
    input_path: Path,
    output_path: Path,
    session: requests.Session,
    cache: dict[str, dict[str, Any]],
    cache_path: Path | None,
    delay: float,
    timeout: float,
    log: Logger,
    stats: Stats,
    *,
    shutdown: ShutdownCoordinator | None = None,
    file_progress: FileProgress | None = None,
    checkpoint_every: int = DEFAULT_CHECKPOINT_EVERY,
) -> None:
    log.step(f"Loading JSON: {input_path}")
    data = json.loads(input_path.read_text(encoding="utf-8"))
    refs = collect_from_json(data)
    log.info(f"Found {len(refs)} link field(s) in JSON")

    def write_output() -> None:
        write_json_atomic(output_path, data)

    if shutdown:
        shutdown.clear_save_hooks()

        def emergency_save() -> None:
            if file_progress:
                file_progress.status = "interrupted"
                file_progress.save()
            if cache_path:
                save_cache(cache_path, cache)
            write_output()

        shutdown.register_save_hook(emergency_save)

    resolve_all(
        refs,
        session,
        cache,
        delay,
        timeout,
        log,
        stats,
        shutdown=shutdown,
        file_progress=file_progress,
        cache_path=cache_path,
        checkpoint_every=checkpoint_every,
        on_checkpoint=write_output,
    )

    if file_progress:
        file_progress.status = "completed"
        file_progress.save()

    log.step(f"Writing JSON: {output_path}")
    write_output()


def process_text_file(
    input_path: Path,
    output_path: Path,
    session: requests.Session,
    cache: dict[str, dict[str, Any]],
    cache_path: Path | None,
    delay: float,
    timeout: float,
    log: Logger,
    stats: Stats,
    *,
    shutdown: ShutdownCoordinator | None = None,
    file_progress: FileProgress | None = None,
    checkpoint_every: int = DEFAULT_CHECKPOINT_EVERY,
) -> None:
    log.step(f"Loading text: {input_path}")
    text = input_path.read_text(encoding="utf-8")
    refs, blocks = collect_from_text(text)
    log.info(f"Found {len(refs)} link block(s) in text file")

    def write_output() -> None:
        write_text_atomic(output_path, render_text_output(text, blocks))

    if shutdown:
        shutdown.clear_save_hooks()

        def emergency_save() -> None:
            if file_progress:
                file_progress.status = "interrupted"
                file_progress.save()
            if cache_path:
                save_cache(cache_path, cache)
            write_output()

        shutdown.register_save_hook(emergency_save)

    resolve_all(
        refs,
        session,
        cache,
        delay,
        timeout,
        log,
        stats,
        shutdown=shutdown,
        file_progress=file_progress,
        cache_path=cache_path,
        checkpoint_every=checkpoint_every,
        on_checkpoint=write_output,
    )

    if file_progress:
        file_progress.status = "completed"
        file_progress.save()

    log.step(f"Writing text: {output_path}")
    write_output()


def print_summary(
    log: Logger,
    stats: Stats,
    output_path: Path,
    cache_path: Path | None,
    progress_path: Path | None = None,
    *,
    interrupted: bool = False,
) -> None:
    log.always("")
    log.always("=" * 60)
    log.always("Summary")
    log.always("=" * 60)
    log.always(f"  Link references scanned : {stats.total_refs}")
    log.always(f"  Unique video IDs        : {stats.unique_ids}")
    log.always(f"  Resolved references     : {stats.resolved}")
    log.always(f"  Failed references       : {stats.failed}")
    log.always(f"  Skipped references      : {stats.skipped}")
    log.always(f"  Cache hits              : {stats.cache_hits}")
    log.always(f"  Output file             : {output_path}")
    if cache_path:
        log.always(f"  Cache file              : {cache_path}")
    if progress_path:
        log.always(f"  Progress file           : {progress_path}")
    if interrupted:
        log.always("  Run stopped early       : yes (re-run to resume)")
    log.always("=" * 60)


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Resolve TikTok share links (tiktokv.com/share/video/…) to "
            "canonical https://www.tiktok.com/@user/video/… URLs."
        ),
    )
    parser.add_argument(
        "inputs",
        nargs="+",
        type=Path,
        help="Input file(s): TikTok export JSON or Like List .txt",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        help="Output path (only valid with a single input file)",
    )
    parser.add_argument(
        "--cache",
        type=Path,
        default=Path(__file__).with_name(".resolve-cache.json"),
        help="JSON cache of video_id -> resolution (default: .resolve-cache.json)",
    )
    parser.add_argument(
        "--no-cache",
        action="store_true",
        help="Do not read or write the cache file",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=1.0,
        metavar="SECONDS",
        help="Pause between unique video fetches (default: 1.0)",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=30.0,
        metavar="SECONDS",
        help="HTTP timeout per request (default: 30)",
    )
    parser.add_argument(
        "-q",
        "--quiet",
        action="store_true",
        help="Less progress output (summary still printed)",
    )
    parser.add_argument(
        "--no-color",
        action="store_true",
        help="Disable ANSI colors in log output",
    )
    parser.add_argument(
        "-c",
        "--cookies",
        type=Path,
        metavar="FILE",
        help="Netscape-format cookie file (browser export) for authenticated requests",
    )
    parser.add_argument(
        "--cookies-ignore-expires",
        action="store_true",
        help="Send cookies even if the export marks them expired",
    )
    parser.add_argument(
        "--progress",
        type=Path,
        metavar="FILE",
        help="Per-input progress JSON (default: <input>.resolve-progress.json)",
    )
    parser.add_argument(
        "--no-progress",
        action="store_true",
        help="Disable progress files and interrupt checkpoints",
    )
    parser.add_argument(
        "--fresh",
        action="store_true",
        help="Delete existing progress file for each input before starting",
    )
    parser.add_argument(
        "--checkpoint-every",
        type=int,
        default=DEFAULT_CHECKPOINT_EVERY,
        metavar="N",
        help=(
            "Write output + cache + progress every N unique video IDs "
            f"(default: {DEFAULT_CHECKPOINT_EVERY})"
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if len(args.inputs) > 1 and args.output:
        parser.error("--output may only be used with a single input file")

    if args.checkpoint_every < 1:
        parser.error("--checkpoint-every must be at least 1")
    if len(args.inputs) > 1 and args.progress:
        parser.error("--progress may only be used with a single input file")

    use_cache = not args.no_cache
    use_progress = not args.no_progress
    cache_path: Path | None = args.cache if use_cache else None
    cache = load_cache(cache_path) if use_cache else {}

    log = Logger(verbose=not args.quiet, use_color=not args.no_color)
    shutdown = ShutdownCoordinator(log=log)
    shutdown.install_handlers()
    session = create_session(args.timeout)

    log.always("TikTok share link resolver")
    log.always(f"Inputs: {len(args.inputs)} file(s)")
    if cache_path:
        log.info(f"Cache: {cache_path} ({len(cache)} entries loaded)")

    if args.cookies:
        try:
            attach_netscape_cookies(
                session,
                args.cookies,
                log,
                ignore_expires=args.cookies_ignore_expires,
            )
        except OSError as exc:
            log.error(str(exc))
            return 1

    exit_code = 0
    interrupted = False

    try:
        for input_path in args.inputs:
            if not input_path.is_file():
                log.error(f"Input not found: {input_path}")
                exit_code = 1
                continue

            output_path = (
                args.output if args.output else default_output_path(input_path)
            )
            progress_path = (
                args.progress
                if args.progress
                else default_progress_path(input_path)
            )

            kind = detect_input_kind(input_path)
            stats = Stats()

            log.always("")
            log.always("-" * 60)
            log.always(f"Processing ({kind}): {input_path.name}")

            file_progress = init_file_progress(
                input_path,
                output_path,
                progress_path,
                log,
                use_progress=use_progress,
                fresh=args.fresh,
            )

            try:
                if kind == "json":
                    process_json_file(
                        input_path,
                        output_path,
                        session,
                        cache,
                        cache_path,
                        args.delay,
                        args.timeout,
                        log,
                        stats,
                        shutdown=shutdown,
                        file_progress=file_progress,
                        checkpoint_every=args.checkpoint_every,
                    )
                else:
                    process_text_file(
                        input_path,
                        output_path,
                        session,
                        cache,
                        cache_path,
                        args.delay,
                        args.timeout,
                        log,
                        stats,
                        shutdown=shutdown,
                        file_progress=file_progress,
                        checkpoint_every=args.checkpoint_every,
                    )
            except GracefulExit:
                interrupted = True
                shutdown.persist(reason="interrupted by user")
                print_summary(
                    log,
                    stats,
                    output_path,
                    cache_path,
                    progress_path if use_progress else None,
                    interrupted=True,
                )
                return 130
            except (OSError, json.JSONDecodeError) as exc:
                log.error(f"Failed processing {input_path}: {exc}")
                exit_code = 1
                continue

            print_summary(
                log,
                stats,
                output_path,
                cache_path,
                progress_path if use_progress else None,
            )
            if stats.failed > 0:
                exit_code = 1

        if use_cache and cache_path:
            save_cache(cache_path, cache)
            log.info(f"Cache saved ({len(cache)} entries)")

    except SystemExit:
        raise
    finally:
        shutdown.clear_save_hooks()

    return exit_code


if __name__ == "__main__":
    sys.exit(main())