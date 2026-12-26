"""Probe yt-dlp metadata for the public, private and invalid URLs in test_urls.

Test script for private_fallback_test only. Runs the same call that getMetadata()
in backend/providers/shared.js makes in production:
    yt-dlp --dump-json --skip-download --no-warnings [--cookies FILE] URL
Read-only: nothing is downloaded.

Cookies: like production, data/cookies.txt is passed when it exists and is not
empty. Use --no-cookies to probe anonymously, or --cookies FILE for another file.

Usage:  python test_ytdlp_probe.py
        python test_ytdlp_probe.py --no-cookies
        python test_ytdlp_probe.py --cookies path/to/cookies.txt
        python test_ytdlp_probe.py --raw          # save stdout/stderr to out/
"""

import argparse
import json
import pathlib
import re
import shutil
import subprocess
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
URL_FILE = HERE / "test_urls"
COOKIES_FILE = REPO / "data" / "cookies.txt"
OUT_DIR = HERE / "out"
TIMEOUT_S = 120

URL_LINE_RE = re.compile(r"^\s*(public|private|invalid|unavailable)\s*[:,]\s*(https?://\S+)")

# Patterns are the ones the private-video rescue plan uses to decide a post is
# private. Extend them here first, then copy the change into the backend.
PRIVATE_POST_RE = re.compile(
    r"You do not have permission to view this post|private (video|post)", re.I
)
ACCOUNT_PRIVATE_RE = re.compile(r"account is private", re.I)
# Seen for an invalid test URL: TikTok blocks the IP, so this says nothing about the post.
IP_BLOCKED_RE = re.compile(r"IP address is blocked", re.I)
UNAVAILABLE_RE = re.compile(r"not available|unavailable|HTTP Error 404|not found", re.I)


def load_urls(path):
    """Return (expected, url) pairs from the top of the test_urls file."""
    urls = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip().lower().startswith("expectations"):
            break
        match = URL_LINE_RE.match(line)
        if match:
            urls.append((match.group(1), match.group(2)))
    return urls


def classify(returncode, stderr):
    if returncode == 0:
        return "ok"
    text = stderr.strip()
    if PRIVATE_POST_RE.search(text):
        return "private_post"
    if ACCOUNT_PRIVATE_RE.search(text):
        return "account_private"
    if IP_BLOCKED_RE.search(text):
        return "ip_blocked"
    if UNAVAILABLE_RE.search(text):
        return "unavailable"
    return "other_error"


def run_probe(url, cookies):
    args = ["yt-dlp", "--dump-json", "--skip-download", "--no-warnings"]
    if cookies:
        args += ["--cookies", str(cookies)]
    args.append(url)
    proc = subprocess.run(args, capture_output=True, timeout=TIMEOUT_S)
    return (
        proc.returncode,
        proc.stdout.decode("utf-8", errors="replace"),
        proc.stderr.decode("utf-8", errors="replace"),
    )


def short(text, limit=300):
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit] + "..."


def save_raw(index, expected, stdout, stderr):
    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / f"ytdlp_{expected}_{index}.stdout.json").write_text(stdout, encoding="utf-8")
    (OUT_DIR / f"ytdlp_{expected}_{index}.stderr.txt").write_text(stderr, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--urls", default=str(URL_FILE))
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--no-cookies", action="store_true")
    group.add_argument("--cookies")
    parser.add_argument("--raw", action="store_true")
    args = parser.parse_args()

    if not shutil.which("yt-dlp"):
        print("yt-dlp is not on PATH")
        return 1

    cookies = None
    if not args.no_cookies:
        candidate = pathlib.Path(args.cookies) if args.cookies else COOKIES_FILE
        if candidate.exists() and candidate.stat().st_size > 0:
            cookies = candidate
    print(f"cookies: {cookies if cookies else 'none (anonymous)'}\n")

    rows = []
    for index, (expected, url) in enumerate(load_urls(pathlib.Path(args.urls)), 1):
        print(f"=== expected: {expected} | {url}")
        try:
            code, stdout, stderr = run_probe(url, cookies)
        except subprocess.TimeoutExpired:
            print(f"    result: timeout after {TIMEOUT_S}s\n")
            rows.append((expected, "timeout", url))
            continue

        result = classify(code, stderr)
        print(f"    exit: {code}")
        print(f"    result: {result}")
        if result == "ok":
            info = json.loads(stdout)
            print(f"    title: {info.get('title')!r}")
            print(f"    uploader: {info.get('uploader')!r}  duration: {info.get('duration')}")
        else:
            print(f"    stderr: {short(stderr)}")
        print()

        if args.raw:
            save_raw(index, expected, stdout, stderr)
        rows.append((expected, result, url))

    print("=== summary")
    print(f"{'expected':<10}{'result':<18}url")
    for expected, result, url in rows:
        print(f"{expected:<10}{result:<18}{url}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
