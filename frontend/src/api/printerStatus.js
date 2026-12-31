// What a printer is doing and has done, through its Moonraker or PrusaLink: live status, print history and statistics,
// cameras, energy, and sending it a print.
import { formBody, post, request, timeZone, tzQuery } from "./client.js";

// ---- a PrusaLink printer (Prusa Core One...): live status and sending it a print. Its history, statistics, service
// and maintenance use the same calls as a Moonraker printer's (below); its maintenance is kept in Farmhand. ----

// A printer's lifetime totals: { totalJobs, totalTime, totalPrintTime, totalFilamentUsed (null for a PrusaLink printer
// without a filament counter), longestJob, longestPrint, filamentCounter } | null
export const normalizeTotals = (t) =>
  t
    ? {
        totalJobs: t.total_jobs,
        totalTime: t.total_time,
        totalPrintTime: t.total_print_time,
        totalFilamentUsed: t.total_filament_used,
        longestJob: t.longest_job,
        longestPrint: t.longest_print,
        filamentCounter: !!t.filament_counter,
      }
    : null;

// When Farmhand last heard from the printer, what went wrong if that failed, and its lifetime totals (normalizeTotals)
const normalizeSyncState = (r) => ({
  lastSyncAt: r.last_sync_at ?? null,
  lastSyncError: r.last_sync_error ?? null,
  totals: normalizeTotals(r.totals),
});

const normalizePrusaLinkStatus = (r) => ({
  prusalinkUrl: r.prusalink_url,
  hasPassword: r.has_password,
  statusFrom: r.status_from ?? null,
  reachable: r.reachable,
  error: r.error,
  errorKind: r.error_kind,
  state: r.state,
  printerType: r.printer_type,
  firmware: r.firmware,
  temps: r.temps
    ? { tempNozzle: r.temps.temp_nozzle, targetNozzle: r.temps.target_nozzle, tempBed: r.temps.temp_bed, targetBed: r.temps.target_bed }
    : null,
  job: r.job
    ? {
        id: r.job.id,
        state: r.job.state,
        file: r.job.file,
        progress: r.job.progress,
        timePrinting: r.job.time_printing,
        timeRemaining: r.job.time_remaining,
      }
    : null,
  extras: r.extras
    ? {
        material: r.extras.material,
        nozzleDiameter: r.extras.nozzle_diameter,
        nozzleHardened: r.extras.nozzle_hardened,
        nozzleHighFlow: r.extras.nozzle_high_flow,
        tempChamber: r.extras.temp_chamber,
        targetChamber: r.extras.target_chamber,
        printFanRpm: r.extras.print_fan_rpm,
        heatbreakFanRpm: r.extras.heatbreak_fan_rpm,
        speed: r.extras.speed,
        flow: r.extras.flow,
        odometerE: r.extras.odometer_e,
        dialog: r.extras.dialog ?? null, // { code, title, text }
      }
    : null,
  ...normalizeSyncState(r),
});

// { reachable, error, errorKind, state, printerType, firmware, temps: { tempNozzle, targetNozzle, tempBed, targetBed },
//   job: { id, state, file, progress, timePrinting, timeRemaining } | null, extras (from a plugin like Prusa Connect:
//   material, nozzle, chamber, fans, speed, flow, dialog) | null, statusFrom: { id, name, link } | null (a plugin
//   reporting its status in place of its PrusaLink), lastSyncAt, lastSyncError, totals }
// Asking also brings Farmhand's record of its prints up to date.
export const getPrusaLinkStatus = async (printerId) => normalizePrusaLinkStatus(await request(`/printers/${printerId}/prusalink`));

// The plugins a Prusa printer can take its status from instead of its PrusaLink ([{ id, name }]: installed, switched
// on and granted printers:report, like the Prusa Connect plugin)
export const getStatusReporters = () => request("/printers/status-reporters");

// The PrusaLink password saved for it (null when none is): asked for only when it's to be shown
export const getPrusaLinkPassword = async (printerId) => (await request(`/printers/${printerId}/prusalink/password`)).password;

