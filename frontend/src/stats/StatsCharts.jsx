// The Statistics page's charts: bars per week or month in plain JSX, coloured from the theme only. Outcomes always
// stack in the same order (completed at the bottom) and failed is hatched and "not known" an outline, so they can be
// told apart without telling green from red; every bar has its figures in the line under the chart and in the tables.
import { c, fs, mono } from "../theme.js";
import { uiText } from "../styles.js";

export const OUTCOME_ORDER = ["completed", "failed", "cancelled", "unknown", "running"];
export const OUTCOME_LABEL = { completed: "Completed", failed: "Failed", cancelled: "Cancelled", unknown: "Outcome not known", running: "Still printing" };

// How an outcome's mark is drawn (a CSS background and border)
export const outcomeFill = (o) =>
  ({
    completed: { background: c.green },
    failed: { background: `repeating-linear-gradient(135deg, ${c.danger} 0 3px, ${c.dangerDim} 3px 5px)`, border: `1px solid ${c.danger}` },
    cancelled: { background: c.amber },
    unknown: { background: "none", border: `1.5px solid ${c.textFaint}` },
    running: { background: c.teal },
  })[o];

// "Dec" (or "Dec 2026" in January and for the first bar), or a week by its Monday: "Nov 30"
export function periodName(p, by, { long = false } = {}) {
  const d = new Date(p.start);
  if (by === "week") {
    const day = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return long ? `Week of ${day}` : day;
  }
  return d.toLocaleDateString(undefined, long || d.getMonth() === 0 ? { month: "short", year: "numeric" } : { month: "short" });
}

export const pct = (v) => (v == null ? "—" : `${Math.round(v * 1000) / 10}%`);
// completed / failed / cancelled as shares of the prints that ended with a known outcome
export function rates(f) {
  const ended = f.completed + f.failed + f.cancelled;
  return ended ? { ended, completed: f.completed / ended, failed: f.failed / ended, cancelled: f.cancelled / ended } : { ended: 0, completed: null, failed: null, cancelled: null };
}

export function Legend({ items }) {
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
      {items.map((o) => (
        <span key={o} style={uiText(12, c.textMuted, { display: "inline-flex", alignItems: "center", gap: 6 })}>
          <span aria-hidden style={{ width: 12, height: 12, borderRadius: 2, boxSizing: "border-box", ...outcomeFill(o) }} />
          {OUTCOME_LABEL[o]}
        </span>
      ))}
    </div>
  );
}

const CHART_H = 150;

