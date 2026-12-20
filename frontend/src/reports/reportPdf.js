// The Reports page's Download PDF: the report on screen as a printable document, made in the browser (lib/pdf.js), on
// A4 landscape so the wide tables fit. The same figures and words as the page (reportText.js): the title and period,
// the totals, what isn't known, by printer, by month (when there's more than one), power, and the most printed models
// and projects. Long tables carry on over pages with their headings repeated. Its colours are the `fixed` PDF ones
// (palettes.js): a white page whatever the scheme on screen.
import { fixed } from "../theme.js";
import { Pdf } from "../lib/pdf.js";
import { approx, fmtCost as money, fmtGrams, fmtKwh } from "../lib/format.js";
import { periodLabel } from "../lib/periods.jsx";
import { pct, rates } from "../stats/StatsCharts.jsx";
import {
  ABOUT, coversText, hours, MONTHS_NOTE, NO_IDLE_NOTE, orDash, PARTIAL_NOTE, placedGaps, POWER_NOTE, PRINTERS_NOTE, reportGaps,
  topTitle,
} from "./reportText.js";

const W = 842, H = 595; // A4 landscape, in points
const M = 36; // margin
const WIDTH = W - 2 * M;
const BOTTOM = H - 40; // where a page's content ends: the footer is below
const ROW = 16; // a table row's height

// A row's filament figure, "≈" when some of it is the slicer's estimate (printed as "~": the PDF's fonts have no ≈)
const est = (r, text, known = true) => approx(text, r.estimated > 0 && known);
const count = (n) => (n ? n.toLocaleString() : "");

// The columns of the tables: [heading, width in points (null: what's left), (row) => text, right-aligned]
const MAIN_COLS = [
  ["Prints", 40, (r) => count(r.prints), true],
  ["Completed", 54, (r) => pct(rates(r).completed), true],
  ["Failed", 42, (r) => pct(rates(r).failed), true],
  ["Cancelled", 52, (r) => pct(rates(r).cancelled), true],
  ["Printing", 52, (r) => hours(r.printingHours), true],
  ["Utilization", 54, (r) => pct(r.utilization), true],
  ["Filament", 64, (r) => est(r, orDash(r.grams, fmtGrams)), true],
  ["Filament cost", 66, (r) => est(r, money(r.filamentCost), r.filamentCost != null), true],
  ["Electricity", 74, (r) => orDash(r.kwh, fmtKwh), true],
  ["Electricity cost", 72, (r) => money(r.energyCost), true],
  ["Total cost", 62, (r) => est(r, money(r.totalCost), r.filamentCost != null), true],
];
const POWER_COLS = [
  ["Print time energy", 100, (r) => orDash(r.printTimeKwh, fmtKwh), true],
  ["Its cost", 60, (r) => money(r.printTimeCost), true],
  ["Idle energy", 100, (r) => (r.idleKwh == null && r.printTimeKwh != null ? "— **" : orDash(r.idleKwh, fmtKwh) + (r.partial ? " *" : "")), true],
  ["Its cost", 60, (r) => money(r.idleCost), true],
  ["Total", 90, (r) => orDash(r.kwh, fmtKwh) + (r.partial ? " *" : ""), true],
  ["Its cost", 60, (r) => money(r.energyCost), true],
  ["Prints", 50, (r) => count(r.prints), true],
];
const RANK_COLS = [
  ["Prints", 46, (r) => count(r.prints), true],
  ["Completed", 60, (r) => pct(rates(r).completed), true],
  ["Failed", 50, (r) => pct(rates(r).failed), true],
  ["Cancelled", 60, (r) => pct(rates(r).cancelled), true],
  ["Printing", 60, (r) => hours(r.printHours), true],
  ["Filament", 70, (r) => (r.grams == null ? "—" : fmtGrams(r.grams)) + (r.unweighed ? " *" : ""), true],
];

