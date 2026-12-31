// Exactly what each printer call sends: the method, the address and the body.
import { afterEach, beforeEach, expect, test } from "vitest";
import * as api from "../src/api.js";
import { API } from "./setup.js";

let sent;
const realFetch = globalThis.fetch;
beforeEach(() => {
  sent = [];
  globalThis.fetch = async (url, { method = "GET", body } = {}) => {
    const what = body instanceof FormData ? [...body.keys()] : body && JSON.parse(body);
    sent.push([method, url.replace(API, "").replace(/tz=[^&]+/, "tz=here"), ...(body ? [what] : [])]);
    return new Response("{}", { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const notes = { printerId: 1, notes: "Oiled", baseRevision: 3 };
const entry = { name: "Belts", note: "Tighten", reminder: { type: "printtime", every: 500 } };
const CALLS = {
  getPrinters: [], getDiscoverRange: [], discoverPrinters: ["10.0.6.0/24"],
  createPrinter: [{ name: "New", wiredIp: "10.0.6.9", moonrakerUrl: "http://10.0.6.9:7125", cameraAddress: "rtsp://10.0.6.9/live" }],
  updatePrinter: [1, { name: "New name", kind: "", decommissioned: 1, moonrakerUrl: "", cameraAddress: "", cameraNetwork: "", statusFrom: "" }],
  deletePrinter: [1], previewPrinterProfile: [6, 1], makePrinterProfile: [6, 1],
  addSubPrinter: [1, "0.6"], copySubPrinter: [1, 2, "0.6 copy"], renameSubPrinter: [1, 2, "0.8"],
  setDefaultSubPrinter: [1, 2], deleteSubPrinter: [1, 2], getSubPrinterParts: [1, 2], getSubPrinterSettingsCopy: [1, 2],
  saveSubPrinterParts: [1, 2, [{ id: 4, part: "Hotend", inName: true }, { part: "Nozzle", make: "E3D", installedOn: "2026-08-14" }], true],
  getPrusaLinkStatus: [5], getStatusReporters: [], getPrusaLinkPassword: [5], sendPrint: [5, new File(["G1"], "a.gcode")],
  getMoonrakerStatus: [1], syncPrinterHistory: [1], getPrintStats: [1], getWebcams: [1], getPrintProgress: [1], getEnergy: [1],
  getPrintJobs: [1, { limit: 10, offset: 20, status: "completed", q: " frog " }],
  serviceDone: [1, { note: "Greased" }], setServiceEnabled: [1, false], saveServiceNotes: [notes], savePrinterNotes: [notes],
  getMaintenance: [1], addMaintenance: [1, entry], updateMaintenance: [1, "a/b", entry], performMaintenance: [1, "a/b", { note: "Done" }],
  deleteMaintenance: [1, "a/b"],
  getConfigBackups: [1], takeConfigBackup: [1], getConfigBackup: [1, 7], getConfigBackupFile: [1, 7, "config/a b.cfg"],
  getConfigBackupDiff: [1, 7, "config/a b.cfg"], restoreConfigBackupFile: [1, 7, "config/a b.cfg"],
  getConfigBackupRestorePreview: [1, 7], restoreConfigBackup: [1, 7], deleteConfigBackup: [1, 7],
  setConfigBackupLocation: ["/backups"], setConfigBackupSchedule: [7], getSshKey: [], testSsh: [1], restoreConfigBackupDatabase: [1, 7],
};
test.each(Object.entries(CALLS))("%s", async (name, args) => {
  await api[name](...args).catch(() => {}); // (the empty answer doesn't suit them all: only what's sent matters here)
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchSnapshot();
});

test("a backup's download addresses", () => {
  expect(api.configBackupZipUrl(1, 7)).toBe(`${API}/printers/1/config-backups/7/download`);
  expect(api.configBackupFileUrl(1, 7, "config/a b.cfg")).toBe(`${API}/printers/1/config-backups/7/file/download?path=config%2Fa%20b.cfg`);
});
