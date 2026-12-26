"""musicaldown.com page fetch + media download (mirrors backend/musicaldown.js)."""

from __future__ import annotations

import json
import re
from pathlib import Path

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
)
IMPERSONATE = "chrome124"
HOME_URL = "https://musicaldown.com/en"
DOWNLOAD_URL = "https://musicaldown.com/download"
VERIFY_URL = "https://musicaldown.com/verify"
REFERER = "https://musicaldown.com/"

VIDEO_EVENTS = {
    "hd": "hd_download_click",
    "normal": "mp4_download_click",
    "watermark": "watermark_download_click",
}


class MusicaldownError(RuntimeError):
    pass


def fetch_page(tiktok_url: str) -> dict:
    from curl_cffi import requests as cffi_requests

    session = cffi_requests.Session(impersonate=IMPERSONATE)
    home = session.get(
        HOME_URL,
        headers={
            "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
            "accept-language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
            "user-agent": USER_AGENT,
        },
        timeout=30,
    )
    if home.status_code != 200:
        raise MusicaldownError(f"musicaldown homepage HTTP {home.status_code}")

    ajax_headers = {
        "X-Requested-With": "XMLHttpRequest",
        "Origin": "https://musicaldown.com",
        "Referer": HOME_URL,
        "Accept": "application/json",
        "User-Agent": USER_AGENT,
    }
    token_resp = session.post(
        VERIFY_URL,
        data={"action": "token", "lang": "en"},
        headers=ajax_headers,
        timeout=30,
    )
    if token_resp.status_code != 200:
        raise MusicaldownError(f"musicaldown verify (token) HTTP {token_resp.status_code}")
    token = token_resp.json().get("token")
    if not token:
        raise MusicaldownError("musicaldown verify returned no token")

    submit_resp = session.post(
        VERIFY_URL,
        data={"action": "submit", "url": tiktok_url, "lang": "en", "token": token},
        headers=ajax_headers,
        timeout=60,
    )
    if submit_resp.status_code == 403:
        token_resp = session.post(
            VERIFY_URL,
            data={"action": "token", "lang": "en", "retry": "1"},
            headers=ajax_headers,
            timeout=30,
        )
        token = token_resp.json().get("token") if token_resp.status_code == 200 else None
        if not token:
            raise MusicaldownError("musicaldown verify (retry token) failed")
        submit_resp = session.post(
            VERIFY_URL,
            data={"action": "submit", "url": tiktok_url, "lang": "en", "token": token},
            headers=ajax_headers,
            timeout=60,
        )
    if submit_resp.status_code != 200:
        raise MusicaldownError(f"musicaldown verify (submit) HTTP {submit_resp.status_code}")
    ticket = submit_resp.json().get("ticket")
    if not ticket:
        raise MusicaldownError("musicaldown verify returned no ticket")

    post = session.post(
        DOWNLOAD_URL,
        data={"url": tiktok_url, "lang": "en", "token": token, "ticket": ticket},
        headers={
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
            "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
            "Content-Type": "application/x-www-form-urlencoded",
            "Origin": "https://musicaldown.com",
            "Referer": HOME_URL,
            "User-Agent": USER_AGENT,
        },
        timeout=60,
        allow_redirects=True,
    )
    return {"status": post.status_code, "finalUrl": post.url, "html": post.text}


def decode_href(href: str | None) -> str:
    return (href or "").replace("&amp;", "&").strip()


def parse_video_links(html: str) -> dict[str, str]:
    links: dict[str, str] = {}
    for quality, event in VIDEO_EVENTS.items():
        match = re.search(rf'href="([^"]+)"[^>]*data-event="{event}"', html, re.I)
        if match:
            links[quality] = decode_href(match.group(1))
    return links


def download_media_url(media_url: str, output_path: Path) -> int:
    from curl_cffi import requests as cffi_requests

    response = cffi_requests.get(
        media_url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "*/*",
            "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8,de;q=0.7",
            "Accept-Encoding": "identity",
            "Referer": REFERER,
        },
        impersonate=IMPERSONATE,
        timeout=120,
        allow_redirects=True,
    )
    if response.status_code >= 400:
        raise MusicaldownError(f"musicaldown media HTTP {response.status_code}")
    output_path.write_bytes(response.content)
    return len(response.content)


def save_links_json(path: Path, links: dict[str, str]) -> None:
    path.write_text(json.dumps(links, indent=2), encoding="utf-8")