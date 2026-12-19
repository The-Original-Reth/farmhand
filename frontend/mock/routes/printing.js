// A printer's Moonraker or PrusaLink: connection, syncing, how far the print running now is, print totals and
// PrusaLink's live status and sending a print. Its cameras are cameras.js, print costs and the Farm cost page
// costs.js, the save location saveLocation.js, the 1500-hour service and maintenance maintenance.js.
import { HttpError, NO_MOONRAKER, nowUnix } from "../core.js";
import { HOUR, iso } from "../data.js";

export function printingRoutes(ctx) {
  const { farm, liveJob, mainsailUrl, moonrakerUrl, on, printer, prusalinkUrl, reachMoonraker, runningJob, synced, syncedTotals, totalsFor, webUiOf } = ctx;

  // ------------------------------------------------------------------ Moonraker: connection, history, energy, maintenance
  const reach = (p) => {
    if (p.prusalink) return; // its maintenance is kept in Farmhand: always there
    reachMoonraker(p);
  };
  const syncState = (p) => ({ last_sync_at: synced(p).last_sync_at ?? null, last_sync_error: synced(p).last_sync_error ?? null, totals: syncedTotals(p) });
  on("GET", "/printers/:id/moonraker", ({ id }) => {
    const p = printer(id);
    const out = { moonraker_url: moonrakerUrl(p), mainsail_url: mainsailUrl(p), web_ui: webUiOf(p), has_api_key: !!p.apiKey, reachable: false, klippy_state: null, moonraker_version: null, error: null, error_kind: null, print: null, ...syncState(p) };
    if (!p.moonraker) return { ...out, error: NO_MOONRAKER, error_kind: "no_address" };
    if (!p.moonraker.reachable) return { ...out, error: p.moonraker.error, error_kind: p.moonraker.error_kind };
    // A job still in progress is the print running now; it carries on from where the sample data left it
    const job = runningJob(p);
    const printed = job && Math.min(job.estimated - 60, job.printS + (nowUnix() - (job.seenFrom ??= nowUnix())));
    const print = job && {
      state: "printing", file: job.filename, progress: Math.round((printed / job.estimated) * 1000) / 10, print_duration: printed,
      time_remaining: job.estimated - printed, extruder: { temperature: 239.8, target: 240 }, heater_bed: { temperature: 100.2, target: 100 },
    };
    return { ...out, reachable: true, klippy_state: p.moonraker.klippy_state, moonraker_version: p.moonraker.version, print: print || null };
  });
  // How far along the print running now is, for Monitor's cameras
  const progressOf = (p) => {
    const nothing = { state: null, progress: null, file: null, error: null };
    if (p.prusalink) {
      const job = p.prusalink.reachable && p.prusalink.hasPassword ? liveJob(p) : null;
      return job ? { ...nothing, state: "printing", progress: Math.round((job.printS / job.estimated) * 1000) / 10, file: job.filename } : nothing;
    }
    if (!p.moonraker?.reachable) return { ...nothing, error: p.moonraker?.error || NO_MOONRAKER };
    const job = runningJob(p);
    if (!job) return nothing;
    const printed = Math.min(job.estimated - 60, job.printS + (nowUnix() - (job.seenFrom ??= nowUnix())));
    return { ...nothing, state: "printing", progress: Math.round((printed / job.estimated) * 1000) / 10, file: job.filename };
  };
  on("GET", "/printers/:id/progress", ({ id }) => progressOf(printer(id)));
  on("POST", "/printers/:id/moonraker/sync", ({ id }) => {
    const p = printer(id);
    try {
      reach(p);
    } catch (e) {
      farm.connections[p.id] = { ...synced(p), last_sync_error: e.message };
      throw e;
    }
    farm.connections[p.id] = { last_sync_at: iso(nowUnix()), last_sync_error: null };
    return { added: 0, updated: 0, ...syncState(p) };
  });
  on("GET", "/printers/:id/print-stats", ({ id }) => {
    const p = printer(id);
    const t = totalsFor(p);
    const by = {};
    (farm.jobs[p.id] || []).forEach((j) => (by[j.status] = (by[j.status] || 0) + 1));
    return { ...syncState(p), archive: { jobs: t.total_jobs, by_status: by, print_time: t.total_print_time, filament_used: t.total_filament_used } };
  });

  // ------------------------------------------------------------------ PrusaLink: live status and sending a print
  const prusaPrinter = (id) => {
    const p = printer(id);
    if (!p.prusalink) throw new HttpError(409, "This printer isn't set up for PrusaLink");
    return p;
  };
  on("GET", "/printers/:id/prusalink/password", ({ id }) => {
    const p = prusaPrinter(id);
    return { password: p.prusalink.password || (p.prusalink.hasPassword ? "sample-password" : null) };
  });
  on("GET", "/printers/:id/prusalink", ({ id }) => {
    const p = prusaPrinter(id);
    const out = {
      prusalink_url: prusalinkUrl(p), has_password: !!p.prusalink.hasPassword, reachable: false, error: null, error_kind: null,
      // a plugin reporting its status in place of its PrusaLink (the pretend Prusa Connect plugin reports it as PrusaLink would)
      status_from: p.statusFrom
        ? { id: p.statusFrom, name: (farm.plugins || []).find((x) => x.id === p.statusFrom)?.name || p.statusFrom, link: "http://192.168.10.93:8080/printers/0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" }
        : null,
      state: null, printer_type: null, firmware: null, temps: null, job: null, extras: null, ...syncState(p),
    };
    if (!p.statusFrom && !prusalinkUrl(p)) return { ...out, error: "This printer has no IP address or PrusaLink address set.", error_kind: "no_address" };
    if (p.statusFrom && !(farm.plugins || []).some((x) => x.id === p.statusFrom && x.enabled)) {
      return { ...out, error: `The "${p.statusFrom}" plugin hasn't said how ${p.name} is for a while. Is the plugin running? (Its status comes from that plugin; the Plugins page says how it is.)`, error_kind: "unreachable" };
    }
    if (!p.statusFrom && !p.prusalink.hasPassword) return { ...out, error: "PrusaLink refused the login. Check the username (usually maker) and the password shown on the printer under Settings > Network > PrusaLink.", error_kind: "unauthorized" };
    if (!p.prusalink.reachable) return { ...out, error: `PrusaLink at ${prusalinkUrl(p)} didn't answer in time. Is the printer on?`, error_kind: "unreachable" };
    const job = liveJob(p);
    farm.connections[p.id] = { last_sync_at: iso(nowUnix()), last_sync_error: null };
    const done = !job && p.prusalink.finished;
    return {
      ...out, ...syncState(p), reachable: true, printer_type: "COREONE", firmware: p.prusalink.firmware,
      state: job ? "PRINTING" : done ? "FINISHED" : "IDLE",
      // beyond PrusaLink, from the pretend Prusa Connect: material, nozzle, chamber, fans, speed and flow
      extras: p.statusFrom
        ? { material: "PETG", nozzle_diameter: 0.4, nozzle_hardened: false, nozzle_high_flow: false, temp_chamber: job ? 38.5 : 29.4,
          target_chamber: 0, print_fan_rpm: job ? 5200 : 0, heatbreak_fan_rpm: 8003, speed: 100, flow: 100, odometer_e: 238900, dialog: null }
        : null,
      temps: job ? { temp_nozzle: 239.6, target_nozzle: 240, temp_bed: 85.2, target_bed: 85 } : { temp_nozzle: 27.4, target_nozzle: 0, temp_bed: 26.1, target_bed: 0 },
      job: job
        ? { id: 41, state: "PRINTING", file: job.filename, progress: Math.round((job.printS / job.estimated) * 1000) / 10, time_printing: job.printS, time_remaining: job.estimated - job.printS }
        : done ? { id: 41, state: "FINISHED", file: done.filename, progress: 100, time_printing: done.printS, time_remaining: 0 } : null,
    };
  });
  on("POST", "/printers/:id/prusalink/print", ({ id }, body) => {
    const p = prusaPrinter(id);
    const name = body.files?.[0] || "";
    if (!/\.(bgcode|gcode)$/i.test(name)) throw new HttpError(422, "The printer can only print a sliced .bgcode or .gcode file. Slice the 3MF first.");
    if (liveJob(p)) throw new HttpError(409, "The printer isn't ready for a new print (it says PRINTING).");
    if (p.statusFrom) { // connected through a plugin: handed to it, as the real API does, when it may start prints
      const plugin = (farm.plugins || []).find((x) => x.id === p.statusFrom);
      if (!plugin?.enabled || !plugin.permissions.includes("printers:print")) {
        throw new HttpError(502, `The ${plugin?.name || p.statusFrom} plugin can't start prints on ${p.name}: it needs a version that does, added with the "start the prints you send" permission (Plugins page).`);
      }
    }
    p.prusalink.finished = null;
    (farm.jobs[p.id] ??= []).push({
      job_id: `${42 + farm.jobs[p.id].length}@mock`, filename: name, status: "in_progress", start: nowUnix(), printS: 0, totalS: 0,
      filamentMm: 0, kwh: null, avgW: null, maxW: null, estimated: 2.5 * HOUR,
    });
    return { sent: `usb/${name}` };
  });
  return { reach, syncState, progressOf, prusaPrinter };
}
