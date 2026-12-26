import React, { useCallback, useEffect, useState } from "react";
import { requestJson } from "../utils/api";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { Field } from "./ui/Field";
import ConfirmDialog from "./ConfirmDialog";

const BROWSERS = [
  { id: "chrome", label: "Chrome" },
  { id: "edge", label: "Edge" },
  { id: "firefox", label: "Firefox" },
  { id: "brave", label: "Brave" },
  { id: "chromium", label: "Chromium" },
];

function formatStatusLine(cookies) {
  if (!cookies?.configured) return "No authentication cookies are stored.";
  if (cookies.mode === "browser" && cookies.browser) {
    const name = cookies.browser.charAt(0).toUpperCase() + cookies.browser.slice(1);
    return `Using ${name} browser profile (experimental). Last changed ${new Date(cookies.updatedAt).toLocaleString()}.`;
  }
  const when = cookies.updatedAt
    ? `Last replaced ${new Date(cookies.updatedAt).toLocaleString()}`
    : "Cookies file is configured";
  const format =
    cookies.sourceFormat === "json"
      ? " (imported from JSON)"
      : cookies.sourceFormat === "netscape"
        ? " (Netscape format)"
        : "";
  return `${when}${format}. Values are not shown after save.`;
}

export default function CookieEditor() {
  const [staging, setStaging] = useState("");
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [browserMode, setBrowserMode] = useState(false);
  const [browserChoice, setBrowserChoice] = useState("chrome");
  const [browserBusy, setBrowserBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const refreshStatus = useCallback(async () => {
    setError("");
    const data = await requestJson("/api/status", {}, "Failed to load status");
    setStatus(data.cookies || null);
    if (data.cookies?.mode === "browser") {
      setBrowserMode(true);
      if (data.cookies.browser) setBrowserChoice(data.cookies.browser);
    } else {
      setBrowserMode(false);
    }
  }, []);

  useEffect(() => {
    refreshStatus().catch((err) => setError(err.message));
  }, [refreshStatus]);

  const handleSave = async (event) => {
    event.preventDefault();
    if (!staging.trim()) return;
    setLoading(true);
    setError("");
    setMessage("");
    try {
      await requestJson(
        "/api/cookies",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cookies: staging }),
        },
        "Failed to save cookies",
      );
      setStaging("");
      await refreshStatus();
      setMessage("Cookies saved. New downloads will use the stored file.");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleRemove = async () => {
    await requestJson("/api/cookies", { method: "DELETE" }, "Failed to remove cookies");
    setStaging("");
    await refreshStatus();
    setMessage("Stored cookies were removed.");
  };

  const ingestFile = (file) => {
    if (!file) return;
    const name = file.name.toLowerCase();
    if (!name.endsWith(".txt") && !name.endsWith(".json")) {
      setError("Drop a .txt (Netscape) or .json cookie export.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setStaging(String(reader.result || ""));
      setError("");
    };
    reader.onerror = () => setError("Could not read the dropped file.");
    reader.readAsText(file);
  };

  const onDrop = (event) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer?.files?.[0];
    ingestFile(file);
  };

  const applyBrowserMode = async (enabled, browser = browserChoice) => {
    setBrowserBusy(true);
    setError("");
    setMessage("");
    try {
      const data = await requestJson(
        "/api/cookies/browser-mode",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled, browser }),
        },
        "Failed to update browser cookie mode",
      );
      setStatus(data.cookies);
      setBrowserMode(enabled);
      if (enabled) setStaging("");
      setMessage(
        enabled
          ? `Experimental mode on: yt-dlp will read ${browser} on this machine.`
          : "Browser cookie mode turned off.",
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBrowserBusy(false);
    }
  };

  const configured = Boolean(status?.configured);
  const stagingEmpty = !staging.trim();

  return (
    <div className="narrow-page wide">
      <section className="panel feature-panel">
        <div className="section-heading">
          <div>
            <h2 className="page-title">Authentication cookies</h2>
            <p>
              Paste or drop TikTok cookies once. The server keeps them for downloads but never sends the values back
              to this page.
            </p>
          </div>
        </div>

        <Alert tone={configured ? "success" : "info"}>
          {status ? formatStatusLine(status) : "Loading cookie status…"}
        </Alert>

        <form onSubmit={handleSave} className="stacked-form">
          <Field
            id="cookies-text"
            label="Replace stored cookies"
            hint="Netscape cookies.txt or a JSON array export. Only TikTok domains are kept. Cleared after a successful save."
          >
            <div
              className={`cookie-drop-zone${dragOver ? " cookie-drop-zone-active" : ""}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
            >
              <textarea
                className="cookies-textarea"
                placeholder={
                  "# Netscape HTTP Cookie File\n.tiktok.com\tTRUE\t/\tTRUE\t1716503990\tsessionid\t…\n\n— or paste a JSON array from a cookie extension —"
                }
                value={staging}
                onChange={(event) => setStaging(event.target.value)}
                disabled={loading || browserMode}
              />
              <p className="cookie-drop-hint">Drop a .txt or .json file here, or paste above.</p>
            </div>
          </Field>

          <div className="form-actions">
            <Button
              variant="filled"
              type="submit"
              icon="save"
              loading={loading}
              disabled={loading || stagingEmpty || browserMode}
            >
              {loading ? "Saving..." : "Save cookies"}
            </Button>
            <Button
              variant="outlined"
              icon="delete"
              type="button"
              disabled={loading || !configured}
              onClick={() => setConfirmRemove(true)}
            >
              Remove stored cookies
            </Button>
          </div>
        </form>

        {message ? <Alert tone="success">{message}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </section>

      <section className="panel compact-panel">
        <h3>Experimental: browser profile</h3>
        <p>
          Lets yt-dlp read cookies from a browser on the <strong>same machine as the backend</strong>. Photo downloads
          with gallery-dl still need a cookie file when TikTok requires login.
        </p>
        <label className="check-pill">
          <input
            type="checkbox"
            checked={browserMode}
            disabled={browserBusy}
            onChange={(event) => {
              const next = event.target.checked;
              applyBrowserMode(next);
            }}
          />
          Use yt-dlp --cookies-from-browser
        </label>
        {browserMode ? (
          <Field id="browser-picker" label="Browser">
            <select
              className="select-input"
              value={browserChoice}
              disabled={browserBusy}
              onChange={(event) => {
                const next = event.target.value;
                setBrowserChoice(next);
                applyBrowserMode(true, next);
              }}
            >
              {BROWSERS.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </section>

      <section className="panel compact-panel">
        <h3>Export checklist</h3>
        <ol className="instruction-list">
          <li>Use a browser extension that exports cookies locally (Netscape or JSON).</li>
          <li>Log into TikTok before exporting cookies for tiktok.com.</li>
          <li>Paste or drop the export here, then save once. This page will not show stored values again.</li>
          <li>Queue or retry the affected download.</li>
        </ol>
      </section>

      {confirmRemove ? (
        <ConfirmDialog
          title="Remove stored cookies?"
          message="Downloads that need login will fail until you save a new export or enable browser mode."
          confirmLabel="Remove cookies"
          onConfirm={handleRemove}
          onClose={() => setConfirmRemove(false)}
        />
      ) : null}
    </div>
  );
}