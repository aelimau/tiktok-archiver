"""Print video URLs from the saved page 1 and page 2 responses (likes_test only)."""

import json
import pathlib
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

OUT = pathlib.Path(__file__).resolve().parent / "out"
PAGES = [
    ("PAGE 1", OUT / "api_favorite_item_list__jana_void.json"),
    ("PAGE 2", OUT / "api_favorite_item_list__jana_void__page2.json"),
]

for label, path in PAGES:
    data = json.loads(path.read_text(encoding="utf-8"))
    items = data.get("itemList") or []
    print(f"=== {label}: {len(items)} items")
    for item in items:
        author = (item.get("author") or {}).get("uniqueId") or "_"
        print(f"https://www.tiktok.com/@{author}/video/{item.get('id')}")
    print()
