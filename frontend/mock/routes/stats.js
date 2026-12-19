// The Statistics page (GET /stats), added up from the sample farm's print histories as the server does
// (services/farm_stats.py): utilization, outcomes by period, printing time, filament, the most printed models and projects.
// Periods are in this machine's time zone, as the mock's other totals are.
import { HttpError } from "../core.js";

const OUTCOMES = ["completed", "failed", "cancelled", "running", "unknown"];
const MAX = { week: 104, month: 60 };
const TOP = 10;
const LONGEST_PRINT = 14 * 86400;

const outcomeOf = (status) =>
  status === "completed" ? "completed" : status === "cancelled" ? "cancelled" : status === "in_progress" ? "running" : !status || status === "unknown" ? "unknown" : "failed";

// The last `count` weeks (Monday on) or months, oldest first, the current one last: { key, start, end, elapsed } (seconds)
function periodsOf(by, count, now) {
  const today = new Date(now * 1000);
  today.setHours(0, 0, 0, 0);
  const starts = [];
  for (let n = count - 1; n >= -1; n--) {
    const d = new Date(today);
    if (by === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * n);
    else d.setFullYear(today.getFullYear(), today.getMonth() - n, 1);
    starts.push(d);
  }
  const isoWeek = (d) => {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7)); // that week's Thursday
    const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    const week = 1 + Math.round((t - firstThursday) / 86400000 / 7 - 3 / 7 + ((firstThursday.getUTCDay() + 6) % 7) / 7);
    return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  };
  return starts.slice(0, -1).map((d, i) => {
    const start = d.getTime() / 1000, end = starts[i + 1].getTime() / 1000;
    const key = by === "week" ? isoWeek(d) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return { key, start, end, elapsed: Math.max(0, Math.min(end, now) - start) };
  });
}

