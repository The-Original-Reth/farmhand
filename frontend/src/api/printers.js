// Printers: adding and editing them, their printer profiles and parts, their Moonraker / PrusaLink (status, print
// history, cameras, energy, the 1500-hour service, maintenance) and their notes.
import { API_BASE, del, formBody, jsonBody, normalizeFolderLocation, notesBody, post, request, timeZone, tzQuery } from "./client.js";

export const normalizePrinter = (p) => ({
  id: p.id,
  name: p.name,
  kind: p.kind || "",
  wired: p.wired_ip,
  wireless: p.wireless_ip,
  decommissioned: p.decommissioned,
  notes: p.notes || "", // free text about the printer
  notesRevision: p.notes_revision || 0, // names one exact version of the text: a save is refused if it has moved on
  notesUpdatedAt: p.notes_updated_at || null,
  moonrakerUrl: p.moonraker_url || null, // where Farmhand reaches its Moonraker (set, else <IP>:7125)
  moonrakerUrlOverride: p.moonraker_url_override || null, // only what was set for it
  mainsailUrl: p.mainsail_url || null, // its web page on port 80: Mainsail or Fluidd (webUi)
  // which a Klipper printer serves, as Farmhand found it on the printer: "Mainsail" | "Fluidd"; null for a Prusa
  webUi: p.web_ui || ((p.connection_type || "moonraker") === "moonraker" ? "Mainsail" : null),
  hasMoonrakerApiKey: !!p.has_moonraker_api_key, // the key itself never comes back
  connectionType: p.connection_type || "moonraker", // "moonraker" (Klipper) | "prusalink" (Prusa Core One, MK4, XL...)
  prusalinkUrl: p.prusalink_url || null, // where Farmhand reaches its PrusaLink (set, else http://<IP>)
  prusalinkUrlOverride: p.prusalink_url_override || null,
  prusalinkUsername: p.prusalink_username || "maker",
  hasPrusalinkPassword: !!p.has_prusalink_password, // the password itself only comes from getPrusaLinkPassword
  statusFrom: p.status_from || null, // the plugin a Prusa printer is connected through instead of its PrusaLink (its id), or null
  statusFromName: p.status_from_name || null, // that plugin's name ("Prusa Connect")
  statusLink: p.status_link || null, // the printer's page on the plugin's side (on Prusa Connect), or null
  cameraAddress: p.camera_address || null, // a camera Farmhand plays itself (a Buddy3D's): its IP, or an rtsp:// URL
  // which of its IPs its cameras are reached at: "wired" | "wireless" | null (no IP); cameraNetworkChoice: the Camera
  // switch as set (null: not chosen, so wired, or the one it has)
  cameraNetwork: p.camera_network || null,
  cameraNetworkChoice: p.camera_network_choice || null,
  // its printer presets in the slicer, A to Z: [{ id, name, aliases, settingsCopiedFrom }]; settingsCopiedFrom: a copy's
  // original, whose printer settings it was copied with (null for one that isn't a copy, or got none)
  subPrinters: (p.sub_printers || []).map((s) => ({ ...s, settingsCopiedFrom: s.settings_copied_from || null })),
  defaultSubPrinterId: p.default_sub_printer_id ?? null, // the one its uploads start on (null: Farmhand guesses)
  service: normalizeService(p.service),
});

// The 1500-hour service reminder Farmhand keeps: { state: waiting | off | ok | due, enabled, intervalHours, hoursSince,
// startedAt, lastDone: { doneAt, printtime (s), hours (since the service before), note } | null, notes, notesRevision,
// notesUpdatedAt }
const normalizeService = (s) =>
  s
    ? {
        state: s.state,
        enabled: s.enabled,
        intervalHours: s.interval_hours,
        hoursSince: s.hours_since ?? null,
        startedAt: s.started_at ?? null,
        lastDone: s.last_done
          ? { doneAt: s.last_done.done_at, printtime: s.last_done.printtime, hours: s.last_done.hours, note: s.last_done.note ?? null }
          : null,
        notes: s.notes ?? "",
        notesRevision: s.notes_revision ?? 0,
        notesUpdatedAt: s.notes_updated_at ?? null,
      }
    : {
        state: "waiting", enabled: true, intervalHours: 1500, hoursSince: null, startedAt: null, lastDone: null,
        notes: "", notesRevision: 0, notesUpdatedAt: null,
      };

