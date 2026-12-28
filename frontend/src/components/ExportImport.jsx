import React, { useState } from "react";
import { requestJson } from "../utils/api";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import { Field } from "./ui/Field";

const IMPORT_BATCH_MAX = 10_000;

const detectFormat = (fileName, text) => {
  const name = String(fileName || "").toLowerCase();
  if (name.endsWith(".json")) return "json";
  if (name.endsWith(".txt")) return "txt";
  const trimmed = String(text || "").trim();
  if (trimmed.startsWith("{")) return "json";
  return "txt";
};

export default function ExportImport({
  policy,
  disabled,
  onQueued,
  onError,
  children,
}) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState("txt");
  const [likes, setLikes] = useState(true);
  const [favoriteVideos, setFavoriteVideos] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  const [textError, setTextError] = useState("");
  const [showErrors, setShowErrors] = useState(false);

  const busy = disabled || reviewBusy || queueBusy;

  const selectedSections = () => {
    const sections = [];
    if (likes) sections.push("likes");
    if (favoriteVideos) sections.push("favoriteVideos");
    return sections;
  };

  const ingestFile = (file) => {
    if (!file) return;
    const name = file.name.toLowerCase();
    if (!name.endsWith(".txt") && !name.endsWith(".json")) {
      onError?.("Drop an extracted Like List .txt, Favorite Videos .txt, or user_data_tiktok.json.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const nextText = String(reader.result || "");
      setText(nextText);
      setFileName(file.name);
      setFormat(detectFormat(file.name, nextText));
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

  const requestBody = () => ({
    format,
    text,
    sections: format === "json" ? selectedSections() : undefined,
  });

  const handleReview = async () => {
    if (!text.trim()) {
      setTextError("Drop a TikTok export .txt or .json file first.");
      setPreview(null);
      return;
    }
    if (format === "json" && !likes && !favoriteVideos) {
      setTextError("Select Like List and/or Favorite Videos.");
      setPreview(null);
      return;
    }
    setReviewBusy(true);
    setTextError("");
    onError?.("");
    try {
      const data = await requestJson(
        "/api/export-import/preview",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody()),
        },
        "Failed to review export file",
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
    if (!preview?.stats?.uniqueVideoIds) return;
    setQueueBusy(true);
    onError?.("");
    try {
      const data = await requestJson(
        "/api/export-import/submit",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...requestBody(), policy, label: "TikTok export" }),
        },
        "Failed to start export import",
      );
      const batchId = data.batch?.id;
      const importJobId = data.importJob?.id;
      const total = data.batch?.total ?? preview.stats.uniqueVideoIds;
      const invalid = data.errors?.length ?? 0;
      const parts = [
        `Export import batch #${batchId} started (${total} video${total === 1 ? "" : "s"})`,
      ];
      if (importJobId) {
        parts.push(`job #${importJobId} is resolving share links in Activity`);
      }
      if (invalid) parts.push(`${invalid} parse error${invalid === 1 ? "" : "s"} skipped`);
      onQueued?.(parts.join(". "), data);
      setText("");
      setFileName("");
      setPreview(null);
    } catch (err) {
      onError?.(err.message);
    } finally {
      setQueueBusy(false);
    }
  };

  const uniqueCount = preview?.stats?.uniqueVideoIds ?? 0;
  const overCap = uniqueCount > IMPORT_BATCH_MAX;

  return (
    <div className="stacked-form bulk-import-fields">
      <Field
        id="export-import-text"
        label="TikTok data export"
        hint="Drop an extracted Like List.txt, Favorite Videos.txt, or user_data_tiktok.json. Unzip the official export first. Share links are resolved in Activity after import starts and can take a long time."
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
            id="export-import-text"
            className="cookies-textarea"
            placeholder={"Date: 2026-12-15 11:58:37 UTC\nLink: https://www.tiktokv.com/share/video/7719367834148670728/"}
            value={text}
            onChange={(event) => {
              const next = event.target.value;
              setText(next);
              setFormat(detectFormat(fileName, next));
              setPreview(null);
              if (textError) setTextError("");
            }}
            disabled={busy}
          />
          <p className="cookie-drop-hint">
            {fileName
              ? `Loaded ${fileName} (${format === "json" ? "JSON" : "text"}).`
              : "Drop a .txt or .json export file here, or paste the contents above."}
          </p>
        </div>
      </Field>

      {format === "json" ? (
        <div className="export-section-toggles" role="group" aria-label="Export sections">
          <label className="check-pill">
            <input
              type="checkbox"
              checked={likes}
              disabled={busy}
              onChange={(event) => {
                setLikes(event.target.checked);
                setPreview(null);
              }}
            />
            Like List
          </label>
          <label className="check-pill">
            <input
              type="checkbox"
              checked={favoriteVideos}
              disabled={busy}
              onChange={(event) => {
                setFavoriteVideos(event.target.checked);
                setPreview(null);
              }}
            />
            Favorite Videos
          </label>
        </div>
      ) : null}

      <div className="form-actions">
        <Button
          variant="tonal"
          type="button"
          icon="fact_check"
          loading={reviewBusy}
          disabled={busy || !text.trim()}
          onClick={handleReview}
        >
          {reviewBusy ? "Reviewing..." : "Review export"}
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
            <strong>{preview.stats.uniqueVideoIds}</strong> unique video
            {preview.stats.uniqueVideoIds === 1 ? "" : "s"} to import
            {preview.stats.duplicatesRemoved
              ? ` (${preview.stats.duplicatesRemoved} duplicate${preview.stats.duplicatesRemoved === 1 ? "" : "s"} removed)`
              : ""}
            {format === "json" ? (
              <>
                {" "}
                — {preview.sections?.likes ?? 0} like
                {(preview.sections?.likes ?? 0) === 1 ? "" : "s"},{" "}
                {preview.sections?.favoriteVideos ?? 0} favorite video
                {(preview.sections?.favoriteVideos ?? 0) === 1 ? "" : "s"}
              </>
            ) : (
              <> — {preview.stats.refs} link{preview.stats.refs === 1 ? "" : "s"} in file</>
            )}
          </p>
          <p className="supporting-text">
            Canonical @user/video URLs are resolved in Activity after you start the import.
            Large lists can take hours. If resolution fails, add TikTok cookies on the Access tab.
          </p>
          {preview.errors?.length ? (
            <div className="bulk-import-errors">
              <button
                type="button"
                className="text-button"
                onClick={() => setShowErrors((value) => !value)}
              >
                {preview.errors.length} parse error{preview.errors.length === 1 ? "" : "s"}
                {showErrors ? " (hide)" : " (show)"}
              </button>
              {showErrors ? (
                <ul className="bulk-import-error-list">
                  {preview.errors.map((entry, index) => (
                    <li key={`${entry.line}-${entry.raw}-${index}`}>
                      {entry.line ? `Line ${entry.line}: ` : ""}
                      {entry.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {uniqueCount === 0 ? (
            <Alert tone="info">No videos to import. Check the file and selected sections, then review again.</Alert>
          ) : null}
          {overCap ? (
            <Alert tone="error">
              At most {IMPORT_BATCH_MAX.toLocaleString()} videos per batch. Split the export and review again.
            </Alert>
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
        disabled={busy || !preview || uniqueCount === 0 || overCap}
        onClick={handleQueue}
      >
        {queueBusy
          ? "Starting..."
          : preview
            ? `Start import (${uniqueCount} video${uniqueCount === 1 ? "" : "s"})`
            : "Start import"}
      </Button>
    </div>
  );
}