export function statsRoutes(ctx) {
  const { farm, on, jobOut, stemOf, keyOf, baseOf } = ctx;

  // the 3MF (in Models, or kept only in a project) a printed file's name belongs to, on its own printer
  const fits = (stem, name) => {
    const s = stemOf(name);
    if (keyOf(s) === keyOf(stem) || baseOf(s) === baseOf(stem)) return true;
    const b = baseOf(s), base = baseOf(stem);
    return base.startsWith(`${b}-`) || (base.startsWith(b) && /^_\d+(?:\.\d+)?n_\d+(?:\.\d+)?mm(?:_|$)/.test(base.slice(b.length)));
  };
  const placed = (printerId, filename) => {
    const stem = stemOf(filename);
    if (!stem) return null;
    const bundle = farm.bundles.find((b) => b.printer_id === printerId && b.versions.some((v) => fits(stem, v.filename)));
    if (bundle) {
      return { models: bundle.source_model_ids || [], projects: farm.projects.filter((p) => (p.bundle_ids || []).includes(bundle.id)).map((p) => p.id) };
    }
    const kept = farm.projects.find((p) => (p.threemf_files || []).some((f) => f.printer_id === printerId && f.versions.some((v) => fits(stem, v.filename))));
    return kept ? { models: [], projects: [kept.id] } : null;
  };

  const zero = () => ({ printing: 0, ...Object.fromEntries(OUTCOMES.map((o) => [o, 0])) });
  const figures = (row, seconds) => ({
    ...Object.fromEntries(OUTCOMES.map((o) => [o, row[o]])),
    printing_hours: Math.round((row.printing / 3600) * 100) / 100,
    utilization: seconds > 0 ? Math.round(Math.min(1, row.printing / seconds) * 10000) / 10000 : null,
  });
  const summed = (rows) => rows.reduce((t, r) => Object.fromEntries(Object.keys(t).map((k) => [k, t[k] + r[k]])), zero());

  // The figures over `windows` ({ key, start, end, elapsed }, oldest first), as services/farm_stats.py adds them up:
  // per[printer id][key] (printing seconds and outcomes), and the totals and most printed models and projects of the
  // prints started in the periods `chosen` (a Set of keys)
  const tally = (windows, chosen, now) => {
    const keys = windows.map((w) => w.key);
    const elapsed = Object.fromEntries(windows.map((w) => [w.key, w.elapsed]));
    const printers = farm.printers.filter((p) => !p.decommissioned).sort((a, b) => a.name.localeCompare(b.name));

    const per = {};
    const picked = []; // [printer, job as its history row gives it] for the prints started in the chosen periods
    for (const p of printers) {
      const rows = (per[p.id] = Object.fromEntries(keys.map((k) => [k, zero()])));
      for (const j of (farm.jobs[p.id] || []).map(jobOut(p))) {
        const start = Date.parse(j.start_time) / 1000;
        if (start < windows[0].start - LONGEST_PRINT || start >= windows.at(-1).end) continue;
        const end = j.end_time ? Date.parse(j.end_time) / 1000 : j.status === "in_progress" ? Math.max(now, start) : start + j.total_duration;
        const length = end - start;
        for (const w of windows) {
          const overlap = Math.max(0, Math.min(end, w.end) - Math.max(start, w.start));
          rows[w.key].printing += length > 0 ? (j.print_duration * overlap) / length : w.start <= start && start < w.end ? j.print_duration : 0;
        }
        const w = windows.find((w) => w.start <= start && start < w.end);
        if (!w) continue;
        rows[w.key][outcomeOf(j.status)] += 1;
        if (chosen.has(w.key)) picked.push([p, j]);
      }
    }
    const chosenSeconds = [...chosen].reduce((s, k) => s + elapsed[k], 0);

    const totals = { ...Object.fromEntries(OUTCOMES.map((o) => [o, 0])), prints: picked.length, filament_mm: 0, grams: 0, weighed: 0, unweighed: 0, estimated: 0, no_filament: 0, no_start: 0 };
    const modelRows = {}, projectRows = {};
    let unmatched = 0, noModel = 0, noProject = 0;
    for (const [p, j] of picked) {
      const o = outcomeOf(j.status);
      totals[o] += 1;
      const used = j.filament_used > 0;
      if (!used && o !== "running") totals.no_filament += 1;
      if (used) {
        totals.filament_mm += j.filament_used;
        if (j.filament_grams == null) totals.unweighed += 1;
        else {
          totals.grams += j.filament_grams;
          totals.weighed += 1;
          if (j.filament_estimated) totals.estimated += 1;
        }
      }
      const from = placed(p.id, j.filename);
      if (!from) {
        unmatched += 1;
        continue;
      }
      if (!from.models.length) noModel += 1;
      if (!from.projects.length) noProject += 1;
      for (const [rows, ids] of [[modelRows, from.models], [projectRows, from.projects]]) {
        for (const id of ids) {
          const r = (rows[id] ??= { prints: 0, ...Object.fromEntries(OUTCOMES.map((x) => [x, 0])), print_hours: 0, grams: null, unweighed: 0 });
          r.prints += 1;
          r[o] += 1;
          r.print_hours += j.print_duration / 3600;
          if (used) {
            if (j.filament_grams == null) r.unweighed += 1;
            else r.grams = (r.grams ?? 0) + j.filament_grams;
          }
        }
      }
    }
    const farmChosen = summed(printers.flatMap((p) => [...chosen].map((k) => per[p.id][k])));
    totals.filament_mm = Math.round(totals.filament_mm * 10) / 10;
    totals.grams = totals.weighed ? Math.round(totals.grams * 10) / 10 : null;
    totals.printing_hours = Math.round((farmChosen.printing / 3600) * 100) / 100;
    totals.utilization = printers.length && chosenSeconds > 0 ? Math.round(Math.min(1, farmChosen.printing / (chosenSeconds * printers.length)) * 10000) / 10000 : null;

    const ranked = (rows, nameOf) =>
      Object.entries(rows)
        .map(([id, r]) => ({ id: Number(id), name: nameOf(Number(id)), ...r, print_hours: Math.round(r.print_hours * 100) / 100, grams: r.grams == null ? null : Math.round(r.grams * 10) / 10 }))
        .sort((a, b) => b.prints - a.prints || b.completed - a.completed || a.name.localeCompare(b.name))
        .slice(0, TOP);
    return {
      printers, per, keys, elapsed, chosenSeconds, totals,
      models: { top: ranked(modelRows, (id) => farm.models.find((m) => m.id === id)?.name || "?"), count: Object.keys(modelRows).length, unmatched, no_model: noModel },
      projects: { top: ranked(projectRows, (id) => farm.projects.find((p) => p.id === id)?.name || "?"), count: Object.keys(projectRows).length, unmatched, no_project: noProject },
    };
  };

  on("GET", "/stats", (_p, _b, q) => {
    const by = q.get("by") || "month";
    if (!MAX[by]) throw new HttpError(422, 'Statistics are by "week" or by "month".');
    const count = Number(q.get("periods") || 12);
    if (!(count >= 1 && count <= MAX[by])) throw new HttpError(422, `Statistics cover 1 to ${MAX[by]} ${by}s.`);
    const now = Date.now() / 1000;
    const windows = periodsOf(by, count, now);
    const keys = windows.map((w) => w.key);
    const period = q.get("period");
    if (period && !keys.includes(period)) throw new HttpError(422, `${period} isn't one of the ${by}s shown.`);
    const chosen = new Set(period ? [period] : keys);
    const { printers, per, elapsed, chosenSeconds, totals, models, projects } = tally(windows, chosen, now);
    const iso = (s) => new Date(s * 1000).toISOString();
    return {
      by, period: period || null,
      periods: windows.map((w) => ({ key: w.key, start: iso(w.start), end: iso(w.end), elapsed_hours: Math.round((w.elapsed / 3600) * 100) / 100 })),
      farm: keys.map((k) => ({ key: k, ...figures(summed(printers.map((p) => per[p.id][k])), elapsed[k] * printers.length) })),
      printers: printers.map((p) => ({
        printer_id: p.id, name: p.name,
        periods: keys.map((k) => ({ key: k, ...figures(per[p.id][k], elapsed[k]) })),
        total: figures(summed([...chosen].map((k) => per[p.id][k])), chosenSeconds),
      })),
      totals, models, projects,
    };
  });

  return { tally, figures, summed };
}
