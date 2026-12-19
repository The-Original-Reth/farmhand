import { c } from "../../theme.js";
import { linkButton, monoText, uiText } from "../../styles.js";
import { formatBytes } from "../../lib/format.js";
import { ProgressBar } from "./ui.jsx";

const pct = (sent, total) => (total ? Math.floor((sent / total) * 100) : 100);

// How far along an upload is (hooks/useUpload.js): the file on its way, its percent and bytes sent of its size, and
// with several files which one of how many and how far along all of them are. Once all is sent it says it's waiting
// for the server (saving it, drawing previews). Cancel upload stops it while it's being sent. Nothing is shown when
// no upload is under way.
export function UploadProgress({ upload, style }) {
  const s = upload?.state;
  if (!s) return null;
  const filePct = pct(s.fileSent, s.fileSize);
  const allPct = pct(s.sent, s.total);
  return (
    <div
      data-testid="upload-progress"
      role="status"
      style={{ border: `1px solid ${c.border}`, borderRadius: 4, padding: "8px 10px", marginBottom: 12, background: c.panelAlt, minWidth: 0, ...style }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span data-testid="upload-progress-name" title={s.name} style={monoText(12, c.textPrimary, { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" })}>
          {s.name}
        </span>
        <span data-testid="upload-progress-percent" style={monoText(12, c.heading, { flexShrink: 0 })}>
          {s.processing ? "100%" : `${filePct}%`}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`Uploading ${s.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={s.processing ? 100 : filePct}
        style={{ margin: "6px 0 4px", ...(s.processing && { animation: "fh-pulse 1.4s ease-in-out infinite" }) }}
      >
        <ProgressBar pct={s.processing ? 100 : filePct} color={c.teal} smooth />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span data-testid="upload-progress-bytes" style={uiText(12, c.textFaint, { flex: 1, minWidth: 0 })}>
          {s.processing
            ? "Processing… all sent, waiting for the server"
            : `${formatBytes(s.fileSent)} of ${formatBytes(s.fileSize)} · ${formatBytes(s.fileSize - s.fileSent)} left`}
          {s.count > 1 && ` · file ${s.index} of ${s.count}`}
        </span>
        {!s.processing && (
          <button type="button" data-testid="upload-progress-cancel" onClick={upload.cancel} style={linkButton(12)}>
            Cancel upload
          </button>
        )}
      </div>
      {s.count > 1 && (
        <div data-testid="upload-progress-overall" style={{ marginTop: 6 }}>
          <ProgressBar pct={allPct} color={c.amber} height={4} smooth />
          <div style={uiText(11, c.textFaint, { marginTop: 3 })}>
            All {s.count} files: {allPct}% · {formatBytes(s.sent)} of {formatBytes(s.total)}
          </div>
        </div>
      )}
    </div>
  );
}