// The bars of a chart, one per period: `bar(row)` draws each one's inside, `max` is the top of the scale, `axis` the
// labels up its side. The bar picked is outlined; clicking one picks it (clicking it again goes back to all).
function Bars({ testId, rows, periods, by, selected, onPick, onHover, axis, bar }) {
  const many = rows.length > 16;
  return (
    <div data-testid={testId} style={{ display: "flex", gap: 6 }}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: CHART_H, ...mono, fontSize: fs(10), color: c.textFaint, textAlign: "right", minWidth: 34 }}>
        {axis.map((a) => (
          <div key={a}>{a}</div>
        ))}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{ display: "flex", alignItems: "flex-end", gap: many ? 2 : 6, height: CHART_H, borderBottom: `1px solid ${c.borderStrong}`, backgroundImage: `linear-gradient(${c.border} 1px, transparent 1px)`, backgroundSize: `100% ${CHART_H / 2}px` }}
          onMouseLeave={() => onHover(null)}
        >
          {rows.map((r, i) => (
            <button
              key={r.key}
              type="button"
              data-testid={`${testId}-bar`}
              aria-pressed={selected === r.key}
              aria-label={periodName(periods[i], by, { long: true })}
              onClick={() => onPick(selected === r.key ? null : r.key)}
              onMouseEnter={() => onHover(r.key)}
              onFocus={() => onHover(r.key)}
              style={{
                flex: 1, minWidth: 0, height: "100%", padding: "0 1px", border: "none", cursor: "pointer", display: "flex", flexDirection: "column-reverse",
                gap: 2, background: selected === r.key ? c.amberDim : "none", borderRadius: "4px 4px 0 0",
                opacity: selected && selected !== r.key ? 0.55 : 1,
              }}
            >
              {bar(r)}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: many ? 2 : 6, marginTop: 4 }}>
          {periods.map((p, i) => (
            <div key={p.key} style={uiText(10, selected === p.key ? c.heading : c.textFaint, { flex: 1, minWidth: 0, textAlign: "center", overflow: "hidden", whiteSpace: "nowrap" })}>
              {many && (periods.length - 1 - i) % 4 !== 0 ? "" : periodName(p, by)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// A whole number at or above `n` that halves nicely: the top of a count axis
const niceTop = (n) => {
  if (n <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(n));
  return Math.ceil(n / (step / 2)) * (step / 2);
};

// Prints started each period, stacked by how they ended
export function OutcomeBars({ farm, periods, by, selected, onPick, onHover }) {
  const total = (r) => OUTCOME_ORDER.reduce((s, o) => s + r[o], 0);
  const top = niceTop(Math.max(0, ...farm.map(total)));
  return (
    <Bars
      testId="stats-outcomes"
      rows={farm}
      periods={periods}
      by={by}
      selected={selected}
      onPick={onPick}
      onHover={onHover}
      axis={[top, top / 2, 0]}
      bar={(r) =>
        OUTCOME_ORDER.filter((o) => r[o] > 0).map((o, i, shown) => (
          <div
            key={o}
            style={{
              width: "100%", height: `calc(${(r[o] / top) * 100}% - 2px)`, minHeight: 2, boxSizing: "border-box",
              borderRadius: i === shown.length - 1 ? "4px 4px 0 0" : 0, ...outcomeFill(o),
            }}
          />
        ))
      }
    />
  );
}

// The farm's utilization each period: the share of every active printer's time spent printing
export function UtilizationBars({ farm, periods, by, selected, onPick, onHover }) {
  const top = Math.max(0.25, Math.ceil(Math.max(0, ...farm.map((r) => r.utilization || 0)) * 4) / 4);
  return (
    <Bars
      testId="stats-utilization"
      rows={farm}
      periods={periods}
      by={by}
      selected={selected}
      onPick={onPick}
      onHover={onHover}
      axis={[pct(top), pct(top / 2), "0%"]}
      bar={(r) => <div style={{ width: "100%", height: `${((r.utilization || 0) / top) * 100}%`, minHeight: r.utilization ? 2 : 0, background: c.teal, borderRadius: "4px 4px 0 0" }} />}
    />
  );
}

// A printer's utilization over the periods, small, for its row in the table (the period picked shaded). `top`: the
// top of the scale, the same for every printer (the busiest printer's busiest period), so rows can be compared
export function Sparkbars({ rows, selected, top = 1 }) {
  return (
    <div aria-hidden style={{ display: "flex", alignItems: "flex-end", gap: 1, height: 22 }}>
      {rows.map((r) => (
        <div key={r.key} style={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end", background: selected === r.key ? c.amberDim : "none" }}>
          <div style={{ width: "100%", height: `${Math.min(1, (r.utilization || 0) / top) * 100}%`, minHeight: r.utilization ? 1 : 0, background: c.teal, borderRadius: "2px 2px 0 0" }} />
        </div>
      ))}
    </div>
  );
}

// completed / failed / cancelled as one bar 100% wide, for a table row
export function RateBar({ f }) {
  const r = rates(f);
  if (!r.ended) return <div style={{ height: 8, borderRadius: 2, background: c.panelAlt }} />;
  return (
    <div aria-hidden style={{ display: "flex", gap: 2, height: 8 }}>
      {["completed", "failed", "cancelled"].filter((o) => f[o]).map((o) => (
        <div key={o} style={{ flex: f[o], boxSizing: "border-box", borderRadius: 2, ...outcomeFill(o) }} />
      ))}
    </div>
  );
}
