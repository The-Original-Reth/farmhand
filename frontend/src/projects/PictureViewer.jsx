import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { c, fixed } from "../theme.js";
import { DownloadButton } from "../components/common/ui.jsx";
import { monoText, toolButton, uiText } from "../styles.js";

// A project's picture documents shown large, one at a time: its name, which one of how many, Download and Close above
// it, and Previous / Next (the arrow keys, or a swipe on a phone) when there are several. Esc, Close or a click
// outside the picture closes it. While the full picture comes from the share, its small preview stands in; one that
// can't be loaded says so (it can still be downloaded, which tells the operator why).
// pictures: [{ id, name, src, thumb, download }] (projects/pictures.js); start: the index shown first.
export function PictureViewer({ pictures, start = 0, onClose }) {
  const [at, setAt] = useState(Math.min(start, pictures.length - 1));
  const [state, setState] = useState("loading"); // loading | shown | failed, for the picture at `at`
  const swipeFrom = useRef(null);
  const closeRef = useRef(null);
  const several = pictures.length > 1;
  const pic = pictures[at];
  const go = useCallback((step) => setAt((i) => (i + step + pictures.length) % pictures.length), [pictures.length]);

  useEffect(() => setState("loading"), [pic?.src]);
  useEffect(() => {
    const key = (e) => {
      if (e.key === "Escape") onClose();
      else if (several && e.key === "ArrowLeft") go(-1);
      else if (several && e.key === "ArrowRight") go(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, go, several]);
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus();
    const overflow = document.body.style.overflow; // the page behind stays put
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);
  if (!pic) return null;

  const stepButton = (step) => (
    <button
      data-testid={step < 0 ? "picture-previous" : "picture-next"}
      onClick={(e) => {
        e.stopPropagation();
        go(step);
      }}
      title={step < 0 ? "Previous picture (←)" : "Next picture (→)"}
      aria-label={step < 0 ? "Previous picture" : "Next picture"}
      style={toolButton(12, {
        position: "absolute", top: "50%", transform: "translateY(-50%)", [step < 0 ? "left" : "right"]: 8,
        padding: 8, borderRadius: 20, background: c.panel, borderColor: c.borderStrong, color: c.textPrimary,
      })}
    >
      {step < 0 ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
    </button>
  );

  return (
    <div
      data-testid="picture-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={pic.name}
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 60, background: fixed.backdrop, display: "flex", alignItems: "center", justifyContent: "center", padding: "min(24px, 3vw)" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: "flex", flexDirection: "column", maxWidth: "100%", maxHeight: "100%", minWidth: "min(360px, 100%)",
          background: c.panel, border: `1px solid ${c.borderStrong}`, borderRadius: 6, overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px 8px 14px", borderBottom: `1px solid ${c.border}`, flexShrink: 0 }}>
          <span data-testid="picture-name" title={pic.name} style={monoText(13, c.heading, { flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" })}>
            {pic.name}
          </span>
          {several && (
            <span data-testid="picture-count" style={uiText(12, c.textFaint, { whiteSpace: "nowrap" })}>
              {at + 1} of {pictures.length}
            </span>
          )}
          <DownloadButton href={pic.download} />
          <button
            ref={closeRef}
            data-testid="picture-close"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close"
            style={toolButton(12, { padding: "4px 6px", color: c.textMuted })}
          >
            <X size={16} />
          </button>
        </div>
        <div
          onTouchStart={(e) => (swipeFrom.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].clientX - (swipeFrom.current ?? e.changedTouches[0].clientX);
            swipeFrom.current = null;
            if (several && Math.abs(dx) > 50) go(dx > 0 ? -1 : 1);
          }}
          style={{ position: "relative", background: state === "failed" ? c.panel : fixed.preview, display: "flex", alignItems: "center", justifyContent: "center", minHeight: 200, overflow: "hidden" }}
        >
          {state === "failed" ? (
            <div data-testid="picture-failed" style={uiText(13, c.textMuted, { padding: "40px 64px", lineHeight: 1.6, maxWidth: 460, textAlign: "center" })}>
              This picture can't be shown right now. Its file may be missing, or the network share it's kept on may not be
              reachable. Try Download to see what the share answers.
            </div>
          ) : (
            <>
              {/* the small preview, while the full picture is on its way */}
              {state === "loading" && pic.thumb && (
                <img src={pic.thumb} alt="" style={{ position: "absolute", width: "min(70vh, 90vw)", height: "min(70vh, 90vw)", objectFit: "contain", filter: "blur(2px)", opacity: 0.6 }} />
              )}
              <img
                key={pic.src}
                data-testid="picture-full"
                src={pic.src}
                alt={pic.name}
                onLoad={() => setState("shown")}
                onError={() => setState("failed")}
                style={{
                  display: "block", maxWidth: "calc(100vw - min(48px, 6vw) - 2px)", maxHeight: "calc(100vh - min(48px, 6vw) - 60px)",
                  minWidth: state === "loading" ? "min(70vh, 90vw)" : undefined, minHeight: state === "loading" ? "min(70vh, 90vw)" : undefined,
                  objectFit: "contain", opacity: state === "shown" ? 1 : 0, position: "relative",
                }}
              />
              {state === "loading" && (
                <span style={uiText(12, c.textMuted, { position: "absolute", bottom: 10, background: c.panel, border: `1px solid ${c.border}`, borderRadius: 3, padding: "3px 8px" })}>
                  Loading the full picture…
                </span>
              )}
            </>
          )}
          {several && stepButton(-1)}
          {several && stepButton(1)}
        </div>
      </div>
    </div>
  );
}
