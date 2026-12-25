"""Probe what TikTok returns for posts, likes, and reposts of one profile.

Test script for repost_test only. Makes read-only GET requests, no cookies.
Reports the shape of each response so we can see how an unavailable list
(private or hidden) looks compared with an empty or working one.

Usage:  python test_unavailable.py                 # @aero.labs
        python test_unavailable.py --handle someone
"""

import argparse
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
)
SEC_UID_RE = re.compile(r'"secUid"\s*:\s*"([^"]+)"')

# Same query shape as the captured repost and likes requests.
BASE_QUERY = {
    "aid": "1988",
    "app_name": "tiktok_web",
    "channel": "tiktok_web",
    "device_platform": "web_pc",
    "language": "en",
    "os": "windows",
    "region": "US",
    "count": "30",
    "cursor": "0",
    "from_page": "user",
}

ENDPOINTS = [
    ("posts", "/api/post/item_list/"),
    ("likes", "/api/favorite/item_list/"),
    ("reposts", "/api/repost/item_list/"),
]


def get(url, referer):
    req = urllib.request.Request(url, headers={
        "accept": "*/*",
        "accept-language": "en-US,en;q=0.9",
        "referer": referer,
        "user-agent": USER_AGENT,
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", errors="replace")
    except urllib.error.URLError as err:
        return None, f"URLError: {err.reason}"


def describe(label, status, body):
    print(f"--- {label}: HTTP {status}, {len(body)} bytes")
    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        print("    not JSON, first 200 chars:")
        print("    " + body[:200].replace("\n", " "))
        return
    if not isinstance(data, dict):
        print(f"    JSON {type(data).__name__}")
        return
    items = data.get("itemList") or []
    print(f"    keys: {sorted(data.keys())[:12]}")
    print(f"    statusCode={data.get('statusCode')!r} statusMsg={data.get('statusMsg')!r}")
    print(f"    itemList={len(items)} hasMore={data.get('hasMore')!r}")
    for item in items[:5]:
        author = (item.get("author") or {}).get("uniqueId") or "_"
        print(f"    https://www.tiktok.com/@{author}/video/{item.get('id')}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--handle", default="aero.labs")
    args = parser.parse_args()

    profile_url = f"https://www.tiktok.com/@{args.handle}"
    status, html = get(profile_url, "https://www.tiktok.com/")
    print(f"=== profile page @{args.handle}: HTTP {status}, {len(html)} bytes")
    match = SEC_UID_RE.search(html or "")
    if not match:
        print("    no secUid found in page, cannot query lists")
        return
    sec_uid = match.group(1)
    print(f"    secUid found ({len(sec_uid)} chars)")

    for label, path in ENDPOINTS:
        query = dict(BASE_QUERY, secUid=sec_uid)
        url = f"https://www.tiktok.com{path}?{urllib.parse.urlencode(query)}"
        status, body = get(url, profile_url)
        describe(label, status, body)


if __name__ == "__main__":
    main()
