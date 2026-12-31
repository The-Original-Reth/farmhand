// A Klipper printer's config backups: taking, looking into and restoring them, and the SSH login some of it needs.
import { API_BASE, del, jsonBody, normalizeFolderLocation, post, request } from "./client.js";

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