// A preview's address ends in ?r=<its revision> (when it was drawn; a 3MF version's never changes), so the address
// changes whenever the picture does and the browser can keep each one for good instead of asking again every time.

export const getPrinters = () => request("/printers");

// The range a scan starts with: the /24 of the network the server is on ("192.168.10.0/24"), or "" when it can't tell
export const getDiscoverRange = async () => (await request("/printers/discover/range")).cidr || "";

// The printers in a network range (e.g. "192.168.1.0/24") that aren't in Farmhand yet. Nothing is added; `signal`
// lets the dialog stop waiting (the scan itself runs to its end on the server).
export const discoverPrinters = async (cidr, { signal } = {}) =>
  (await request(`/printers/discover?cidr=${encodeURIComponent(cidr)}`, { signal })).map((f) => ({
    ip: f.ip,
    hostname: f.hostname || "",
    connectionType: f.connection_type,
    address: f.address,
    webUrl: f.web_url || null,
    webUi: f.web_ui || null, // which page that is: "Mainsail" | "Fluidd"; null when it didn't say
    firmware: f.firmware || null, // "Klipper" | "Kalico" | "Prusa"; null when it wouldn't say
    version: f.version || null,
    state: f.state || null,
    needsApiKey: !!f.needs_api_key, // it wants its login: Moonraker's API key, or PrusaLink's password
    link: f.link || null, // how `ip` reached it: "wired" | "wireless"; null when it couldn't tell
    wiredIp: f.wired_ip || null, // a printer on both is found once, at its wired IP, with both of these
    wirelessIp: f.wireless_ip || null,
    // the decommissioned printer in Farmhand at one of its addresses: picking it brings that one back
    decommissionedId: f.decommissioned_id ?? null,
    decommissionedName: f.decommissioned_name || null,
  }));

// The connection (Klipper's Moonraker, or PrusaLink) can be given straight away, with the same fields as updatePrinter
export const createPrinter = ({
  name, kind, wiredIp, wirelessIp, connectionType, moonrakerUrl, moonrakerApiKey, prusalinkUrl, prusalinkUsername, prusalinkPassword,
  cameraAddress, cameraNetwork, statusFrom,
}) =>
  request("/printers", jsonBody("POST", {
    name,
    kind: kind || null,
    wired_ip: wiredIp || null,
    wireless_ip: wirelessIp || null,
    connection_type: connectionType || "moonraker",
    ...(moonrakerUrl ? { moonraker_url: moonrakerUrl } : {}),
    ...(moonrakerApiKey ? { moonraker_api_key: moonrakerApiKey } : {}),
    ...(prusalinkUrl ? { prusalink_url: prusalinkUrl } : {}),
    ...(prusalinkUsername ? { prusalink_username: prusalinkUsername } : {}),
    ...(prusalinkPassword ? { prusalink_password: prusalinkPassword } : {}),
    ...(cameraAddress ? { camera_address: cameraAddress } : {}),
    ...(cameraNetwork ? { camera_network: cameraNetwork } : {}),
    ...(statusFrom ? { status_from: statusFrom } : {}), // connected through a plugin (Prusa Connect)
  }));