// A sliced .bgcode / .gcode: put on the printer's USB drive and printed. 409 while the printer is busy.
export const sendPrint = (printerId, file, transfer) => request(`/printers/${printerId}/prusalink/print`, formBody("POST", { file }, transfer));

// ---- a printer's Moonraker: connection, print history (Farmhand's copy), statistics, maintenance ----
// A printer that can't be reached answers 502 with { detail, kind } (no_address | unreachable | unauthorized | ...).

const normalizeMoonrakerStatus = (r) => ({
  moonrakerUrl: r.moonraker_url,
  mainsailUrl: r.mainsail_url,
  webUi: r.web_ui,
  hasApiKey: r.has_api_key,
  reachable: r.reachable,
  klippyState: r.klippy_state,
  moonrakerVersion: r.moonraker_version,
  error: r.error,
  errorKind: r.error_kind,
  print: r.print
    ? {
        state: r.print.state,
        file: r.print.file,
        progress: r.print.progress,
        printDuration: r.print.print_duration,
        timeRemaining: r.print.time_remaining,
        extruder: r.print.extruder, // { temperature, target }
        heaterBed: r.print.heater_bed,
      }
    : null,
  ...normalizeSyncState(r),
});

// { reachable, klippyState, moonrakerVersion, error, errorKind, print: { state: printing | paused, file, progress
//   (0-100), printDuration, timeRemaining, extruder, heaterBed } | null, lastSyncAt, lastSyncError, totals, ... }
export const getMoonrakerStatus = async (printerId) => normalizeMoonrakerStatus(await request(`/printers/${printerId}/moonraker`));

export const syncPrinterHistory = (printerId) => post(`/printers/${printerId}/moonraker/sync`);

// { lastSyncAt, lastSyncError, totals, archive: Farmhand's own record of its prints, { jobs, byStatus: { completed,
//   cancelled, in_progress, ... }, printTime, filamentUsed } | null }
export const getPrintStats = async (printerId) => {
  const r = await request(`/printers/${printerId}/print-stats`);
  const a = r.archive;
  return {
    ...normalizeSyncState(r),
    archive: a ? { jobs: a.jobs, byStatus: a.by_status || {}, printTime: a.print_time, filamentUsed: a.filament_used } : null,
  };
};

// A printer's cameras as set up in Mainsail, for the Monitor page: { webcams: [normalizeWebcam], error }. Never fails:
// error says why there are none. ...and board: the computer a Klipper printer runs on, { name: "Pi 4" | "CM4" | ...,
// model, memoryGb }, or null
export const getWebcams = async (printerId) => {
  const r = await request(`/printers/${printerId}/webcams`);
  const board = r.board ? { name: r.board.name, model: r.board.model, memoryGb: r.board.memory_gb } : null;
  return { webcams: (r.webcams || []).map(normalizeWebcam), error: r.error ?? null, board };
};

// One camera of getWebcams: { name, service, mjpeg, streamUrl, snapshotUrl, signalUrl (a camera-streamer WebRTC one,
// set up through Farmhand's API), flipHorizontal, flipVertical, rotation, aspectRatio, targetFps, found ("go2rtc" when
// found on the printer, not set in Mainsail) }. Also for cameras this browser remembered in the API's own shape.
export const normalizeWebcam = (w) => ({
  name: w.name,
  service: w.service,
  mjpeg: w.mjpeg,
  streamUrl: w.stream_url ?? null,
  snapshotUrl: w.snapshot_url ?? null,
  signalUrl: w.signal_url ?? null,
  flipHorizontal: !!w.flip_horizontal,
  flipVertical: !!w.flip_vertical,
  rotation: w.rotation,
  aspectRatio: w.aspect_ratio,
  targetFps: w.target_fps,
  found: w.found ?? null,
});

// How far along the print running now is: { state: "printing" | "paused" | null, progress: 0-100 | null, file, error }
export const getPrintProgress = (printerId) => request(`/printers/${printerId}/progress`);

