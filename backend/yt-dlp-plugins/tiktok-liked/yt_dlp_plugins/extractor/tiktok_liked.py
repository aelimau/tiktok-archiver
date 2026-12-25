"""Prototype yt-dlp extractor for a TikTok profile's liked videos.

Test only (likes_test). Loaded with: python -m yt_dlp --plugin-dirs likes_test ...

URL form: https://www.tiktok.com/@<user>/liked
Lists videos from the same endpoint captured in MY PROFILE.mm
(/api/favorite/item_list/), paged by the server cursor.
"""

import itertools

from yt_dlp.extractor.tiktok import TikTokBaseIE, TikTokIE
from yt_dlp.utils import ExtractorError
from yt_dlp.utils.traversal import traverse_obj


class TikTokLikedIE(TikTokBaseIE):
    IE_NAME = 'tiktok:liked'
    _VALID_URL = r'https?://(?:www\.)?tiktok\.com/@(?P<id>[\w.-]+)/liked/?(?:$|[#?])'
    _API_BASE_URL = 'https://www.tiktok.com/api/favorite/item_list/'
    # Extra query parameters for the list endpoint. Subclasses (reposts) override.
    _EXTRA_QUERY = {}
    _PAGE_COUNT = 30

    def _real_extract(self, url):
        user_name = self._match_id(url)
        webpage = self._download_webpage(
            f'https://www.tiktok.com/@{user_name}', user_name,
            'Downloading user webpage', fatal=False, impersonate=True,
            headers=self._generate_blockbuster_headers()) or ''
        detail = traverse_obj(
            self._get_universal_data(webpage, user_name),
            ('webapp.user-detail', {dict})) or {}
        sec_uid = traverse_obj(detail, ('userInfo', 'user', 'secUid', {str}))
        if not sec_uid:
            raise ExtractorError(
                'Could not resolve secUid for this profile', expected=True)
        return self.playlist_result(
            self._entries(sec_uid, user_name), sec_uid, user_name)

    def _entries(self, sec_uid, user_name):
        seen_ids = set()
        cursor = 0
        for page in itertools.count(1):
            response = self._download_json(
                self._API_BASE_URL, user_name, f'Downloading liked page {page}',
                query={
                    'aid': '1988',
                    'app_name': 'tiktok_web',
                    'channel': 'tiktok_web',
                    'count': str(self._PAGE_COUNT),
                    'cursor': cursor,
                    'device_platform': 'web_pc',
                    'language': 'en',
                    'os': 'windows',
                    'region': 'US',
                    'secUid': sec_uid,
                    **self._EXTRA_QUERY,
                })

            for video in traverse_obj(response, ('itemList', lambda _, v: v['id'])):
                video_id = str(video['id'])
                if video_id in seen_ids:
                    continue
                seen_ids.add(video_id)
                author = traverse_obj(video, ('author', 'uniqueId', {str})) or '_'
                webpage_url = self._create_url(author, video_id)
                # Slideshows carry an `imagePost` object in the raw item; regular
                # videos do not. Flat-entry duration is not a reliable signal.
                media_kind = 'slideshow' if video.get('imagePost') else 'video'
                yield self.url_result(
                    webpage_url, TikTokIE,
                    media_kind=media_kind,
                    **self._parse_aweme_video_web(
                        video, webpage_url, video_id, extract_flat=True))

            next_cursor = traverse_obj(response, 'cursor')
            if not traverse_obj(response, 'hasMore') or not next_cursor or str(next_cursor) == str(cursor):
                break
            cursor = next_cursor
