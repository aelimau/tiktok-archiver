"""Probe musicaldown.com for the public, private and invalid URLs in test_urls.

Test script for private_fallback_test only. Mirrors the musicaldown flow in
backend/musicaldown.js (the MUSICALDOWN_SCRIPT helper, run with curl_cffi):
    1. GET the homepage                              (session cookies)
    2. POST /verify action=token                     -> token
    3. POST /verify action=submit url + token        -> ticket (token retried once on 403)
    4. POST /download url + token + ticket           -> result HTML
Then the same checks as production, in the same order:
    - HTTP status other than 200            -> http_error
    - 'Paste a TikTok video URL here'       -> rejected
    - photo links (parsePhotoLinks rules)   -> photo
    - video links (parseVideoLinks rules)   -> video
    - none of the above                     -> no_links
Extra signals, which production does not read yet:
    - the final URL fragment, e.g. #md-error=105. Both a private and an invalid
      URL redirect to /en#md-error=105 in the runs so far.
    - the "private or removed" toast text. Not found in the saved HTML so far;
      reported as private_toast when there are no download links.

Read-only in intent: no media is downloaded. Requires curl_cffi.
    pip install curl_cffi

Usage:  python test_musicaldown_probe.py
        python test_musicaldown_probe.py --delay 5    # seconds between URLs
        python test_musicaldown_probe.py --raw        # save each result HTML to out/
"""

import argparse
import pathlib
import re
import sys
import time

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = pathlib.Path(__file__).resolve().parent
URL_FILE = HERE / "test_urls"
OUT_DIR = HERE / "out"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
)
IMPERSONATE = "chrome124"
HOME_URL = "https://musicaldown.com/en"
DOWNLOAD_URL = "https://musicaldown.com/download"
VERIFY_URL = "https://musicaldown.com/verify"

REJECT_MARKER = "Paste a TikTok video URL here"
PRIVATE_TOAST_RE = re.compile(r"private or removed", re.I)
VIDEO_EVENTS = {
    "hd": "hd_download_click",
    "normal": "mp4_download_click",
    "watermark": "watermark_download_click",
}
PHOTO_CLASSES = ["btn", "waves-effect", "waves-light", "orange"]
MD_ERROR_RE = re.compile(r"md-error=(\d+)")
URL_LINE_RE = re.compile(r"^\s*(public|private|invalid|unavailable)\s*[:,]\s*(https?://\S+)")


class ProbeError(Exception):
    """A step of the musicaldown flow failed (production throws the same messages)."""


def load_urls(path):
    urls = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip().lower().startswith("expectations"):
            break
        match = URL_LINE_RE.match(line)
        if match:
            urls.append((match.group(1), match.group(2)))
    return urls