// { meter: { sensor, energyKwh, takenAt, firstReadingAt } | null (the power meter's latest reading: the whole printer,
//   idle included), printTotalKwh (the printer's own sum over all prints, as of the last sync) | null, printJobsKwh
//   (what the prints Farmhand has on record add up to), months: [{ key: "2026-10", prints, printCount, whole,
//   partial }] } — totalled by the server in this browser's time zone, newest first (a year is its months added up)
export const getEnergy = async (printerId) => {
  const r = await request(`/printers/${printerId}/energy${tzQuery}`);
  const m = r.meter;
  return {
    meter: m ? { sensor: m.sensor, energyKwh: m.energy_kwh, takenAt: m.taken_at, firstReadingAt: m.first_reading_at } : null,
    printTotalKwh: r.print_total_kwh ?? null,
    printJobsKwh: r.print_jobs_kwh ?? null,
    months: (r.months || []).map((x) => ({ key: x.key, prints: x.prints, printCount: x.print_count, whole: x.whole, partial: x.partial })),
  };
};

// status: "" (all) | "completed" | "failed" | "cancelled" | "error" | ...; q: words that must all be in the file name.
// { total, energyPricePerKwh, jobs }. Each job (normalizePrintJob) has filamentGrams (the filament used in grams; null
// when no density or slicer estimate is known), filamentCost (null when there's no price for it) and costDetail;
// filamentEstimated: true when filamentUsed (and so its grams and costs) is the slicer's estimate, not measured by the
// printer (a PrusaLink printer's print); energyCost: its energyKwh at the Power page's price per kWh (null without
// either); totalCost: filamentCost + energyCost (the filament cost alone without an energy cost; null or 0 when the
// filament cost is).
export const getPrintJobs = (printerId, { limit = 25, offset = 0, status = "", q = "" } = {}) => {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (status) params.set("status", status);
  if (q.trim()) params.set("q", q.trim());
  if (timeZone) params.set("tz", timeZone); // which month a print's energy is priced in
  return request(`/printers/${printerId}/print-jobs?${params}`).then((r) => ({
    total: r.total,
    energyPricePerKwh: r.energy_price_per_kwh ?? null,
    jobs: (r.jobs || []).map(normalizePrintJob),
  }));
};

// One print in the history, in the shapes the page uses (see getPrintJobs above for what each figure is). costDetail:
// how its filament cost was worked out ({ cost, grams, costPerKg, density, diameter, source: "gcode" | "3mf", filename,
// bundleId, versionId, version, estimated }), or null
const normalizePrintJob = (j) => ({
  id: j.id,
  jobId: j.job_id,
  filename: j.filename,
  status: j.status,
  startTime: j.start_time,
  endTime: j.end_time,
  printDuration: j.print_duration,
  totalDuration: j.total_duration,
  filamentUsed: j.filament_used,
  filamentGrams: j.filament_grams ?? null,
  filamentCost: j.filament_cost ?? null,
  costDetail: j.filament_cost_detail
    ? {
        cost: j.filament_cost_detail.cost, grams: j.filament_cost_detail.grams, costPerKg: j.filament_cost_detail.cost_per_kg,
        density: j.filament_cost_detail.density, diameter: j.filament_cost_detail.diameter, source: j.filament_cost_detail.source,
        filename: j.filament_cost_detail.filename, bundleId: j.filament_cost_detail.bundle_id,
        versionId: j.filament_cost_detail.version_id, version: j.filament_cost_detail.version,
        estimated: !!j.filament_cost_detail.estimated,
      }
    : null,
  filamentEstimated: !!j.filament_estimated, // always a boolean, false from a server that doesn't say
  slicer: j.slicer ?? null,
  estimatedTime: j.estimated_time ?? null,
  layerHeight: j.layer_height ?? null,
  filamentType: j.filament_type ?? null,
  energyKwh: j.energy_kwh ?? null,
  avgPowerW: j.avg_power_w ?? null,
  maxPowerW: j.max_power_w ?? null,
  energyPrice: j.energy_price ?? null,
  energyCost: j.energy_cost ?? null,
  totalCost: j.total_cost ?? null,
});
