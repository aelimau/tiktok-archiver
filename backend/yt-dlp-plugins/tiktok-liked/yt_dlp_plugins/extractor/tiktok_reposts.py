"""yt-dlp extractor for a TikTok profile's reposted videos.

URL form: https://www.tiktok.com/@<user>/reposts
Lists videos from /api/repost/item_list/ (captured in debug/repost_test),
paged by the server cursor. Shares the paging and profile lookup of the
liked-videos extractor.
"""

from yt_dlp_plugins.extractor.tiktok_liked import TikTokLikedIE


class TikTokRepostsIE(TikTokLikedIE):
    IE_NAME = 'tiktok:reposts'
    _VALID_URL = r'https?://(?:www\.)?tiktok\.com/@(?P<id>[\w.-]+)/reposts/?(?:$|[#?])'
    _API_BASE_URL = 'https://www.tiktok.com/api/repost/item_list/'
    _EXTRA_QUERY = {'from_page': 'user'}
