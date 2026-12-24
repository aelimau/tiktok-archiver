import React, { useEffect, useRef, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import MediaBrowser from './MediaBrowser';
import { requestJson } from '../utils/api';
import { formatDateTime } from '../utils/format';
import { displaySource } from '../utils/media';

const SOURCES = [
  { value: 'profile', label: 'Profile' },
  { value: 'likes', label: 'Likes' },
];

const sourceLabel = (value) => SOURCES.find((source) => source.value === value)?.label || value;

export default function ChannelManager({ profileId, onOpenProfile, onCloseProfile, onNavigateToQueue }) {
  const [stopTarget, setStopTarget] = useState(null);
  const [channels, setChannels] = useState([]);
  const [newUrl, setNewUrl] = useState('');
  const [newSources, setNewSources] = useState({ profile: true, likes: false });
  const [archiveSource, setArchiveSource] = useState('profile');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const selectedChannel = channels.find((channel) => channel.id === profileId);
  const selectedSources = SOURCES.map((source) => source.value).filter((value) => newSources[value]);
  const archiveSection = useRef(null);
  const archiveHeading = useRef(null);
  const profilesHeading = useRef(null);
  const profileTrigger = useRef(null);
  const profileScroll = useRef(0);

  const openArchive = (channel, event) => {
    profileTrigger.current = event.currentTarget;
    profileScroll.current = window.scrollY;
    setArchiveSource('profile');
    onOpenProfile(channel.id);
  };

  useEffect(() => {
    if (profileId) {
      archiveHeading.current?.focus({ preventScroll: true });
      archiveSection.current?.scrollIntoView({ block: 'start' });
    } else if (profileTrigger.current) {
      profileTrigger.current.focus({ preventScroll: true });
      window.scrollTo({ top: profileScroll.current });
    }
  }, [profileId]);

  const fetchChannels = async () => {
    const data = await requestJson('/api/channels', {}, 'Failed to load profiles');
    setChannels(Array.isArray(data) ? data : []);
  };

  useEffect(() => {
    fetchChannels().catch((err) => setError(err.message));
  }, []);

  const toggleNewSource = (value) => {
    setNewSources((current) => ({ ...current, [value]: !current[value] }));
  };

  const handleAddChannel = async (e) => {
    e.preventDefault();
    if (!newUrl.trim() || selectedSources.length === 0) return;

    setLoading(true);
    setError('');
    setMessage('');

    try {
      const data = await requestJson('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: newUrl.trim(), sources: selectedSources }),
      }, 'Failed to add profile');
      setNewUrl('');
      const labels = (data.sources || selectedSources).map(sourceLabel).join(' and ');
      setMessage(`${data.channelId} queued for ${labels}.`);
      await fetchChannels();

      if (onNavigateToQueue) {
        setTimeout(onNavigateToQueue, 700);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleStopSource = async ({ id, source }) => {
    setError('');
    setMessage('');
    try {
      await requestJson(`/api/channels/${encodeURIComponent(id)}/sources/${source}`, {
        method: 'DELETE',
      }, 'Failed to stop monitoring');
      setMessage(`${id} ${sourceLabel(source)} monitoring stopped.`);
      await fetchChannels();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleStartSource = async (id, source) => {
    setError('');
    setMessage('');
    try {
      await requestJson(`/api/channels/${encodeURIComponent(id)}/sources/${source}`, {
        method: 'POST',
      }, 'Failed to start monitoring');
      setMessage(`${id} ${sourceLabel(source)} monitoring restored.`);
      await fetchChannels();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="channel-console">
      {stopTarget !== null && (
        <ConfirmDialog
          title={`Stop ${sourceLabel(stopTarget.source).toLowerCase()} monitoring?`}
          message={`Stop checking ${stopTarget.id} for new ${stopTarget.source === 'likes' ? 'liked videos' : 'profile posts'}? Existing archived media will be kept.`}
          confirmLabel="Stop monitoring"
          onConfirm={() => handleStopSource(stopTarget)}
          onClose={() => setStopTarget(null)}
        />
      )}
      {profileId ? (
        <section className="profile-archive" aria-labelledby="profile-archive-heading" ref={archiveSection}>
          <div className="panel profile-archive-header">
            <button type="button" className="btn btn-secondary" onClick={() => {
              if (!profileTrigger.current) profileTrigger.current = profilesHeading.current;
              onCloseProfile();
            }}>
              <span aria-hidden="true">←</span> Back to profiles
            </button>
            <div className="section-heading">
              <div>
                <h2 id="profile-archive-heading" className="logo-text" tabIndex={-1} ref={archiveHeading}>{displaySource(profileId)}</h2>
                <p>Archived media from this profile. Open any item to watch or view it.</p>
              </div>
              {selectedChannel?.url ? (
                <a href={selectedChannel.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
                  {profileId.startsWith('@') ? 'Open TikTok' : 'Open source'} <span aria-hidden="true">↗</span>
                </a>
              ) : null}
            </div>
            <div role="tablist" className="segmented-control archive-source-tabs" aria-label="Archive source">
              {SOURCES.map((source) => (
                <button
                  key={source.value}
                  type="button"
                  role="tab"
                  aria-selected={archiveSource === source.value}
                  className={archiveSource === source.value ? 'active' : ''}
                  onClick={() => setArchiveSource(source.value)}
                >
                  {source.value === 'profile' ? 'Profile posts' : 'Liked videos'}
                </button>
              ))}
            </div>
          </div>
          <MediaBrowser key={`${profileId}:${archiveSource}`} channelId={profileId} source={archiveSource} />
        </section>
      ) : null}
      <div hidden={Boolean(profileId)}>
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2 className="logo-text">Monitor profile</h2>
            <p>Add a TikTok profile URL or handle and immediately queue a scan.</p>
          </div>
        </div>

        <form onSubmit={handleAddChannel} className="inline-action-form">
          <div className="form-group grow-field">
            <label className="form-label" htmlFor="profile-url">TikTok profile URL or @handle</label>
            <input
              id="profile-url"
              type="text"
              className="text-input"
              placeholder="@khaby.lame"
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              disabled={loading}
              required
            />
          </div>
          <fieldset className="source-picker" disabled={loading}>
            <legend className="form-label">Archive</legend>
            {SOURCES.map((source) => (
              <label key={source.value} className="check-pill">
                <input
                  type="checkbox"
                  checked={Boolean(newSources[source.value])}
                  onChange={() => toggleNewSource(source.value)}
                />
                {source.label}
              </label>
            ))}
          </fieldset>
          <button type="submit" className="btn btn-primary" disabled={loading || selectedSources.length === 0}>
            {loading ? 'Adding...' : 'Monitor profile'}
          </button>
        </form>
        {selectedSources.length === 0 ? <p className="muted-cell">Select Profile, Likes, or both.</p> : null}

        {message && <div className="alert success" role="status">{message}</div>}
        {error && <div className="alert danger" role="alert">{error}</div>}
      </section>

      <section className="panel">
        <div className="section-heading">
          <div>
            <h2 className="logo-text" tabIndex={-1} ref={profilesHeading}>Monitored profiles</h2>
            <p>{channels.length} profiles tracked. Select a profile to browse its archived media.</p>
          </div>
        </div>

        {channels.length === 0 ? (
          <div className="empty-state">
            <h3>No profiles monitored yet</h3>
            <p>Added profiles are scanned periodically and their downloaded posts appear in Archive.</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="channel-table">
              <thead>
                <tr>
                  <th>Profile</th>
                  <th>Sources</th>
                  <th>Archive count</th>
                  <th>Last scanned</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {channels.map((chan) => (
                  <tr key={chan.id}>
                    <td data-label="Profile">
                      <div className="channel-row-name">
                        <button type="button" className="channel-avatar-fallback channel-archive-avatar" onClick={(event) => openArchive(chan, event)} aria-label={`View archived media from @${chan.username}`}>
                          {chan.username.slice(0, 1).toUpperCase()}
                        </button>
                        <div>
                          <button type="button" className="channel-name channel-archive-link" onClick={(event) => openArchive(chan, event)} aria-label={`View archive for @${chan.username}`}>@{chan.username}</button>
                          <a href={chan.url} target="_blank" rel="noopener noreferrer" className="muted-link">
                            Open TikTok
                          </a>
                        </div>
                      </div>
                    </td>
                    <td data-label="Sources">
                      <div className="source-badges">
                        {chan.sources.map((item) => (
                          <span key={item.source} className={`state-badge ${item.is_monitored ? 'ok' : 'muted'}`}>
                            {sourceLabel(item.source)}: {item.is_monitored ? 'Monitored' : 'Inactive'}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td data-label="Archive count" className="strong-cell">
                      {chan.downloaded_count} posts
                    </td>
                    <td data-label="Last scanned" className="muted-cell">
                      {chan.sources.map((item) => (
                        <div key={item.source}>
                          {sourceLabel(item.source)}: {formatDateTime(item.last_checked_at, 'Never checked')}
                        </div>
                      ))}
                    </td>
                    <td data-label="Actions">
                      <div className="row-actions">
                        <button type="button" className="btn btn-secondary" onClick={(event) => openArchive(chan, event)} aria-label={`View media from @${chan.username}`}>
                          View media
                        </button>
                        {chan.sources.map((item) => (item.is_monitored ? (
                          <button key={item.source} type="button" className="btn btn-secondary danger-text" onClick={() => setStopTarget({ id: chan.id, source: item.source })} aria-label={`Stop ${sourceLabel(item.source).toLowerCase()} monitoring for @${chan.username}`}>
                            Stop {sourceLabel(item.source).toLowerCase()}
                          </button>
                        ) : (
                          <button key={item.source} type="button" className="btn btn-secondary" onClick={() => handleStartSource(chan.id, item.source)} aria-label={`Start ${sourceLabel(item.source).toLowerCase()} monitoring for @${chan.username}`}>
                            Start {sourceLabel(item.source).toLowerCase()}
                          </button>
                        )))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      </div>
    </div>
  );
}
