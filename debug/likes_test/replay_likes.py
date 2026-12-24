"""Replay the TikTok web requests captured in 'MY PROFILE.mm'.

Test script for likes_test only. It makes read-only GET requests and writes
raw responses to likes_test/out/. Nothing outside likes_test is touched.

Usage:  python replay_likes.py
"""

import json
import pathlib
import re
import sys
import urllib.error
import urllib.request

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = pathlib.Path(__file__).resolve().parent
MM_FILE = HERE / "MY PROFILE.mm"
OUT_DIR = HERE / "out"
OUT_DIR.mkdir(exist_ok=True)

# The .mm file stores Windows cmd "Copy as cURL" output, where ^ escapes characters.
CURL_RE = re.compile(r'curl --url \^"(https://[^\n]*?)\^"')
REFERER_RE = re.compile(r'referer: https://www\.tiktok\.com/\^@([\w.]+)\^"')
UA_RE = re.compile(r'user-agent: (.*?)\^"')


def unescape(value: str) -> str:
    return value.replace("^", "")


def load_requests(path: pathlib.Path):
    text = path.read_text(encoding="utf-8")
    found = []
    for match in CURL_RE.finditer(text):
        url = unescape(match.group(1))
        next_match = CURL_RE.search(text, match.end())
        block = text[match.end(): next_match.start() if next_match else len(text)]

        ref = REFERER_RE.search(block)
        handle = ref.group(1) if ref else "unknown"
        ua = UA_RE.search(block)
        endpoint = url.split("?", 1)[0].replace("https://www.tiktok.com", "").strip("/")

        found.append({
            "label": f"{endpoint.replace('/', '_')}__{handle}",
            "url": url,
            "referer": f"https://www.tiktok.com/@{handle}",
            "user_agent": unescape(ua.group(1)) if ua else "Mozilla/5.0",
        })
    return found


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


def summarize(body: str):
    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return {"json": False, "body_bytes": len(body), "body_head": body[:160]}, None

    if not isinstance(data, dict):
        return {"json": True, "type": type(data).__name__}, data

    items = data.get("itemList") or []
    summary = {
        "json": True,
        "top_keys": sorted(data.keys())[:30],
        "statusCode": data.get("statusCode"),
        "statusMsg": data.get("statusMsg"),
        "items": len(items),
        "hasMore": data.get("hasMore"),
        "cursor": data.get("cursor"),
        "first_ids": [str(i.get("id")) for i in items[:3]],
        "sample_descs": [
            ((i.get("desc") or "")[:60] + f"  (by @{(i.get('author') or {}).get('uniqueId')})")
            for i in items[:3]
        ],
    }
    return summary, data


def main():
    requests_found = load_requests(MM_FILE)
    print(f"found {len(requests_found)} captured requests in MY PROFILE.mm")

    for req in requests_found:
        print(f"\n=== {req['label']}")
        status, body = fetch(req["url"], req["referer"], req["user_agent"])
        print(f"HTTP {status}, {len(body)} bytes")
        (OUT_DIR / f"{req['label']}.json").write_text(body, encoding="utf-8")

        summary, data = summarize(body)
        print(json.dumps(summary, ensure_ascii=False, indent=2))

        # Paging test: change only the cursor to the value the server returned.
        # If this returns new items, the signature (X-Bogus) does not pin the cursor.
        if isinstance(data, dict) and data.get("hasMore") and data.get("cursor") is not None:
            next_url = re.sub(
                r"([?&])cursor=[^&]*",
                lambda m: f"{m.group(1)}cursor={data['cursor']}",
                req["url"],
                count=1,
            )
            status2, body2 = fetch(next_url, req["referer"], req["user_agent"])
            (OUT_DIR / f"{req['label']}__page2.json").write_text(body2, encoding="utf-8")
            summary2, data2 = summarize(body2)
            page1_ids = set(i.get("id") for i in (data.get("itemList") or []))
            page2_ids = set(i.get("id") for i in ((data2 or {}).get("itemList") or []))
            print(f"-- page 2 (cursor changed) HTTP {status2}, "
                  f"new items: {len(page2_ids - page1_ids)}, overlap: {len(page2_ids & page1_ids)}")
            print(json.dumps(summary2, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
