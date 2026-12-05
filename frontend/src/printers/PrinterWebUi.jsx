import { useEffect, useRef, useState } from "react";
import { AppWindow, ExternalLink, RotateCw } from "lucide-react";
import { c } from "../theme.js";
import { headerButton, monoText, panelBox, primaryButton, toolButton, uiText } from "../styles.js";
import { blockedAsMixedContent, useOpenPrinterUi, webUiOf } from "./webUi.js";

// How long the printer's page gets to load in the frame before Farmhand says it didn't. Mainsail on a Pi answers on the
// LAN in a second or two; a busy Pi 3 can take five or more.
const LOAD_TIMEOUT_MS = 20000;

// What the frame may do: everything the printer's page needs (its scripts, its own storage and logins, uploading and
// downloading files, its confirm dialogs, links it opens in a new tab), but not take over Farmhand's own window.
const FRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

// The printer's own web page (Mainsail, Fluidd, PrusaLink, or its page on Prusa Connect), inside Farmhand: a step under
// the printer on the Printers page (Printers / VT 1190 / Mainsail), filling the space under the top bar. "Open in new
// window" is always beside it.
//
// What Farmhand can and can't tell about the frame. The printer's page is on another address, so the browser keeps its
// contents (and whether it worked) from Farmhand: all Farmhand sees is the frame's load event.
// - Mixed content (Farmhand on https://, the printer on http://) is known before trying: the browser would refuse it,
//   so the page goes straight to the explanation and the new-window link.
// - A page that never finishes loading (the printer is off, the address is wrong and the connection hangs) is caught by
//   LOAD_TIMEOUT_MS: the explanation is shown instead, and the frame keeps loading behind it. If something comes back
//   after that it may be the printer's page or the browser's own "can't reach" page (often just after the timeout, for
//   a printer that's off), and Farmhand can't tell which, so it offers to show it rather than switching by itself.
// - A printer that refuses to be shown inside another page (X-Frame-Options or CSP frame-ancestors), or one the browser
//   gives up on straight away (connection refused), can't be told apart from success: the browser puts its own error
//   page in the frame and still says it loaded. That's why the line above the frame always says what to do when the
//   frame stays blank or shows an error, and the new-window link is always there.
export function PrinterWebUiPage({ printer }) {
  const web = webUiOf(printer);
  if (!web) {
    return (
      <Notice title="No web page to show">
        Farmhand has no address for {printer.name}'s own web page. Add its IP address (or its PrusaLink address) with Edit on
        its page.
      </Notice>
    );
  }
  return <Framed key={`${printer.id} ${web.url}`} printer={printer} web={web} />;
}

