// The save location: one place on the NAS for everything (Settings > Storage).
import { nasSlowNow, shareNotKnown, SLOW } from "../nasSlow.js";
import { HttpError } from "../core.js";

export function saveLocationRoutes(ctx) {
  const { capability, farm, FARM_COST_DEFAULT, on } = ctx;

  // The save location: one place on the NAS for everything, as the server sets it up (connecting to the share, and
  // using or making STL, 3MF, Projects, farm-cost, farmhand-configs and backup inside it). A password of "wrong" is refused, to
  // try the error.
  // the share the save location is on: the one whose server and share the address starts with
  const saveLocationShare = () => {
    const at = String(farm.saveLocation || "").replace(/^(smb|cifs):\/\//i, "//").toLowerCase();
    return (farm.shares || []).find((s) => at.startsWith(`//${s.server}/${s.share}`.toLowerCase())) || null;
  };
  const saveLocationOut = () => ({
    address: farm.saveLocation || null,
    share: saveLocationShare(),
    capability,
    folders: {
      stl: farm.storage.stl, threemf: farm.storage.threemf, project: farm.storage.project,
      farm_cost: farm.farmCostFolder || FARM_COST_DEFAULT, config: farm.settingsFolder || null, backups: farm.backupsFolder || "/data/nas/farm-nas/backup",
    },
    slow: null, // (the real API's "The NAS is slow to answer…" when it gave up waiting on the NAS: the mock never does)
  });
  on("GET", "/settings/storage/save-location", () => {
    if (!nasSlowNow()) return saveLocationOut();
    const out = saveLocationOut(); // what the API knows without the NAS: the share's connection and the default folders aren't
    return { ...out, share: shareNotKnown(out.share), folders: { ...out.folders, farm_cost: farm.farmCostFolder || null, backups: farm.backupsFolder || null }, slow: SLOW };
  });
  on("PUT", "/settings/storage/save-location", (_, body) => {
    const address = String(body.address || "").trim();
    const m = address.replace(/\\/g, "/").replace(/^(smb|cifs):\/\//i, "//").match(/^\/\/([^/]+)\/(.+?)\/*$/);
    if (!m) throw new HttpError(422, "Type the NAS address as //server/share (a folder inside it can follow: //server/share/Farmhand).");
    if (body.password === "wrong") {
      throw new HttpError(422, `The NAS turned the connection down (mount error 1). Check that the username (${body.username || "guest"}) and password are right and that user may use this share.`);
    }
    const base = `/data/nas/${m[2].split("/")[0].toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}${m[2].includes("/") ? "/" + m[2].split("/").slice(1).join("/") : ""}`;
    farm.storage.stl = `${base}/STL`;
    farm.storage.threemf = `${base}/3MF`;
    farm.storage.project = `${base}/Projects`;
    farm.farmCostFolder = `${base}/farm-cost`;
    farm.settingsFolder = `${base}/farmhand-configs`;
    farm.backupsFolder = `${base}/backup`;
    farm.saveLocation = address;
    let share = saveLocationShare();
    if (!share) {
      // a new place: its share is added, connected (as the server does)
      const shareName = m[2].split("/")[0];
      share = {
        id: Math.max(0, ...(farm.shares || []).map((s) => s.id)) + 1, name: shareName, protocol: "smb", server: m[1], share: m[2],
        username: body.username || null, domain: null, version: null, has_password: !!body.password, address: `smb://${m[1]}/${m[2]}`,
        mount_point: `/data/nas/${shareName.toLowerCase()}`, mounted: true, error: null, error_kind: null, files_here: 0,
      };
      farm.shares = [...(farm.shares || []), share];
    }
    if ("domain" in body) share.domain = body.domain || null;
    if ("version" in body) share.version = body.version || null;
    if (body.username !== undefined) share.username = body.username || null;
    return { ...saveLocationOut(), config_choice: null };
  });
  return { saveLocationShare, saveLocationOut };
}
