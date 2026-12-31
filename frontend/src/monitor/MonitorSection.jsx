import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { c } from "../theme.js";
import { cancelButton, headerButton, primaryButton, uiText } from "../styles.js";
import { errorText } from "../api.js";
import { useData } from "../data.jsx";
import { klipperUi, webUiOf, prusaVia } from "../printers/webUi.js";
import { usePrintProgress, usePrinterCameras } from "./cameras.js";
import { CameraTile } from "./CameraTile.jsx";
import { fit, GAP, useRoom } from "./wall.js";
import { arranged, moved } from "../lib/order.js";
import { useMediaQuery } from "../hooks/useMediaQuery.js";

// Every printer's cameras, as set up in Mainsail or Fluidd and played the way Mainsail plays them, in one grid: the pictures
// only, all the same size, each named in its corner. The tiles are as large as they can be while all of them fit in the
// window, and change with it. Click one to see it on its own, filling the window; click again (or Esc) to go back.
// Drag a camera onto another to move it there, then Save layout to keep the new order on the server (order: "printer
// id:camera name" keys; onSave sends one and resolves once the server has it). A camera not in the order yet goes after
// the ones that are. Scroll over a camera to zoom into it, up to maxZoom (chosen beside Save layout; onMaxZoom keeps
// it), and drag a zoomed one to look around. Resync asks every printer for its cameras again and connects to each anew.
// The cameras are found as cameras.js says: each printer's as soon as it answers, starting from the ones remembered.
// A printer with two or more cameras gets a tick box for each under the grid: unticked, that camera is left off the wall
// (at least one of the printer's stays ticked). That's part of the layout too: `hidden` as saved, kept with Save layout
// (onSave(order, hidden)).
const TOOLBAR = 46; // the Save layout line above the grid, with the gap below it
const ZOOMS = [2, 3, 4, 6, 8]; // the max zoom choices; the server takes only these
const prusaBoard = (p) => ({ name: "Prusa", model: `A Prusa printer, reached through ${prusaVia(p)}` });

