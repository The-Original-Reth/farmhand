// A printer's 1500-hour service and its maintenance list.
import { del, jsonBody, notesBody, request } from "./client.js";
import { normalizeTotals } from "./printerStatus.js";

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
