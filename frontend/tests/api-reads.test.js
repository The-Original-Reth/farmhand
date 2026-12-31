// What the page's API client makes of the server's answers: the shape of each, on the sample farm. The pages use these
// names, so a change here is one to make on purpose (npm test -- -u writes the new shapes).
import { beforeAll, expect, test } from "vitest";
import * as api from "../src/api.js";

// A value's shape: its keys and kinds, a list as the shapes its items have. Not the values: many move with the clock.
const shape = (v) => {
  if (v === null || v === undefined) return "none";
  if (Array.isArray(v)) return [...new Set(v.map((x) => JSON.stringify(shape(x))))].sort().map((x) => JSON.parse(x));
  if (typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  return typeof v;
};

const [KLIPPER, PRUSA] = [1, 5];
const READS = {
  fetchAll: [], getAccess: [], getFarmCost: [], getStats: [], getStorageSettings: [], getSaveLocation: [], getShares: [],
  getConfig: [], getPlugins: [], getStreamControl: [], getStreamPlugins: [], getStatusReporters: [], getDiscoverRange: [],
  getReport: [{ start: "2026-10-01", end: "2026-10-31" }],
  getMoonrakerStatus: [KLIPPER], getPrintStats: [KLIPPER], getWebcams: [KLIPPER], getPrintProgress: [KLIPPER],
  getEnergy: [KLIPPER], getPrintJobs: [KLIPPER], getMaintenance: [KLIPPER], getConfigBackups: [KLIPPER],
  getPrusaLinkStatus: [PRUSA],
};
beforeAll(() => api.switchBuiltinPlugin("stream-control", true)); // off until it's wanted

test.each(Object.entries(READS))("%s", async (name, args) => {
  expect(shape(await api[name](...args))).toMatchSnapshot();
});

test("one config backup: its files, a file, what changed and what putting it back would do", async () => {
  const { backups } = await api.getConfigBackups(KLIPPER);
  const id = backups[0].id;
  const backup = await api.getConfigBackup(KLIPPER, id);
  const path = backup.files[0].path;
  expect(shape({
    backup,
    file: await api.getConfigBackupFile(KLIPPER, id, path),
    diff: await api.getConfigBackupDiff(KLIPPER, id, path),
    preview: await api.getConfigBackupRestorePreview(KLIPPER, id),
  })).toMatchSnapshot();
});

test("a refusal comes with the server's own words", async () => {
  await expect(api.getMoonrakerStatus(999)).rejects.toMatchObject({ message: "Printer not found", status: 404 });
});
