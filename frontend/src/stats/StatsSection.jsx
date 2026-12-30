import { useEffect, useState } from "react";
import { c } from "../theme.js";
import { errorText, getStats } from "../api.js";
import { useTryAgain } from "../hooks/useTryAgain.js";
import { monoText, panelBox, uiText } from "../styles.js";
import { SectionLabel, StatTile } from "../components/common/ui.jsx";
import { approx, fmtGrams, fmtMetres, plural } from "../lib/format.js";
import { PeriodButtons, tableHead } from "../lib/periods.jsx";
import { Legend, OUTCOME_LABEL, OUTCOME_ORDER, OutcomeBars, pct, periodName, RateBar, rates, Sparkbars, UtilizationBars } from "./StatsCharts.jsx";

const SPANS = { week: 12, month: 12 }; // how many weeks or months are shown
const BY = [{ value: "week", label: "By week" }, { value: "month", label: "By month" }];
const hours = (h) => `${(h || 0).toLocaleString(undefined, { maximumFractionDigits: h >= 100 ? 0 : 1 })} h`;
const ROW = (cols) => ({ display: "grid", gridTemplateColumns: cols, gap: 10, alignItems: "center", padding: "7px 12px" });

// The line under the charts: the figures of the period hovered (or picked, or all of them)
function Readout({ label, f, utilization }) {
  const r = rates(f);
  const parts = OUTCOME_ORDER.filter((o) => f[o]).map((o) => `${f[o]} ${OUTCOME_LABEL[o].toLowerCase()}`);
  return (
    <div data-testid="stats-readout" style={uiText(12, c.textMuted, { lineHeight: 1.6, minHeight: 20 })}>
      <span style={{ color: c.heading }}>{label}:</span>{" "}
      {parts.length ? parts.join(", ") : "no prints"}
      {r.ended ? ` · ${pct(r.completed)} completed, ${pct(r.failed)} failed, ${pct(r.cancelled)} cancelled` : ""}
      {utilization !== undefined ? ` · utilization ${pct(utilization)}` : ""}
    </div>
  );
}

// The three rates of a row as text, in the table's cells
function RateCells({ f }) {
  const r = rates(f);
  return (
    <>
      <div style={monoText(12, r.ended ? c.textPrimary : c.textFaint)}>{pct(r.completed)}</div>
      <div style={monoText(12, r.ended ? c.textPrimary : c.textFaint)}>{pct(r.failed)}</div>
      <div style={monoText(12, r.ended ? c.textPrimary : c.textFaint)}>{pct(r.cancelled)}</div>
    </>
  );
}

const PRINTER_COLS = "minmax(120px, 1.2fr) minmax(90px, 1fr) 70px 70px 50px 64px 64px 72px minmax(70px, 0.8fr)";

