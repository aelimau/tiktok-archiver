import React, { useEffect, useState } from "react";
import MediaBrowser from "./MediaBrowser";
import Alert from "./ui/Alert";
import Button from "./ui/Button";
import EmptyState from "./ui/EmptyState";
import Pager from "./ui/Pager";
import Icon from "./ui/Icon";
import { requestJson } from "../utils/api";
import { formatDateTime } from "../utils/format";
import {
  displaySource,
  externalPostLinkLabel,
  fallbackThumb,
  getAvatarTone,
  isGroupedMedia,
} from "../utils/media";

const USER_TABS = [
  { value: "profile", label: "Profile posts" },
  { value: "likes", label: "Liked videos" },
  { value: "reposts", label: "Reposts" },
];
const LIKES_PAGE_SIZE = 24;
const USER_PAGE_SIZE = 24;

const monitorBadge = (label, monitored) => (
  <span className={`state-badge ${monitored ? "ok" : "muted"}`}>
    <Icon name={monitored ? "check_circle" : "pause_circle"} size={16} />
    {label}: {monitored ? "Monitored" : "Off"}
  </span>
);

function UserAvatar({ username }) {
  return (
    <span className={`channel-avatar-fallback avatar-tone-${getAvatarTone(username)}`} aria-hidden="true">
      {displaySource(username).replace(/^@/, "").slice(0, 1).toUpperCase()}
    </span>
  );
}

