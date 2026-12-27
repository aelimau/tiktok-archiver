import React, { useState } from "react";
import { requestJson } from "../utils/api";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { Field } from "./ui/Field";

const BULK_URL_MAX = 500;

export default function BulkUrlImport({
  policy,
  disabled,
  onQueued,
  onError,
  children,
}) {
  const [text, setText] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [textError, setTextError] = useState("");
  const [showErrors, setShowErrors] = useState(false);

  const busy = disabled || reviewBusy || queueBusy;

  const ingestFile = (file) => {
    if (!file) return;
    const name = file.name.toLowerCase();
    if (!name.endsWith(".txt")) {
      onError?.("Drop a .txt file with one URL per line.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setText(String(reader.result || ""));
      setPreview(null);
      setTextError("");
      onError?.("");
    };
    reader.onerror = () => onError?.("Could not read the dropped file.");
    reader.readAsText(file);
  };

  const onDrop = (event) => {
    event.preventDefault();
    setDragOver(false);
    ingestFile(event.dataTransfer?.files?.[0]);
  };

  const handleReview = async () => {
    if (!text.trim()) {
      setTextError("Paste or drop a URL list first.");
      setPreview(null);
      return;
    }
    setReviewBusy(true);
    setTextError("");
    onError?.("");
    try {
      const data = await requestJson(
        "/api/download-bulk/preview",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        },
        "Failed to review URL list",
      );
      setPreview(data);
      setShowErrors(false);
    } catch (err) {
      setPreview(null);
      onError?.(err.message);
    } finally {
      setReviewBusy(false);
    }
  };

  const handleQueue = async () => {
    if (!preview?.targets?.length) return;
    setQueueBusy(true);
    onError?.("");
    try {
      const data = await requestJson(
        "/api/download-bulk",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, policy }),
        },
        "Failed to queue bulk downloads",
      );
      const { summary } = data;
      const parts = [];
      if (summary.queued) parts.push(`${summary.queued} queued`);
      if (summary.requeued) parts.push(`${summary.requeued} requeued`);
      if (summary.skipped) parts.push(`${summary.skipped} already in queue`);
      if (summary.invalid) parts.push(`${summary.invalid} invalid skipped`);
      onQueued?.(parts.length ? parts.join(", ") : "No new jobs added", data);
      setText("");
      setPreview(null);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setQueueBusy(false);
    }
  };

  const validCount = preview?.stats?.unique ?? 0;
  const overCap = validCount > BULK_URL_MAX;

  return (
    <div className="stacked-form bulk-import-fields">
      <Field
        id="bulk-url-text"
        label="URL list"
        hint="One URL per line, or paste text that contains links. TikTok export (tiktokv.com) links are not supported here."
        error={textError}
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
            id="bulk-url-text"
            className="cookies-textarea"
            placeholder={
              "https://www.tiktok.com/@user/video/123\nhttps://www.tiktok.com/@creator"
            }
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setPreview(null);
              if (textError) setTextError("");
            }}
            disabled={busy}
          />
          <p className="cookie-drop-hint">Drop a .txt file here, or paste above.</p>
        </div>
      </Field>

      <div className="form-actions">
        <Button
          variant="tonal"
          type="button"
          icon="fact_check"
          loading={reviewBusy}
          disabled={busy || !text.trim()}
          onClick={handleReview}
        >
          {reviewBusy ? "Reviewing..." : "Review list"}
        </Button>
        {preview ? (
          <Button
            variant="text"
            type="button"
            disabled={busy}
            onClick={() => {
              setPreview(null);
              setShowErrors(false);
            }}
          >
            Clear review
          </Button>
        ) : null}
      </div>

      {preview ? (
        <div className="bulk-import-preview panel-inset">
          <p className="bulk-import-summary">
            <strong>{preview.stats.unique}</strong> unique URL{preview.stats.unique === 1 ? "" : "s"} to
            queue
            {preview.stats.duplicatesRemoved
              ? ` (${preview.stats.duplicatesRemoved} duplicate${preview.stats.duplicatesRemoved === 1 ? "" : "s"} removed)`
              : ""}
            {preview.counts?.post != null ? (
              <>
                {" "}
                — {preview.counts.post} post{preview.counts.post === 1 ? "" : "s"},{" "}
                {preview.counts.channel} profile{preview.counts.channel === 1 ? "" : "s"}
              </>
            ) : null}
          </p>
          {preview.errors?.length ? (
            <div className="bulk-import-errors">
              <button
                type="button"
                className="text-button"
                onClick={() => setShowErrors((value) => !value)}
              >
                {preview.errors.length} invalid or unsupported link
                {preview.errors.length === 1 ? "" : "s"}
                {showErrors ? " (hide)" : " (show)"}
              </button>
              {showErrors ? (
                <ul className="bulk-import-error-list">
                  {preview.errors.map((entry) => (
                    <li key={`${entry.line}-${entry.raw}`}>
                      Line {entry.line}: {entry.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {preview.stats.unique === 0 ? (
            <Alert tone="info">No valid URLs to queue. Fix the list and review again.</Alert>
          ) : null}
          {overCap ? (
            <Alert tone="error">At most {BULK_URL_MAX} URLs per batch. Shorten the list and review again.</Alert>
          ) : null}
        </div>
      ) : null}

      {children}

      <Button
        variant="filled"
        type="button"
        className="full-width"
        icon="download"
        loading={queueBusy}
        disabled={busy || !preview || preview.stats.unique === 0 || overCap}
        onClick={handleQueue}
      >
        {queueBusy
          ? "Queueing..."
          : preview
            ? `Queue ${preview.stats.unique} download${preview.stats.unique === 1 ? "" : "s"}`
            : "Queue downloads"}
      </Button>
    </div>
  );
}