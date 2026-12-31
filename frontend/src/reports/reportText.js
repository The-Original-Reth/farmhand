// What the Reports page and its PDF both say, so the two always word things the same way: figures as text, and the
// notes on what isn't known. Plain JS (no JSX): the PDF is drawn from it too.
import { plural } from "../lib/format.js";
import { thisMonth } from "../lib/energyPrice.js";

export const hours = (h) => `${(h || 0).toLocaleString(undefined, { maximumFractionDigits: h >= 100 ? 0 : 1 })} h`;
export const orDash = (v, format) => (v == null ? "—" : format(v));
// today in this browser's time zone: "2026-12-19"
export const today = () => {
  const d = new Date();
  return `${thisMonth()}-${String(d.getDate()).padStart(2, "0")}`;
};
// "2026-11-05" as "5 Nov 2026" (in this browser's way of writing dates)
export const dayLabel = (key) =>
  new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8))).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

// The days a report covers, under its title: "1 Nov 2026 to 30 Nov 2026, so far" (just "so far" for dates chosen
// by hand, whose title already says them)
export const coversText = (mode, report) =>
  (mode === "range" ? "" : `${dayLabel(report.start)} to ${dayLabel(report.end)}`) +
  (report.end >= today() ? (mode === "range" ? "so far" : ", so far") : "");

// A row's filament figures: what was left out of them, and how many are the slicer's estimate
export const filamentNote = (r) =>
  [
    r.unweighed ? `${plural(r.unweighed, "print")} without a known weight` : null,
    r.uncosted ? `${plural(r.uncosted, "print")} without a filament price` : null,
    r.estimated ? `${plural(r.estimated, "print")} with the slicer's estimate, not measured` : null,
  ].filter(Boolean).join("; ") || undefined;

// What isn't known about the whole report, said plainly under its totals
export const reportGaps = ({ farm: f, totals: t }) =>
  [
    f.unweighed ? `Filament weight isn't known for ${plural(f.unweighed, "print")}, so ${f.unweighed === 1 ? "it's" : "they're"} left out of the weight.` : null,
    f.uncosted ? `${plural(f.uncosted, "print")} had no filament price in ${f.uncosted === 1 ? "its" : "their"} G-code or 3MF, so ${f.uncosted === 1 ? "it's" : "they're"} left out of the filament cost.` : null,
    f.estimated ? `${plural(f.estimated, "print")}' filament is the slicer's estimate (≈), not measured.` : null,
    f.unpriced ? "Some of this time has no price per kWh, so its electricity isn't costed: set one on the Power page." : null,
    f.partial ? "A power meter's first reading falls in this time, so its electricity is only counted from then." : null,
    t.noStart ? `${plural(t.noStart, "print")} in the histories ${t.noStart === 1 ? "has" : "have"} no start time, so ${t.noStart === 1 ? "it isn't" : "they aren't"} counted.` : null,
  ].filter(Boolean);

// Prints that couldn't be put in the most printed lists
export const placedGaps = ({ models }) =>
  [models.unmatched ? `${plural(models.unmatched, "print")} didn't match a 3MF on its printer by name, so ${models.unmatched === 1 ? "it isn't" : "they aren't"} in the most printed lists.` : null].filter(Boolean);

// "Most printed models (the top 10 of 14)"
export const topTitle = (what, list) => `Most printed ${what}${list.count > list.top.length ? ` (the top ${list.top.length} of ${list.count})` : ""}`;

// The two utilizations: printing time over every hour (a year has 8,766), and over 5,000 hours a year (13.69 a day)
export const UTILIZATION_HINT = "Printing time as a share of every hour of this time (8,766 hours a year), so far";
export const UTILIZATION_5000_HINT =
  "Printing time as a share of 5,000 hours for a whole year, or 13.69 hours for each day so far; over 100% is ahead of a 5,000-hour year";

export const PRINTERS_NOTE = "By printer. Rates are out of the prints that ended with a known outcome.";
export const MONTHS_NOTE = "By month, the whole farm. A month the dates only partly cover counts just those days.";
export const ABOUT =
  "The same figures as the Statistics, Farm cost and Power pages, for the days chosen, in this browser's time zone. A print counts on the day it started; its printing time is shared between the days it ran. Utilization is printing time (pauses left out) as a share of each printer's time so far: every hour of it (8,766 hours a year), and 5,000 hours for a whole year or 13.69 hours for each day (so 30 days have 410.7 hours; over 100% is ahead of a 5,000-hour year). Filament is weighed and costed from the price and density in each print's G-code or 3MF. Electricity is priced at each month's price per kWh, as set on the Power page. Retired printers aren't counted.";
