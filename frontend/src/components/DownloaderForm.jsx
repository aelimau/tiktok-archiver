import React, { useState } from "react";
import { requestJson } from "../utils/api";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { Field } from "./ui/Field";

export default function DownloaderForm({ onNavigateToQueue }) {
  const [url, setUrl] = useState("");
  const [downloader, setDownloader] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [urlError, setUrlError] = useState("");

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
        body: JSON.stringify({ url: url.trim(), downloader }),
      }, "Failed to submit download");

      const jobStatus = data.job?.requeued ? "requeued" : data.job?.created ? "queued" : "already queued";
      const jobLabel = data.type === "channel" ? "Profile scan" : data.type === "gallery-dl" ? "gallery-dl download" : "Download";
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

  return (
    <div className="narrow-page">
      <section className="panel feature-panel">
        <div className="section-heading">
          <div>
            <h2 className="page-title">On-demand downloader</h2>
            <p>Queue a TikTok profile, TikTok post, VSCO gallery, or direct media URL.</p>
          </div>
        </div>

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

          <fieldset className="form-group">
            <legend className="form-label">Downloader</legend>
            <div className="segmented-control download-mode" role="group" aria-label="Downloader">
              <button type="button" className={downloader === "auto" ? "active" : ""} aria-pressed={downloader === "auto"} onClick={() => setDownloader("auto")} disabled={loading}>
                Auto
              </button>
              <button type="button" className={downloader === "gallery-dl" ? "active" : ""} aria-pressed={downloader === "gallery-dl"} onClick={() => setDownloader("gallery-dl")} disabled={loading}>
                gallery-dl
              </button>
            </div>
          </fieldset>

          <Button variant="filled" type="submit" className="full-width" icon="download" loading={loading} disabled={loading}>
            {loading ? "Queueing..." : "Queue download"}
          </Button>
        </form>

        {message ? <Alert tone="success">{message}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
      </section>

      <section className="panel compact-panel">
        <h3>Accepted sources</h3>
        <ul className="tip-list">
          <li>TikTok profiles scan for new posts.</li>
          <li>Post URLs download a single item.</li>
          <li>gallery-dl can be selected for any HTTP URL.</li>
          <li>Archived media appears in the Archive view.</li>
        </ul>
      </section>
    </div>
  );
}
