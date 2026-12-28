import React, { useEffect, useMemo, useState } from "react";
import MediaBrowser from "./components/MediaBrowser";
import ChannelManager from "./components/ChannelManager";
import Users from "./components/Users";
import DownloaderForm from "./components/DownloaderForm";
import CookieEditor from "./components/CookieEditor";
import LogQueue from "./components/LogQueue";
import Icon from "./components/ui/Icon";
import Button from "./components/ui/Button";
import Alert from "./components/ui/Alert";
import ThemeToggle from "./components/ui/ThemeToggle";
import { requestJson } from "./utils/api";
import { formatBytes } from "./utils/format";
import { profileArchiveHref } from "./utils/media";
import {
  applyTheme,
  getStoredThemePreference,
  setThemePreference,
  subscribeSystemTheme,
} from "./theme";
import {
  getInitialSidebarCollapsed,
  setSidebarCollapsed,
} from "./sidebarNav";

const tabs = [
  { id: "browser", label: "Archive", shortLabel: "Archive", icon: "grid_view", description: "Browse, filter, and open saved media." },
  { id: "users", label: "Users", shortLabel: "Users", icon: "person", description: "See each creator's posts and liked videos." },
  { id: "channels", label: "Profiles", shortLabel: "Profiles", icon: "group", description: "Monitor creators and choose how each source downloads." },
  { id: "downloader", label: "Download", shortLabel: "Download", icon: "download", description: "Save a post, profile, gallery, or direct media link." },
  { id: "queue", label: "Activity", shortLabel: "Activity", icon: "pending_actions", description: "Track active jobs, history, and worker output." },
  { id: "cookies", label: "Access", shortLabel: "Access", icon: "key", description: "Manage authentication used by restricted downloads." },
];

function Brand() {
  return (
    <div className="brand-mark">
      <span className="brand-icon" aria-hidden="true">
        <Icon name="inventory_2" size={22} filled />
      </span>
      <span className="brand-copy">
        <strong>TikTok Archiver</strong>
        <small>Private media library</small>
      </span>
    </div>
  );
}

