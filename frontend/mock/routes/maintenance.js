// A printer's 1500-hour service (kept in Farmhand) and its maintenance (kept on the printer, Mainsail's way).
import { HttpError, nowUnix } from "../core.js";
import { DAY, HOUR } from "../data.js";

export function maintenanceRoutes(ctx) {
  const { fail404, farm, on, printer, printerOut, reach, requireConfirm, saveNotes, totalsFor } = ctx;

  // The 1500-hour service, kept in Farmhand
  const servicedPrinter = (id) => {
    const p = printer(id);
    if (p.serviceHoursSince == null) throw new HttpError(422, "The service count starts once the printer has been synced at least once");
    return p;
  };
  on("POST", "/printers/:id/service/done", ({ id }, body) => {
    const p = servicedPrinter(id);
    p.serviceHistory = [...(p.serviceHistory || []), { hoursAgoDays: 0, doneAt: nowUnix(), printtime: totalsFor(p).total_print_time, hours: Math.round(p.serviceHoursSince * 10) / 10, note: (body.note || "").trim() || null }];
    p.serviceHoursSince = 0;
    return printerOut(p);
  });
  on("PATCH", "/printers/:id/service", ({ id }, body) => {
    const p = servicedPrinter(id);
    p.serviceEnabled = !!body.enabled;
    return printerOut(p);
  });
  on("PUT", "/printers/:id/service/notes", ({ id }, body) => {
    const p = printer(id);
    saveNotes(p, body, { text: "serviceNotes", rev: "serviceNotesRevision", at: "serviceNotesUpdatedAt" });
    return printerOut(p);
  });

  // Maintenance kept on the printer, Mainsail's way: due once any enabled threshold is reached
  const maintenanceList = (p) => {
    reach(p);
    const totals = totalsFor(p);
    const hours = (sec) => (typeof sec === "number" ? Math.round((sec / HOUR) * 10) / 10 : null); // the print hours then
    const now = nowUnix();
    const entries = Object.entries(farm.maintenance[p.id] || {}).map(([key, e]) => {
      const r = e.reminder || { type: null };
      let state = e.end_time != null ? "done" : r.type == null ? "no_reminder" : "ok";
      const checks = [];
      if (state === "ok") {
        if (r.filament?.bool) { const used = (totals.total_filament_used - e.start_filament) / 1000; checks.push({ kind: "filament", used, limit: r.filament.value, unit: "m", due: used >= r.filament.value }); }
        if (r.printtime?.bool) { const used = (totals.total_print_time - e.start_printtime) / HOUR; checks.push({ kind: "printtime", used, limit: r.printtime.value, unit: "h", due: used >= r.printtime.value }); }
        if (r.date?.bool) { const used = (now - e.start_time) / DAY; checks.push({ kind: "date", used, limit: r.date.value, unit: "days", due: used >= r.date.value }); }
        if (checks.some((c) => c.due)) state = "due";
      }
      return { id: key, name: e.name, note: e.note || "", perform_note: e.perform_note, start_time: e.start_time, end_time: e.end_time,
        start_printtime_hours: hours(e.start_printtime), end_printtime_hours: hours(e.end_printtime), last_entry: e.last_entry, reminder: r, state, checks };
    });
    entries.sort((a, b) => (a.end_time != null) - (b.end_time != null) || (b.end_time || b.start_time) - (a.end_time || a.start_time));
    return { entries, totals };
  };
  const cleanReminder = (r) => {
    const out = { type: r?.type ?? null };
    for (const part of ["filament", "printtime", "date"]) {
      const enabled = !!r?.[part]?.bool;
      const value = Number(r?.[part]?.value);
      if (enabled && !(value > 0)) throw new HttpError(422, `The ${part === "printtime" ? "print time" : part === "date" ? "days" : part} reminder must be more than 0`);
      out[part] = { bool: enabled, value: enabled ? value : null };
    }
    if (out.type && !["filament", "printtime", "date"].some((k) => out[k].bool)) throw new HttpError(422, "Pick at least one of filament, print time or days for the reminder");
    return out;
  };
  const freshEntry = (p, name, note, reminder, lastEntry = null) => {
    const t = totalsFor(p);
    return { name, note, perform_note: null, start_time: nowUnix(), end_time: null, start_filament: t.total_filament_used, end_filament: null, start_printtime: t.total_print_time, end_printtime: null, last_entry: lastEntry, reminder };
  };
  const noFilament = (p, r) => {
    if (p.prusalink && !p.statusFrom && r.filament.bool) throw new HttpError(422, "This printer doesn't report how much filament it uses: pick print time or days for the reminder");
    return r;
  };
  const reachablePrinter = (id) => {
    const p = printer(id);
    reach(p);
    return p;
  };
  const entryFor = (p, key) => farm.maintenance[p.id]?.[key] || fail404("That maintenance entry isn't on the printer any more. It may have been deleted in Mainsail.");
  on("GET", "/printers/:id/maintenance", ({ id }) => maintenanceList(printer(id)));
  on("POST", "/printers/:id/maintenance", ({ id }, body) => {
    const p = reachablePrinter(id);
    if (!body.name?.trim()) throw new HttpError(422, "Give the maintenance a name");
    const key = crypto.randomUUID();
    (farm.maintenance[p.id] ??= {})[key] = freshEntry(p, body.name.trim(), (body.note || "").trim(), noFilament(p, cleanReminder(body.reminder)));
    return [201, { id: key, ...maintenanceList(p) }];
  });
  on("PUT", "/printers/:id/maintenance/:key", ({ id, key }, body) => {
    const p = reachablePrinter(id);
    const e = entryFor(p, key);
    if (body.name != null) e.name = body.name.trim();
    if (body.note != null) e.note = body.note.trim();
    if (body.reminder) e.reminder = noFilament(p, cleanReminder(body.reminder));
    return maintenanceList(p);
  });
  on("POST", "/printers/:id/maintenance/:key/done", ({ id, key }, body) => {
    const p = reachablePrinter(id);
    const e = entryFor(p, key);
    if (e.end_time != null) throw new HttpError(422, "That maintenance has already been marked done");
    const t = totalsFor(p);
    Object.assign(e, { end_time: nowUnix(), end_filament: t.total_filament_used, end_printtime: t.total_print_time, perform_note: (body.note || "").trim() || null });
    let nextId = null;
    if (e.reminder?.type === "repeat") {
      nextId = crypto.randomUUID();
      farm.maintenance[p.id][nextId] = freshEntry(p, e.name, e.note, { ...e.reminder }, key);
    }
    return { next_id: nextId, ...maintenanceList(p) };
  });
  on("DELETE", "/printers/:id/maintenance/:key", ({ id, key }, _b, q) => {
    requireConfirm(q, "Deleting is permanent (in Mainsail too) — pass confirm=true to proceed");
    const p = printer(id);
    reach(p);
    entryFor(p, key);
    delete farm.maintenance[p.id][key];
    return maintenanceList(p);
  });
  return { servicedPrinter, maintenanceList, cleanReminder, freshEntry, noFilament, reachablePrinter, entryFor };
}
