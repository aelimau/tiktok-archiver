import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDate } from '../utils/format';
import { requestJson } from '../utils/api';
import { displaySource, fallbackThumb, isGroupedMedia, resolvePageNavigation } from '../utils/media';
import ArchiveFilters, { PROFILE_MEDIA_TYPE_OPTIONS } from './archive/ArchiveFilters';
import ArchiveViewer from './archive/ArchiveViewer';
import Icon from './ui/Icon';
import Button from './ui/Button';
import Alert from './ui/Alert';
import EmptyState from './ui/EmptyState';

const SKELETON_ITEMS = Array.from({ length: 12 }, (_, index) => index);

function mediaIcon(type) {
  if (isGroupedMedia(type)) return 'photo_library';
  if (type === 'audio') return 'music_note';
  if (type === 'image') return 'image';
  return 'play_arrow';
}

const MediaGrid = memo(function MediaGrid({ posts, density, openPost }) {
  return (
        <div className={`media-grid density-${density}`}>
          {posts.map((post) => (
            <article key={post.id} className="media-card">
              <button type="button" className="media-open" onClick={() => void openPost(post)}>
                <span className="media-thumbnail-wrapper">
                  <img
                    src={post.thumbnail_path ? `/media/${post.thumbnail_path}` : fallbackThumb(post.type)}
                    alt={post.title || post.description || post.id}
                    className="media-thumbnail"
                    loading="lazy"
                    decoding="async"
                    onError={(event) => {
                      event.currentTarget.src = fallbackThumb(post.type);
                    }}
                  />
                  <span className="media-open-glyph"><Icon name={mediaIcon(post.type)} filled /></span>
                  <span className={`media-badge ${post.type}`}>{post.type}</span>
                </span>
                <span className="media-info">
                  <span className="media-author">{displaySource(post.channel_id)}</span>
                  <strong>{post.title || post.description || 'Untitled media'}</strong>
                  <span className="media-meta"><span>Posted {formatDate(post.upload_date)}</span><span>Archived {formatDate(post.downloaded_at)}</span></span>
                </span>
              </button>
              {!isGroupedMedia(post.type) ? (
                <a className="card-download-btn visible" href={`/api/posts/${post.id}/download`} title="Download media" aria-label={`Download ${post.title || post.description || 'media'}`} download><Icon name="download" size={20} /></a>
              ) : null}
            </article>
          ))}
        </div>
  );
});