function PrinterTable({ printers, selected }) {
  const top = Math.max(0.01, ...printers.flatMap((p) => p.periods.map((r) => r.utilization || 0)));
  return (
    <div data-testid="stats-printers" style={panelBox({ overflowX: "auto" })}>
      <div style={{ minWidth: 820 }}>
        <div style={tableHead(PRINTER_COLS)}>
          <div>Printer</div>
          <div title="Each bar is a week or month, on one scale for every printer: the busiest printer's busiest one is full height">Utilization, each period</div>
          <div>Utilization</div>
          <div>Printing</div>
          <div>Prints</div>
          <div>Completed</div>
          <div>Failed</div>
          <div>Cancelled</div>
          <div>Outcomes</div>
        </div>
        {printers.length === 0 && <div style={uiText(13, c.textFaint, { padding: "10px 12px" })}>No printers yet.</div>}
        {printers.map((p, i) => {
          const t = p.total;
          const prints = OUTCOME_ORDER.reduce((s, o) => s + t[o], 0);
          const notes = [t.unknown ? `${plural(t.unknown, "print")} whose outcome isn't known` : null, t.running ? `${t.running} still printing` : null].filter(Boolean);
          return (
            <div key={p.printerId} data-testid="stats-printer" style={{ ...ROW(PRINTER_COLS), borderTop: i ? `1px solid ${c.border}` : "none" }}>
              <div style={uiText(13, c.heading, { minWidth: 0, overflowWrap: "anywhere" })}>{p.name}</div>
              <div title={p.periods.map((r) => `${r.key}: ${pct(r.utilization)}`).join("\n")}><Sparkbars rows={p.periods} selected={selected} top={top} /></div>
              <div style={monoText(12, c.textPrimary)}>{pct(t.utilization)}</div>
              <div style={monoText(12, c.textMuted)}>{hours(t.printingHours)}</div>
              <div style={monoText(12, c.textMuted)} title={notes.join("; ") || undefined}>{prints || ""}</div>
              <RateCells f={t} />
              <div title={notes.length ? `Rates leave out ${notes.join(" and ")}` : undefined}><RateBar f={t} /></div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const RANK_COLS = "28px minmax(140px, 1fr) 50px 64px 64px 72px 70px 80px";

// The most printed models or projects
export function RankTable({ testId, first, rows, none }) {
  return (
    <div data-testid={testId} style={panelBox({ overflowX: "auto" })}>
      <div style={{ minWidth: 640 }}>
        <div style={tableHead(RANK_COLS)}>
          <div>#</div>
          <div>{first}</div>
          <div>Prints</div>
          <div>Completed</div>
          <div>Failed</div>
          <div>Cancelled</div>
          <div>Printing</div>
          <div>Filament</div>
        </div>
        {rows.length === 0 && <div style={uiText(13, c.textFaint, { padding: "10px 12px" })}>{none}</div>}
        {rows.map((r, i) => (
          <div key={r.id} data-testid={`${testId}-row`} style={{ ...ROW(RANK_COLS), borderTop: i ? `1px solid ${c.border}` : "none" }}>
            <div style={monoText(12, c.textFaint)}>{i + 1}</div>
            <div style={uiText(13, c.heading, { minWidth: 0, overflowWrap: "anywhere" })}>{r.name}</div>
            <div style={monoText(12, c.textPrimary)}>{r.prints}</div>
            <RateCells f={r} />
            <div style={monoText(12, c.textMuted)}>{hours(r.printHours)}</div>
            <div style={monoText(12, r.grams == null ? c.textFaint : c.textMuted)} title={r.unweighed ? `Weight not known for ${plural(r.unweighed, "print")}` : undefined}>
              {r.grams == null ? "—" : fmtGrams(r.grams)}
              {r.unweighed ? "*" : ""}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// What isn't known, said plainly under a figure or table (nothing when everything is)
export function Gaps({ testId, items }) {
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <div data-testid={testId} style={uiText(12, c.textFaint, { lineHeight: 1.6, marginTop: 6 })}>
      {shown.join(" ")}
    </div>
  );
}

// Farm-wide statistics: how much each printer printed and how prints ended, week by week or month by month, from
// Farmhand's copy of the print histories (GET /stats, services/farm_stats.py). Its own page rather than part of Farm
// cost: it's about the printers' time and prints, not money, and it counts by week as well as by month. Click a bar
// to look at just that week or month; the tiles, the printer table and the most printed lists follow it.
export function StatsSection() {
  const [by, setBy] = useState("month");
  const [picked, setPicked] = useState(null); // a period's key, or null for all of them
  const [hovered, setHovered] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const again = useTryAgain(!!error);

  useEffect(() => {
    let live = true;
    setError(null);
    getStats({ by, periods: SPANS[by], period: picked })
      .then((r) => live && setStats(r))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [by, picked, again]);

  if (error) return <div style={uiText(13, c.amber)}>Couldn't load the statistics: {error}</div>;
  if (!stats) return <div style={uiText(13, c.textFaint)}>Adding up the print histories…</div>;

  const { periods, farm, totals: t, models, projects } = stats;
  const span = `the last ${SPANS[by]} ${by}s`;
  const pickedPeriod = periods.find((p) => p.key === picked);
  const scope = pickedPeriod ? periodName(pickedPeriod, by, { long: true }) : span.replace(/^t/, "T");
  const shown = periods.find((p) => p.key === hovered);
  const shownRow = farm.find((f) => f.key === (shown ? hovered : picked));
  const r = rates(t);
  const switchBy = (next) => {
    setBy(next);
    setPicked(null);
    setStats(null);
  };
  const chartProps = { farm, periods, by, selected: picked, onPick: setPicked, onHover: setHovered };
  const placedNotes = (list, missing) => [
    list.unmatched ? `${plural(list.unmatched, "print")} didn't match a 3MF on its printer by name, so ${list.unmatched === 1 ? "it isn't" : "they aren't"} counted here.` : null,
    missing,
  ];

  return (
    <div data-testid="stats-section" style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 1000 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <SectionLabel>Statistics</SectionLabel>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
          {picked && (
            <button type="button" data-testid="stats-show-all" onClick={() => setPicked(null)} style={uiText(12, c.amber, { background: "none", border: "none", padding: 0, textDecoration: "underline", cursor: "pointer" })}>
              Show all {SPANS[by]} {by}s
            </button>
          )}
          <PeriodButtons testId="stats-by" by={by} onChange={switchBy} options={BY} />
        </div>
      </div>

      <div style={uiText(13, c.textFaint)}>
        <span style={{ color: c.heading }}>{scope}</span>
        {pickedPeriod ? "" : ". Click a bar to look at one " + by}
        {pickedPeriod ? " (click it again, or Show all, for every " + by + ")" : ""}.
      </div>

      <div data-testid="stats-tiles" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
        <StatTile label="Prints started" value={t.prints.toLocaleString()} hint={t.running ? `${t.running} still printing` : undefined} />
        <StatTile
          label="Completed"
          value={pct(r.completed)}
          hint={r.ended ? `${t.completed} of the ${r.ended} prints that ended with a known outcome${t.unknown ? `; outcome not known for ${t.unknown}` : ""}` : "No prints ended in this time"}
        />
        <StatTile label="Printing time" value={hours(t.printingHours)} hint="Time spent printing (pauses left out), every printer added up" />
        <StatTile label="Utilization" value={pct(t.utilization)} hint="Printing time as a share of every active printer's time" />
        <StatTile label="Filament length" value={fmtMetres(t.filamentMm)} hint={t.noFilament ? `No filament recorded for ${plural(t.noFilament, "print")}` : "As the printers recorded it"} />
        <StatTile
          label={t.estimated ? "Filament weight (partly estimated)" : "Filament weight"}
          value={approx(t.grams == null ? "—" : fmtGrams(t.grams), t.estimated > 0)}
          hint={t.unweighed ? `Weight not known for ${plural(t.unweighed, "print")}` : undefined}
        />
      </div>
      <Gaps
        testId="stats-filament-gaps"
        items={[
          t.unweighed ? `Filament weight is not known for ${plural(t.unweighed, "print")} (no density in its G-code or 3MF, and no slicer estimate), so ${t.unweighed === 1 ? "it's" : "they're"} left out of the weight.` : null,
          t.noFilament ? `No filament was recorded for ${plural(t.noFilament, "print")} (a Prusa printer's print with nothing to estimate it from, or one stopped before it began).` : null,
          t.estimated ? `${plural(t.estimated, "print")}' weight is the slicer's estimate (≈), not measured.` : null,
          t.noStart ? `${plural(t.noStart, "print")} in the histories ${t.noStart === 1 ? "has" : "have"} no start time, so ${t.noStart === 1 ? "it isn't" : "they aren't"} counted anywhere.` : null,
        ]}
      />

      <div style={panelBox({ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 })}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div style={uiText(13, c.heading)}>Prints by outcome, by the {by} they started</div>
          <Legend items={OUTCOME_ORDER} />
        </div>
        <OutcomeBars {...chartProps} />
        <Readout label={shown ? periodName(shown, by, { long: true }) : scope} f={shownRow || t} utilization={shownRow ? shownRow.utilization : t.utilization} />
      </div>

      <div style={panelBox({ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 })}>
        <div style={uiText(13, c.heading)}>The farm's utilization: printing time as a share of every active printer's time</div>
        <UtilizationBars {...chartProps} />
      </div>

      <div>
        <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>By printer, {scope.charAt(0).toLowerCase() + scope.slice(1)}. Rates are out of the prints that ended with a known outcome.</div>
        <PrinterTable printers={stats.printers} selected={picked} />
      </div>

      <div>
        <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>
          Most printed models{models.count > models.top.length ? ` (the top ${models.top.length} of ${models.count})` : ""}
        </div>
        <RankTable testId="stats-models" first="Model" rows={models.top} none="No print matched a 3MF made from a model." />
        <Gaps
          testId="stats-model-gaps"
          items={placedNotes(models, models.noModel ? `${plural(models.noModel, "print")} matched a 3MF that isn't linked to a model.` : null)}
        />
      </div>

      <div>
        <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>
          Most printed projects{projects.count > projects.top.length ? ` (the top ${projects.top.length} of ${projects.count})` : ""}
        </div>
        <RankTable testId="stats-projects" first="Project" rows={projects.top} none="No print matched a 3MF used in a project." />
        <Gaps
          testId="stats-project-gaps"
          items={placedNotes(projects, projects.noProject ? `${plural(projects.noProject, "print")} matched a 3MF that no project uses.` : null)}
        />
      </div>

      <div style={uiText(12, c.textFaint, { lineHeight: 1.6 })}>
        From Farmhand's copy of the print histories. A print counts in the {by} it started; its printing time is shared
        between the {by}s it ran in. Utilization is printing time (pauses left out) as a share of the {by} so far. Rates
        are out of the prints that ended as completed, failed or cancelled: failed covers errors and Klipper shutting down
        or losing the printer, and prints still going or whose outcome Farmhand couldn't tell are counted but left out of
        them. Prints have no link to the file they came from, so they're matched to a 3MF on the same printer by name, as
        their filament is costed; a plate of several models counts once for each model. Retired printers aren't counted.
      </div>
    </div>
  );
}
