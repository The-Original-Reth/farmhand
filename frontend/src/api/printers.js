// Printers: adding and editing them, their printer profiles and parts, and their notes. What they're doing is in
// printerStatus.js, their service and maintenance in printerMaintenance.js, their config backups in printerBackups.js.
import { del, jsonBody, notesBody, post, request } from "./client.js";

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

// ---- notes about a printer (the same rules as a model's: a save names the revision it started from) ----
export const savePrinterNotes = ({ printerId, notes, baseRevision }) =>
  request(`/printers/${printerId}/notes`, notesBody(notes, baseRevision));
