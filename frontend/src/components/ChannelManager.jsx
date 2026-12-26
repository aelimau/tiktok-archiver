import React, { useEffect, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import EmptyState from "./ui/EmptyState";
import Icon from "./ui/Icon";
import Pager from "./ui/Pager";
import { Field } from "./ui/Field";
import { requestJson } from "../utils/api";
import { SOURCE_PROVIDER_OPTIONS, sourceProviderLabel } from "../utils/downloadPolicy";
import { formatDateTime } from "../utils/format";
import { getAvatarTone, profileArchiveHref } from "../utils/media";

const SOURCES = [
  { value: "profile", label: "Profile" },
  { value: "likes", label: "Likes" },
  { value: "reposts", label: "Reposts" },
];

const sourceLabel = (value) => SOURCES.find((source) => source.value === value)?.label || value;

const PROFILE_PAGE_SIZE = 12;

export default function ChannelManager({ onNavigateToQueue }) {
  const [stopTarget, setStopTarget] = useState(null);
  const [channels, setChannels] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [newUrl, setNewUrl] = useState("");
  const [newSources, setNewSources] = useState({ profile: true, likes: false, reposts: false });
  const [newProvider, setNewProvider] = useState(SOURCE_PROVIDER_OPTIONS[0].value);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [urlError, setUrlError] = useState("");
  const [providerSavingId, setProviderSavingId] = useState("");
  const selectedSources = SOURCES.map((source) => source.value).filter((value) => newSources[value]);


  // One page of monitored profiles. Mutations re-run the current page.
  const fetchChannels = async (targetPage = page) => {
    const params = new URLSearchParams({ monitored: "1", page: String(targetPage), limit: String(PROFILE_PAGE_SIZE) });
    const data = await requestJson(`/api/channels?${params}`, {}, "Failed to load profiles");
    const lastPage = Math.max(1, Math.ceil((data.total || 0) / PROFILE_PAGE_SIZE));
    // Stopping the last monitored source on a page shrinks the list; step back to the last page.
    if (targetPage > lastPage) {
      setPage(lastPage);
      return;
    }
    setChannels(Array.isArray(data.channels) ? data.channels : []);
    setTotal(data.total || 0);
  };

  useEffect(() => {
    fetchChannels().catch((err) => setError(err.message));
  }, [page]);

  const toggleNewSource = (value) => {
    setNewSources((current) => ({ ...current, [value]: !current[value] }));
  };

  const handleAddChannel = async (e) => {
    e.preventDefault();
    if (!newUrl.trim()) {
      setUrlError("Enter a TikTok profile URL or @handle.");
      document.getElementById("profile-url")?.focus();
      return;
    }
    if (selectedSources.length === 0) return;

    setLoading(true);
    setError("");
    setMessage("");
    setUrlError("");

    try {
      const data = await requestJson("/api/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: newUrl.trim(), sources: selectedSources, provider: newProvider }),
      }, "Failed to add profile");
      setNewUrl("");
      const labels = (data.sources || selectedSources).map(sourceLabel).join(" and ");
      setMessage(`${data.channelId} queued for ${labels}.`);
      setPage(1);
      await fetchChannels(1);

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
    setError("");
    setMessage("");
    try {
      await requestJson(`/api/channels/${encodeURIComponent(id)}/sources/${source}`, {
        method: "DELETE",
      }, "Failed to stop monitoring");
      setMessage(`${id} ${sourceLabel(source)} monitoring stopped.`);
      await fetchChannels();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleProviderChange = async (channel, source, provider) => {
    setError("");
    setMessage("");
    setProviderSavingId(`${channel.id}:${source}`);
    try {
      await requestJson(`/api/channels/${encodeURIComponent(channel.id)}/sources/${source}/provider`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      }, "Failed to save download provider");
      setMessage(`${channel.id} ${sourceLabel(source).toLowerCase()} posts will use ${sourceProviderLabel(provider)}.`);
      await fetchChannels();
    } catch (err) {
      setError(err.message);
    } finally {
      setProviderSavingId("");
    }
  };

  const handleStartSource = async (id, source) => {
    setError("");
    setMessage("");
    try {
      await requestJson(`/api/channels/${encodeURIComponent(id)}/sources/${source}`, {
        method: "POST",
      }, "Failed to start monitoring");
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
          message={`Stop checking ${stopTarget.id} for new ${({ likes: "liked videos", reposts: "reposts" })[stopTarget.source] || "profile posts"}? Existing archived media will be kept.`}
          confirmLabel="Stop monitoring"
          onConfirm={() => handleStopSource(stopTarget)}
          onClose={() => setStopTarget(null)}
        />
      )}
      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>Monitor profile</h2>
            <p>Add a TikTok profile URL or handle and immediately queue a scan.</p>
          </div>
        </div>

        <form onSubmit={handleAddChannel} className="inline-action-form" noValidate>
          <div className="grow-field">
            <Field id="profile-url" label="TikTok profile URL or @handle" error={urlError}>
              <input
                type="text"
                className="text-input"
                placeholder="@khaby.lame"
                value={newUrl}
                onChange={(e) => {
                  setNewUrl(e.target.value);
                  if (urlError) setUrlError("");
                }}
                disabled={loading}
                required
              />
            </Field>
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
          <div className="grow-field">
            <Field id="new-provider" label="Download provider" hint="Used for the sources you select.">
              <select
                className="select-input"
                value={newProvider}
                onChange={(e) => setNewProvider(e.target.value)}
                disabled={loading}
              >
                {SOURCE_PROVIDER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </Field>
          </div>
          <Button variant="filled" type="submit" icon="person_add" loading={loading} disabled={loading || selectedSources.length === 0}>
            {loading ? "Adding..." : "Monitor profile"}
          </Button>
        </form>
        {selectedSources.length === 0 ? <p className="muted-cell">Select Profile, Likes, or Reposts.</p> : null}

        {message ? <Alert tone="success">{message}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </section>

      <section className="panel">
        <div className="section-heading">
          <div>
            <h2>Monitored profiles</h2>
            <p>{total} monitored. Browse each creator's posts and likes on the Users page.</p>
          </div>
        </div>

        {total === 0 ? (
          <EmptyState icon="group" title="No profiles monitored yet">
            <p>Added profiles are scanned periodically and their downloaded posts appear in Archive.</p>
          </EmptyState>
        ) : (
          <div className="profile-list">
            {channels.map((chan) => (
              <article key={chan.id} className="profile-item">
                <div className="channel-row-name">
                  <span className={`channel-avatar-fallback avatar-tone-${getAvatarTone(chan.username)}`} aria-hidden="true">
                    {chan.username.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <a href={profileArchiveHref(chan.id)} className="channel-name channel-archive-link" aria-label={`Open @${chan.username} in Users`}>
                      @{chan.username}
                    </a>
                    <a href={chan.url} target="_blank" rel="noopener noreferrer" className="muted-link">
                      Open TikTok
                    </a>
                    <div className="source-badges">
                      {chan.sources.map((item) => (
                        <span key={item.source} className={`state-badge ${item.is_monitored ? "ok" : "muted"}`}>
                          <Icon name={item.is_monitored ? "check_circle" : "pause_circle"} size={16} />
                          {sourceLabel(item.source)}: {item.is_monitored ? "Monitored" : "Inactive"}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="profile-meta">
                  <strong className="strong-cell tabular">{chan.downloaded_count} posts</strong>
                  {chan.sources.map((item) => (
                    <div key={item.source} className="muted-cell">
                      {sourceLabel(item.source)} last scanned: {formatDateTime(item.last_checked_at, "Never checked")}
                    </div>
                  ))}
                </div>
                <div className="row-actions">
                  {chan.sources.map((item) => (item.is_monitored ? (
                    <Button
                      key={item.source}
                      variant="text"
                      className="btn-danger-text"
                      onClick={() => setStopTarget({ id: chan.id, source: item.source })}
                      aria-label={`Stop ${sourceLabel(item.source).toLowerCase()} monitoring for @${chan.username}`}
                    >
                      Stop {sourceLabel(item.source).toLowerCase()}
                    </Button>
                  ) : (
                    <Button
                      key={item.source}
                      variant="outlined"
                      onClick={() => handleStartSource(chan.id, item.source)}
                      aria-label={`Start ${sourceLabel(item.source).toLowerCase()} monitoring for @${chan.username}`}
                    >
                      Start {sourceLabel(item.source).toLowerCase()}
                    </Button>
                  )))}
                </div>
                <div className="profile-providers" role="group" aria-label={`Download providers for @${chan.username}`}>
                  {chan.sources.map((item) => (
                    <Field
                      key={item.source}
                      id={`provider-${chan.id}-${item.source}`}
                      label={`${sourceLabel(item.source)} provider`}
                    >
                      <select
                        className="select-input"
                        value={item.download_provider}
                        onChange={(event) => handleProviderChange(chan, item.source, event.target.value)}
                        disabled={providerSavingId === `${chan.id}:${item.source}`}
                      >
                        {SOURCE_PROVIDER_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </Field>
                  ))}
                  <p className="muted-cell">A post that is already queued keeps the provider it was queued with.</p>
                </div>
              </article>
            ))}
          </div>
        )}
        <Pager label="Monitored profiles" page={page} pageSize={PROFILE_PAGE_SIZE} total={total} onPage={setPage} />
      </section>
    </div>
  );
}