def fetch_page(tiktok_url):
    """Same steps and headers as fetchMusicaldownPage / the MUSICALDOWN_SCRIPT helper."""
    from curl_cffi import requests as cffi_requests

    session = cffi_requests.Session(impersonate=IMPERSONATE)
    home = session.get(HOME_URL, headers={
        "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "accept-language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
        "user-agent": USER_AGENT,
    }, timeout=30)
    if home.status_code != 200:
        raise ProbeError(f"musicaldown homepage HTTP {home.status_code}")

    ajax = {
        "X-Requested-With": "XMLHttpRequest",
        "Origin": "https://musicaldown.com",
        "Referer": HOME_URL,
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    token_resp = session.post(VERIFY_URL, data={"action": "token", "lang": "en"},
                              headers=ajax, timeout=30)
    if token_resp.status_code != 200:
        raise ProbeError(f"musicaldown verify (token) HTTP {token_resp.status_code}")
    token = token_resp.json().get("token")
    if not token:
        raise ProbeError("musicaldown verify returned no token")

    submit = session.post(VERIFY_URL, data={
        "action": "submit", "url": tiktok_url, "lang": "en", "token": token,
    }, headers=ajax, timeout=60)
    if submit.status_code == 403:
        token_resp = session.post(VERIFY_URL, data={"action": "token", "lang": "en", "retry": "1"},
                                  headers=ajax, timeout=30)
        token = token_resp.json().get("token") if token_resp.status_code == 200 else None
        if not token:
            raise ProbeError("musicaldown verify (retry token) failed")
        submit = session.post(VERIFY_URL, data={
            "action": "submit", "url": tiktok_url, "lang": "en", "token": token,
        }, headers=ajax, timeout=60)
    if submit.status_code != 200:
        raise ProbeError(f"musicaldown verify (submit) HTTP {submit.status_code}")
    ticket = submit.json().get("ticket")
    if not ticket:
        raise ProbeError("musicaldown verify returned no ticket")

    post = session.post(DOWNLOAD_URL, data={
        "url": tiktok_url,
        "lang": "en",
        "token": token,
        "ticket": ticket,
    }, headers={
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
        "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
        "Content-Type": "application/x-www-form-urlencoded",
        "Origin": "https://musicaldown.com",
        "Referer": HOME_URL,
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-User": "?1",
        "Sec-Fetch-Dest": "document",
        "Upgrade-Insecure-Requests": "1",
        "User-Agent": USER_AGENT,
    }, timeout=60, allow_redirects=True)
    return {"status": post.status_code, "finalUrl": post.url, "html": post.text}


def read_attr(attrs, name):
    match = re.search(rf'\b{name}\s*=\s*"([^"]*)"', attrs, re.I)
    return match.group(1) if match else None


def decode_href(href):
    return (href or "").replace("&amp;", "&").strip()


def parse_video_links(html):
    """Same rules as parseVideoLinks in musicaldown.js."""
    links = {}
    for quality, event in VIDEO_EVENTS.items():
        match = re.search(rf'href="([^"]+)"[^>]*data-event="{event}"', html, re.I)
        if match:
            links[quality] = decode_href(match.group(1))
    return links


def parse_photo_links(html):
    """Same rules as parsePhotoLinks in musicaldown.js."""
    seen = set()
    links = []
    for match in re.finditer(r"<a\b([^>]*)>([\s\S]*?)</a>", html, re.I):
        attrs, inner = match.group(1), match.group(2)
        classes = set((read_attr(attrs, "class") or "").split())
        if not all(name in classes for name in PHOTO_CLASSES):
            continue
        if read_attr(attrs, "data-event"):
            continue
        if re.sub(r"<[^>]+>", "", inner).strip().lower() != "download":
            continue
        href = decode_href(read_attr(attrs, "href"))
        if not href or href in seen:
            continue
        seen.add(href)
        links.append(href)
    return links


def classify(status, html):
    """Same order as planMusicaldownDownload and fetchMusicaldownPage."""
    if status != 200:
        return "http_error", f"HTTP {status}"
    if REJECT_MARKER in html:
        return "rejected", "page asks for a TikTok URL again"
    photos = parse_photo_links(html)
    if photos:
        return "photo", f"{len(photos)} photo links"
    videos = parse_video_links(html)
    if videos:
        return "video", "qualities: " + ", ".join(videos)
    return "no_links", "neither video nor photo download links"


def toast_snippets(html, limit=2, width=120):
    snippets = []
    for match in PRIVATE_TOAST_RE.finditer(html):
        start = max(0, match.start() - width)
        end = min(len(html), match.end() + width)
        snippets.append(" ".join(html[start:end].split()))
        if len(snippets) >= limit:
            break
    return snippets


def save_raw(index, expected, html):
    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / f"musicaldown_{expected}_{index}.html").write_text(html, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--urls", default=str(URL_FILE))
    parser.add_argument("--delay", type=float, default=3.0, help="seconds between URLs")
    parser.add_argument("--raw", action="store_true", help="save each result HTML to out/")
    args = parser.parse_args()

    try:
        import curl_cffi  # noqa: F401
    except ImportError:
        print("curl_cffi is not installed. Run: pip install curl_cffi")
        return 1

    rows = []
    for index, (expected, url) in enumerate(load_urls(pathlib.Path(args.urls)), 1):
        if index > 1:
            time.sleep(args.delay)
        print(f"=== expected: {expected} | {url}")
        try:
            page = fetch_page(url)
        except Exception as error:  # the probe reports every failure and keeps going
            print("    result: error")
            print(f"    detail: {error}\n")
            rows.append((expected, "error", url))
            continue

        result, detail = classify(page["status"], page["html"])
        md_error = MD_ERROR_RE.search(page["finalUrl"])
        toast = PRIVATE_TOAST_RE.search(page["html"]) is not None
        if result == "no_links" and md_error:
            result = f"md_error_{md_error.group(1)}"
        elif toast and result in ("no_links", "rejected"):
            result = "private_toast"

        print(f"    http: {page['status']}  final: {page['finalUrl']}")
        print(f"    result: {result} ({detail})")
        print(f"    md-error fragment: {md_error.group(1) if md_error else 'none'}")
        print(f"    private toast text present: {toast}")
        for snippet in toast_snippets(page["html"]) if toast else []:
            print(f"      ...{snippet}...")
        print()

        if args.raw:
            save_raw(index, expected, page["html"])
        rows.append((expected, result, url))

    print("=== summary")
    print(f"{'expected':<10}{'result':<18}url")
    for expected, result, url in rows:
        print(f"{expected:<10}{result:<18}{url}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
