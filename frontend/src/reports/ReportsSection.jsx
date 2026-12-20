import { useEffect, useMemo, useState } from "react";
import { Download, FileText } from "lucide-react";
import { c } from "../theme.js";
import { errorText, getReport } from "../api.js";
import { fieldBox, headerButton, monoText, panelBox, uiText } from "../styles.js";
import { MaybeEstimated, SectionLabel, StatTile } from "../components/common/ui.jsx";
import { approx, fmtCost as money, fmtGrams, fmtKwh } from "../lib/format.js";
import { downloadBlob } from "../lib/download.js";
import { thisMonth } from "../lib/energyPrice.js";
import { PeriodButtons, periodLabel, PeriodPicker, tableHead } from "../lib/periods.jsx";
import { pct, RateBar, rates } from "../stats/StatsCharts.jsx";
import { Gaps, RankTable } from "../stats/StatsSection.jsx";
import { reportPdf } from "./reportPdf.js";
import {
  ABOUT, coversText, dayLabel, filamentNote, hours, MONTHS_NOTE, NO_IDLE_NOTE, orDash, PARTIAL_NOTE, placedGaps, POWER_NOTE,
  PRINTERS_NOTE, reportGaps, today, topTitle,
} from "./reportText.js";

const MODES = [{ value: "month", label: "Month" }, { value: "year", label: "Year" }, { value: "range", label: "Dates" }];
const MONTHS_BACK = 60; // months, and years, the pickers go back
const YEARS_BACK = 10;
const SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const lastDay = (month) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
};
// The months, newest first, back MONTHS_BACK from this one; the years back YEARS_BACK from this one
function choices(mode) {
  const now = new Date();
  if (mode === "year") return Array.from({ length: YEARS_BACK }, (_, i) => String(now.getFullYear() - i));
  return Array.from({ length: MONTHS_BACK }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
}

// The days a choice covers ({ start, end }, both counted), what to call it, and the name of its download
function covers(mode, month, year, range) {
  if (mode === "month") {
    const [y, m] = month.split("-");
    return { start: `${month}-01`, end: lastDay(month), title: periodLabel(month, "month"), file: `${SHORT[Number(m) - 1]} ${y}` };
  }
  if (mode === "year") return { start: `${year}-01-01`, end: `${year}-12-31`, title: year, file: `year ${year}` };
  return { ...range, title: `${dayLabel(range.start)} to ${dayLabel(range.end)}`, file: `${range.start} to ${range.end}` };
}

// A spreadsheet of the report as shown: a row per printer and the whole farm, then a row per month. Plain numbers (no $
// or units, so Excel adds them up), empty where the page shows "—", a byte-order mark so Excel reads it as UTF-8.
function downloadCsv(filename, period, report) {
  const cell = (v) => {
    const s = v == null ? "" : typeof v === "number" ? String(Math.round(v * 1000) / 1000) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cash = (v) => (v == null ? null : v.toFixed(2));
  const head = ["Period", "Printer or month", "Prints", "Completed", "Failed", "Cancelled", "Printing (h)", "Utilization (%)",
    "Filament (g)", "Filament cost ($)", "Electricity (kWh)", "Electricity cost ($)", "Print time energy (kWh)",
    "Print time energy cost ($)", "Idle energy (kWh)", "Idle energy cost ($)", "Total cost ($)", "Prints without a weight",
    "Prints without a filament price"];
  const line = (name, r) =>
    [period, name, r.prints, r.completed, r.failed, r.cancelled, r.printingHours, r.utilization == null ? null : r.utilization * 100,
      r.grams, cash(r.filamentCost), r.kwh, cash(r.energyCost), r.printTimeKwh, cash(r.printTimeCost), r.idleKwh,
      cash(r.idleCost), cash(r.totalCost),
      r.unweighed || null, r.uncosted || null].map(cell).join(",");
  const rows = [
    head.map(cell).join(","),
    ...report.printers.map((p) => line(p.name, p)),
    line("Whole farm", report.farm),
    ...(report.months.length > 1 ? report.months.map((m) => line(periodLabel(m.key, "month"), m)) : []),
  ];
  downloadBlob(filename, new Blob(["﻿" + rows.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }));
}

// The columns of the tables: [heading, width, (row) => [text, colour, hover]]
const MAIN_COLS = [
  ["Prints", "54px", (r) => [r.prints || "", c.textPrimary, [r.running ? `${r.running} still printing` : null, r.unknown ? `outcome not known for ${r.unknown}` : null].filter(Boolean).join("; ") || undefined]],
  ["Completed", "70px", (r) => [pct(rates(r).completed), rates(r).ended ? c.textPrimary : c.textFaint]],
  ["Failed", "56px", (r) => [pct(rates(r).failed), rates(r).ended ? c.textPrimary : c.textFaint]],
  ["Outcomes", "minmax(60px, 0.6fr)", (r) => [<RateBar f={r} />]],
  ["Printing", "64px", (r) => [hours(r.printingHours), c.textMuted]],
  ["Utilization", "70px", (r) => [pct(r.utilization), c.textMuted]],
  ["Filament", "84px", (r) => [<MaybeEstimated estimated={r.estimated > 0}>{orDash(r.grams, fmtGrams)}</MaybeEstimated>, r.grams == null ? c.textFaint : c.textPrimary, filamentNote(r)]],
  ["Filament cost", "90px", (r) => [<MaybeEstimated estimated={r.estimated > 0 && r.filamentCost != null}>{money(r.filamentCost)}</MaybeEstimated>, r.filamentCost == null ? c.textFaint : c.textPrimary, filamentNote(r)]],
  ["Electricity", "92px", (r) => [orDash(r.kwh, fmtKwh), r.kwh == null ? c.textFaint : c.teal, r.partial ? PARTIAL_NOTE : undefined]],
  ["Electricity cost", "92px", (r) => [money(r.energyCost), r.energyCost == null ? c.textFaint : c.teal, r.unpriced ? "No price per kWh is set for some of it (Power page)" : undefined]],
  ["Total cost", "84px", (r) => [<MaybeEstimated estimated={r.estimated > 0 && r.filamentCost != null}>{money(r.totalCost)}</MaybeEstimated>, r.totalCost == null ? c.textFaint : c.heading]],
];
const POWER_COLS = [
  ["Print time energy", "120px", (r) => [orDash(r.printTimeKwh, fmtKwh), r.printTimeKwh == null ? c.textFaint : c.textPrimary]],
  ["Its cost", "84px", (r) => [money(r.printTimeCost), r.printTimeCost == null ? c.textFaint : c.textPrimary]],
  ["Idle energy", "110px", (r) => [orDash(r.idleKwh, fmtKwh), r.idleKwh == null ? c.textFaint : c.textPrimary, r.idleKwh == null && r.printTimeKwh != null ? NO_IDLE_NOTE : r.partial ? PARTIAL_NOTE : undefined]],
  ["Its cost", "84px", (r) => [money(r.idleCost), r.idleCost == null ? c.textFaint : c.textPrimary]],
  ["Total", "110px", (r) => [orDash(r.kwh, fmtKwh), r.kwh == null ? c.textFaint : c.teal, r.partial ? PARTIAL_NOTE : undefined]],
  ["Its cost", "84px", (r) => [money(r.energyCost), r.energyCost == null ? c.textFaint : c.teal]],
  ["Prints", "64px", (r) => [r.prints || "", c.textMuted]],
];

// A table: the first column `first` (each row's name), then `cols`, its rows and the Whole farm row last
function Table({ testId, first, cols, rows, farm, farmName = "Whole farm", minWidth }) {
  const template = `minmax(120px, 1.2fr) ${cols.map(([, w]) => w).join(" ")}`;
  const ROW = { display: "grid", gridTemplateColumns: template, gap: 10, alignItems: "center", padding: "7px 12px" };
  const line = (key, name, r, i, whole = false) => (
    <div key={key} data-testid={`${testId}-row`} style={{ ...ROW, borderTop: i ? `1px solid ${c.border}` : "none", background: whole ? c.panelAlt : "none" }}>
      <div style={uiText(13, c.heading, { minWidth: 0, overflowWrap: "anywhere", fontWeight: whole ? 600 : 400 })}>{name}</div>
      {cols.map(([, , cell], col) => {
        const [text, color, title] = cell(r);
        return (
          <div key={col} style={monoText(12, whole ? c.heading : color)} title={title}>
            {text}
          </div>
        );
      })}
    </div>
  );
  return (
    <div data-testid={testId} style={panelBox({ overflowX: "auto" })}>
      <div style={{ minWidth }}>
        <div style={tableHead(template)}>
          <div>{first}</div>
          {cols.map(([label], i) => (
            <div key={i}>{label}</div>
          ))}
        </div>
        {rows.length === 0 && <div style={uiText(13, c.textFaint, { padding: "10px 12px" })}>No printers yet.</div>}
        {rows.map((r, i) => line(r.key, r.name, r, i))}
        {farm && line("farm", farmName, farm, rows.length, true)}
      </div>
    </div>
  );
}

// The Reports page: the farm over one month, one year or any dates, with what the Statistics, Farm cost and Power pages
// each work out side by side (GET /reports, services/farm_reports.py): prints and how they ended, printing time and
// utilization, filament and its cost, electricity and its cost, by printer and by month, and the most printed models
// and projects. Download CSV saves the tables as shown, and Download PDF the whole report as a printable document.
export function ReportsSection() {
  const [mode, setMode] = useState("month");
  const [month, setMonth] = useState(thisMonth());
  const [year, setYear] = useState(thisMonth().slice(0, 4));
  const [range, setRange] = useState(() => ({ start: `${thisMonth()}-01`, end: today() }));
  const [fetched, setFetched] = useState(null);
  const [error, setError] = useState(null);

  const badRange = mode === "range" && (!range.start || !range.end ? "Choose both dates." : range.end < range.start ? "The end date is before the start date." : null);
  const span = useMemo(() => (badRange ? null : covers(mode, month, year, range)), [mode, month, year, range, badRange]);

  useEffect(() => {
    setError(null);
    if (!span) return undefined;
    let live = true;
    getReport({ start: span.start, end: span.end })
      .then((r) => live && setFetched(r))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [span?.start, span?.end]);

  // the report for the days chosen now (not one still on screen from the choice before)
  const report = span && fetched && fetched.start === span.start && fetched.end === span.end ? fetched : null;
  const months = choices("month"), years = choices("year");
  const f = report?.farm;
  const r = f ? rates(f) : null;

  return (
    <div data-testid="reports-section" style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 1200 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <SectionLabel>Reports</SectionLabel>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
          <PeriodButtons testId="reports-mode" by={mode} onChange={setMode} options={MODES} />
          {mode === "month" && <PeriodPicker testId="reports-month" by="month" current={months[0]} choices={months} selected={month} onPick={(k) => setMonth(k || months[0])} />}
          {mode === "year" && <PeriodPicker testId="reports-year" by="year" current={years[0]} choices={years} selected={year} onPick={(k) => setYear(k || years[0])} />}
          {mode === "range" && (
            <div data-testid="reports-range" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input type="date" aria-label="From" value={range.start} max={range.end || undefined} onChange={(e) => setRange((x) => ({ ...x, start: e.target.value }))} style={{ ...fieldBox(), padding: "3px 6px" }} />
              <span style={uiText(12, c.textFaint)}>to</span>
              <input type="date" aria-label="To" value={range.end} min={range.start || undefined} onChange={(e) => setRange((x) => ({ ...x, end: e.target.value }))} style={{ ...fieldBox(), padding: "3px 6px" }} />
            </div>
          )}
          <button
            type="button"
            data-testid="reports-csv"
            disabled={!report}
            onClick={() => downloadCsv(`farmhand - report - ${span.file}.csv`, span.file, report)}
            style={{ ...headerButton(), opacity: report ? 1 : 0.45, cursor: report ? "pointer" : "default" }}
          >
            <Download size={13} /> Download CSV
          </button>
          <button
            type="button"
            data-testid="reports-pdf"
            disabled={!report}
            onClick={() => downloadBlob(`farmhand - report - ${span.file}.pdf`, reportPdf(report, span, mode))}
            style={{ ...headerButton(), opacity: report ? 1 : 0.45, cursor: report ? "pointer" : "default" }}
          >
            <FileText size={13} /> Download PDF
          </button>
        </div>
      </div>

      {badRange && <div style={uiText(13, c.amber)}>{badRange}</div>}
      {span && error && <div style={uiText(13, c.amber)}>Couldn't make the report: {error}</div>}
      {span && !report && !error && <div style={uiText(13, c.textFaint)}>Adding up the print histories and power readings…</div>}

      {report && (
        <>
          <div data-testid="reports-title" style={uiText(15, c.heading)}>
            {span.title}
            <span style={uiText(12, c.textFaint, { marginLeft: 10 })}>
              {coversText(mode, report)}
            </span>
          </div>

          <div data-testid="reports-tiles" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
            <StatTile label="Prints started" value={f.prints.toLocaleString()} hint={f.running ? `${f.running} still printing` : undefined} />
            <StatTile label="Completed" value={pct(r.completed)} hint={r.ended ? `${f.completed} of the ${r.ended} prints that ended with a known outcome` : "No prints ended in this time"} />
            <StatTile label="Failed" value={pct(r.failed)} hint={r.ended ? `${f.failed} of the ${r.ended} prints that ended with a known outcome` : undefined} />
            <StatTile label="Printing time" value={hours(f.printingHours)} hint="Time spent printing (pauses left out), every printer added up" />
            <StatTile label="Utilization" value={pct(f.utilization)} hint="Printing time as a share of every active printer's time" />
            <StatTile label={f.estimated ? "Filament (partly estimated)" : "Filament"} value={approx(orDash(f.grams, fmtGrams), f.estimated > 0)} hint={filamentNote(f)} />
            <StatTile label="Filament cost" value={approx(money(f.filamentCost), f.estimated > 0 && f.filamentCost != null)} hint={filamentNote(f)} />
            <StatTile label="Electricity" value={orDash(f.kwh, fmtKwh)} hint="The whole printers, idle included, from their power meters" />
            <StatTile label="Electricity cost" value={money(f.energyCost)} hint="At each month's price per kWh (Power page)" />
            <StatTile label="Total cost" value={money(f.totalCost)} hint="Filament and electricity" />
          </div>
          <Gaps testId="reports-gaps" items={reportGaps(report)} />

          <div>
            <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>{PRINTERS_NOTE}</div>
            <Table testId="reports-printers" first="Printer" cols={MAIN_COLS} rows={report.printers.map((p) => ({ ...p, key: p.printerId }))} farm={f} minWidth={1080} />
          </div>

          {report.months.length > 1 && (
            <div>
              <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>{MONTHS_NOTE}</div>
              <Table
                testId="reports-months"
                first="Month"
                cols={MAIN_COLS}
                rows={report.months.map((m) => ({ ...m, name: periodLabel(m.key, "month") }))}
                farm={f}
                farmName="All months"
                minWidth={1080}
              />
            </div>
          )}

          <div>
            <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>{POWER_NOTE}</div>
            <Table testId="reports-power" first="Printer" cols={POWER_COLS} rows={report.printers.map((p) => ({ ...p, key: p.printerId }))} farm={f} minWidth={860} />
          </div>

          <div>
            <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>{topTitle("models", report.models)}</div>
            <RankTable testId="reports-models" first="Model" rows={report.models.top} none="No print matched a 3MF made from a model." />
          </div>
          <div>
            <div style={uiText(13, c.textFaint, { marginBottom: 10 })}>{topTitle("projects", report.projects)}</div>
            <RankTable testId="reports-projects" first="Project" rows={report.projects.top} none="No print matched a 3MF used in a project." />
            <Gaps testId="reports-placed-gaps" items={placedGaps(report)} />
          </div>

          <div style={uiText(12, c.textFaint, { lineHeight: 1.6 })}>{ABOUT}</div>
        </>
      )}
    </div>
  );
}