// moonrakerUrl: blank = the default (<IP>:7125). moonrakerApiKey: undefined keeps the saved key, "" removes it.
// connectionType: "moonraker" | "prusalink". prusalinkUrl: blank = http://<IP>. prusalinkPassword works like the API key.
// cameraAddress: blank removes the camera. cameraNetwork: "wired" | "wireless", or "" for the default.
export const updatePrinter = (
  id,
  {
    name, kind, wiredIp, wirelessIp, decommissioned, moonrakerUrl, moonrakerApiKey, connectionType, prusalinkUrl, prusalinkUsername,
    prusalinkPassword, cameraAddress, cameraNetwork, statusFrom,
  },
) =>
  // Blank optional fields are sent as null so they actually clear
  request(`/printers/${id}`, jsonBody("PATCH", {
    name,
    kind: kind || null,
    wired_ip: wiredIp || null,
    wireless_ip: wirelessIp || null,
    decommissioned: !!decommissioned,
    ...(moonrakerUrl !== undefined ? { moonraker_url: moonrakerUrl || null } : {}),
    ...(moonrakerApiKey !== undefined ? { moonraker_api_key: moonrakerApiKey } : {}),
    ...(connectionType !== undefined ? { connection_type: connectionType } : {}),
    ...(prusalinkUrl !== undefined ? { prusalink_url: prusalinkUrl || null } : {}),
    ...(prusalinkUsername !== undefined ? { prusalink_username: prusalinkUsername } : {}),
    ...(prusalinkPassword !== undefined ? { prusalink_password: prusalinkPassword } : {}),
    ...(cameraAddress !== undefined ? { camera_address: cameraAddress || null } : {}),
    ...(cameraNetwork !== undefined ? { camera_network: cameraNetwork || "" } : {}),
    // a Prusa printer's status from its PrusaLink ("") or a plugin that reports it
    ...(statusFrom !== undefined ? { status_from: statusFrom || "" } : {}),
  }));

// Only a decommissioned printer with no 3MF files kept for it (409 otherwise, saying why)
export const deletePrinter = (id) => del(`/printers/${id}`);

// A printer that's really a preset of another: made a printer profile of it, with its 3MFs, printer profiles, notes and
// places in projects, then deleted. preview: { moves, lost, blockers }, a plain line each (with blockers it's refused).
// make: resolves to the other printer as it now stands.
const asProfilePath = (id, targetId) => `/printers/${id}/as-profile-of/${targetId}`;
export const previewPrinterProfile = (id, targetId) => request(asProfilePath(id, targetId));
export const makePrinterProfile = (id, targetId) => post(`${asProfilePath(id, targetId)}?confirm=true`);

// ---- a printer's printer profiles: its printer presets in the slicer (found from its 3MFs, or added here). Each
// resolves to the whole printer as it now stands. 409 when the printer already has one by that name. ----
const subPrinterPath = (printerId, subPrinterId) => `/printers/${printerId}/sub-printers/${subPrinterId}`;

export const addSubPrinter = (printerId, name) => request(`/printers/${printerId}/sub-printers`, jsonBody("POST", { name }));

// a new printer profile with a copy of its parts and printer settings, called `name` (its 3MFs and being the default
// stay with the original)
export const copySubPrinter = (printerId, subPrinterId, name) =>
  request(`${subPrinterPath(printerId, subPrinterId)}/copy`, jsonBody("POST", { name }));

export const renameSubPrinter = (printerId, subPrinterId, name) =>
  request(subPrinterPath(printerId, subPrinterId), jsonBody("PATCH", { name }));

// the one its uploads start on, whatever preset a 3MF was sliced with; null: none (Farmhand guesses from the preset)
export const setDefaultSubPrinter = (printerId, subPrinterId) =>
  request(`/printers/${printerId}/default-sub-printer`, jsonBody("PUT", { sub_printer_id: subPrinterId }));

// its 3MFs stay, with no printer profile; its parts go
export const deleteSubPrinter = (printerId, subPrinterId) => del(subPrinterPath(printerId, subPrinterId));

// A printer profile's parts (its Printer parts page): [{ id, part, make, model, installedOn: "2026-08-14" | null, note,
// inName }].
// Saving resolves to the whole list as it now stands.
const normalizePart = (p) => ({
  id: p.id, part: p.part, make: p.make || "", model: p.model || "", installedOn: p.installed_on || null, note: p.note || "",
  inName: !!p.in_name, // ticked "Add to name"
});

const partBody = ({ part, make, model, installedOn, note, inName }) => ({
  part, make: make || null, model: model || null, installed_on: installedOn || null, note: note || null, in_name: !!inName,
});

