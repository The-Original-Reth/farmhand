// What prints cost: a printer's print history with each print's filament and electricity, its energy, and the
// Farm cost page with where its monthly records go.
import { priceForMonth } from "../../src/lib/energyPrice.js";
import { iso } from "../data.js";

export function costsRoutes(ctx) {
  const { farm, on, printer } = ctx;

  // A print's filament cost, worked out as the real API does (services/filament_cost.py): the price read from its
  // G-code (farm.gcodeFilament), else its 3MF on the same printer
  // by name (exactly, else without "ver N", else the slicer's "<3MF name>-printer-filament" or PrusaSlicer's Core One
  // "<3MF name>_0.4n_0.2mm_...", the longest that fits; spaces and underscores alike), the newest version uploaded
  // before it started, and that version's filament diameter, density and price per kg. An estimated PrusaLink print
  // (below) is costed from the version its filament was read from.
  const stemOf = (name) => (name || "").replace(/\\/g, "/").split("/").pop().replace(/\.[^.]*$/, "").trim().toLowerCase();
  const keyOf = (stem) => stem.replace(/[\s_]+/g, "_");
  const baseOf = (stem) => keyOf(stem.replace(/\s*\bver\s*\d+$/i, "").replace(/[ ._-]+$/, "") || stem);
  const firstNumber = (v) => {
    const n = parseFloat(String(v ?? "").replace(/;/g, ",").split(",")[0]);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const priced = (mm, price, density, diameter, source) => {
    const grams = (mm * Math.PI * (diameter / 2) ** 2 * density) / 1000;
    return { cost: Math.round((grams / 1000) * price * 100) / 100, grams: Math.round(grams * 10) / 10, cost_per_kg: price, density, diameter, ...source };
  };
  const PRUSA_SUFFIX = /^_\d+(\.\d+)?n_\d+(\.\d+)?mm(_|$)/; // "_0.4n_0.2mm" then the end or "_PETG_COREONE_..."
  const pickVersion = (found, start) => {
    if (!found.length) return null;
    found.sort((x, y) => Date.parse(x.v.uploaded_at) - Date.parse(y.v.uploaded_at));
    const before = found.filter(({ v }) => Date.parse(v.uploaded_at) <= start * 1000);
    return before.length ? before[before.length - 1] : found[0];
  };
  // the 3MF version on the printer a printed file's name matches: { b, v } or null
  const versionByName = (printerId, filename, start) => {
    const stem = stemOf(filename);
    const all = farm.bundles.filter((b) => b.printer_id === printerId).flatMap((b) => b.versions.map((v) => ({ b, v })));
    let found = all.filter(({ v }) => keyOf(stemOf(v.filename)) === keyOf(stem));
    if (!found.length) found = all.filter(({ v }) => baseOf(stemOf(v.filename)) === baseOf(stem));
    if (!found.length) {
      const base = baseOf(stem);
      const fits = all.map(({ v }) => baseOf(stemOf(v.filename)))
        .filter((b) => base.startsWith(`${b}-`) || (base.startsWith(b) && PRUSA_SUFFIX.test(base.slice(b.length))));
      const longest = fits.sort((x, y) => y.length - x.length)[0];
      found = longest ? all.filter(({ v }) => baseOf(stemOf(v.filename)) === longest) : [];
    }
    return pickVersion(found, start);
  };
  // A PrusaLink print's filament, as the server estimates it (prusalink/filament_estimate.py): the version whose stored
  // G-code has the printed file's name, else the one its name matches; that G-code's slicer figure (farm.slicerFilament),
  // all of it for a completed print, else as far as it got. { mm, b, v } or null
  const estimate = (p, j) => {
    if (!p.prusalink || j.filamentMm > 0) return null;
    const all = farm.bundles.filter((b) => b.printer_id === p.id).flatMap((b) => b.versions.map((v) => ({ b, v })));
    const byGcode = all.filter(({ v }) => v.gcode_name && keyOf(stemOf(v.gcode_name)) === keyOf(stemOf(j.filename)));
    const found = pickVersion(byGcode, j.start) || versionByName(p.id, j.filename, j.start);
    const total = found && farm.slicerFilament[found.v.id];
    if (!total) return null;
    return { ...found, mm: total * (j.status === "completed" ? 1 : Math.min(1, j.printS / j.estimated)) };
  };
  const filamentCost = (printerId, j, est = null) => {
    if (!(j.filamentMm > 0)) return null;
    // the price read from the printed G-code first
    const read = (farm.gcodeFilament[printerId] || {})[j.filename];
    if (read) return priced(j.filamentMm, read[0], read[1], read[2], { source: "gcode", filename: j.filename, bundle_id: null, version_id: null, version: null, estimated: !!est });
    const found = est || versionByName(printerId, j.filename, j.start);
    if (!found) return null;
    const { b, v } = found;
    const s = farm.versionSettings[v.id] || {};
    const price = firstNumber(s.filament_cost), density = firstNumber(s.filament_density);
    if (price == null || density == null) return null;
    return priced(j.filamentMm, price, density, firstNumber(s.filament_diameter) ?? 1.75,
      { source: "3mf", filename: v.filename, bundle_id: b.id, version_id: v.id, version: v.version, estimated: !!est });
  };
  const kwhPrice = () => farm.config.preferences.energy_price_per_kwh ?? null; // the Power page's average cost now
  // the price per kWh for the month a print started in, as the server works it out
  const prices = () => ({
    current: kwhPrice(), history: farm.config.preferences.energy_price_history || [], months: farm.config.preferences.energy_price_months || {},
  });
  const monthOf = (unix) => {
    const d = new Date(unix * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const dayOf = (unix) => `${monthOf(unix)}-${String(new Date(unix * 1000).getDate()).padStart(2, "0")}`;
  // A printer's electricity totalled by month or day (keyOf) as the real server does (services/energy.py), in this
  // machine's time zone (the browser's), newest first
  const energyBy = (p, keyOf) => {
    const rows = {};
    const row = (t) => {
      const key = keyOf(t);
      return (rows[key] ??= { key, prints: 0, print_count: 0, whole: null, partial: false });
    };
    (farm.jobs[p.id] || []).filter((j) => j.kwh != null).forEach((j) => {
      const r = row(j.start);
      r.prints += j.kwh;
      r.print_count += 1;
    });
    const readings = farm.meterReadings[p.id] || [];
    readings.forEach(([t, k], i) => {
      const r = row(t);
      if (i === 0) {
        r.partial = true;
        r.whole ??= 0;
      } else {
        const before = readings[i - 1][1];
        r.whole = (r.whole ?? 0) + (k >= before ? k - before : k);
      }
    });
    return Object.values(rows).sort((a, b) => (a.key < b.key ? 1 : -1));
  };
  // A printer's electricity split into printing and not printing, by day (keyOf), as the real server does
  // (energy.split_by_day): each meter rise shared by how much of the time since the reading before a print ran; before
  // the first reading only the prints' own energy (as printing; idle not known). { key: { printing, idle } }
  const splitBy = (p, keyOf) => {
    const days = {};
    const day = (t) => (days[keyOf(t)] ??= { printing: null, idle: null });
    const readings = farm.meterReadings[p.id] || [];
    const firstAt = readings.length ? readings[0][0] : null, lastAt = readings.length ? readings.at(-1)[0] : null;
    const jobs = farm.jobs[p.id] || [];
    const spans = jobs
      .map((j) => [j.start, j.status === "in_progress" && lastAt != null ? Math.max(j.start, lastAt) : j.start + (j.totalS || 0)])
      .filter(([a, b]) => b > a)
      .sort((x, y) => x[0] - y[0]);
    for (const j of jobs) {
      if (j.kwh != null && (firstAt == null || j.start < firstAt)) {
        const d = day(j.start);
        d.printing = (d.printing ?? 0) + j.kwh;
      }
    }
    if (firstAt != null) {
      const d = day(firstAt);
      d.printing ??= 0;
      d.idle ??= 0;
    }
    readings.forEach(([t, k], i) => {
      if (!i) return;
      const [t0, before] = readings[i - 1];
      const rise = k >= before ? k - before : k;
      const printingS = spans.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, t) - Math.max(a, t0)), 0);
      const share = t > t0 ? Math.min(1, printingS / (t - t0)) : 0;
      const d = day(t);
      d.printing = (d.printing ?? 0) + rise * share;
      d.idle = (d.idle ?? 0) + rise * (1 - share);
    });
    return days;
  };
  const jobOut = (p) => (raw, i) => {
    const est = estimate(p, raw);
    const j = est ? { ...raw, filamentMm: Math.round(est.mm * 100) / 100 } : raw;
    const cost = filamentCost(p.id, j, est);
    const energyPrice = priceForMonth(prices(), monthOf(j.start));
    const energyCost = j.kwh != null && energyPrice != null ? Math.round(j.kwh * energyPrice * 100) / 100 : null;
    return {
      id: i + 1, job_id: j.job_id, filename: j.filename, status: j.status, start_time: iso(j.start),
      end_time: j.status === "in_progress" ? null : iso(j.start + j.totalS), print_duration: j.printS, total_duration: j.totalS,
      filament_used: j.filamentMm, slicer: "PrusaSlicer", estimated_time: j.estimated, layer_height: 0.2, filament_type: "PLA",
      energy_kwh: j.kwh, avg_power_w: j.avgW, max_power_w: j.maxW,
      // as the server does: from the cost's grams, else the slicer's estimate (the mock's PLA at about 2.96 g a metre)
      filament_grams: cost ? cost.grams : j.filamentMm > 0 && !p.prusalink ? Math.round(j.filamentMm * 0.00296 * 10) / 10 : null,
      filament_cost: cost ? cost.cost : null, filament_cost_detail: cost,
      filament_estimated: !!est, // the slicer's figure, not measured: a PrusaLink print
      energy_price: energyPrice, energy_cost: energyCost,
      // as the server does: filament + energy; no filament cost (none or 0) = that; no energy cost = the filament's
      total_cost: !cost?.cost ? (cost ? cost.cost : null) : Math.round((cost.cost + (energyCost ?? 0)) * 100) / 100,
    };
  };
  on("GET", "/printers/:id/print-jobs", ({ id }, _b, q) => {
    const p = printer(id);
    let list = (farm.jobs[p.id] || []).map(jobOut(p)).reverse(); // newest first
    const status = q.get("status");
    if (status === "failed") list = list.filter((j) => j.status !== "completed" && j.status !== "in_progress");
    else if (status) list = list.filter((j) => j.status === status);
    for (const w of (q.get("q") || "").toLowerCase().split(/\s+/).filter(Boolean)) list = list.filter((j) => j.filename.toLowerCase().includes(w));
    const limit = Number(q.get("limit") || 25);
    const offset = Number(q.get("offset") || 0);
    return { total: list.length, energy_price_per_kwh: kwhPrice(), jobs: list.slice(offset, offset + limit) };
  });
  // The Farm cost page's filament, as the server adds it up: every print that used filament, in the month (and the day)
  // it started, with the printer's electricity per day beside it (services/farm_cost.py)
  const filamentBy = (p, keyOf) => {
    const rows = {};
    (farm.jobs[p.id] || []).map(jobOut(p)).filter((j) => j.filament_used > 0).forEach((j) => {
      const key = keyOf(Date.parse(j.start_time) / 1000);
      const m = (rows[key] ??= { key, prints: 0, grams: 0, filament_cost: 0, unweighed: 0, uncosted: 0, estimated: 0 });
      m.prints += 1;
      if (j.filament_estimated && (j.filament_grams != null || j.filament_cost != null)) m.estimated += 1;
      if (j.filament_grams == null) m.unweighed += 1;
      else m.grams += j.filament_grams;
      if (j.filament_cost == null) m.uncosted += 1;
      else m.filament_cost += j.filament_cost;
    });
    const list = Object.values(rows).map((m) => ({ ...m, grams: Math.round(m.grams * 10) / 10, filament_cost: Math.round(m.filament_cost * 100) / 100 }));
    return list.sort((a, b) => (a.key < b.key ? 1 : -1));
  };
  on("GET", "/farm-cost", () => ({
    printers: farm.printers.map((p) => ({
      printer_id: p.id, months: filamentBy(p, monthOf), days: filamentBy(p, dayOf),
      energy_days: energyBy(p, dayOf).map(({ key, whole, partial }) => ({ key, whole, partial })),
    })),
    // where the server keeps each month's record: the folder chosen in Settings, else "farm-cost" above the STL folder
    records: {
      folder: farm.farmCostFolder || FARM_COST_DEFAULT, problem: null,
      saved: ["farmhand - farm cost - oct 2026.csv", "farmhand - farm cost - sep 2026.csv"],
    },
  }));
  const FARM_COST_DEFAULT = "/data/nas/farm-nas/farm-cost";
  const farmCostLocation = () => ({
    path: farm.farmCostFolder || FARM_COST_DEFAULT, is_default: !farm.farmCostFolder, default_path: FARM_COST_DEFAULT,
    status: { exists: true, writable: true, marker_ok: true, ready: true },
  });
  on("GET", "/farm-cost/location", () => farmCostLocation());
  on("PUT", "/farm-cost/location", (_, body) => {
    farm.farmCostFolder = body.path && body.path.trim() ? body.path.trim() : null;
    return farmCostLocation();
  });
  on("GET", "/printers/:id/energy", ({ id }) => {
    const p = printer(id);
    const withEnergy = (farm.jobs[p.id] || []).filter((j) => j.kwh != null);
    const readings = farm.meterReadings[p.id] || [];
    const last = readings[readings.length - 1];
    const jobsKwh = withEnergy.reduce((s, j) => s + j.kwh, 0);
    return {
      meter: last ? { sensor: p.moonraker.meterSensor, energy_kwh: last[1], taken_at: iso(last[0]), first_reading_at: iso(readings[0][0]) } : null,
      print_total_kwh: withEnergy.length ? jobsKwh : null,
      print_jobs_kwh: jobsKwh,
      months: energyBy(p, monthOf),
    };
  });
  return { stemOf, keyOf, baseOf, firstNumber, priced, filamentCost, kwhPrice, prices, monthOf, dayOf, energyBy, splitBy, filamentBy, jobOut, FARM_COST_DEFAULT, farmCostLocation };
}