function UserList({ onOpenUser }) {
  const [page, setPage] = useState(1);
  const [users, setUsers] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    requestJson(`/api/users?page=${page}&limit=${USER_PAGE_SIZE}`, {}, "Failed to load users")
      .then((data) => {
        if (!current) return;
        const lastPage = Math.max(1, Math.ceil((data.total || 0) / USER_PAGE_SIZE));
        // Channels can be removed between requests; step back to the last page that still has rows.
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setUsers(Array.isArray(data.users) ? data.users : []);
        setTotal(data.total || 0);
      })
      .catch((requestError) => {
        if (current) setError(requestError.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page]);

  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>Users</h2>
          <p>{loading ? "Loading users..." : `${total} users. Select one to see their posts and likes.`}</p>
        </div>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {!loading && !error && total === 0 ? (
        <EmptyState icon="person" title="No users yet">
          <p>Users appear here once a profile is monitored or a post from them is archived.</p>
        </EmptyState>
      ) : null}
      {users.length > 0 ? (
        <ul className="profile-list" aria-label="Users">
          {users.map((user) => (
            <li
              key={user.id}
              className="profile-item profile-item-clickable"
              onClick={() => onOpenUser(user.id)}
            >
              <div className="channel-row-name">
                <UserAvatar username={user.id} />
                <div>
                  <strong className="channel-name">{displaySource(user.id)}</strong>
                  <div className="source-badges">
                    {monitorBadge("Profile", user.sources.profile.is_monitored)}
                    {monitorBadge("Likes", user.sources.likes.is_monitored)}
                    {monitorBadge("Reposts", user.sources.reposts.is_monitored)}
                  </div>
                </div>
              </div>
              <div className="profile-meta">
                <span className="tabular">{user.posts_count} posts · {user.likes_count} likes</span>
                <span className="muted-cell">
                  Last archived {formatDateTime(user.last_archived_at, "never")}
                </span>
              </div>
              <div className="row-actions">
                <Button
                  variant="tonal"
                  icon="chevron_right"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenUser(user.id);
                  }}
                  aria-label={`View ${displaySource(user.id)}`}
                >
                  View
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <Pager label="Users" page={page} pageSize={USER_PAGE_SIZE} total={total} onPage={setPage} />
    </section>
  );
}

function UserLikes({ userId }) {
  const [page, setPage] = useState(1);
  const [likes, setLikes] = useState({ entries: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const totalPages = Math.max(1, Math.ceil(likes.total / LIKES_PAGE_SIZE));

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    requestJson(
      `/api/users/${encodeURIComponent(userId)}/likes?page=${page}&limit=${LIKES_PAGE_SIZE}`,
      {},
      "Failed to load liked videos",
    )
      .then((data) => {
        if (current) setLikes(data);
      })
      .catch((requestError) => {
        if (current) setError(requestError.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [userId, page]);

  return (
    <div className="archive-console">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="archive-results-meta" role="status" aria-atomic="true">
        <span>{loading ? "Updating likes..." : `${likes.total.toLocaleString()} liked video${likes.total === 1 ? "" : "s"}`}</span>
        <span>Page {page} of {totalPages}</span>
      </div>
      {!loading && !error && likes.entries.length === 0 ? (
        <EmptyState icon="favorite" title="No liked videos saved yet">
          <p>Liked videos appear here after this profile's likes are monitored.</p>
        </EmptyState>
      ) : null}
      {likes.entries.length > 0 ? (
        <ul className="profile-list" aria-label="Liked videos">
          {likes.entries.map((entry) => {
            const post = entry.post;
            const openUrl = post?.url || entry.url;
            const downloadable = post && post.has_file && !isGroupedMedia(post.type);
            return (
              <li key={entry.post_id} className="profile-item">
                <div className="channel-row-name">
                  <img
                    className="liked-thumbnail"
                    src={post?.thumbnail_path ? `/media/${post.thumbnail_path}` : fallbackThumb(post?.type || entry.media_kind)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                  <div>
                    <strong className="channel-name">{post?.title || entry.url || `Video ${entry.post_id}`}</strong>
                    <div className="muted-cell">{entry.author_channel_id ? displaySource(entry.author_channel_id) : "Unknown author"}</div>
                    <div className="source-badges">
                      <span className={`state-badge ${entry.archived ? "ok" : "muted"}`}>
                        <Icon name={entry.archived ? "download_done" : "schedule"} size={16} />
                        {entry.archived ? "Archived" : "Not archived"}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="profile-meta">
                  <span className="muted-cell">Last seen {formatDateTime(entry.last_seen_at, "unknown")}</span>
                </div>
                <div className="row-actions">
                  {openUrl ? (
                    <a className="btn btn-outlined" href={openUrl} target="_blank" rel="noopener noreferrer">
                      {externalPostLinkLabel(openUrl)}
                    </a>
                  ) : null}
                  {downloadable ? (
                    <a className="btn btn-tonal" href={`/api/posts/${post.id}/download`} download>
                      Download
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {totalPages > 1 ? (
        <nav className="pagination-controls" aria-label="Liked video pages">
          <Button variant="outlined" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Previous</Button>
          <span className="pagination-label">{page} / {totalPages}</span>
          <Button variant="outlined" disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)}>Next</Button>
        </nav>
      ) : null}
    </div>
  );
}

function UserDetail({ userId, onBack }) {
  const [user, setUser] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("profile");
  // Profile posts always show. Liked videos and Reposts show only for a monitored
  // user whose matching source is set. Archived content stays in the archive.
  const visibleTabs = user
    ? USER_TABS.filter(
        (item) =>
          item.value === "profile" ||
          (user.is_monitored && user.sources[item.value]?.is_monitored),
      )
    : USER_TABS;
  const activeTab = visibleTabs.some((item) => item.value === tab) ? tab : visibleTabs[0]?.value;

  useEffect(() => {
    let current = true;
    setUser(null);
    setError("");
    requestJson(`/api/users/${encodeURIComponent(userId)}`, {}, "Failed to load user")
      .then((data) => {
        if (current) setUser(data);
      })
      .catch((requestError) => {
        if (current) setError(requestError.message);
      });
    return () => {
      current = false;
    };
  }, [userId]);

  return (
    <section className="user-detail">
      <div className="panel profile-archive-header">
        <Button variant="text" icon="arrow_back" onClick={onBack}>
          Back to users
        </Button>
        {error ? <Alert tone="error">{error}</Alert> : null}
        {user ? (
          <div className="section-heading">
            <div className="channel-row-name">
              <UserAvatar username={user.id} />
              <div>
                <h2 tabIndex={-1}>{displaySource(user.id)}</h2>
                <div className="source-badges">
                  {monitorBadge("Profile", user.sources.profile.is_monitored)}
                  {monitorBadge("Likes", user.sources.likes.is_monitored)}
                  {monitorBadge("Reposts", user.sources.reposts.is_monitored)}
                </div>
                <p className="muted-cell">{user.posts_count} posts · {user.likes_count} liked videos</p>
              </div>
            </div>
            {user.url ? (
              <a href={user.url} target="_blank" rel="noopener noreferrer" className="btn btn-outlined">
                Open TikTok
                <Icon name="open_in_new" size={18} />
              </a>
            ) : null}
          </div>
        ) : null}
        <div role="tablist" className="segmented-control archive-source-tabs" aria-label="User content">
          {visibleTabs.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={activeTab === item.value}
              className={activeTab === item.value ? "active" : ""}
              onClick={() => setTab(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {activeTab === "profile" ? (
        <MediaBrowser key={`${userId}:profile`} channelId={userId} />
      ) : activeTab === "reposts" ? (
        <MediaBrowser key={`${userId}:reposts`} channelId={userId} source="reposts" />
      ) : activeTab === "likes" ? (
        <UserLikes key={`${userId}:likes`} userId={userId} />
      ) : (
        <EmptyState icon="person" title="Nothing monitored for this user">
          <p>Monitor Profile, Likes, or Reposts in the Profiles tab to collect content here.</p>
        </EmptyState>
      )}
    </section>
  );
}

export default function Users({ userId, onOpenUser, onBack }) {
  if (userId) return <UserDetail userId={userId} onBack={onBack} />;
  return <UserList onOpenUser={onOpenUser} />;
}
