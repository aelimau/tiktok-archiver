import React, { useEffect, useState } from "react";
import { requestJson } from "../utils/api";
import { DEFAULT_DOWNLOAD_POLICY } from "../utils/downloadPolicy";
import { useProviderOptions } from "../utils/providers";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { Field } from "./ui/Field";
import ProviderPicker from "./ProviderPicker";
import BulkUrlImport from "./BulkUrlImport";
import ExportImport from "./ExportImport";

const POLICY_COLUMNS = [
  { kind: "video", title: "Video", hint: "TikTok videos and other video links." },
  { kind: "photo", title: "Photo", hint: "TikTok photo posts (slideshows)." },
];

export default function DownloaderForm({ onNavigateToQueue, initialMode = "single" }) {
  const normalizeMode = (value) =>
    value === "bulk" || value === "export" ? value : "single";
  const [mode, setMode] = useState(normalizeMode(initialMode));
  const [url, setUrl] = useState("");
  const [policy, setPolicy] = useState(DEFAULT_DOWNLOAD_POLICY);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [urlError, setUrlError] = useState("");
  const { options: providerOptions, error: providersError } = useProviderOptions();

  useEffect(() => {
    setMode(normalizeMode(initialMode));
  }, [initialMode]);

  const handleDownload = async (e) => {
    e.preventDefault();
    if (!url.trim()) {
      setUrlError("Enter a media or profile URL.");
      document.getElementById("media-url")?.focus();
      return;
    }

    setLoading(true);
    setError("");
    setMessage("");
    setUrlError("");

    try {
      const data = await requestJson("/api/download-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim(), policy }),
      }, "Failed to submit download");

      const jobStatus = data.job?.requeued ? "requeued" : data.job?.created ? "queued" : "already queued";
      const jobLabel = data.type === "channel" ? "Profile scan" : "Download";
      setMessage(`${jobLabel} ${jobStatus}. Job #${data.job?.id || "pending"} is ready in the queue.`);
      setUrl("");

      if (onNavigateToQueue) {
        setTimeout(() => {
          onNavigateToQueue();
        }, 900);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleBulkQueued = (summaryText) => {
    setMessage(summaryText.endsWith(".") ? summaryText : `${summaryText}.`);
    setError("");
    if (onNavigateToQueue) {
      setTimeout(() => {
        onNavigateToQueue();
      }, 900);
    }
  };

  const policyGrid = (
    <div className="policy-grid" role="group" aria-label="Providers by media kind">
      {POLICY_COLUMNS.map((column) => (
        <section key={column.kind} className="policy-column" aria-labelledby={`download-${column.kind}-title`}>
          <h3 id={`download-${column.kind}-title`}>{column.title}</h3>
          <p className="supporting-text">{column.hint}</p>
          <ProviderPicker
            idPrefix={`download-${column.kind}`}
            providers={providerOptions[column.kind]}
            value={policy[column.kind]}
            onChange={(value) => setPolicy((current) => ({ ...current, [column.kind]: value }))}
            disabled={loading}
          />
        </section>
      ))}
    </div>
  );

  return (
    <div className={`narrow-page${mode === "bulk" || mode === "export" ? " wide" : ""}`}>
      <section className="panel feature-panel">
        <div className="section-heading">
          <div>
            <h2 className="page-title">On-demand downloader</h2>
            <p>Queue a TikTok profile, TikTok post, VSCO gallery, or direct media URL.</p>
          </div>
        </div>

        <div
          role="tablist"
          className="segmented-control download-mode-tabs"
          aria-label="Download input mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            className={mode === "single" ? "active" : ""}
            onClick={() => {
              setMode("single");
              setError("");
              setMessage("");
            }}
          >
            Single
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bulk"}
            className={mode === "bulk" ? "active" : ""}
            onClick={() => {
              setMode("bulk");
              setError("");
              setMessage("");
            }}
          >
            Bulk
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "export"}
            className={mode === "export" ? "active" : ""}
            onClick={() => {
              setMode("export");
              setError("");
              setMessage("");
            }}
          >
            Export
          </button>
        </div>

        {mode === "single" ? (
          <form onSubmit={handleDownload} className="stacked-form" noValidate>
            <Field id="media-url" label="Media link" error={urlError}>
              <input
                type="text"
                className="text-input"
                placeholder="https://www.tiktok.com/@user/video/123"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (urlError) setUrlError("");
                }}
                disabled={loading}
                required
              />
            </Field>

            {policyGrid}
            {providersError ? <Alert tone="error">{providersError}</Alert> : null}

            <Button variant="filled" type="submit" className="full-width" icon="download" loading={loading} disabled={loading}>
              {loading ? "Queueing..." : "Queue download"}
            </Button>
          </form>
        ) : mode === "bulk" ? (
          <div className="stacked-form">
            <BulkUrlImport
              policy={policy}
              disabled={loading}
              onError={(msg) => setError(msg || "")}
              onQueued={handleBulkQueued}
            >
              {policyGrid}
              {providersError ? <Alert tone="error">{providersError}</Alert> : null}
            </BulkUrlImport>
          </div>
        ) : (
          <div className="stacked-form">
            <ExportImport
              policy={policy}
              disabled={loading}
              onError={(msg) => setError(msg || "")}
              onQueued={handleBulkQueued}
            >
              {policyGrid}
              {providersError ? <Alert tone="error">{providersError}</Alert> : null}
            </ExportImport>
          </div>
        )}

        {message ? <Alert tone="success">{message}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </section>

      <section className="panel compact-panel">
        <h3>Accepted sources</h3>
        <ul className="tip-list">
          <li>TikTok profiles scan for new posts.</li>
          <li>Post URLs download a single item. Photo posts use the Photo column, everything else the Video column.</li>
          <li>Bulk mode accepts many links at once (paste or drop a .txt file). Review before queueing.</li>
          <li>Export mode imports TikTok Like List / Favorite Videos from an extracted .txt or user_data_tiktok.json. Share links resolve in Activity.</li>
          <li>With fallback on, the other providers that support the link are tried in turn.</li>
          <li>Archived media appears in the Archive view.</li>
        </ul>
      </section>
    </div>
  );
}