// The report (as getReport gives it) for the period `span` ({ title, file }) chosen in `mode` ("month" | "year" |
// "range"), as a PDF Blob
export function reportPdf(report, span, mode) {
  const doc = new Pdf({ width: W, height: H });
  const color = { text: fixed.pdfText, muted: fixed.pdfMuted, rule: fixed.pdfRule, band: fixed.pdfBand };
  const title = `Farmhand report: ${span.title}`;
  let y = M;

  const newPage = () => {
    doc.addPage();
    y = M;
  };
  // room for `h` more points on this page, else a new one
  const room = (h) => {
    if (y + h > BOTTOM) newPage();
  };
  const paragraph = (text, { size = 9, gap = 4, col = color.muted, bold = false } = {}) => {
    const lines = doc.wrap(text, WIDTH, size, bold);
    for (const line of lines) {
      room(size * 1.4);
      y += size * 1.4;
      doc.text(M, y, line, { size, color: col, bold });
    }
    y += gap;
  };
  const heading = (text) => {
    room(ROW * 4); // a heading isn't left alone at the foot of a page
    y += y === M ? 6 : 22;
    doc.text(M, y, text, { size: 11, bold: true, color: color.text });
    y += 4;
  };

  // A table: `first` names the first column (each row's `name`), `cols` the rest; `total` (optional) is the last row,
  // in bold on a shaded band. Its heading row is drawn again at the top of each new page it runs onto.
  const table = (first, cols, rows, total = null, empty = "Nothing in this time.") => {
    const firstWidth = WIDTH - cols.reduce((s, [, w]) => s + w, 0);
    const head = () => {
      doc.rect(M, y, WIDTH, ROW, color.band);
      let x = M + 6;
      doc.text(x, y + 11, first, { size: 8, bold: true, color: color.muted });
      x = M + firstWidth;
      for (const [label, w] of cols) {
        x += w;
        doc.text(x - 6, y + 11, label, { size: 8, bold: true, color: color.muted, align: "right" });
      }
      y += ROW;
    };
    const line = (r, bold = false) => {
      if (y + ROW > BOTTOM) {
        newPage();
        head();
      }
      if (bold) doc.rect(M, y, WIDTH, ROW, color.band);
      doc.text(M + 6, y + 11, doc.fit(r.name, firstWidth - 12, 8.5, bold), { size: 8.5, bold, color: color.text });
      let x = M + firstWidth;
      for (const [, w, cell] of cols) {
        x += w;
        doc.text(x - 6, y + 11, doc.fit(cell(r), w - 8, 8.5, bold), { size: 8.5, bold, color: color.text, align: "right" });
      }
      y += ROW;
      doc.line(M, y, M + WIDTH, y, color.rule, 0.5);
    };
    room(ROW * 3);
    head();
    if (!rows.length) {
      doc.text(M + 6, y + 11, empty, { size: 8.5, color: color.muted });
      y += ROW;
    }
    rows.forEach((r) => line(r));
    if (total) line(total, true);
    y += 6;
  };

  // ---- the title and the totals
  doc.text(M, y + 16, title, { size: 18, bold: true, color: color.text });
  y += 34;
  const made = `Made ${new Date().toLocaleString()} in this browser's time zone.`;
  doc.text(M, y, [coversText(mode, report), made].filter(Boolean).join(". ").replace(/^so far\. /, "So far. "), { size: 9, color: color.muted });
  y += 14;

  const f = report.farm;
  const r = rates(f);
  const tiles = [
    ["Prints started", f.prints.toLocaleString()],
    ["Completed", pct(r.completed)],
    ["Failed", pct(r.failed)],
    ["Printing time", hours(f.printingHours)],
    ["Utilization", pct(f.utilization)],
    [f.estimated ? "Filament (partly estimated)" : "Filament", est(f, orDash(f.grams, fmtGrams))],
    ["Filament cost", est(f, money(f.filamentCost), f.filamentCost != null)],
    ["Electricity", orDash(f.kwh, fmtKwh)],
    ["Electricity cost", money(f.energyCost)],
    ["Total cost", money(f.totalCost)],
  ];
  const tileW = (WIDTH - 4 * 8) / 5;
  tiles.forEach(([label, value], i) => {
    const x = M + (i % 5) * (tileW + 8);
    const top = y + Math.floor(i / 5) * 48;
    doc.rect(x, top, tileW, 40, color.band);
    doc.text(x + 8, top + 13, doc.fit(label, tileW - 16, 8), { size: 8, color: color.muted });
    doc.text(x + 8, top + 31, doc.fit(value, tileW - 16, 13, true), { size: 13, bold: true, color: color.text });
  });
  y += 96;
  for (const gap of reportGaps(report)) paragraph(gap, { gap: 0 });

  // ---- by printer, by month, power
  heading("By printer");
  paragraph(PRINTERS_NOTE.replace(/^By printer\. /, ""));
  table("Printer", MAIN_COLS, report.printers, { ...f, name: "Whole farm" }, "No printers yet.");

  if (report.months.length > 1) {
    heading("By month");
    paragraph(MONTHS_NOTE.replace(/^By month, the whole farm\. /, "The whole farm. "));
    table("Month", MAIN_COLS, report.months.map((m) => ({ ...m, name: periodLabel(m.key, "month") })), { ...f, name: "All months" });
  }

  heading("Power");
  const marks = [
    report.printers.some((p) => p.partial) ? `* ${PARTIAL_NOTE}.` : null,
    report.printers.some((p) => p.idleKwh == null && p.printTimeKwh != null) ? `** ${NO_IDLE_NOTE}.` : null,
  ].filter(Boolean);
  paragraph([POWER_NOTE.replace(/^Power\. /, ""), ...marks].join(" "));
  table("Printer", POWER_COLS, report.printers, { ...f, name: "Whole farm" }, "No printers yet.");

  // ---- the most printed models and projects
  heading(topTitle("models", report.models));
  table("Model", RANK_COLS, report.models.top, null, "No print matched a 3MF made from a model.");
  heading(topTitle("projects", report.projects));
  table("Project", RANK_COLS, report.projects.top, null, "No print matched a 3MF used in a project.");
  const unweighed = [...report.models.top, ...report.projects.top].some((m) => m.unweighed);
  for (const gap of [...placedGaps(report), unweighed ? "* Filament weight isn't known for some of its prints." : null].filter(Boolean)) {
    paragraph(gap, { gap: 0 });
  }

  heading("About these figures");
  paragraph(ABOUT);

  // ---- each page's footer, now the number of pages is known
  const pages = doc.pages.length;
  for (let i = 0; i < pages; i++) {
    doc.page = i;
    doc.line(M, H - 28, W - M, H - 28, color.rule, 0.5);
    doc.text(M, H - 16, doc.fit(title, WIDTH - 80, 8), { size: 8, color: color.muted });
    doc.text(W - M, H - 16, `Page ${i + 1} of ${pages}`, { size: 8, color: color.muted, align: "right" });
  }
  return doc.blob(title);
}
