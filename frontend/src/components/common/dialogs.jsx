import { useId } from "react";
import { X } from "lucide-react";
import { c, fixed } from "../../theme.js";
import { useAction } from "../../hooks/useAction.js";
import { useDialog } from "../../hooks/useDialog.js";
import { cancelButton, primaryButton, uiText } from "../../styles.js";
import { UploadProgress } from "./UploadProgress.jsx";

// Every destructive action goes through this: say exactly what will happen,
// then do it only on an explicit second click. cancelLabel names the other way out ("Keep the name").
// upload (hooks/useUpload.js): when the confirmed action sends a file, how far along it is
export function ConfirmDialog({ title, confirmLabel = "Delete", cancelLabel = "Cancel", tone = "danger", onConfirm, onClose, upload, children }) {
  const { busy: submitting, error: errorMsg, run: act } = useAction();

  const run = () =>
    act(async () => {
      await onConfirm();
      onClose();
    });

  return (
    <Modal title={title} onClose={submitting ? () => {} : onClose} width={480}>
      <div style={uiText(13, c.textMuted, { lineHeight: 1.6, marginBottom: 14 })}>{children}</div>
      <UploadProgress upload={upload} />
      {errorMsg && (
        <div style={uiText(12, tone === "danger" ? c.danger : c.amber, { marginBottom: 10, lineHeight: 1.5 })}>{errorMsg}</div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button
          onClick={onClose}
          disabled={submitting}
          style={cancelButton(submitting)}
        >
          {cancelLabel}
        </button>
        <button
          onClick={run}
          disabled={submitting}
          style={{ ...primaryButton(submitting), ...(tone === "danger" && { background: c.danger, color: c.onDanger }) }}
        >
          {submitting ? (tone === "danger" ? "Deleting…" : "Working…") : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function DeleteWarning({ children }) {
  return <div style={{ color: c.amber, marginTop: 8 }}>{children}</div>;
}

// A dialog over the page: a title bar with a close button, and its content. Clicking outside it or Esc closes it, unless
// closeOnBackdrop is false (a dialog with work under way that only its own Cancel should end). The keyboard stays in it.
export function Modal({ title, onClose, children, width = 420, closeOnBackdrop = true }) {
  const box = useDialog(closeOnBackdrop ? onClose : null);
  const titleId = useId();
  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (closeOnBackdrop) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: fixed.backdrop,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 50,
      }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="fh-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width,
          maxWidth: "90vw",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          background: c.panel,
          border: `1px solid ${c.borderStrong}`,
          borderRadius: 6,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "14px 16px",
            borderBottom: `1px solid ${c.border}`,
            flexShrink: 0,
          }}
        >
          <div id={titleId} style={uiText(14, c.heading, { fontWeight: 600 })}>{title}</div>
          <button
            onClick={onClose}
            title={closeOnBackdrop ? "Close (Esc)" : "Close"}
            aria-label="Close"
            style={{ background: "none", border: "none", color: c.textFaint, cursor: "pointer", padding: 2 }}
          >
            <X size={16} />
          </button>
        </div>
        <div style={{ padding: 16, overflow: "auto" }}>{children}</div>
      </div>
    </div>
  );
}

// upload (hooks/useUpload.js): how far along the form's upload is, shown above the buttons while it's on its way
export function ModalActions({ onClose, onSubmit, actionLabel, submitting, errorMsg, submittingLabel = "Uploading…", upload }) {
  return (
    <div>
      <UploadProgress upload={upload} />
      {errorMsg && (
        <div style={uiText(12, c.amber, { marginBottom: 10, lineHeight: 1.5 })}>{errorMsg}</div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
        <button
          onClick={onClose}
          disabled={submitting}
          style={cancelButton(submitting)}
        >
          Cancel
        </button>
        <button
          onClick={onSubmit}
          disabled={submitting}
          style={primaryButton(submitting)}
        >
          {submitting ? submittingLabel : actionLabel}
        </button>
      </div>
    </div>
  );
}
