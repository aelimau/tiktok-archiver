"""Simulate the TikTok repost list request and print the URLs of reposted videos.

Test script for repost_test only. Makes read-only GET requests.
It replays the "Copy as cURL" request saved in the file 'reposts' (captured
from an incognito, logged-out session). Cookies are not sent.

Usage:  python test_reposts.py                 # page 1, print URLs
        python test_reposts.py --pages 3       # follow the cursor for 3 pages
        python test_reposts.py --raw           # also dump raw JSON to out/
"""

import argparse
import json
import pathlib
import re
import sys
import urllib.error
import urllib.request

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = pathlib.Path(__file__).resolve().parent
CURL_FILE = HERE / "reposts"
OUT_DIR = HERE / "out"

# cmd.exe "Copy as cURL" escapes characters with ^, so strip them.
URL_RE = re.compile(r'curl --url \^"(https://[^\n]*?)\^"')
UA_RE = re.compile(r'user-agent: (.*?)\^"')
REFERER_RE = re.compile(r'referer: (https://www\.tiktok\.com/[^\s^"]*)')


def unescape(value: str) -> str:
    return value.replace("^", "")


def load_capture(path: pathlib.Path):
    text = path.read_text(encoding="utf-8")
    url_match = URL_RE.search(text)
    if not url_match:
        raise SystemExit("No request URL found in 'reposts'")
    ua_match = UA_RE.search(text)
    ref_match = REFERER_RE.search(text)
    return {
        "url": unescape(url_match.group(1)),
        "user_agent": unescape(ua_match.group(1)) if ua_match else "Mozilla/5.0",
        "referer": unescape(ref_match.group(1)) if ref_match else "https://www.tiktok.com/",
    }


def set_cursor(url: str, cursor) -> str:
    return re.sub(r"([?&])cursor=[^&]*", lambda m: f"{m.group(1)}cursor={cursor}", url, count=1)


def fetch(url, referer, user_agent):
    req = urllib.request.Request(url, headers={
        "accept": "*/*",
        "accept-language": "en-US,en;q=0.9",
        "accept-encoding": "identity",
        "referer": referer,
        "user-agent": user_agent,
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", errors="replace")
    except urllib.error.URLError as err:
        return None, f"URLError: {err.reason}"


def video_url(item):
    author = (item.get("author") or {}).get("uniqueId") or "_"
    return f"https://www.tiktok.com/@{author}/video/{item.get('id')}"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pages", type=int, default=1)
    parser.add_argument("--raw", action="store_true")
    args = parser.parse_args()

    capture = load_capture(CURL_FILE)
    if args.raw:
        OUT_DIR.mkdir(exist_ok=True)

    cursor = 0
    seen = set()
    for page in range(1, args.pages + 1):
        url = set_cursor(capture["url"], cursor)
        status, body = fetch(url, capture["referer"], capture["user_agent"])
        print(f"=== page {page} (cursor={cursor}) HTTP {status}, {len(body)} bytes")

        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            print("Not JSON. First 300 chars:")
            print(body[:300])
            break

        if args.raw:
            (OUT_DIR / f"repost_page{page}.json").write_text(body, encoding="utf-8")

        print(f"statusCode={data.get('statusCode')} statusMsg={data.get('statusMsg')!r} "
              f"hasMore={data.get('hasMore')} cursor={data.get('cursor')}")

        items = data.get("itemList") or []
        new = 0
        for item in items:
            vid = str(item.get("id"))
            if vid in seen:
                continue
            seen.add(vid)
            new += 1
            print(video_url(item))
        print(f"-- {len(items)} items, {new} new\n")

        if not data.get("hasMore") or data.get("cursor") is None:
            break
        cursor = data["cursor"]

    print(f"Total unique reposts: {len(seen)}")


if __name__ == "__main__":
    main()
