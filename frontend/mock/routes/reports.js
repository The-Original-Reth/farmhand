// The Reports page (GET /reports): the sample farm from one date to another, with the Statistics, Farm cost and Power
// figures side by side, added up as the server does (services/farm_reports.py) from the same figures those pages' mock
// routes work out. Dates are in this machine's time zone, as the mock's other totals are.
import { HttpError } from "../core.js";
import { priceForMonth } from "../../src/lib/energyPrice.js";

const MAX_DAYS = 3660;
const COUNTS = ["filament_prints", "unweighed", "uncosted", "estimated", "print_kwh_count"];
const FLAGS = ["partial", "unpriced"];
const AMOUNTS = ["grams", "filament_cost", "kwh", "print_kwh", "energy_cost", "print_energy_cost", "print_time_kwh", "print_time_cost", "idle_kwh", "idle_cost"];
const ROUNDED = { grams: 1, filament_cost: 2, kwh: 3, print_kwh: 3, energy_cost: 2, print_energy_cost: 2, print_time_kwh: 3, print_time_cost: 2, idle_kwh: 3, idle_cost: 2 };
const OUTCOMES = ["completed", "failed", "cancelled", "running", "unknown"];

const add = (a, b) => (b == null ? a : (a ?? 0) + b); // null + nothing stays null: "—" rather than 0
const round = (v, places) => (v == null ? null : Math.round(v * 10 ** places) / 10 ** places);
const blank = () => ({ ...Object.fromEntries(COUNTS.map((k) => [k, 0])), ...Object.fromEntries(FLAGS.map((k) => [k, false])), ...Object.fromEntries(AMOUNTS.map((k) => [k, null])) });
const summed = (rows) => {
  const out = blank();
  for (const r of rows) {
    for (const k of COUNTS) out[k] += r[k];
    for (const k of FLAGS) out[k] ||= r[k];
    for (const k of AMOUNTS) out[k] = add(out[k], r[k]);
  }
  return out;
};

// "2026-11-01" -> a Date at that midnight here; null when it isn't one
const dayOf = (text) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || "");
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
};

export function reportsRoutes(ctx) {
  const { farm, on, tally, figures, summed: summedStats, prices, energyBy, splitBy, filamentBy, dayOf: dayKey } = ctx;

  on("GET", "/reports", (_p, _b, q) => {
    const first = dayOf(q.get("start")), last = dayOf(q.get("end"));
    if (!first) throw new HttpError(422, "The start date isn't a date: give it as year-month-day, like 2026-11-01.");
    if (!last) throw new HttpError(422, "The end date isn't a date: give it as year-month-day, like 2026-11-01.");
    if (last < first) throw new HttpError(422, "The end date is before the start date.");
    if (Math.round((last - first) / 86400000) + 1 > MAX_DAYS) throw new HttpError(422, "A report covers at most ten years.");
    const now = Date.now() / 1000;

    // the days split at each new month: { key: "2026-11", start, end, elapsed } (seconds)
    const windows = [];
    const after = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
    for (let d = first; d < after;) {
      const stop = new Date(Math.min(new Date(d.getFullYear(), d.getMonth() + 1, 1), after));
      const start = d.getTime() / 1000, end = stop.getTime() / 1000;
      windows.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, start, end, elapsed: Math.max(0, Math.min(end, now) - start) });
      d = stop;
    }
    const keys = windows.map((w) => w.key);
    const stats = tally(windows, new Set(keys), now);
    const seconds = windows.reduce((s, w) => s + w.elapsed, 0);
    const order = farm.config.preferences.farm_cost_order || [];
    const place = (id) => (order.includes(id) ? order.indexOf(id) : order.length);
    const printers = [...stats.printers].sort((a, b) => place(a.id) - place(b.id)); // as dragged on Farm cost, then by name
    const ids = printers.map((p) => p.id);

    // filament and electricity, each printer's day by day, kept to the days chosen, by month
    const firstKey = q.get("start"), lastKey = q.get("end");
    const inRange = (k) => firstKey <= k && k <= lastKey;
    const byMonth = {};
    for (const p of printers) {
      const rows = (byMonth[p.id] = Object.fromEntries(keys.map((k) => [k, blank()])));
      for (const day of filamentBy(p, dayKey).filter((d) => inRange(d.key))) {
        const r = rows[day.key.slice(0, 7)];
        r.filament_prints += day.prints;
        r.unweighed += day.unweighed;
        r.uncosted += day.uncosted;
        r.estimated += day.estimated || 0;
        if (day.prints > day.unweighed) r.grams = add(r.grams, day.grams);
        if (day.prints > day.uncosted) r.filament_cost = add(r.filament_cost, day.filament_cost);
      }
      for (const day of energyBy(p, dayKey).filter((d) => inRange(d.key))) {
        const r = rows[day.key.slice(0, 7)];
        const price = priceForMonth(prices(), day.key.slice(0, 7));
        if (day.whole != null) {
          r.kwh = add(r.kwh, day.whole);
          r.partial ||= day.partial;
          if (price == null) r.unpriced = true;
          else r.energy_cost = add(r.energy_cost, day.whole * price);
        }
        if (day.print_count) {
          r.print_kwh = add(r.print_kwh, day.prints);
          r.print_kwh_count += day.print_count;
          if (price == null) r.unpriced = true;
          else r.print_energy_cost = add(r.print_energy_cost, day.prints * price);
        }
      }
      // the meter split into print time energy and idle energy
      for (const [key, day] of Object.entries(splitBy(p, dayKey)).filter(([k]) => inRange(k))) {
        const r = rows[key.slice(0, 7)];
        const price = priceForMonth(prices(), key.slice(0, 7));
        for (const [kwh, cost, value] of [["print_time_kwh", "print_time_cost", day.printing], ["idle_kwh", "idle_cost", day.idle]]) {
          if (value == null) continue;
          r[kwh] = add(r[kwh], value);
          if (price == null) r.unpriced = true;
          else r[cost] = add(r[cost], value * price);
        }
      }
    }
    const finished = (row, f) => {
      const out = { ...f, prints: OUTCOMES.reduce((s, o) => s + f[o], 0), ...row };
      for (const [k, places] of Object.entries(ROUNDED)) out[k] = round(out[k], places);
      out.total_cost = out.filament_cost == null && out.energy_cost == null ? null : round((out.filament_cost ?? 0) + (out.energy_cost ?? 0), 2);
      return out;
    };
    const { per, elapsed } = stats;
    const iso = (s) => new Date(s * 1000).toISOString();
    return {
      start: firstKey, end: lastKey, from: iso(windows[0].start), to: iso(windows.at(-1).end),
      elapsed_hours: Math.round((seconds / 3600) * 100) / 100,
      printers: printers.map((p) => ({
        printer_id: p.id, name: p.name,
        ...finished(summed(Object.values(byMonth[p.id])), figures(summedStats(keys.map((k) => per[p.id][k])), seconds)),
      })),
      farm: finished(summed(ids.flatMap((id) => keys.map((k) => byMonth[id][k]))), figures(summedStats(ids.flatMap((id) => keys.map((k) => per[id][k]))), seconds * ids.length)),
      months: keys.map((k) => ({
        key: k,
        ...finished(summed(ids.map((id) => byMonth[id][k])), figures(summedStats(ids.map((id) => per[id][k])), elapsed[k] * ids.length)),
      })),
      totals: stats.totals, models: stats.models, projects: stats.projects,
    };
  });

  return {};
}