export default function App() {
  const [locationHash, setLocationHash] = useState(() => window.location.hash);
  const [tabId, query] = locationHash.slice(1).split("?");
  const activeTab = tabs.some((tab) => tab.id === tabId) ? tabId : "browser";
  const userId = activeTab === "users" ? new URLSearchParams(query).get("user") : null;
  const [status, setStatus] = useState(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(window.matchMedia("(display-mode: standalone)").matches);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [updateReady, setUpdateReady] = useState(false);
  const [themePreference, setThemePreferenceState] = useState(() => getStoredThemePreference());
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(() => getInitialSidebarCollapsed());

  const toggleSidebar = () => {
    setSidebarCollapsedState((value) => {
      const next = !value;
      setSidebarCollapsed(next);
      return next;
    });
  };

  const updateLocation = (hash) => {
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    setLocationHash(hash);
  };

  const navigate = (nextTabId) => {
    updateLocation(`#${nextTabId}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleNavigation = (event, nextTabId) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    navigate(nextTabId);
  };

  const fetchStatus = async () => {
    try {
      setStatusLoading(true);
      setStatus(await requestJson("/api/status", {}, "Status request failed"));
    } catch (error) {
      setStatus({ offline: true, error: error.message });
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    applyTheme(themePreference);
    return subscribeSystemTheme(() => applyTheme(getStoredThemePreference()));
  }, [themePreference]);

  useEffect(() => {
    fetchStatus();
    const interval = setInterval(fetchStatus, 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleHashChange = () => setLocationHash(window.location.hash);
    const handleBeforeInstall = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const handleInstalled = () => {
      setInstallPrompt(null);
      setIsInstalled(true);
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleUpdate = () => setUpdateReady(true);

    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("popstate", handleHashChange);
    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleInstalled);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("pwa:update-ready", handleUpdate);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("popstate", handleHashChange);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleInstalled);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("pwa:update-ready", handleUpdate);
    };
  }, []);

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const changeTheme = (preference) => {
    setThemePreference(preference);
    setThemePreferenceState(preference);
  };

  const counts = status?.queue?.counts || {};
  const activeTasks = status?.queue?.activeCount ?? ((counts.pending || 0) + (counts.downloading || 0));
  const toolsOk = Boolean(status?.tools) && Object.values(status.tools).every(Boolean);
  const storageOk = Boolean(status?.storage?.dataDirWritable && status?.storage?.downloadsDirWritable);
  const systemReady = isOnline && !status?.offline && toolsOk && storageOk;
  const healthTone = !isOnline || status?.offline ? "offline" : systemReady && !status?.queue?.isPaused ? "ready" : "";
  const healthLabel = !isOnline
    ? "Device offline"
    : !status
      ? "Checking system"
      : status.offline
        ? "Server unavailable"
        : !systemReady
          ? "Needs attention"
          : status.queue?.isPaused
            ? "Queue paused"
            : "System online";
  const activePage = useMemo(() => tabs.find((tab) => tab.id === activeTab) || tabs[0], [activeTab]);

  const renderContent = () => {
    if (activeTab === "users") {
      return (
        <Users
          userId={userId}
          onOpenUser={(id) => updateLocation(profileArchiveHref(id))}
          onBack={() => updateLocation("#users")}
        />
      );
    }
    if (activeTab === "channels") {
      return <ChannelManager onNavigateToQueue={() => navigate("queue")} />;
    }
    if (activeTab === "downloader") {
      const downloaderQuery = new URLSearchParams(query || "");
      return (
        <DownloaderForm
          initialMode={
            downloaderQuery.get("mode") === "bulk" || downloaderQuery.get("mode") === "export"
              ? downloaderQuery.get("mode")
              : "single"
          }
          onNavigateToQueue={() => navigate("queue")}
        />
      );
    }
    if (activeTab === "cookies") return <CookieEditor />;
    if (activeTab === "queue") return <LogQueue onQueueChanged={fetchStatus} status={status} />;
    return <MediaBrowser onNavigateToDownload={() => navigate("downloader")} />;
  };

  return (
    <div className={`app-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <nav id="primary-navigation" className="primary-nav" aria-label="Primary navigation">
          {tabs.map((tab) => (
            <a
              key={tab.id}
              href={`#${tab.id}`}
              className={`nav-item ${activeTab === tab.id ? "active" : ""}`}
              onClick={(event) => handleNavigation(event, tab.id)}
              aria-current={activeTab === tab.id ? "page" : undefined}
              title={tab.label}
            >
              <Icon name={tab.icon} filled={activeTab === tab.id} />
              <span className="nav-item-label">{tab.label}</span>
              {tab.id === "queue" && activeTasks > 0 ? <span className="nav-count">{activeTasks}</span> : null}
            </a>
          ))}
        </nav>
        <button
          type="button"
          className="sidebar-toggle"
          onClick={toggleSidebar}
          aria-expanded={!sidebarCollapsed}
          aria-controls="primary-navigation"
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <Icon name={sidebarCollapsed ? "chevron_right" : "chevron_left"} />
          <span className="nav-item-label">{sidebarCollapsed ? "Expand" : "Collapse"}</span>
        </button>
        <div className="sidebar-footer">
          {installPrompt && !isInstalled ? (
            <button type="button" className="install-card" onClick={installApp}>
              <Icon name="install_mobile" />
              <span>
                <strong>Install app</strong>
                <small>Open faster from your device</small>
              </span>
            </button>
          ) : null}
        </div>
      </aside>

      <main id="main-content" className="main-content" tabIndex={-1}>
        {!isOnline ? (
          <Alert tone="warning" role="status">
            You are offline. The app shell is available, but archive data and actions need the server.
          </Alert>
        ) : null}

        <header className="topbar">
          <div className="page-heading">
            <h1>{activePage.label}</h1>
            <p>{activePage.description}</p>
          </div>
          <div className="topbar-actions">
            <div className="topbar-status">
              <span className={`live-indicator ${healthTone}`} role="status" aria-atomic="true">
                <Icon name={healthTone === "ready" ? "check_circle" : healthTone === "offline" ? "cloud_off" : "error"} size={16} filled />
                {healthLabel}
              </span>
              <span className="storage-readout">{formatBytes(status?.storage?.disk?.bytesFree)} free</span>
            </div>
            <ThemeToggle preference={themePreference} onChange={changeTheme} />
            <Button
              variant="text"
              className="refresh-btn"
              icon="refresh"
              loading={statusLoading}
              aria-label="Refresh system status"
              onClick={fetchStatus}
              disabled={statusLoading}
            >
              <span>{statusLoading ? "Refreshing" : "Refresh"}</span>
            </Button>
            {installPrompt && !isInstalled ? (
              <Button variant="tonal" className="desktop-install" icon="install_mobile" onClick={installApp}>
                Install
              </Button>
            ) : null}
          </div>
        </header>

        <section className="content-view">{renderContent()}</section>
      </main>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {tabs.map((tab) => (
          <a
            key={tab.id}
            href={`#${tab.id}`}
            className={activeTab === tab.id ? "active" : ""}
            onClick={(event) => handleNavigation(event, tab.id)}
            aria-current={activeTab === tab.id ? "page" : undefined}
          >
            <span className="mobile-nav-icon">
              <Icon name={tab.icon} filled={activeTab === tab.id} />
              {tab.id === "queue" && activeTasks > 0 ? <span className="mobile-nav-count">{activeTasks}</span> : null}
            </span>
            <span>{tab.shortLabel}</span>
          </a>
        ))}
      </nav>

      {updateReady ? (
        <div className="update-toast" role="status">
          <span>
            <strong>Update ready</strong>
            <small>Reload to use the latest version.</small>
          </span>
          <Button variant="filled" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      ) : null}
    </div>
  );
}