// source: '' for the whole archive; 'profile' or 'likes' for one profile's tab.
export default function MediaBrowser({ onNavigateToDownload, channelId = '', source = '' }) {
  const [posts, setPosts] = useState([]);
  const [channels, setChannels] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const mediaController = useRef(null);
  const [limit, setLimit] = useState(36);
  const [search, setSearch] = useState('');
  const [selectedChannels, setSelectedChannels] = useState([]);
  const [selectedType, setSelectedType] = useState('');
  const [sort, setSort] = useState('upload_date');
  const [direction, setDirection] = useState('desc');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [missingThumbnail, setMissingThumbnail] = useState(false);
  const [density, setDensity] = useState('compact');
  const [activePost, setActivePost] = useState(null);
  const [mediaFiles, setMediaFiles] = useState([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [slideIndex, setSlideIndex] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [randomLoading, setRandomLoading] = useState(false);
  const [randomError, setRandomError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const openRequestId = useRef(0);

  const requestedPage = pendingNavigation?.page ?? page;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const activePostIndex = activePost
    ? posts.findIndex((post) => post.id === activePost.id)
    : -1;
  const canNavigatePrevious = !loading && !pendingNavigation && activePostIndex >= 0
    && (activePostIndex > 0 || page > 1);
  const canNavigateNext = !loading && !pendingNavigation && activePostIndex >= 0
    && (activePostIndex < posts.length - 1 || page < totalPages);
  const queryString = useMemo(() => {
    const params = new URLSearchParams({
      page: requestedPage,
      limit,
      sort,
      direction,
      search: searchQuery,
      channel_id: channelId || selectedChannels.join(','),
      type: selectedType,
      source,
      date_from: dateFrom,
      date_to: dateTo,
      missing_thumbnail: missingThumbnail ? '1' : '',
    });
    return params.toString();
  }, [requestedPage, limit, sort, direction, searchQuery, channelId, source, selectedChannels, selectedType, dateFrom, dateTo, missingThumbnail]);

  const openPost = useCallback(async (post) => {
    mediaController.current?.abort();
    const controller = new AbortController();
    mediaController.current = controller;
    const requestId = openRequestId.current + 1;
    openRequestId.current = requestId;
    setActivePost(post);
    setMediaFiles([]);
    setSlideIndex(0);
    const needsMediaDetail = isGroupedMedia(post.type) || post.type === 'video';
    setMediaLoading(needsMediaDetail);
    if (!needsMediaDetail) return;
    try {
      const data = await requestJson(`/api/posts/${post.id}`, { signal: controller.signal }, 'Failed to load media files');
      if (requestId !== openRequestId.current) return;
      setMediaFiles(data.media || []);
      if (data.post) {
        setActivePost((current) => (current?.id === data.post.id ? { ...current, ...data.post } : current));
      }
    } catch (requestError) {
      if (requestId !== openRequestId.current) return;
      setError(requestError.message);
    } finally {
      if (requestId === openRequestId.current) setMediaLoading(false);
    }
  }, []);

  useEffect(() => () => {
    openRequestId.current += 1;
    mediaController.current?.abort();
  }, []);

  const closePost = () => {
    mediaController.current?.abort();
    openRequestId.current += 1;
    setPendingNavigation(null);
    setActivePost(null);
    setMediaFiles([]);
    setMediaLoading(false);
  };

  const handlePrevious = () => {
    if (!activePost || pendingNavigation || loading) return;
    const index = posts.findIndex((post) => post.id === activePost.id);
    if (index < 0) return;
    if (index > 0) void openPost(posts[index - 1]);
    else if (page > 1) {
      const targetPage = page - 1;
      setPendingNavigation({ edge: 'last', page: targetPage });
      setError('');
    }
  };

  const handleNext = () => {
    if (!activePost || pendingNavigation || loading) return;
    const index = posts.findIndex((post) => post.id === activePost.id);
    if (index < 0) return;
    if (index < posts.length - 1) void openPost(posts[index + 1]);
    else if (page < totalPages) {
      const targetPage = page + 1;
      setPendingNavigation({ edge: 'first', page: targetPage });
      setError('');
    }
  };

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    requestJson(`/api/posts?${queryString}`, { signal: controller.signal }, 'Failed to load archive')
      .then((data) => {
        if (!current) return;
        const nextPosts = data.posts || [];
        if (pendingNavigation) {
          setPendingNavigation(null);
          if (!nextPosts.length) {
            setError('No more posts on this page. Close the viewer to refresh the archive.');
            return;
          }
          void openPost(resolvePageNavigation(pendingNavigation, requestedPage, nextPosts));
        }
        setPage(requestedPage);
        setPosts(nextPosts);
        setTotal(data.total || 0);
      })
      .catch((requestError) => {
        if (current) {
          setError(requestError.message);
          setPendingNavigation(null);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [queryString, refreshKey]);

  useEffect(() => {
    if (channelId) return;
    let current = true;
    requestJson('/api/channels', {}, 'Failed to load profiles')
      .then((data) => {
        if (current) setChannels(Array.isArray(data) ? data : []);
      })
      .catch((requestError) => {
        if (current) setError(requestError.message);
      });
    return () => {
      current = false;
    };
  }, [channelId]);

  useEffect(() => {
    if (search === searchQuery) return;
    const timer = setTimeout(() => {
      setSearchQuery(search);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, searchQuery]);

  useEffect(() => {
    setPage(1);
  }, [selectedChannels, selectedType, sort, direction, dateFrom, dateTo, missingThumbnail, limit]);

  const toggleChannel = (id) => {
    setSelectedChannels((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  };

  const clearFilters = () => {
    setSearch('');
    setSelectedChannels([]);
    setSelectedType('');
    setSort('upload_date');
    setDirection('desc');
    setDateFrom('');
    setDateTo('');
    setMissingThumbnail(false);
    setPage(1);
  };

  const openRandom = async () => {
    if (randomLoading) return;
    setRandomLoading(true);
    setRandomError('');
    try {
      const params = new URLSearchParams({
        search: searchQuery,
        channel_id: channelId || selectedChannels.join(','),
        type: selectedType || 'video',
        source,
        date_from: dateFrom,
        date_to: dateTo,
        missing_thumbnail: missingThumbnail ? '1' : '',
      });
      const post = await requestJson(
        `/api/posts/random?${params}`,
        {},
        'Could not pick a random archive item',
      );
      await openPost(post);
    } catch (requestError) {
      setRandomError(requestError.message);
    } finally {
      setRandomLoading(false);
    }
  };

  return (
    <div className="archive-console">
      {error ? (
        <Alert
          tone="error"
          action={<Button variant="text" onClick={() => setRefreshKey((value) => value + 1)}>Try again</Button>}
        >
          {error}
        </Alert>
      ) : null}
      {randomError ? (
        <Alert
          tone="error"
          action={<Button variant="text" onClick={() => setRandomError('')}>Dismiss</Button>}
        >
          {randomError}
        </Alert>
      ) : null}
      <ArchiveFilters
        search={search}
        setSearch={setSearch}
        filtersOpen={filtersOpen}
        setFiltersOpen={setFiltersOpen}
        selectedType={selectedType}
        setSelectedType={setSelectedType}
        mediaTypes={source ? PROFILE_MEDIA_TYPE_OPTIONS : undefined}
        selectedChannels={selectedChannels}
        toggleChannel={toggleChannel}
        channels={channels}
        sort={sort}
        setSort={setSort}
        direction={direction}
        setDirection={setDirection}
        limit={limit}
        setLimit={setLimit}
        missingThumbnail={missingThumbnail}
        setMissingThumbnail={setMissingThumbnail}
        dateFrom={dateFrom}
        setDateFrom={setDateFrom}
        dateTo={dateTo}
        setDateTo={setDateTo}
        density={density}
        setDensity={setDensity}
        clearFilters={clearFilters}
        onRandom={openRandom}
        randomLoading={randomLoading}
      />

      <div className="archive-results-meta" role="status" aria-atomic="true">
        <span>{loading ? 'Updating archive…' : `${total.toLocaleString()} archived item${total === 1 ? '' : 's'}`}</span>
        <span>Page {page} of {totalPages}</span>
      </div>

      {loading ? (
        <div className={`media-grid density-${density}`} aria-label="Loading archive" aria-busy="true">
          {SKELETON_ITEMS.map((item) => (
            <div className="media-card media-card-skeleton" key={item} aria-hidden="true">
              <span className="skeleton-thumbnail" />
              <span className="skeleton-copy"><i /><i /><i /></span>
            </div>
          ))}
        </div>
      ) : error && posts.length === 0 ? null : posts.length === 0 ? (
        <EmptyState
          icon="video_library"
          title={channelId ? 'No archived media found for this profile' : 'No media found'}
          actions={(
            <>
              <Button variant="outlined" onClick={clearFilters}>Clear filters</Button>
              {onNavigateToDownload ? <Button variant="filled" onClick={onNavigateToDownload}>Add a download</Button> : null}
            </>
          )}
        >
          <p>{channelId ? 'Try clearing the filters. Downloaded posts from this profile will appear here as they are archived.' : 'Try clearing the current filters, or add a TikTok link to start filling your private archive.'}</p>
        </EmptyState>
      ) : (
        <MediaGrid posts={posts} density={density} openPost={openPost} />
      )}

      {totalPages > 1 ? (
        <nav className="pagination-controls" aria-label="Archive pages">
          <Button variant="outlined" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
          <span className="pagination-label">{page} / {totalPages}</span>
          <Button variant="outlined" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
        </nav>
      ) : null}

      {activePost ? (
        <ArchiveViewer
          post={activePost}
          mediaFiles={mediaFiles}
          loading={mediaLoading}
          navigating={Boolean(pendingNavigation)}
          error={error}
          slideIndex={slideIndex}
          setSlideIndex={setSlideIndex}
          onClose={closePost}
          onViewProfile={channelId === activePost.channel_id ? closePost : undefined}
          onPrevious={handlePrevious}
          onNext={handleNext}
          canPrevious={canNavigatePrevious}
          canNext={canNavigateNext}
          position={Math.max(1, ((page - 1) * limit) + activePostIndex + 1)}
          positionLabel={activePostIndex < 0 ? 'Random pick' : null}
          pageSize={total}
        />
      ) : null}
    </div>
  );
}