function Framed({ printer, web }) {
  const { url, name } = web;
  const mixed = blockedAsMixedContent(url);
  const [state, setState] = useState(mixed ? "mixed" : "loading"); // loading | loaded | slow | late (came back after slow) | shown (late, shown on request) | mixed
  const [attempt, setAttempt] = useState(0); // Reload: a fresh frame
  const timer = useRef(null);

  useEffect(() => {
    if (mixed) return undefined;
    setState("loading");
    timer.current = setTimeout(() => setState((s) => (s === "loading" ? "slow" : s)), LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer.current);
  }, [mixed, attempt]);
  const loaded = () => {
    clearTimeout(timer.current);
    setState((s) => (s === "slow" ? "late" : "loaded"));
  };

  const newWindow = (
    <a
      data-testid="printer-ui-new-window" href={url} target="_blank" rel="noreferrer"
      title={`Open ${printer.name}'s ${name} in a new window (${url})`} style={headerButton()}
    >
      <ExternalLink size={12} />
      Open in new window
    </a>
  );

  return (
    <div data-testid="printer-ui" data-state={state} style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 16px", borderBottom: `1px solid ${c.border}`, flexWrap: "wrap" }}>
        <span style={monoText(12, c.textFaint, { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 })} title={url}>
          {url}
        </span>
        <span data-testid="printer-ui-hint" style={uiText(12, c.textFaint, { flex: 1, minWidth: 200 })}>
          {state === "loading"
            ? `Loading ${name}…`
            : state === "loaded" || state === "shown"
              ? `Blank, or showing an error? The printer may not allow its page inside another one: open it in a new window.`
              : ""}
        </span>
        {!mixed && (
          <button data-testid="printer-ui-reload" onClick={() => setAttempt((n) => n + 1)} title={`Load ${name} again`} style={headerButton()}>
            <RotateCw size={12} />
            Reload
          </button>
        )}
        {newWindow}
      </div>
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        {!mixed && (
          <iframe
            key={attempt}
            data-testid="printer-ui-frame"
            title={`${printer.name}'s ${name}`}
            src={url}
            onLoad={loaded}
            sandbox={FRAME_SANDBOX}
            allow="fullscreen; clipboard-read; clipboard-write"
            referrerPolicy="no-referrer"
            style={{ display: "block", width: "100%", height: "100%", border: "none", background: c.bg, visibility: state === "slow" || state === "late" ? "hidden" : "visible" }}
          />
        )}
        {(state === "slow" || state === "late" || state === "mixed") && (
          <div style={{ position: "absolute", inset: 0, overflow: "auto", background: c.bg }}>
            {state === "mixed" ? (
              <Notice title={`${name} can't be shown inside Farmhand here`} testId="printer-ui-mixed">
                <div>
                  Farmhand is open over a secure address (https://) and {printer.name}'s {name} is on a plain one (http://).
                  Browsers won't show a plain page inside a secure one, so open it in a new window instead.
                </div>
                <FallbackLink url={url} name={name} />
              </Notice>
            ) : (
              <Notice title={`${name} didn't load`} testId="printer-ui-slow">
                <div>
                  {printer.name}'s {name} hasn't answered in {LOAD_TIMEOUT_MS / 1000} seconds. The printer may be off or
                  starting up, or not on this network.{" "}
                  {state === "late"
                    ? "Something has come back since: the printer's page, or the browser's own page saying it can't reach it."
                    : "Farmhand keeps waiting for it."}
                </div>
                <FallbackLink url={url} name={name} onRetry={() => setAttempt((n) => n + 1)} onShow={state === "late" ? () => setState("shown") : null} />
              </Notice>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function FallbackLink({ url, name, onRetry, onShow }) {
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
      <a data-testid="printer-ui-fallback" href={url} target="_blank" rel="noreferrer" style={{ ...primaryButton(), textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}>
        <ExternalLink size={13} />
        Open {name} in a new window
      </a>
      {onShow && <button data-testid="printer-ui-show-late" onClick={onShow} style={toolButton(13)}>Show what came back</button>}
      {onRetry && <button onClick={onRetry} style={toolButton(13)}>Try again</button>}
    </div>
  );
}

function Notice({ title, testId, children }) {
  return (
    <div style={{ padding: 24 }} data-testid={testId}>
      <div style={panelBox({ padding: 20, maxWidth: 640 })}>
        <div style={uiText(16, c.heading, { fontWeight: 600, marginBottom: 8 })}>{title}</div>
        <div style={uiText(13, c.textMuted, { lineHeight: 1.6 })}>{children}</div>
      </div>
    </div>
  );
}

// The button pair for a printer's own web page, wherever the printer is listed: its name (Mainsail, Fluidd, PrusaLink,
// Prusa Connect) opens it inside Farmhand, and the arrow beside it in a new window. Without a way to open it inside
// Farmhand (no App around it) it's the new-window link alone. With no address it shows "—" (`orDash`), or nothing;
// `style` dresses the two like the buttons beside them.
export function WebUiButton({ printer, orDash = true, style = headerButton() }) {
  const openHere = useOpenPrinterUi();
  const web = webUiOf(printer);
  if (!web) return orDash ? <span style={monoText(12, c.textFaint)}>—</span> : null;
  const { url, name } = web;
  const stop = (e) => e.stopPropagation(); // not also opening the printer's page (a list row)
  const newWindow = (
    <a
      data-testid={`printer-open-${name.toLowerCase().replace(/ /g, "-")}`} href={url} target="_blank" rel="noreferrer" onClick={stop}
      title={`Open ${printer.name}'s ${name} in a new window (${url})`} aria-label={`Open ${name} in a new window`}
      style={{ ...style, display: "inline-flex", textDecoration: "none", ...(openHere ? { borderTopLeftRadius: 0, borderBottomLeftRadius: 0, paddingLeft: 7, paddingRight: 7 } : {}) }}
    >
      <ExternalLink size={12} />
      {!openHere && name}
    </a>
  );
  if (!openHere) return newWindow;
  return (
    <span style={{ display: "inline-flex", alignItems: "stretch" }}>
      <button
        data-testid="printer-ui-open" onClick={(e) => { stop(e); openHere(printer.id); }}
        title={`Show ${printer.name}'s ${name} here, inside Farmhand`}
        style={{ ...style, display: "inline-flex", borderTopRightRadius: 0, borderBottomRightRadius: 0, borderRight: "none" }}
      >
        <AppWindow size={12} />
        {name}
      </button>
      {newWindow}
    </span>
  );
}