const partsPath = (printerId, subPrinterId) => `${subPrinterPath(printerId, subPrinterId)}/parts`;

const partsList = async (call) => (await call).map(normalizePart);

export const getSubPrinterParts = (printerId, subPrinterId) => partsList(request(partsPath(printerId, subPrinterId)));

// A copied printer profile's printer settings, as its original had them: { copiedFrom, fromFile, copiedAt, settings }
export const getSubPrinterSettingsCopy = async (printerId, subPrinterId) => {
  const r = await request(`${subPrinterPath(printerId, subPrinterId)}/settings-copy`);
  return { copiedFrom: r.copied_from, fromFile: r.from_file || null, copiedAt: r.copied_at || null, settings: r.settings || {} };
};

// The whole list at once, as the page was edited: a part with an id is changed, one without is added, and one left out
// is removed (`removes`: the list leaves some out, which the API wants confirmed). All of it, or nothing.
export const saveSubPrinterParts = (printerId, subPrinterId, parts, removes) =>
  partsList(request(`${partsPath(printerId, subPrinterId)}${removes ? "?confirm=true" : ""}`, jsonBody("PUT", parts.map((p) => ({ id: p.id ?? null, ...partBody(p) })))));

// ---- a PrusaLink printer (Prusa Core One...): live status and sending it a print. Its history, statistics, service
// and maintenance use the same calls as a Moonraker printer's (below); its maintenance is kept in Farmhand. ----

// A printer's lifetime totals: { totalJobs, totalTime, totalPrintTime, totalFilamentUsed (null for a PrusaLink printer
// without a filament counter), longestJob, longestPrint, filamentCounter } | null
const normalizeTotals = (t) =>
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

// The 1500-hour service lives in Farmhand. Both resolve to the printer as it now stands.
export const serviceDone = (printerId, { note }) => request(`/printers/${printerId}/service/done`, jsonBody("POST", { note }));

export const setServiceEnabled = (printerId, enabled) => request(`/printers/${printerId}/service`, jsonBody("PATCH", { enabled }));

// Notes kept with the service: the same rules as other notes (a save names the revision it started from; 409 if moved
// on). Resolves to the printer (as .printer); NotesSection reads `notes` / `notes_revision` from what onSave returns, hence the reshape.
export const saveServiceNotes = async ({ printerId, notes, baseRevision }) => {
  const p = await request(`/printers/${printerId}/service/notes`, notesBody(notes, baseRevision));
  return { notes: p.service.notes, notes_revision: p.service.notes_revision, printer: p };
};

// Maintenance lives in the printer's Moonraker, in Mainsail's own format: Mainsail shows the same list. A PrusaLink
// printer's is kept in Farmhand, in the same format (no filament reminders: it doesn't report filament use).
// reminder: { type: null | "one-time" | "repeat", filament / printtime / date: { bool, value } } in metres / hours / days
// (Mainsail's own format, sent back as it is). Each call resolves to the list: { entries: [{ id, name, note,
// performNote, startTime, endTime (unix seconds), startPrinttimeHours, endPrinttimeHours (the printer's total print hours
// then; null when not known), lastEntry, reminder, state: due | ok | no_reminder | done, checks: [{ kind, used, limit,
// unit, due }] }], totals (as getPrintStats') }, and id (one just added) or nextId (a repeating one's next round)
const normalizeMaintenance = (r) => ({
  id: r.id,
  nextId: r.next_id,
  entries: (r.entries || []).map((e) => ({
    id: e.id,
    name: e.name,
    note: e.note,
    performNote: e.perform_note ?? null,
    startTime: e.start_time ?? null,
    endTime: e.end_time ?? null,
    startPrinttimeHours: e.start_printtime_hours ?? null,
    endPrinttimeHours: e.end_printtime_hours ?? null,
    lastEntry: e.last_entry ?? null,
    reminder: e.reminder,
    state: e.state,
    checks: e.checks || [],
  })),
  totals: normalizeTotals(r.totals),
});

