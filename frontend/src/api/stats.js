// The Statistics page: what the printers did, week by week or month by month (GET /stats, services/farm_stats.py).
import { request, timeZone } from "./client.js";

// { by, period, periods: [{ key, start, end, elapsedHours }] (oldest first, the current one last), farm: [per period],
// printers: [{ printerId, name, periods: [per period], total }], totals, models, projects }. Each period's figures:
// { key, completed, failed, cancelled, running, unknown, printingHours, utilization (0-1, null with no time) }.
// totals (the prints started in `period`, or in every period shown): those outcomes, prints, printingHours, utilization,
// filamentMm, grams (null when no print's weight is known), weighed, unweighed, estimated, noFilament.
// models / projects: { top: [{ id, name, prints, ...outcomes, printHours, grams, unweighed }], count, unmatched,
// noModel / noProject }. Totalled in this browser's time zone.
const outcomes = (r) => ({
  completed: r.completed || 0, failed: r.failed || 0, cancelled: r.cancelled || 0, running: r.running || 0, unknown: r.unknown || 0,
});
const figures = (r) => ({ key: r.key, ...outcomes(r), printingHours: r.printing_hours || 0, utilization: r.utilization ?? null });
const ranked = (r) => ({
  id: r.id, name: r.name, prints: r.prints, ...outcomes(r), printHours: r.print_hours || 0, grams: r.grams ?? null, unweighed: r.unweighed || 0,
});

export const getStats = async ({ by = "month", periods = 12, period = null } = {}) => {
  const q = new URLSearchParams({ by, periods: String(periods) });
  if (period) q.set("period", period);
  if (timeZone) q.set("tz", timeZone);
  const r = await request(`/stats?${q}`);
  const t = r.totals || {};
  return {
    by: r.by,
    period: r.period ?? null,
    periods: (r.periods || []).map((p) => ({ key: p.key, start: p.start, end: p.end, elapsedHours: p.elapsed_hours })),
    farm: (r.farm || []).map(figures),
    printers: (r.printers || []).map((p) => ({ printerId: p.printer_id, name: p.name, periods: p.periods.map(figures), total: figures(p.total) })),
    totals: {
      ...outcomes(t), prints: t.prints || 0, printingHours: t.printing_hours || 0, utilization: t.utilization ?? null,
      filamentMm: t.filament_mm || 0, grams: t.grams ?? null, weighed: t.weighed || 0, unweighed: t.unweighed || 0,
      estimated: t.estimated || 0, noFilament: t.no_filament || 0, noStart: t.no_start || 0,
    },
    models: { top: (r.models?.top || []).map(ranked), count: r.models?.count || 0, unmatched: r.models?.unmatched || 0, noModel: r.models?.no_model || 0 },
    projects: { top: (r.projects?.top || []).map(ranked), count: r.projects?.count || 0, unmatched: r.projects?.unmatched || 0, noProject: r.projects?.no_project || 0 },
  };
};
