import React, { useCallback, useEffect, useRef, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";
import SystemOverview from "./SystemOverview";
import Button from "./ui/Button";
import Alert from "./ui/Alert";
import EmptyState from "./ui/EmptyState";
import Icon from "./ui/Icon";
import ProviderPicker from "./ProviderPicker";
import Pager from "./ui/Pager";
import { usePolling } from "../utils/usePolling";
import { requestJson } from "../utils/api";
import { formatDateTime, formatDurationBetween } from "../utils/format";
import { readableUrl } from "../utils/media";
import { DEFAULT_DOWNLOAD_POLICY } from "../utils/downloadPolicy";
import { useProviderOptions } from "../utils/providers";

const terminalStatuses = ["failed", "completed", "cancelled"];
const QUEUE_PAGE_SIZE = 25;

const durationLabel = (job) => {
  const start = job.started_at || job.created_at;
  return formatDurationBetween(start, job.completed_at, "Unknown");
};

const jobStatusTone = (status) => {
  if (status === "downloading") return "info";
  if (status === "completed") return "ok";
  if (status === "failed" || status === "cancelled") return "danger";
  return "muted";
};

// Scan jobs are labelled by the source they scan; older jobs without one are profile scans.
const SCAN_LABELS = { profile: "profile scan", likes: "likes scan", reposts: "reposts scan" };
const jobTypeLabel = (job) => {
  if (job.type === "import") return "URL import";
  if (job.type === "channel") return SCAN_LABELS[job.source] || "profile scan";
  return "download";
};

const displayJobUrl = (job) => {
  if (job.type === "import") {
    const match = /^import:\/\/batch\/(\d+)$/.exec(job.url);
    if (match) return `Import batch #${match[1]}`;
  }
  return readableUrl(job.url);
};

const statusIcon = (status) => {
  if (status === "downloading") return "downloading";
  if (status === "completed") return "check_circle";
  if (status === "failed") return "error";
  if (status === "cancelled") return "cancel";
  return "schedule";
};

const countByStatus = (jobs) => jobs.reduce((counts, job) => {
  counts[job.status] = (counts[job.status] || 0) + 1;
  return counts;
}, {});

function RetryControls({ job, providers, onRetry }) {
  const kind = job.kind === "photo" ? "photo" : "video";
  const [choice, setChoice] = useState(DEFAULT_DOWNLOAD_POLICY[kind]);

  return (
    <div className="job-retry">
      <ProviderPicker
        idPrefix={`retry-${job.id}`}
        providers={providers[kind]}
        value={choice}
        onChange={setChoice}
      />
      <Button variant="tonal" onClick={() => onRetry({ policy: { [kind]: choice } })}>
        Retry with {choice.provider}
      </Button>
    </div>
  );
}

function JobRow({ job, selected, onSelect, onAction, providers }) {
  const canCancel = job.status === "downloading" || job.status === "pending";
  const canRetry = job.status === "failed" || job.status === "cancelled";
  const canDelete = job.status !== "downloading";
  const progress = job.progress || 0;

  return (
    <article className={`job-item ${selected ? "active-selection" : ""}`}>
      <button type="button" className="job-main" onClick={() => onSelect(job)}>
        <span className="job-title-row">
          <strong className="job-url" title={job.url}>{displayJobUrl(job)}</strong>
          <span className={`job-status-badge ${job.status}`}>
            <Icon name={statusIcon(job.status)} size={16} />
            {job.status}
          </span>
        </span>
        <span className="job-subline">
          <span className={`job-type-badge ${job.type}`}>{jobTypeLabel(job)}</span>
          <span>{progress}%</span>
          <span>{durationLabel(job)}</span>
          <span>try {job.attempt_count || 0}/{job.max_attempts || 3}</span>
        </span>
        <span className="progress-bar-wrapper" aria-hidden="true">
          <span className="progress-bar-fill" style={{ width: `${progress}%` }} />
        </span>
        {job.next_attempt_at ? <span className="retry-note">Retry {formatDateTime(job.next_attempt_at)}</span> : null}
        {job.status_message && (job.type === "import" || (job.status === "completed" && job.type === "post")) ? (
          <span className="job-completion-note">{job.status_message}</span>
        ) : null}
      </button>
      <div className="job-actions">
        {canCancel ? (
          <Button variant="text" className="btn-danger-text" onClick={() => onAction(`/api/queue/${job.id}/cancel`)}>
            Cancel
          </Button>
        ) : null}
        {canDelete ? (
          <Button variant="text" onClick={() => onAction(`/api/queue/${job.id}`, "DELETE")}>
            Delete
          </Button>
        ) : null}
      </div>
      {canRetry && job.type === "post" ? (
        <RetryControls
          job={job}
          providers={providers}
          onRetry={(body) => onAction(`/api/queue/${job.id}/retry`, "POST", body)}
        />
      ) : null}
    </article>
  );
}


export default function LogQueue({ onQueueChanged, status }) {
  const [confirmation, setConfirmation] = useState(null);
  const [activeJobs, setActiveJobs] = useState([]);
  const [historyJobs, setHistoryJobs] = useState([]);
  const [activePage, setActivePage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [activeTotal, setActiveTotal] = useState(0);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [state, setState] = useState({ isPaused: false });
  const [selectedJob, setSelectedJob] = useState(null);
  const [jobLogs, setJobLogs] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [summary, setSummary] = useState({ counts: {} });
  const [actionError, setActionError] = useState("");
  const [queueError, setQueueError] = useState("");
  const { options: providerOptions } = useProviderOptions();
  const terminalRef = useRef(null);
  const consoleRef = useRef(null);

  const fetchQueue = useCallback(async (signal) => {
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        type: typeFilter,
        limit: String(QUEUE_PAGE_SIZE),
        active_page: String(activePage),
        history_page: String(historyPage),
      });
      const data = await requestJson(`/api/queue?${params}`, { signal }, "Failed to load queue");
      if (signal?.aborted) return;
      const nextActiveTotal = data.activeTotal || 0;
      const nextHistoryTotal = data.historyTotal || 0;
      // Jobs finishing or being cleared can shrink a list under the current page; step back to the last page.
      const lastActivePage = Math.max(1, Math.ceil(nextActiveTotal / QUEUE_PAGE_SIZE));
      const lastHistoryPage = Math.max(1, Math.ceil(nextHistoryTotal / QUEUE_PAGE_SIZE));
      if (activePage > lastActivePage) {
        setActivePage(lastActivePage);
        return;
      }
      if (historyPage > lastHistoryPage) {
        setHistoryPage(lastHistoryPage);
        return;
      }
      setActiveJobs(data.active || []);
      setActiveTotal(nextActiveTotal);
      setHistoryJobs(data.history || []);
      setHistoryTotal(nextHistoryTotal);
      setState(data.state || {});
      setSummary(data.summary || { counts: {} });
      setQueueError("");
      setSelectedJob((selected) => {
        if (!selected) return null;
        const fresh = [...(data.active || []), ...(data.history || [])].find((job) => job.id === selected.id);
        // A job can move off this page as others finish; keep the open console. runAction clears it on delete.
        return fresh || selected;
      });
    } catch (error) {
      if (!signal?.aborted) setQueueError(error.message);
    }
  }, [statusFilter, typeFilter, activePage, historyPage]);

  const selectedId = selectedJob?.id;
  const fetchLogs = useCallback(async (signal) => {
    try {
      const data = await requestJson(`/api/queue/${selectedId}/logs`, { signal }, "Failed to load job logs");
      if (!signal.aborted) setJobLogs(data.logs || "No log output yet.");
    } catch (error) {
      if (!signal.aborted) setJobLogs(error.message);
    }
  }, [selectedId]);

  const runAction = async (path, method = "POST", body) => {
    await requestJson(path, {
      method,
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    }, "Queue action failed");
    setActionError("");
    if (method === "DELETE") setSelectedJob(null);
    await fetchQueue();
    onQueueChanged?.();
  };

  const handleAction = (path, method = "POST", body) => {
    if (method === "DELETE" || path.endsWith("/cancel")) {
      const clearing = path.endsWith("/history/completed");
      const cancelling = path.endsWith("/cancel");
      setConfirmation({
        title: clearing ? "Clear completed history?" : cancelling ? "Cancel this job?" : "Delete this history entry?",
        message: clearing ? "Remove all completed and cancelled job entries and their logs. Archived media will be kept." : cancelling ? "Stop this download or remove it from the waiting queue." : "Remove this job entry and its logs. Archived media will be kept.",
        label: clearing ? "Clear completed" : cancelling ? "Cancel job" : "Delete entry",
        path,
        method,
      });
      return;
    }
    runAction(path, method, body).catch((err) => setActionError(err.message));
  };

  // Filter changes go back to the first page of both lists.
  const changeStatusFilter = (value) => {
    setStatusFilter(value);
    setActivePage(1);
    setHistoryPage(1);
  };
  const changeTypeFilter = (value) => {
    setTypeFilter(value);
    setActivePage(1);
    setHistoryPage(1);
  };

  usePolling(fetchQueue, activeTotal > 0 ? 3000 : 10000);
  usePolling(fetchLogs, selectedJob?.status === "downloading" || selectedJob?.status === "pending" ? 3000 : null, Boolean(selectedId));

  useEffect(() => { setJobLogs(""); }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    consoleRef.current?.scrollIntoView({
      block: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [selectedId]);

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [jobLogs]);

  const jobs = [...activeJobs, ...historyJobs];
  const counts = { ...countByStatus(jobs), ...(summary.counts || {}) };
  const activeCount = activeTotal;

  return (
    <div className="queue-console">
      {confirmation ? (
        <ConfirmDialog
          title={confirmation.title}
          message={confirmation.message}
          confirmLabel={confirmation.label}
          onConfirm={() => runAction(confirmation.path, confirmation.method)}
          onClose={() => setConfirmation(null)}
        />
      ) : null}
      <details className="system-details">
        <summary>System details</summary>
        <SystemOverview status={status} />
      </details>
      {queueError ? <Alert tone="error">{queueError}</Alert> : null}
      {actionError ? <Alert tone="error">{actionError}</Alert> : null}

      <div className="queue-summary" aria-label="Queue summary">
        {["downloading", "pending", "failed", "completed"].map((item) => (
          <span key={item} className={`queue-summary-chip ${jobStatusTone(item)}`}>
            <strong>{counts[item] || 0}</strong>
            {({ downloading: "Downloading", pending: "Waiting", failed: "Failed", completed: "Completed" })[item]}
          </span>
        ))}
      </div>

      <div className="queue-toolbar">
        <div className="segmented-control">
          <button type="button" className={!statusFilter ? "active" : ""} onClick={() => changeStatusFilter("")}>History</button>
          {terminalStatuses.map((item) => (
            <button key={item} type="button" className={statusFilter === item ? "active" : ""} onClick={() => changeStatusFilter(item)}>
              {item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
        </div>
        <select className="select-input" aria-label="Activity type" value={typeFilter} onChange={(event) => changeTypeFilter(event.target.value)}>
          <option value="">All types</option>
          <option value="channel">Channels</option>
          <option value="post">Downloads</option>
        </select>
        <Button variant="tonal" icon={state.isPaused ? "play_arrow" : "pause"} onClick={() => handleAction(state.isPaused ? "/api/queue/resume" : "/api/queue/pause")}>
          {state.isPaused ? "Resume queue" : "Pause queue"}
        </Button>
        <Button variant="outlined" icon="delete" onClick={() => handleAction("/api/queue/history/completed", "DELETE")}>
          Clear completed
        </Button>
      </div>

      <div className={`queue-layout ${selectedJob ? "with-console" : ""}`}>
        <div className="queue-stack">
          <section className="queue-section">
            <div className="queue-section-header">
              <h2>Now</h2>
              <span>{activeCount} active</span>
            </div>
            <div className="queue-list">
              {activeJobs.length === 0 ? (
                <EmptyState compact icon="hourglass_empty" title="Nothing is running or waiting." />
              ) : activeJobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  selected={selectedJob?.id === job.id}
                  onSelect={setSelectedJob}
                  onAction={handleAction}
                  providers={providerOptions}
                />
              ))}
            </div>
            <Pager label="Now" page={activePage} pageSize={QUEUE_PAGE_SIZE} total={activeTotal} onPage={setActivePage} />
          </section>

          <section className="queue-section">
            <div className="queue-section-header">
              <h2>Recent</h2>
              <span>{historyTotal} total</span>
            </div>
            <div className="queue-list">
              {historyJobs.length === 0 ? (
                <EmptyState compact icon="history" title="No finished jobs match this filter." />
              ) : historyJobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  selected={selectedJob?.id === job.id}
                  onSelect={setSelectedJob}
                  onAction={handleAction}
                  providers={providerOptions}
                />
              ))}
            </div>
            <Pager label="Recent" page={historyPage} pageSize={QUEUE_PAGE_SIZE} total={historyTotal} onPage={setHistoryPage} />
          </section>
        </div>

        {selectedJob ? (
          <aside className="console-panel" ref={consoleRef}>
            <div className="console-header">
              <div>
                <strong>Job #{selectedJob.id}</strong>
                <span>{selectedJob.status} / {selectedJob.type}</span>
              </div>
              <Button variant="text" onClick={() => setSelectedJob(null)}>Close</Button>
            </div>
            <pre ref={terminalRef} className="terminal-panel">{jobLogs}</pre>
            {selectedJob.error_message ? <Alert tone="error">{selectedJob.error_message}</Alert> : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