export const getMaintenance = async (printerId) => normalizeMaintenance(await request(`/printers/${printerId}/maintenance`));

export const addMaintenance = async (printerId, { name, note, reminder }) =>
  normalizeMaintenance(await request(`/printers/${printerId}/maintenance`, jsonBody("POST", { name, note, reminder })));

export const updateMaintenance = async (printerId, entryId, { name, note, reminder }) =>
  normalizeMaintenance(
    await request(`/printers/${printerId}/maintenance/${encodeURIComponent(entryId)}`, jsonBody("PUT", { name, note, reminder })),
  );

export const performMaintenance = async (printerId, entryId, { note }) =>
  normalizeMaintenance(await request(`/printers/${printerId}/maintenance/${encodeURIComponent(entryId)}/done`, jsonBody("POST", { note })));

export const deleteMaintenance = async (printerId, entryId) =>
  normalizeMaintenance(await del(`/printers/${printerId}/maintenance/${encodeURIComponent(entryId)}`));

// ---- notes about a printer (the same rules as a model's: a save names the revision it started from) ----
export const savePrinterNotes = ({ printerId, notes, baseRevision }) =>
  request(`/printers/${printerId}/notes`, notesBody(notes, baseRevision));

// ---- a Klipper printer's config backups: its config folder and Moonraker database, kept on the NAS in the settings
// folder (printer-backups/), the newest 10 per printer. { supported, keep, everyDays, nextDueAt, folder, ssh: { testedAt,
// user, host } | null (the SSH login Farmhand last tested), backups: [{ id, takenAt, trigger: manual | automatic |
// before_restore, folder, fileCount, totalBytes, skipped, hasDatabase, previousId, changes: { added, changed, removed }
// | null }] } ----
const backupsPath = (printerId) => `/printers/${printerId}/config-backups`;
const pathQuery = (path) => `?path=${encodeURIComponent(path)}`;

const normalizeBackup = (b) => ({
  id: b.id,
  takenAt: b.taken_at,
  trigger: b.trigger,
  folder: b.folder,
  fileCount: b.file_count,
  totalBytes: b.total_bytes,
  skipped: b.skipped || [],
  hasDatabase: !!b.has_database,
  previousId: b.previous_id ?? null,
  changes: b.changes ?? null,
});

const normalizeBackupList = (r) => ({
  supported: r.supported,
  keep: r.keep,
  everyDays: r.every_days,
  nextDueAt: r.next_due_at ?? null,
  folder: r.folder ?? null,
  ssh: r.ssh ? { testedAt: r.ssh.tested_at, user: r.ssh.user, host: r.ssh.host } : null,
  backups: (r.backups || []).map(normalizeBackup),
});

// What Restore would change, or did: { files: { putBack, overSsh, same, readOnly }, settings: [{ namespace, keys }],
// leftAlone } (each undefined in an answer that has no plan)
const normalizeRestorePlan = (r) => ({
  files: r.files
    ? { putBack: r.files.put_back, overSsh: r.files.over_ssh || [], same: r.files.same, readOnly: r.files.read_only }
    : undefined,
  settings: r.settings,
  leftAlone: r.left_alone,
});

// What an action that changes the backups answers: the list (normalizeBackupList), plus id (the backup just taken) or
// what a restore did: message, path (one file), fromBackupTakenAt, safetyBackupId (the backup of how things were),
// restored, settingsWritten, failed: [{ path, error }], and its plan (normalizeRestorePlan)
const normalizeBackupAction = (r) => ({
  ...normalizeBackupList(r),
  id: r.id,
  message: r.message,
  path: r.path,
  fromBackupTakenAt: r.from_backup_taken_at,
  safetyBackupId: r.safety_backup_id,
  restored: r.restored,
  settingsWritten: r.settings_written,
  failed: r.failed,
  ...normalizeRestorePlan(r),
});

export const getConfigBackups = async (printerId) => normalizeBackupList(await request(backupsPath(printerId)));

export const takeConfigBackup = async (printerId) => normalizeBackupAction(await post(backupsPath(printerId)));

