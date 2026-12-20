// The Reports page: the farm over a month, a year or any dates (GET /reports, services/farm_reports.py), with the
// Statistics, Farm cost and Power pages' figures side by side.
import { request, timeZone } from "./client.js";

// Each row (a printer's, a month's, the whole farm's): { completed, failed, cancelled, running, unknown, prints,
// printingHours, utilization (0-1, null with no time), filamentPrints, grams, filamentCost, unweighed, uncosted,
// estimated, kwh (the whole printer, from its meter), partial (the meter's first reading is in it), printKwh, printKwhCount,
// energyCost, printEnergyCost, unpriced (a month with no price per kWh), totalCost, printTimeKwh / printTimeCost (the
// meter's rise while a print ran; before its first reading, the prints' own energy), idleKwh / idleCost (its rise while
// none ran: null without meter readings) }; null where there's nothing to show.
const row = (r) => ({
  completed: r.completed || 0, failed: r.failed || 0, cancelled: r.cancelled || 0, running: r.running || 0, unknown: r.unknown || 0,
  prints: r.prints || 0, printingHours: r.printing_hours || 0, utilization: r.utilization ?? null,
  filamentPrints: r.filament_prints || 0, grams: r.grams ?? null, filamentCost: r.filament_cost ?? null,
  unweighed: r.unweighed || 0, uncosted: r.uncosted || 0, estimated: r.estimated || 0,
  kwh: r.kwh ?? null, partial: !!r.partial, printKwh: r.print_kwh ?? null, printKwhCount: r.print_kwh_count || 0,
  energyCost: r.energy_cost ?? null, printEnergyCost: r.print_energy_cost ?? null, unpriced: !!r.unpriced,
  totalCost: r.total_cost ?? null,
  printTimeKwh: r.print_time_kwh ?? null, printTimeCost: r.print_time_cost ?? null, idleKwh: r.idle_kwh ?? null, idleCost: r.idle_cost ?? null,
});
const ranked = (r) => ({
  id: r.id, name: r.name, prints: r.prints, completed: r.completed || 0, failed: r.failed || 0, cancelled: r.cancelled || 0,
  running: r.running || 0, unknown: r.unknown || 0, printHours: r.print_hours || 0, grams: r.grams ?? null, unweighed: r.unweighed || 0,
});

// The report from `start` to `end` ("2026-11-01", both counted), in this browser's time zone: { start, end, from, to,
// elapsedHours, printers: [{ printerId, name, ...row }], farm: row, months: [{ key: "2026-11", ...row }] oldest first,
// totals (the Statistics page's: filamentMm, weighed, noFilament, noStart...), models, projects (the most printed) }
export const getReport = async ({ start, end }) => {
  const q = new URLSearchParams({ start, end });
  if (timeZone) q.set("tz", timeZone);
  const r = await request(`/reports?${q}`);
  const t = r.totals || {};
  return {
    start: r.start, end: r.end, from: r.from, to: r.to, elapsedHours: r.elapsed_hours || 0,
    printers: (r.printers || []).map((p) => ({ printerId: p.printer_id, name: p.name, ...row(p) })),
    farm: row(r.farm || {}),
    months: (r.months || []).map((m) => ({ key: m.key, ...row(m) })),
    totals: {
      prints: t.prints || 0, filamentMm: t.filament_mm || 0, grams: t.grams ?? null, weighed: t.weighed || 0,
      unweighed: t.unweighed || 0, estimated: t.estimated || 0, noFilament: t.no_filament || 0, noStart: t.no_start || 0,
    },
    models: { top: (r.models?.top || []).map(ranked), count: r.models?.count || 0, unmatched: r.models?.unmatched || 0, noModel: r.models?.no_model || 0 },
    projects: { top: (r.projects?.top || []).map(ranked), count: r.projects?.count || 0, unmatched: r.projects?.unmatched || 0, noProject: r.projects?.no_project || 0 },
  };
};
