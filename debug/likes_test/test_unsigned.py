"""Check which signing parameters the jana_void likes request actually needs.

For each variant, remove some query parameters from the captured URL and
see whether TikTok still returns items. Read-only GET requests, likes_test only.

Usage:  python test_unsigned.py
"""

import re
import sys

from replay_likes import MM_FILE, fetch, load_requests, summarize

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SIGNING_PARAMS = ["X-Bogus", "X-Gnarly", "X-Dynosaur", "msToken"]


def drop_params(url: str, names) -> str:
    for name in names:
        url = re.sub(rf"&{re.escape(name)}=[^&]*", "", url)
    return url


def main():
    reqs = [r for r in load_requests(MM_FILE) if "jana_void" in r["referer"]]
    if not reqs:
        print("no jana_void request found")
        return
    base = reqs[0]

    variants = {
        "original": base["url"],
        "no X-Bogus": drop_params(base["url"], ["X-Bogus"]),
        "no X-Bogus/X-Gnarly/X-Dynosaur/msToken": drop_params(base["url"], SIGNING_PARAMS),
    }

    for label, url in variants.items():
        status, body = fetch(url, base["referer"], base["user_agent"])
        summary, _ = summarize(body)
        print(f"{label}: HTTP {status}, bytes={len(body)}, "
              f"items={summary.get('items')}, hasMore={summary.get('hasMore')}, "
              f"statusCode={summary.get('statusCode')}")


if __name__ == "__main__":
    main()