// One backup (as in the list) and its files: [{ path, size, modified, database, change: added | changed | same | null }]
export const getConfigBackup = async (printerId, backupId) => {
  const r = await request(`${backupsPath(printerId)}/${backupId}`);
  return { ...normalizeBackup(r), files: r.files || [] };
};

// { path, size, binary, text }
export const getConfigBackupFile = (printerId, backupId, path) => request(`${backupsPath(printerId)}/${backupId}/file${pathQuery(path)}`);

// { path, change, diff (unified), binary, previousId, previousTakenAt }
export const getConfigBackupDiff = async (printerId, backupId, path) => {
  const r = await request(`${backupsPath(printerId)}/${backupId}/diff${pathQuery(path)}`);
  return {
    path: r.path,
    change: r.change,
    diff: r.diff,
    binary: r.binary,
    previousId: r.previous_id ?? null,
    previousTakenAt: r.previous_taken_at ?? null,
  };
};

export const configBackupZipUrl = (printerId, backupId) => `${API_BASE}${backupsPath(printerId)}/${backupId}/download`;

export const configBackupFileUrl = (printerId, backupId, path) => `${API_BASE}${backupsPath(printerId)}/${backupId}/file/download${pathQuery(path)}`;

// Puts one config file back on the printer (a backup of how things are is taken first): { message, ...the list }
export const restoreConfigBackupFile = async (printerId, backupId, path) =>
  normalizeBackupAction(await request(`${backupsPath(printerId)}/${backupId}/restore`, jsonBody("POST", { path })));

// What Restore would change, without changing anything: { backupId, takenAt, files: { putBack, overSsh, same, readOnly },
// settings: [{ namespace, keys }], leftAlone } (leftAlone: config files on the printer that aren't in the backup; never
// deleted)
export const getConfigBackupRestorePreview = async (printerId, backupId) => {
  const r = await request(`${backupsPath(printerId)}/${backupId}/restore-preview`);
  return { backupId: r.backup_id, takenAt: r.taken_at, ...normalizeRestorePlan(r) };
};

// Restore: the whole backup back on the printer (config files and Moonraker settings that differ; a backup of how
// things are is taken first): { message, restored, settingsWritten, failed: [{ path, error }], ...the list }
export const restoreConfigBackup = async (printerId, backupId) =>
  normalizeBackupAction(await post(`${backupsPath(printerId)}/${backupId}/restore-all`));

export const deleteConfigBackup = async (printerId, backupId) => normalizeBackupList(await del(`${backupsPath(printerId)}/${backupId}`));

// Choose where new backups go; resolves to { path, isDefault, defaultPath, status } ("backup" in the Farmhand folder
// unless one is chosen). null goes back to the default; a folder that can't be used is refused with the reason.
export const setConfigBackupLocation = async (path) =>
  normalizeFolderLocation(await request("/printers/config-backups/location", jsonBody("PUT", { path })));

// How many days between automatic backups, for every Klipper printer (0 = never)
export const setConfigBackupSchedule = (everyDays) => request("/printers/config-backups/schedule", jsonBody("PUT", { every_days: everyDays }));

// ---- SSH to a printer's Pi: for Moonraker's database file in each backup, and writing mainsail.cfg where it really is ----
// Farmhand's own public key, the line to add to each printer's ~/.ssh/authorized_keys
export const getSshKey = async () => (await request("/printers/config-backups/ssh-key")).public_key;

// { ok, user, host, error, kind: no_key | unreachable | no_ssh | failed | null, testedAt }
export const testSsh = async (printerId) => {
  const { tested_at: testedAt, ...rest } = await post(`/printers/${printerId}/ssh/test`);
  return { ...rest, testedAt: testedAt ?? null };
};

// Moonraker's database back as it was in a backup (sent over SSH; Moonraker restores it and restarts itself):
// { message, ...the list }
export const restoreConfigBackupDatabase = async (printerId, backupId) =>
  normalizeBackupAction(await post(`/printers/${printerId}/config-backups/${backupId}/restore-database`));
