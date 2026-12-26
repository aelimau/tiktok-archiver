import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDate, formatDateTime } from '../../utils/format';
import {
  avatarText,
  displaySource,
  getAvatarTone,
  isGroupedMedia,
  partitionGroupedMedia,
  profileArchiveHref,
  externalPostLinkLabel,
  readableUrl,
} from '../../utils/media';
import Icon from '../ui/Icon';

export default function ArchiveViewer({
  post,
  mediaFiles,
  loading,
  navigating,
  error,
  slideIndex,
  setSlideIndex,
  onClose,
  onViewProfile,
  onPrevious,
  onNext,
  canPrevious,
  canNext,
  position,
  positionLabel,
  pageSize,
}) {
  const authorName = displaySource(post.channel_id);
  const AuthorBadge = onViewProfile ? 'button' : post.channel_id ? 'a' : 'div';
  const authorAction = onViewProfile
    ? { type: 'button', onClick: onViewProfile }
    : post.channel_id ? { href: profileArchiveHref(post.channel_id) } : {};
  const grouped = isGroupedMedia(post.type);
  const { slides, audioTracks } = useMemo(
    () => (grouped
      ? partitionGroupedMedia(mediaFiles)
      : { slides: mediaFiles, audioTracks: [] }),
    [grouped, mediaFiles],
  );
  const slideCount = slides.length;
  const activeMedia = grouped ? slides[slideIndex] : mediaFiles[0];
  const activeMediaPath = grouped ? activeMedia?.path : activeMedia?.path || post.file_path;
  const activeMediaKind = grouped ? activeMedia?.kind : activeMedia?.kind || post.type;
  const activeBrowserPlayable = useMemo(() => {
    if (activeMediaKind !== 'video') return null;
    if (activeMedia?.browser_playable != null) return activeMedia.browser_playable;
    if (post.browser_playable != null) return post.browser_playable;
    return null;
  }, [activeMedia, activeMediaKind, post.browser_playable]);
  const activeVideoCodec = activeMedia?.video_codec ?? post.video_codec ?? null;
  const activeAudioCodec = activeMedia?.audio_codec ?? post.audio_codec ?? null;
  const sourceUrl = post.url?.trim() || '';
  const sourceLinkLabel = sourceUrl ? externalPostLinkLabel(sourceUrl) : '';
  const downloadSummary = useMemo(() => {
    const label = post.download_provider_label || post.download_provider;
    if (!label) return null;
    let main = `Downloaded with ${label}`;
    if (post.musicaldown_quality) main += ` (${post.musicaldown_quality})`;
    return main;
  }, [post.download_provider, post.download_provider_label, post.musicaldown_quality]);
  const downloadAfterFailed = useMemo(() => {
    const failed = post.download_failed_attempts;
    if (!failed?.length) return null;
    const labels = failed
      .map((attempt) => attempt.provider_label || attempt.provider)
      .filter(Boolean)
      .join(', ');
    return labels ? `After ${labels} failed` : null;
  }, [post.download_failed_attempts]);
  const posterSrc = post.thumbnail_path ? `/media/${post.thumbnail_path}` : null;
  const [playbackFailed, setPlaybackFailed] = useState(false);
  useEffect(() => {
    setPlaybackFailed(false);
  }, [activeMediaPath]);
  const showInlineVideo = activeMediaKind === 'video'
    && Boolean(activeMediaPath)
    && activeBrowserPlayable !== false
    && !playbackFailed;
  const showPlaybackFallback = activeMediaKind === 'video'
    && Boolean(activeMediaPath)
    && (activeBrowserPlayable === false || playbackFailed);
  const closeButtonRef = useRef(null);
  const dialogRef = useRef(null);
  const videoRef = useRef(null);
  const swipeStart = useRef(null);
  const activeThumbRef = useRef(null);

  const showPreviousSlide = useCallback(() => {
    if (slideCount > 1) {
      setSlideIndex((value) => (value - 1 + slideCount) % slideCount);
    }
  }, [setSlideIndex, slideCount]);

  const showNextSlide = useCallback(() => {
    if (slideCount > 1) {
      setSlideIndex((value) => (value + 1) % slideCount);
    }
  }, [setSlideIndex, slideCount]);

  const handleViewerPrevious = grouped && slideCount > 1 ? showPreviousSlide : onPrevious;
  const handleViewerNext = grouped && slideCount > 1 ? showNextSlide : onNext;
  const canViewerPrevious = grouped && slideCount > 1 ? true : canPrevious;
  const canViewerNext = grouped && slideCount > 1 ? true : canNext;

  useEffect(() => {
    if (slideIndex >= slideCount && slideCount > 0) setSlideIndex(0);
  }, [slideCount, slideIndex, setSlideIndex]);

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  }, [slideIndex]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab') {
        const focusable = dialogRef.current?.querySelectorAll('a[href], button:not([disabled]), audio[controls], video[controls], summary');
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (event.key === 'ArrowLeft' && canViewerPrevious) handleViewerPrevious();
      if (event.key === 'ArrowRight' && canViewerNext) handleViewerNext();
      if (grouped && slideCount > 1 && event.key === 'ArrowUp') {
        event.preventDefault();
        showPreviousSlide();
      }
      if (grouped && slideCount > 1 && event.key === 'ArrowDown') {
        event.preventDefault();
        showNextSlide();
      }
      if (event.key === ' ' && showInlineVideo && !['A', 'BUTTON', 'AUDIO', 'VIDEO'].includes(document.activeElement?.tagName)) {
        event.preventDefault();
        const video = videoRef.current;
        if (video) {
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canViewerNext, canViewerPrevious, grouped, handleViewerNext, handleViewerPrevious, onClose, showInlineVideo, showNextSlide, showPreviousSlide, slideCount]);

  const handleTouchStart = (event) => {
    if (event.target.closest('button, a, audio, video')) {
      swipeStart.current = null;
      return;
    }
    const touch = event.changedTouches[0];
    swipeStart.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (event) => {
    if (!swipeStart.current) return;
    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - swipeStart.current.x;
    const deltaY = touch.clientY - swipeStart.current.y;
    swipeStart.current = null;
    if (Math.abs(deltaX) < 48 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) return;
    if (deltaX > 0 && canViewerPrevious) handleViewerPrevious();
    else if (deltaX < 0 && canViewerNext) handleViewerNext();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={dialogRef}
        className="modal-container media-modal-container"
        role="dialog"
        aria-modal="true"
        aria-label={`Viewing ${post.title || post.description || 'archived media'}`}
        onClick={(event) => event.stopPropagation()}
      >
        <button ref={closeButtonRef} type="button" className="modal-close-btn" onClick={onClose} aria-label="Close viewer">
          <Icon name="close" />
        </button>
        <div className="media-player-layout">
          <div className="media-viewer-pane" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
            <div className="viewer-context">
              <span role="status">{navigating ? 'Loading page…' : positionLabel || `${position} of ${pageSize}`}</span>
              <span className="viewer-shortcuts">
                {grouped && slideCount > 1 ? '← → slides · ' : positionLabel ? '' : '← → browse · '}
                {showInlineVideo ? 'space play/pause · ' : ''}
                esc close
              </span>
            </div>
            <button
              type="button"
              className="nav-arrow-overlay prev-arrow"
              onClick={handleViewerPrevious}
              disabled={!canViewerPrevious}
              title={grouped && slideCount > 1 ? 'Previous slide (←)' : 'Previous post (←)'}
              aria-label={grouped && slideCount > 1 ? 'Previous slide' : 'Previous post'}
            ><Icon name="chevron_left" /></button>
            <div className="media-modal-viewer">
              {loading ? (
                <div className="viewer-loading" role="status">Loading media…</div>
              ) : showPlaybackFallback ? (
                <div className="viewer-playback-fallback" role="status">
                  {posterSrc ? (
                    <img src={posterSrc} alt="" className="viewer-playback-fallback-poster" />
                  ) : (
                    <div className="viewer-playback-fallback-poster viewer-playback-fallback-poster--empty">
                      <Icon name="videocam_off" size={48} />
                    </div>
                  )}
                  <p className="viewer-playback-fallback-message">
                    This video won&apos;t play in this browser
                    {activeVideoCodec ? ` (${String(activeVideoCodec).toUpperCase()})` : ''}
                    . Use <strong>Download media</strong> below to open it in a local player.
                  </p>
                </div>
              ) : showInlineVideo ? (
                <video
                  ref={videoRef}
                  key={activeMediaPath}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  poster={posterSrc || undefined}
                  src={`/media/${activeMediaPath}`}
                  onError={() => setPlaybackFailed(true)}
                />
              ) : activeMediaKind === 'audio' && activeMediaPath ? (
                <div className="audio-only-view">
                  <span>Audio</span>
                  <audio controls src={`/media/${activeMediaPath}`} />
                </div>
              ) : activeMediaPath ? (
                <div className="slideshow-view">
                  <img src={`/media/${activeMediaPath}`} alt={activeMedia?.name || post.title || post.id} />
                </div>
              ) : <div className="viewer-empty">No viewable media files found.</div>}
            </div>
            <button
              type="button"
              className="nav-arrow-overlay next-arrow"
              onClick={handleViewerNext}
              disabled={!canViewerNext}
              title={grouped && slideCount > 1 ? 'Next slide (→)' : 'Next post (→)'}
              aria-label={grouped && slideCount > 1 ? 'Next slide' : 'Next post'}
            ><Icon name="chevron_right" /></button>
            {grouped && slideCount > 0 ? (
              <div className="slideshow-controls" aria-label="Slideshow controls">
                <button type="button" className="slide-step-btn" onClick={showPreviousSlide} disabled={slideCount < 2} aria-label="Previous slide">‹</button>
                <span className="hud-slide-counter" aria-live="polite">{slideIndex + 1} / {slideCount}</span>
                <button type="button" className="slide-step-btn" onClick={showNextSlide} disabled={slideCount < 2} aria-label="Next slide">›</button>
              </div>
            ) : null}
          </div>

          <div className="media-info-pane">
            <div className="info-pane-header">
              <AuthorBadge
                className="author-badge-container"
                aria-label={post.channel_id ? `View archived posts from ${authorName}` : undefined}
                {...authorAction}
              >
                <span className={`author-avatar-circle avatar-tone-${getAvatarTone(post.channel_id)}`} aria-hidden="true">
                  {avatarText(post.channel_id)}
                </span>
                <span className="author-meta-text">
                  <span className="author-username">{authorName}</span>
                  <span className="post-type-badge">{post.type}</span>
                </span>
              </AuthorBadge>
            </div>
            <div className="info-pane-body">
              {grouped && slideCount > 1 ? (
                <div className="slide-strip" aria-label="Choose a slide">
                  {slides.map((item, index) => (
                    <button
                      key={item.path}
                      ref={index === slideIndex ? activeThumbRef : null}
                      type="button"
                      className={index === slideIndex ? 'active' : ''}
                      onClick={() => setSlideIndex(index)}
                      aria-label={`Show slide ${index + 1}`}
                      aria-current={index === slideIndex ? 'true' : undefined}
                    >
                      {item.kind === 'image'
                        ? <img src={`/media/${item.path}`} alt="" loading="lazy" />
                        : <span className="slide-video-label">Video</span>}
                      <span>{index + 1}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {audioTracks.length > 0 ? (
                <div className="soundtrack-section">
                  <div>
                    <span className="soundtrack-label">Soundtrack</span>
                    <span className="soundtrack-name">{audioTracks[0].name}</span>
                  </div>
                  <audio controls preload="metadata" src={`/media/${audioTracks[0].path}`} />
                </div>
              ) : null}
              <div className="post-caption-section">
                <h3 className="caption-heading">Caption</h3>
                <p className="post-caption-text">{post.description || post.title || 'No caption available'}</p>
              </div>
              <details className="post-stats-section">
                <summary>File details</summary>
                <div className="stat-row"><span className="stat-label">Upload Date</span><span className="stat-value">{formatDate(post.upload_date, 'Unknown')}</span></div>
                <div className="stat-row"><span className="stat-label">Archived At</span><span className="stat-value">{formatDateTime(post.downloaded_at, 'Unknown')}</span></div>
                <div className="stat-row"><span className="stat-label">File Name</span><span className="stat-value file-path-text" title={post.file_path}>{post.file_path?.split('/').pop() || 'Unknown'}</span></div>
                {sourceUrl ? (
                  <div className="stat-row">
                    <span className="stat-label">Source URL</span>
                    <a
                      className="stat-value stat-external-link"
                      href={sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={sourceUrl}
                    >
                      {readableUrl(sourceUrl)}
                    </a>
                  </div>
                ) : null}
                {downloadSummary ? (
                  <div className="stat-row">
                    <span className="stat-label">Download</span>
                    <span className="stat-value">{downloadSummary}</span>
                  </div>
                ) : null}
                {downloadAfterFailed ? (
                  <div className="stat-row">
                    <span className="stat-label">Fallback</span>
                    <span className="stat-value">{downloadAfterFailed}</span>
                  </div>
                ) : null}
                {post.download_private_rescue ? (
                  <div className="stat-row">
                    <span className="stat-label">Private rescue</span>
                    <span className="stat-value">yt-dlp (cookies)</span>
                  </div>
                ) : null}
                {activeVideoCodec ? (
                  <div className="stat-row">
                    <span className="stat-label">Video codec</span>
                    <span className="stat-value">{activeVideoCodec}</span>
                  </div>
                ) : null}
                {activeAudioCodec ? (
                  <div className="stat-row">
                    <span className="stat-label">Audio codec</span>
                    <span className="stat-value">{activeAudioCodec}</span>
                  </div>
                ) : null}
                {post.download_failed_attempts?.length > 0 ? (
                  <details className="failed-attempt-details">
                    <summary>Earlier provider errors</summary>
                    <ul className="failed-attempt-list">
                      {post.download_failed_attempts.map((attempt) => (
                        <li key={`${attempt.provider}-${attempt.error?.slice(0, 24)}`}>
                          <strong>{attempt.provider_label || attempt.provider}</strong>
                          {attempt.error ? `: ${attempt.error}` : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </details>
            </div>
            <div className="info-pane-footer">
              {error ? <p className="alert alert-error" role="alert">{error}</p> : null}
              {sourceUrl ? (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outlined download-action-btn viewer-source-link"
                >
                  {sourceLinkLabel}
                  <Icon name="open_in_new" size={18} />
                </a>
              ) : null}
              {!grouped ? (
                <a href={`/api/posts/${post.id}/download`} className="btn btn-filled download-action-btn" download>Download media</a>
              ) : activeMedia ? (
                <a href={`/api/posts/${post.id}/files/${activeMedia.index}/download`} className="btn btn-filled download-action-btn" download>Download file</a>
              ) : (
                <div className="slideshow-download-fallback-message">Media files are stored in: <code className="slide-dir-code">{post.file_path}</code></div>
              )}
              <div className="post-navigation">
                {!positionLabel ? (
                  <>
                    <button type="button" className="btn btn-outlined post-nav-btn" onClick={onPrevious} disabled={!canPrevious}>Previous post</button>
                    <button type="button" className="btn btn-outlined post-nav-btn" onClick={onNext} disabled={!canNext}>Next post</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-outlined post-nav-btn" onClick={onClose}>Back to archive</button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