export function MonitorSection({ order = [], hidden = [], onSave, maxZoom = 4, onMaxZoom }) {
  const { printers } = useData();
  const active = printers.filter((p) => !p.decommissioned);
  const { cams, round, resyncing, resync } = usePrinterCameras(active);
  // the prints' progress, for the printers with a camera to show it on
  const progress = usePrintProgress(active.filter((p) => cams[p.id]?.webcams?.length).map((p) => p.id));
  const [big, setBig] = useState(null); // the camera shown on its own: its key
  const [dragging, setDragging] = useState(null); // the key of the camera being dragged
  const [over, setOver] = useState(null); // the key of the camera it would go to
  const [draft, setDraft] = useState(null); // the order as rearranged here, not saved yet (null = as saved)
  const [draftHidden, setDraftHidden] = useState(null); // the cameras unticked here, not saved yet (null = as saved)
  const [saving, setSaving] = useState({ phase: "idle" }); // idle | saving | saved | error
  const [wall, setWall] = useState(null); // the wall itself, once it's on the page
  const room = useRoom(wall);
  // a touch screen (a phone, a tablet) can't drag a camera to move it or scroll over one to zoom: tapping one to see it
  // on its own is what it has, and the layout is rearranged and saved from a computer
  const touch = useMediaQuery("(hover: none) and (pointer: coarse)");

  useEffect(() => {
    if (!big) return;
    const close = (e) => e.key === "Escape" && !e.defaultPrevented && setBig(null);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [big]);

  // leaving the page with a rearranged layout not saved yet asks first
  const changed = !!draft || !!draftHidden;
  useEffect(() => {
    if (!changed) return;
    const ask = (e) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [changed]);

  // one tile per camera; a printer with two cameras gets two, named "VT 1190 · Nozzle"
  const allTiles = active.flatMap((p) => {
    const list = cams[p.id]?.webcams || [];
    // the printer's own web page (Mainsail or Fluidd, or PrusaLink), linked from the corner of its tiles
    const web = webUiOf(p);
    const link = web && { ...web, printer: p.name, printerId: p.id };
    // the computer it runs on, named in the tiles' top right corner; a Prusa says nothing of its own, so it's "Prusa"
    const board = p.connectionType === "prusalink" ? prusaBoard(p) : cams[p.id]?.board || null;
    const print = progress[p.id] || null; // the print under way, shown beside the board
    return list.map((cam) => ({ key: `${p.id}:${cam.name}`, label: list.length > 1 ? `${p.name} · ${cam.name}` : p.name, cam, link, board, print }));
  });
  // the cameras unticked, of the printers with two or more: left off the wall (one alone is always shown)
  const off = new Set(draftHidden || hidden);
  const choosable = active
    .map((p) => ({ printer: p, cams: (cams[p.id]?.webcams || []).map((cam) => `${p.id}:${cam.name}`) }))
    .filter((x) => x.cams.length > 1);
  const offHere = new Set(
    choosable.flatMap((x) => {
      const unticked = x.cams.filter((k) => off.has(k));
      return unticked.length < x.cams.length ? unticked : unticked.slice(1); // (all unticked: the first stays)
    }),
  );
  const tiles = allTiles.filter((t) => !offHere.has(t.key));
  // what Save layout keeps: as shown here, and a printer that hasn't answered yet keeps its unticked cameras
  const answered = new Set(choosable.flatMap((x) => x.cams));
  const kept = [...off].filter((k) => !answered.has(k) || offHere.has(k));
  const tick = (key, shown) => {
    const next = shown ? [...off].filter((k) => k !== key) : [...off, key];
    setDraftHidden(next);
    setSaving({ phase: "idle" });
  };
  // the tiles stay in this one order on the page (moving a playing camera on the page would restart it); where each
  // one shows is set with CSS order instead. (The order keeps the hidden ones too, so ticking one again puts it back
  // where it was.)
  const keys = arranged(allTiles.map((t) => t.key), draft || order);
  const place = new Map(keys.map((k, i) => [k, i]));
  const endDrag = () => {
    setDragging(null);
    setOver(null);
  };
  const drop = (target) => {
    if (dragging && target !== dragging) {
      setDraft(moved(keys, dragging, target));
      setSaving({ phase: "idle" });
    }
    endDrag();
  };
  const asking = active.some((p) => !cams[p.id] || cams[p.id].kept); // printers that haven't answered yet
  const without = active.filter((p) => cams[p.id] && !cams[p.id].kept && !cams[p.id].webcams.length);
  const showChoice = choosable.length > 0 && !big;
  // the lines around the grid
  const below = (without.length && !big ? 34 : 0) + (showChoice ? 34 : 0) + (tiles.length && !big ? TOOLBAR : 0);
  const { cols, width } = fit(big ? 1 : tiles.length, room.width, room.height - below);
  const save = async () => {
    setSaving({ phase: "saving" });
    try {
      await onSave(keys, kept);
      setDraft(null);
      setDraftHidden(null);
      setSaving({ phase: "saved" });
    } catch (e) {
      setSaving({ phase: "error", message: errorText(e) });
    }
  };
  const discard = () => {
    setDraft(null);
    setDraftHidden(null);
    setSaving({ phase: "idle" });
  };

  return (
    <div ref={setWall} data-testid="monitor-section" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {tiles.length === 0 && asking ? (
        <div style={uiText(13, c.textFaint)}>Finding the printers' cameras…</div>
      ) : tiles.length === 0 ? (
        <div style={uiText(13, c.textMuted, { lineHeight: 1.6 })}>
          No cameras yet. A printer's camera shows here once it's set up in Mainsail (Settings → Webcams) or Fluidd (Settings → Cameras).
        </div>
      ) : (
        !big && (
          <LayoutBar
            changed={changed} saving={saving} onSave={save} onDiscard={discard} maxZoom={maxZoom} onMaxZoom={onMaxZoom} touch={touch}
            resyncing={resyncing} onResync={resync}
          />
        )
      )}
      {tiles.length > 0 && (
        <div
          data-testid="monitor-grid"
          style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, ${width}px)`, justifyContent: "center", gap: GAP }}
        >
          {/* all stay mounted while one is enlarged, so no camera has to connect again on the way back */}
          {tiles.map((t) => (
            <CameraTile
              key={`${t.key}#${round}`} label={t.label} cam={t.cam} link={t.link} board={t.board} print={t.print} big={big === t.key} hidden={!!big && big !== t.key}
              place={place.get(t.key)} moving={dragging === t.key} target={over === t.key && dragging !== t.key} maxZoom={maxZoom}
              onClick={() => setBig(big ? null : t.key)}
              drag={big || touch ? null : {
                start: () => setDragging(t.key),
                enter: () => dragging && setOver(t.key),
                drop: () => drop(t.key),
                end: endDrag,
              }}
            />
          ))}
        </div>
      )}
      {showChoice && <CameraChoice choosable={choosable} hidden={offHere} onTick={tick} />}
      {without.length > 0 && !big && (
        <div data-testid="monitor-without" style={uiText(12, c.textFaint, { lineHeight: 1.7 })}>
          No camera:{" "}
          {without.map((p, i) => (
            <span key={p.id} title={cams[p.id]?.error || `No camera set up in ${klipperUi(p)}`}>
              {i > 0 && ", "}
              {p.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// Under the grid, for each printer with two or more cameras: a tick box per camera, unticked to leave it off the wall.
// The last one ticked can't be unticked (every printer keeps one camera on the wall).
function CameraChoice({ choosable, hidden, onTick }) {
  return (
    <div data-testid="monitor-camera-choice" style={uiText(12, c.textMuted, { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 18px", lineHeight: 1.7 })}>
      <span style={uiText(12, c.textFaint)}>Cameras shown:</span>
      {choosable.map(({ printer, cams }) => {
        const ticked = cams.filter((k) => !hidden.has(k)).length;
        return (
          <span key={printer.id} data-testid={`monitor-camera-choice-${printer.id}`} style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={uiText(12, c.textPrimary, { fontWeight: 600 })}>{printer.name}</span>
            {cams.map((key) => {
              const shown = !hidden.has(key);
              const last = shown && ticked === 1;
              return (
                <label
                  key={key} title={last ? "Each printer keeps at least one camera on the wall" : shown ? "Untick to leave this camera off the wall" : "Tick to show this camera again"}
                  style={{ display: "inline-flex", alignItems: "center", gap: 4, cursor: last ? "default" : "pointer", opacity: last ? 0.7 : 1 }}
                >
                  <input type="checkbox" data-testid={`monitor-camera-tick-${key}`} checked={shown} disabled={last} onChange={(e) => onTick(key, e.target.checked)} />
                  {key.slice(key.indexOf(":") + 1)}
                </label>
              );
            })}
          </span>
        );
      })}
    </div>
  );
}

// Above the grid: how to rearrange and zoom, the max zoom, Resync, and Save layout (with Discard) once something has been
// moved
function LayoutBar({ changed, saving, onSave, onDiscard, maxZoom, onMaxZoom, resyncing, onResync, touch = false }) {
  const busy = saving.phase === "saving";
  const said =
    saving.phase === "error" ? { text: `Not saved: ${saving.message}`, color: c.danger }
    : saving.phase === "saved" ? { text: "Layout saved", color: c.green }
    : changed ? { text: "Layout changed, not saved yet", color: c.amber }
    : touch ? { text: "Tap a camera to see it on its own.", color: c.textFaint }
    : { text: "Drag a camera onto another to move it there. Scroll over one to zoom in.", color: c.textFaint };
  return (
    <div data-testid="monitor-layout" style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 32, flexWrap: "wrap" }}>
      <div data-testid="monitor-layout-status" style={uiText(12, said.color, { flex: 1, minWidth: 180 })}>{said.text}</div>
      {!touch && <label style={uiText(12, c.textMuted, { display: "flex", alignItems: "center", gap: 6 })}>
        Max zoom
        <select
          data-testid="monitor-max-zoom" value={maxZoom} onChange={(e) => onMaxZoom?.(Number(e.target.value))}
          style={{ ...headerButton(), height: 32, padding: "0 6px", color: c.textPrimary, background: c.panelAlt }}
        >
          {ZOOMS.map((z) => (
            <option key={z} value={z}>{z}×</option>
          ))}
        </select>
      </label>}
      <button
        type="button" data-testid="monitor-resync" onClick={onResync} disabled={resyncing}
        title="Ask every printer for its cameras again and reconnect to each"
        style={{ ...cancelButton(resyncing), display: "flex", alignItems: "center", gap: 6 }}
      >
        <RefreshCw size={13} style={resyncing ? { animation: "fh-spin 1s linear infinite" } : undefined} />
        {resyncing ? "Resyncing…" : "Resync"}
      </button>
      {changed && (
        <button type="button" onClick={onDiscard} disabled={busy} style={cancelButton(busy)}>
          Discard
        </button>
      )}
      {(!touch || changed) && (
        <button
          type="button" data-testid="monitor-save" onClick={onSave} disabled={!changed || busy}
          style={{ ...primaryButton(!changed || busy), opacity: changed ? (busy ? 0.7 : 1) : 0.45 }}
        >
          {busy ? "Saving…" : "Save layout"}
        </button>
      )}
    </div>
  );
}
