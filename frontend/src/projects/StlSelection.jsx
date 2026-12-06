// Picking several of a project's STLs at once: the tick boxes (shift-click ticks a run of them), and the bar that says
// how many are picked, with Select all, Move to… and Clear
import { useEffect, useRef, useState } from "react";
import { FolderInput, X } from "lucide-react";
import { c, ui, fs } from "../theme.js";
import { rowButton, uiText } from "../styles.js";
import { plural } from "../lib/format.js";

// Which STLs are picked (by their keys). `shown` is every STL on view, in the order they're shown: a shift-click
// ticks (or unticks) every one between the last one clicked and this one, and Select all ticks them, not the STLs of
// a folded-away sub-component. Picked STLs that are gone (deleted, taken out) drop out by themselves.
export function useStlSelection(allKeys, shown) {
  const [picked, setPicked] = useState(() => new Set());
  const anchor = useRef(null);
  const live = new Set(allKeys);
  const selected = new Set([...picked].filter((k) => live.has(k)));
  const tick = (key, on, shift) => {
    const next = new Set(selected);
    const from = shown.indexOf(anchor.current);
    const to = shown.indexOf(key);
    const run = shift && from >= 0 && to >= 0 ? shown.slice(Math.min(from, to), Math.max(from, to) + 1) : [key];
    for (const k of run) (on ? next.add(k) : next.delete(k));
    anchor.current = key;
    setPicked(next);
  };
  const setMany = (keys, on) => {
    const next = new Set(selected);
    for (const k of keys) (on ? next.add(k) : next.delete(k));
    setPicked(next);
  };
  const clear = () => {
    anchor.current = null;
    setPicked(new Set());
  };
  return { selected, tick, setMany, clear, only: (keys) => setPicked(new Set(keys)) };
}

// A tick box that can also show "some of them" (a dash): for Select all and a sub-component's own box
export function Tick({ testId, checked, some = false, onChange, label, style }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !checked;
  }, [some, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      data-testid={testId}
      aria-label={label}
      title={label}
      checked={checked}
      onChange={(e) => onChange(e.target.checked, e.nativeEvent.shiftKey)}
      style={{ accentColor: c.amber, width: 16, height: 16, margin: 0, cursor: "pointer", flexShrink: 0, ...style }}
    />
  );
}

// The tick box on a tile, over the top left corner of its preview: a big enough spot to hit with a finger
export function TileTick({ name, checked, onTick }) {
  return (
    <label
      data-testid="stl-tile-tick"
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute", top: 0, left: 0, zIndex: 1, width: 36, height: 36, display: "flex", alignItems: "center",
        justifyContent: "center", cursor: "pointer",
      }}
    >
      <span style={{ display: "flex", padding: 4, borderRadius: 3, background: c.panel, border: `1px solid ${checked ? c.amber : c.border}` }}>
        <Tick checked={checked} onChange={onTick} label={checked ? `Unpick ${name}` : `Pick ${name} (shift-click picks a run of them)`} />
      </span>
    </label>
  );
}

// Above the tiles: Select all (those on view), and once some are picked, how many, Move to… and Clear. It stays at the
// top of the window while the STLs scroll under it. `notice` is what the last move did.
export function SelectionBar({ count, shownCount, allShownPicked, onSelectAll, onMove, onClear, notice }) {
  return (
    <div
      data-testid="stl-selection-bar"
      style={{
        position: "sticky", top: 0, zIndex: 2, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
        padding: "6px 10px", minHeight: 34, background: c.panelAlt, border: `1px solid ${count ? c.amber : c.border}`, borderRadius: 4,
      }}
    >
      <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", ...ui, fontSize: fs(12), color: c.textMuted }}>
        <Tick
          testId="stl-select-all"
          checked={allShownPicked}
          some={count > 0}
          onChange={(on) => onSelectAll(on)}
          label={allShownPicked ? "Unpick them all" : "Pick every STL on view"}
        />
        {count ? <span data-testid="stl-selected-count" style={{ color: c.heading, fontWeight: 600 }}>{count} selected</span> : `Select all (${shownCount})`}
      </label>
      {count > 0 ? (
        <div style={{ display: "flex", gap: 8, marginLeft: "auto", flexWrap: "wrap" }}>
          <button data-testid="stl-move-selected" onClick={onMove} style={rowButton(12, { color: c.heading, borderColor: c.amber })}>
            <FolderInput size={13} />
            Move to…
          </button>
          <button data-testid="stl-clear-selection" onClick={onClear} style={rowButton(12)}>
            <X size={13} />
            Clear
          </button>
        </div>
      ) : notice ? (
        <span data-testid="stl-move-notice" role="status" style={uiText(12, c.textFaint, { flex: "1 1 200px" })}>{notice}</span>
      ) : (
        <span style={uiText(12, c.textFaint, { flex: "1 1 200px" })}>Tick STLs to move several at once; shift-click ticks a run.</span>
      )}
    </div>
  );
}

// "Moved 3 STLs to Body / Fins", for the bar once the dialog closes
export const movedNotice = (moved, where) => `Moved ${plural(moved, "STL")} ${where}.`;
