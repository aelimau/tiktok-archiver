import React, { useEffect, useRef, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";
import MediaBrowser from "./MediaBrowser";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import EmptyState from "./ui/EmptyState";
import Icon from "./ui/Icon";
import { Field } from "./ui/Field";
import ProviderPicker from "./ProviderPicker";
import { requestJson } from "../utils/api";
import { DEFAULT_DOWNLOAD_POLICY } from "../utils/downloadPolicy";
import { formatDateTime } from "../utils/format";
import { displaySource, getAvatarTone } from "../utils/media";
import { useProviderOptions } from "../utils/providers";

const SOURCES = [
  { value: "profile", label: "Profile" },
  { value: "likes", label: "Likes" },
];

const POLICY_KINDS = [
  { value: "video", label: "Video" },
  { value: "photo", label: "Photo" },
];

const sourceLabel = (value) => SOURCES.find((source) => source.value === value)?.label || value;

export default function ChannelManager({ profileId, onOpenProfile, onCloseProfile, onNavigateToQueue }) {
  const [stopTarget, setStopTarget] = useState(null);
  const [channels, setChannels] = useState([]);
  const [newUrl, setNewUrl] = useState("");
  const [newSources, setNewSources] = useState({ profile: true, likes: false });
  const [archiveSource, setArchiveSource] = useState("profile");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [urlError, setUrlError] = useState("");
  const [policySavingId, setPolicySavingId] = useState("");
  const { options: providerOptions } = useProviderOptions();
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
    setArchiveSource("profile");
    onOpenProfile(channel.id);
  };

  useEffect(() => {
    if (profileId) {
      archiveHeading.current?.focus({ preventScroll: true });
      archiveSection.current?.scrollIntoView({ block: "start" });
    } else if (profileTrigger.current) {
      profileTrigger.current.focus({ preventScroll: true });
      window.scrollTo({ top: profileScroll.current });
    }
  }, [profileId]);

  const fetchChannels = async () => {
    const data = await requestJson("/api/channels", {}, "Failed to load profiles");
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
        body: JSON.stringify({ url: newUrl.trim(), sources: selectedSources }),
      }, "Failed to add profile");
      setNewUrl("");
      const labels = (data.sources || selectedSources).map(sourceLabel).join(" and ");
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

  const handlePolicyChange = async (channel, kind, value) => {
    setError("");
    setMessage("");
    setPolicySavingId(channel.id);
    try {
      await requestJson(`/api/channels/${encodeURIComponent(channel.id)}/download-policy`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy: { [kind]: value } }),
      }, "Failed to save download policy");
      const label = POLICY_KINDS.find((item) => item.value === kind)?.label.toLowerCase();
      setMessage(`${channel.id} ${label} posts will use ${value.provider}${value.fallback ? " with fallback" : ""}.`);
      await fetchChannels();
    } catch (err) {
      setError(err.message);
    } finally {
      setPolicySavingId("");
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
          message={`Stop checking ${stopTarget.id} for new ${stopTarget.source === "likes" ? "liked videos" : "profile posts"}? Existing archived media will be kept.`}
          confirmLabel="Stop monitoring"
          onConfirm={() => handleStopSource(stopTarget)}
          onClose={() => setStopTarget(null)}
        />
      )}
      {profileId ? (
        <section className="profile-archive" aria-labelledby="profile-archive-heading" ref={archiveSection}>
          <div className="panel profile-archive-header">
            <Button
              variant="text"
              icon="arrow_back"
              onClick={() => {
                if (!profileTrigger.current) profileTrigger.current = profilesHeading.current;
                onCloseProfile();
              }}
            >
              Back to profiles
            </Button>
            <div className="section-heading">
              <div>
                <h2 id="profile-archive-heading" tabIndex={-1} ref={archiveHeading}>{displaySource(profileId)}</h2>
                <p>Archived media from this profile. Open any item to watch or view it.</p>
              </div>
              {selectedChannel?.url ? (
                <a href={selectedChannel.url} target="_blank" rel="noopener noreferrer" className="btn btn-outlined">
                  {profileId.startsWith("@") ? "Open TikTok" : "Open source"}
                  <Icon name="open_in_new" size={18} />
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
                  className={archiveSource === source.value ? "active" : ""}
                  onClick={() => setArchiveSource(source.value)}
                >
                  {source.value === "profile" ? "Profile posts" : "Liked videos"}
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
            <Button variant="filled" type="submit" icon="person_add" loading={loading} disabled={loading || selectedSources.length === 0}>
              {loading ? "Adding..." : "Monitor profile"}
            </Button>
          </form>
          {selectedSources.length === 0 ? <p className="muted-cell">Select Profile, Likes, or both.</p> : null}

          {message ? <Alert tone="success">{message}</Alert> : null}
          {error ? <Alert tone="error">{error}</Alert> : null}
        </section>

        <section className="panel">
          <div className="section-heading">
            <div>
              <h2 tabIndex={-1} ref={profilesHeading}>Monitored profiles</h2>
              <p>{channels.length} profiles tracked. Select a profile to browse its archived media.</p>
            </div>
          </div>

          {channels.length === 0 ? (
            <EmptyState icon="group" title="No profiles monitored yet">
              <p>Added profiles are scanned periodically and their downloaded posts appear in Archive.</p>
            </EmptyState>
          ) : (
            <div className="profile-list">
              {channels.map((chan) => (
                <article key={chan.id} className="profile-item">
                  <div className="channel-row-name">
                    <button
                      type="button"
                      className={`channel-avatar-fallback avatar-tone-${getAvatarTone(chan.username)}`}
                      onClick={(event) => openArchive(chan, event)}
                      aria-label={`View archived media from @${chan.username}`}
                    >
                      {chan.username.slice(0, 1).toUpperCase()}
                    </button>
                    <div>
                      <button type="button" className="channel-name channel-archive-link" onClick={(event) => openArchive(chan, event)} aria-label={`View archive for @${chan.username}`}>
                        @{chan.username}
                      </button>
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
                    <Button variant="tonal" onClick={(event) => openArchive(chan, event)} aria-label={`View media from @${chan.username}`}>
                      View media
                    </Button>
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
                  <div className="profile-policy" role="group" aria-label={`Download providers for @${chan.username}`}>
                    {POLICY_KINDS.map((kind) => (
                      <section key={kind.value} className="policy-column policy-column-compact">
                        <h3>{kind.label} posts</h3>
                        <ProviderPicker
                          idPrefix={`profile-${chan.id}-${kind.value}`}
                          label={`${kind.label} provider`}
                          providers={providerOptions[kind.value]}
                          value={chan.download_policy?.[kind.value] || DEFAULT_DOWNLOAD_POLICY[kind.value]}
                          onChange={(value) => handlePolicyChange(chan, kind.value, value)}
                          disabled={policySavingId === chan.id}
                        />
                      </section>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
