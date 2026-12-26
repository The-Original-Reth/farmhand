// Plugins: the Plugins page's side (/plugins: a look at the plugin at an address, adding it, switching it off, a new
// token, removing it), a plugin's page passed on (the browser's /plugins/<id>/..., pluginPageRequest), and the plugin
// API v1 a plugin's container reads Farmhand through (/plugin-api/v1/, token- and permission-checked), in the real
// API's shapes (backend/app/routers/plugins.py, plugin_api.py; docs/plugins.md). Tokens are kept in memory by their
// value here; the real backend keeps only their hash.
//
// Pretend plugins are "on the network": Hello at http://192.168.10.215:8080 (added already, with a tiny page listing
// the printers) and Shelf clock at http://192.168.10.216:8080 (there to be added). Nothing else answers.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { paletteFor } from "../../src/appearance.js";
import { HttpError, NO_MOONRAKER, notInMockup } from "../core.js";
import { iso } from "../data.js";

const API_VERSION = "1";
const BOOT = randomBytes(6).toString("hex"); // this start of the mock, as each Farmhand start has its own (events' ids start over)
const BUILT_IN = "stream-control"; // Stream control, built into Farmhand: no added plugin may take its id
const PERMISSIONS = {
  "printers:read": "see your printers: their names, how Farmhand reaches them and their addresses (never passwords or API keys)",
  "cameras:read": "see your printers' cameras and the addresses to stream them from",
  "prints:read": "see what each printer is printing and how far along it is, and hear when a print starts, pauses or ends",
  "farm:read": "see Farmhand's colours and the farm's time zone",
  "maintenance:read": "see your printers' 1500-hour service and maintenance reminders, and whether they're due",
  "printers:report": "report what your Prusa printers are doing (their state, temperatures and prints), in place of Farmhand asking their PrusaLink, for the printers you connect through it",
  "printers:print": "start the prints you send from Farmhand to the Prusa printers you connect through it (it is handed each G-code to send on)",
  "library:read": "open the models, 3MFs and project files you send it from Farmhand (only those you send it)",
  "library:write": "save the 3MFs it slices into Farmhand, next to the files they were sliced from: as a new 3MF or its next version, in Models or in the project the files came from, and a new project for a 3MF sliced from several models",
  "prints:send": "send the G-code it makes to one of your printers and start printing it (never while the printer is busy)",
  "stream:migrate": "take, once, a copy of the Stream page set-up this Farmhand saved before Stream became a plugin: its settings and saved layouts, the stream key and the YouTube sign-in (Farmhand keeps its copy)",
  "stream:read": "see the stream designed in Stream control (its layout, words, pictures and music) to send it to its site",
  "stream:backup": "keep a copy of its own settings with Farmhand's (in the settings folder), the stream key and the sign-in included, so they can be given back to it if it's set up again",
};
const describe = (perms) => perms.filter((p) => p in PERMISSIONS).map((p) => ({ permission: p, means: PERMISSIONS[p] }));
const MJPEG = ["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "5",
  "-rw_timeout", "10000000", "-use_wallclock_as_timestamps", "1", "-f", "mpjpeg"];
const RTSP = ["-rtsp_transport", "tcp", "-timeout", "10000000"];
const NO_TOKEN = "This needs the plugin's token, sent as \"Authorization: Bearer <token>\" (the FARMHAND_TOKEN it was given).";
const BAD_TOKEN = "That plugin token isn't valid: it was replaced by a new one, the plugin was removed or turned off, or it was never made here. The operator can give the plugin a new token on Farmhand's Plugins page.";

const SEND_KINDS = ["stl", "obj", "3mf"]; // what "Send to <plugin>" offers to send

// The manifest, checked as services/plugins/manifest.py does (the same messages)
function checkManifest(m) {
  const bad = (msg) => { throw new HttpError(422, msg); };
  if (!m || typeof m !== "object" || Array.isArray(m)) bad("The plugin's manifest (farmhand-plugin.json) isn't a JSON object.");
  if (typeof m.id !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(m.id)) bad(`The plugin's id must be 1 to 40 lower-case letters, digits and dashes (not starting or ending with a dash), like "stream". This one is ${JSON.stringify(m.id)}.`);
  const text = (obj, key, longest, label = key, required = false) => {
    const v = obj[key];
    if (v == null && !required) return null;
    if (typeof v !== "string" || !v.trim() || v.length > longest) bad(`The plugin's ${label} must be text of 1 to ${longest} characters.`);
    return v.trim();
  };
  const path = (v, label) => {
    if (v == null) return null;
    if (typeof v !== "string" || !v.startsWith("/") || v.length > 200) bad(`The plugin's ${label} must be a path on the plugin starting with "/", like "/health".`);
    return v;
  };
  const name = text(m, "name", 80, "name", true);
  if (typeof m.version !== "string" || !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/.test(m.version)) bad(`The plugin's version must be like "1.0.0". This one is ${JSON.stringify(m.version)}.`);
  if (m.farmhand_api !== API_VERSION) bad(`This plugin was written for Farmhand's plugin API version ${JSON.stringify(m.farmhand_api)}, and this Farmhand speaks version "${API_VERSION}". Look for a version of the plugin made for it.`);
  if (!Number.isInteger(m.port) || m.port < 1 || m.port > 65535) bad(`The plugin's port must be a whole number from 1 to 65535. This one is ${JSON.stringify(m.port)}.`);
  const perms = m.permissions ?? [];
  if (!Array.isArray(perms) || !perms.every((p) => typeof p === "string")) bad("The plugin's permissions must be a list, like [\"printers:read\"].");
  const unknown = perms.filter((p) => !(p in PERMISSIONS));
  if (unknown.length) bad(`The plugin asks for ${unknown.map((p) => `'${p}'`).join(", ")}, which this Farmhand doesn't know. It knows ${Object.keys(PERMISSIONS).join(", ")}.`);
  let page = null;
  if (m.page != null) {
    if (typeof m.page !== "object" || Array.isArray(m.page)) bad("The plugin's page must be an object, like {\"menu\": \"Stream\", \"path\": \"/\"}.");
    page = { menu: text(m.page, "menu", 40, "page menu", true), icon: text(m.page, "icon", 40, "page icon"), path: path(m.page.path ?? "/", "page path") };
  }
  let sendFiles = null;
  if (m.send_files != null) {
    const sf = m.send_files;
    if (typeof sf !== "object" || Array.isArray(sf)) bad("The plugin's send_files must be an object, like {\"label\": \"Slicer\", \"path\": \"/open\"}.");
    if (m.page == null) bad("A plugin that files can be sent to (send_files) needs a page: that's where they open.");
    if (!perms.includes("library:read")) bad("A plugin that files can be sent to (send_files) must ask for library:read, to open them.");
    const kinds = sf.kinds ?? SEND_KINDS;
    if (!Array.isArray(kinds) || !kinds.length || kinds.some((k) => !SEND_KINDS.includes(k))) bad(`The plugin's send_files kinds must be a list of ${SEND_KINDS.join(", ")}.`);
    sendFiles = { label: text(sf, "label", 40, "send_files label", true), path: path(sf.path ?? "/", "send_files path"), kinds: [...new Set(kinds)] };
  }
  return {
    id: m.id, name, version: m.version, farmhand_api: m.farmhand_api, port: m.port,
    author: text(m, "author", 120), homepage: text(m, "homepage", 300), permissions: [...new Set(perms)],
    page, settings_page: path(m.settings_page, "settings_page"), health: path(m.health, "health"), send_files: sendFiles,
    stream_control: m.stream_control == null ? null : { path: path(m.stream_control.path, "stream_control path"), site: text(m.stream_control, "site", 40, "stream_control site") },
    print: printOf(m.print, perms, bad, path), backup: backupOf(m.backup, perms, bad, path),
  };
}

// A plugin printers are connected through, which starts the prints sent them (manifest.py _print)
function printOf(raw, perms, bad, path) {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) bad("The plugin's print must be an object, like {\"path\": \"/farmhand/print\"}.");
  const p = path(raw.path, "print path");
  if (p == null) bad("The plugin's print needs a path, like \"/farmhand/print\".");
  if (!perms.includes("printers:print")) bad("The plugin's print needs the printers:print permission in its manifest's permissions.");
  return { path: p };
}

// A plugin keeping a copy of its settings with Farmhand's (manifest.py _backup)
function backupOf(raw, perms, bad, path) {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) bad("The plugin's backup must be an object, like {\"restore\": \"/api/farmhand-backup/restore\"}.");
  const p = path(raw.restore, "backup restore");
  if (p == null) bad("The plugin's backup needs a restore path, like \"/api/farmhand-backup/restore\".");
  if (!perms.includes("stream:backup")) bad("The plugin's backup needs the stream:backup permission in its manifest's permissions.");
  return { restore: p };
}

// The pretend plugins on the farm's network, by address: what GET <address>/manifest answers
const ON_THE_NETWORK = {
  "http://192.168.10.215:8080": {
    id: "hello", name: "Hello", version: "1.0.0", farmhand_api: "1", port: 8080, author: "Farmhand mockup", // plugins/hello's manifest
    page: { menu: "Hello", icon: "dashboard", path: "/" }, permissions: ["printers:read", "prints:read", "farm:read"], health: "/health",
  },
  // Hello again, as if its container came back from DHCP with a new IP: its address can be changed to this one
  "http://192.168.10.225:8080": {
    id: "hello", name: "Hello", version: "1.0.0", farmhand_api: "1", port: 8080, author: "Farmhand mockup",
    page: { menu: "Hello", icon: "dashboard", path: "/" }, permissions: ["printers:read", "prints:read", "farm:read"], health: "/health",
  },
  "http://192.168.10.217:8080": {
    id: "stream", name: "YouTube Stream", version: "1.1.0", farmhand_api: "1", port: 8080, author: "Farmhand mockup", // the YouTube plugin's manifest
    homepage: "https://github.com/The-Original-Reth/farmhand-youtube-plugin",
    page: { menu: "YouTube", icon: "youtube", path: "/" }, permissions: ["cameras:read", "prints:read", "stream:migrate"], health: "/health",
    settings_page: "/?view=settings",
  },
  "http://192.168.10.217:8081": {
    id: "twitch", name: "Twitch Stream", version: "0.1.0", farmhand_api: "1", port: 8080, author: "Farmhand mockup", // the Twitch plugin's manifest
    homepage: "https://github.com/The-Original-Reth/farmhand-twitch-plugin",
    page: { menu: "Twitch", icon: "twitch", path: "/" }, permissions: ["cameras:read", "prints:read"], health: "/health",
    settings_page: "/?view=settings",
  },
  "http://192.168.10.93:8085": {
    id: "prusa-connect", name: "Prusa Connect", version: "1.1.0", farmhand_api: "1", port: 8085, author: "Farmhand mockup", // plugins/prusa-connect's manifest
    homepage: "https://github.com/The-Original-Reth/farmhand/tree/main/plugins/prusa-connect",
    page: { menu: "Prusa Connect", icon: "dashboard", path: "/" }, permissions: ["printers:read", "printers:report", "printers:print"],
    print: { path: "/farmhand/print" }, health: "/health",
  },
  "http://192.168.10.216:8080": {
    id: "shelf-clock", name: "Shelf clock", version: "1.2.0", farmhand_api: "1", port: 8080, author: "Farmhand mockup",
    homepage: "https://example.com/shelf-clock", page: { menu: "Shelf clock", path: "/" }, permissions: ["prints:read"], health: "/health",
  },
  "http://192.168.10.201:8960": {
    id: "web-boss", name: "Prusaslicer - Web Boss", version: "0.2.0", farmhand_api: "1", port: 8080, author: "Farmhand mockup",
    homepage: "https://github.com/The-Original-Reth/Prusaslicer-Web-Boss", page: { menu: "Slicer", icon: "slicer", path: "/farmhand/" },
    permissions: ["printers:read", "library:read", "library:write", "prints:send"], health: "/farmhand/health",
    send_files: { label: "Slicer", path: "/farmhand/open", kinds: ["stl", "obj", "3mf"] },
  },
};
const UNREACHABLE = (address) => `Farmhand couldn't reach a plugin at ${address} (nothing answered there). Is it running, and is the address right?`;
// The address as services/plugins/remote.py tidies it (the same messages)
function tidyAddress(raw) {
  const example = "like http://192.168.10.215:8080";
  if (typeof raw !== "string" || !raw.trim()) throw new HttpError(422, `Type the plugin's address, ${example}.`);
  let text = raw.trim();
  if (!text.includes("://")) text = `http://${text}`;
  let u;
  try {
    u = new URL(text);
  } catch {
    throw new HttpError(422, `"${raw.trim()}" isn't an address Farmhand can use. Type it ${example}.`);
  }
  if (!["http:", "https:"].includes(u.protocol) || !u.hostname) throw new HttpError(422, `The plugin's address must start with http:// or https:// and name a machine, ${example}.`);
  if (u.username || u.password || u.search || u.hash) throw new HttpError(422, `The plugin's address can't have a password, ? or # in it. Type it ${example}.`);
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, "")}`;
}
function fetchManifest(address) {
  const m = ON_THE_NETWORK[address];
  if (!m) throw new HttpError(422, `${UNREACHABLE(address)} (In the mockup, try http://192.168.10.216:8080.)`);
  return structuredClone(m);
}
// The script a plugin's page loads, the backend's own (served as /plugins/farmhand-plugin.js)
const SCRIPT = (() => {
  try {
    return readFileSync(new URL("../../../backend/app/services/plugins/farmhand-plugin.js", import.meta.url), "utf-8");
  } catch {
    return "window.farmhand = { inFarmhand: window.parent !== window, theme: null, onTheme() { return () => {}; } };";
  }
})();
// A pretend plugin's own page, in Farmhand's colours (farmhand-plugin.js). Hello lists the printers its own backend
// read through the plugin API (its api/printers, below); Shelf clock shows the time.
const PAGE_STYLE = `
  body { margin: 0; padding: 24px; font-family: var(--farmhand-font, system-ui, sans-serif); background: var(--farmhand-bg, #1B1D1E); color: var(--farmhand-text-primary, #F4F5F4); }
  h1 { font-size: 18px; color: var(--farmhand-heading, #fff); margin: 0 0 6px; }
  p, li { color: var(--farmhand-text-muted, #CBCED0); font-size: 14px; line-height: 1.6; }
  .box { border: 1px solid var(--farmhand-border, #3D4042); background: var(--farmhand-panel, #232527); border-radius: 4px; padding: 16px; max-width: 640px; }
  b { color: var(--farmhand-amber, #E39F3A); }`;
const HELLO_BODY = `<p>The printers it read through the plugin API:</p><ul id="printers"><li>asking…</li></ul>
<script>
  fetch("api/printers").then((r) => r.json()).then((r) => {
    document.getElementById("printers").innerHTML = r.printers.map((p) => "<li><b>" + p.name + "</b> " + p.connection_type + "</li>").join("") || "<li>none</li>";
  }).catch((e) => { document.getElementById("printers").textContent = String(e); });
</script>`;
const STREAM_BODY = `<p>The real YouTube Stream plugin sends the printers' cameras live to YouTube from a container of its own. Its page
isn't part of the mockup: run <b>farmhand-youtube-plugin</b> (its README says how) to see it.</p>`;
const TWITCH_BODY = `<p>The real Twitch Stream plugin sends the printers' cameras live to Twitch from a container of its own, beside
the YouTube one. Its page isn't part of the mockup: run <b>farmhand-twitch-plugin</b> (its README says how) to see it.</p>`;
// The YouTube (or Twitch) plugin's settings as Farmhand's Settings page shows them under its name (its settings_page): where it saves
const settingsHtml = (p) => `<!doctype html><html><head><meta charset="utf-8"><title>${p.name} settings</title>
<script src="/plugins/farmhand-plugin.js"></script><style>${PAGE_STYLE} body { padding: 0; } .box { max-width: none; }
.list { border: 1px solid var(--farmhand-border, #3D4042); border-radius: 4px; background: var(--farmhand-panel-alt, #2A2C2E); }
.row { display: flex; align-items: center; gap: 10px; padding: 6px 12px; font-size: 12px; }
.row + .row { border-top: 1px solid var(--farmhand-border, #3D4042); }
.what { width: 170px; color: var(--farmhand-text-muted, #CBCED0); } .where { flex: 1; font-family: monospace; color: var(--farmhand-heading, #fff); }
.ok { color: var(--farmhand-green, #6FBE7A); } small { color: var(--farmhand-text-faint, #A3A7AA); font-size: 12px; }</style></head><body><div class="box">
<h1>Where it saves</h1><small>The folders given to the plugin's container where it runs: change them in its docker-compose.yml there.</small>
<div class="list" style="margin-top: 12px">
<div class="row"><span class="what">Stream folder</span><span class="where">&#92;&#92;192.168.10.5&#92;farmhand&#92;${p.id === "twitch" ? "twitch" : "stream"}</span><span class="ok">ready</span></div>
<div class="row"><span class="what">${p.id === "twitch" ? "Twitch" : "YouTube"} clips</span><span class="where">&#92;&#92;192.168.10.5&#92;farmhand&#92;${p.id === "twitch" ? "Twitch" : "YouTube"} clips</span><span class="ok">ready</span></div>
</div>
<p>Clips · Length <input id="len" value="3" size="4"> seconds. (A pretend plugin's settings: change the length and the Save on its
heading row lights up.)</p></div>
<script>
  let saved = "3"; const box = document.getElementById("len");
  box.addEventListener("input", () => window.farmhand.changed(box.value !== saved));
  window.farmhand.onSave(() => { if (!/^[0-9]+$/.test(box.value)) return { ok: false, text: "Type the length in seconds." };
    saved = box.value; window.farmhand.changed(false); return { ok: true, text: "Saved." }; });
</script></body></html>`;
const CLOCK_BODY = `<p>It's <b id="clock"></b> here.</p>
<script>setInterval(() => { document.getElementById("clock").textContent = new Date().toLocaleTimeString(); }, 500);</script>`;
const pageHtml = (p) => `<!doctype html><html><head><meta charset="utf-8"><title>${p.name}</title>
<script src="/plugins/farmhand-plugin.js"></script><style>${PAGE_STYLE}</style></head><body><div class="box">
<h1>${p.name}, a pretend plugin</h1>
<p>This page comes from the plugin (in the mockup, from the mock backend), shown inside Farmhand. Its colours follow Farmhand's: change them on the Appearance page and come back.</p>
${{ hello: HELLO_BODY, stream: STREAM_BODY, twitch: TWITCH_BODY }[p.id] || CLOCK_BODY}
</div></body></html>`;
// A small page where a plugin's page would be (as services/plugins/pages.py's message_page)
const messagePage = (title, text) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${PAGE_STYLE}</style></head>
<body><div class="box"><h1>${title}</h1><p>${text}</p></div></body></html>`;

export function pluginsRoutes(ctx) {
  const { farm, on, printer, requireConfirm, mainsailUrl, moonrakerUrl, webUiOf, prusalinkUrl, progressOf, service, maintenanceList } = ctx;
  const now = () => new Date().toISOString();
  const newToken = (p) => Object.assign(p, { token: randomBytes(32).toString("base64url"), tokenCreatedAt: now(), tokenLastUsedAt: null, needsToken: false });
  const answered = (address) => (ON_THE_NETWORK[address]
    ? { state: "running", last_error: null, last_seen_at: now(), checked_at: now() }
    : { state: "not_answering", last_error: UNREACHABLE(address), last_seen_at: null, checked_at: now() });
  const record = (manifest, { permissions, address, onlyFrom, image = null }) => newToken({
    id: manifest.id, name: manifest.name, version: manifest.version, image, farmhand_api: manifest.farmhand_api, enabled: true,
    permissions: [...new Set(permissions)], manifest, created_at: now(), address, onlyFromAddress: onlyFrom, health: answered(address),
  });
  // Hello, Stream and Twitch are added already: the sample farm's plugins (their tokens aren't given to anyone, they're
  // pretend). Stream and Twitch come first in the menu's plugins group, after Stream control (Sidebar.jsx STREAM_PLUGINS).
  const added = (address) => record(checkManifest(ON_THE_NETWORK[address]), { permissions: ON_THE_NETWORK[address].permissions, address, onlyFrom: true });
  const plugins = () => (farm.plugins ??= [
    added("http://192.168.10.215:8080"), added("http://192.168.10.217:8080"), added("http://192.168.10.217:8081"), added("http://192.168.10.93:8085"),
  ]);
  plugins(); // made now: the printers' routes (before these) read farm.plugins for the plugins that can report a printer
  // The stream plugins' settings copies (stream:backup): YouTube's kept already and ready to give back; Twitch's an
  // older version that, updated where it runs, now asks for the permission (so Allow shows on its card)
  for (const p of plugins()) {
    if (p.id === "stream" && !p.backup) {
      p.manifest = { ...p.manifest, backup: { restore: "/api/farmhand-backup/restore" }, permissions: [...p.manifest.permissions, "stream:backup"] };
      p.permissions = [...p.permissions, "stream:backup"];
      p.backup = { saved_at: new Date(Date.now() - 3600e3).toISOString(), received_at: new Date(Date.now() - 3600e3).toISOString(), size: 5321 };
    }
    if (p.id === "twitch" && p.asks === undefined) p.asks = ["stream:backup"];
  }
  const find = (id) => plugins().find((p) => p.id === id) || (() => { throw new HttpError(404, "Plugin not found"); })();
  const out = (p) => ({
    id: p.id, name: p.name, version: p.version, image: p.image, farmhand_api: p.farmhand_api, enabled: p.enabled,
    permissions: p.permissions, permissions_described: describe(p.permissions), manifest: p.manifest, created_at: p.created_at,
    address: p.address, only_from_address: p.onlyFromAddress, needs_token: !!p.needsToken, page: p.manifest.page ?? null,
    health: p.enabled ? p.health : { ...p.health, state: "off" },
    token_created_at: p.needsToken ? null : p.tokenCreatedAt, token_last_used_at: p.tokenLastUsedAt,
    asks: describe((p.asks || []).filter((x) => !p.permissions.includes(x))), backup: p.backup || null, can_restore: !!p.manifest.backup?.restore,
  });
  const checkGrant = (manifest, granted) => {
    if (!Array.isArray(granted) || !granted.every((p) => typeof p === "string")) throw new HttpError(422, "The permissions granted must be a list, like [\"printers:read\"].");
    const extra = granted.filter((p) => !manifest.permissions.includes(p));
    if (extra.length) throw new HttpError(422, `The plugin didn't ask for ${extra.map((p) => `'${p}'`).join(", ")}: only what it asks for can be granted.`);
  };
  const notTwice = (id) => {
    if (id === BUILT_IN) throw new HttpError(422, `"${BUILT_IN}" is Stream control's own id, built into Farmhand: a plugin added to it needs another id.`);
    if (plugins().some((p) => p.id === id)) throw new HttpError(409, `A plugin called "${id}" is already installed. Remove it first to install it again.`);
  };

  // ------------------------------------------------------------------ the Plugins page
  // Stream control, built into Farmhand (routes/streamControl.js): listed beside the plugins, and only switched on or off
  const builtin = () => ({
    id: BUILT_IN, name: "Stream control", builtin: true, enabled: !!farm.streamControl?.enabled, page: { menu: "Stream control", icon: "video", path: "/" },
    description: "Design one stream here (cameras, pictures, words and music) and have the YouTube and Twitch stream plugins each send it to their site. Start and stop them, one at a time or all at once, or at set times.",
  });
  on("GET", "/plugins", () => ({
    plugins: [...plugins()].sort((a, b) => a.name.localeCompare(b.name)).map(out), builtin: [builtin()],
    api_version: API_VERSION, permissions: describe(Object.keys(PERMISSIONS)),
  }));
  on("GET", `/plugins/${BUILT_IN}`, () => builtin());
  on("PATCH", `/plugins/${BUILT_IN}`, (_, body) => {
    if (body.enabled != null) (farm.streamControl ??= {}).enabled = !!body.enabled; // (the rest is made on first use, there)
    return builtin();
  });
  on("POST", "/plugins/preview", (_, body) => {
    const address = tidyAddress(body.address);
    const manifest = checkManifest(fetchManifest(address));
    return { address, manifest, permissions_described: describe(manifest.permissions), installed: plugins().some((p) => p.id === manifest.id) };
  });
  on("POST", "/plugins", (_, body) => {
    let p;
    if (body.address != null) {
      const address = tidyAddress(body.address);
      const manifest = checkManifest(fetchManifest(address));
      notTwice(manifest.id);
      checkGrant(manifest, body.permissions);
      p = record(manifest, { permissions: body.permissions, address, onlyFrom: body.only_from_address !== false });
    } else if (body.manifest != null) {
      // its manifest itself: a container beside Farmhand, named by its id
      const manifest = checkManifest(body.manifest);
      notTwice(manifest.id);
      checkGrant(manifest, body.permissions);
      p = record(manifest, { permissions: body.permissions, address: `http://${manifest.id}:${manifest.port}`, onlyFrom: !!body.only_from_address, image: body.image?.trim() || null });
    } else {
      throw new HttpError(422, "Give the plugin's address, like http://192.168.10.215:8080.");
    }
    plugins().push(p);
    return [201, { plugin: out(p), token: p.token }];
  });
  on("GET", "/plugins/:id", ({ id }) => out(find(id)));
  on("PATCH", "/plugins/:id", ({ id }, body) => {
    const p = find(id);
    if (body.address != null) {
      const address = tidyAddress(body.address);
      const found = checkManifest(fetchManifest(address));
      if (found.id !== p.id) throw new HttpError(422, `The plugin at ${address} is "${found.id}", not "${p.id}". To use that one, add it as a plugin of its own.`);
      Object.assign(p, { address, health: answered(address) });
    }
    if (body.enabled != null) p.enabled = !!body.enabled;
    if (body.only_from_address != null) p.onlyFromAddress = !!body.only_from_address;
    return out(p);
  });
  // A permission its newer manifest asks for, granted: its token keeps working (the real one: registry.allow)
  on("POST", "/plugins/:id/allow", ({ id }) => {
    const p = find(id);
    const more = (p.asks || []).filter((x) => !p.permissions.includes(x));
    if (!more.length) throw new HttpError(422, `${p.name} isn't asking for anything new.`);
    p.permissions = [...p.permissions, ...more];
    p.manifest = { ...p.manifest, permissions: [...new Set([...p.manifest.permissions, ...more])],
      ...(more.includes("stream:backup") && { backup: { restore: "/api/farmhand-backup/restore" } }) };
    p.asks = [];
    // (as the real plugin would, once allowed: it sends its settings copy within half a minute; here at once)
    if (more.includes("stream:backup")) p.backup = { saved_at: new Date().toISOString(), received_at: new Date().toISOString(), size: 2210 };
    return out(p);
  });
  // Its settings copy given back (the real one asks the plugin, which fetches it with its token: services/plugins/backups.py)
  on("POST", "/plugins/:id/backup/restore", ({ id }, _body, q) => {
    requireConfirm(q, "Restoring replaces the plugin's own settings with Farmhand's copy: say confirm=true.");
    const p = find(id);
    if (!p.manifest.backup?.restore) throw new HttpError(422, `${p.name} doesn't say how to take its settings back (this version of it can't).`);
    if (!p.backup) throw new HttpError(404, `Farmhand has no copy of ${p.name}'s settings yet.`);
    return { restored: true, saved_at: p.backup.saved_at, note: "Restored. A stream that's live keeps going as it is; the restored settings are used from the next Go live." };
  });
  on("POST", "/plugins/:id/token", ({ id }) => {
    const p = newToken(find(id));
    return { plugin: out(p), token: p.token };
  });
  on("DELETE", "/plugins/:id", ({ id }, _b, q) => {
    requireConfirm(q);
    find(id);
    farm.plugins = plugins().filter((p) => p.id !== id);
    for (const pr of farm.printers) if (pr.statusFrom === id) pr.statusFrom = null; // back on their own PrusaLink
    return [204, null];
  });

  // A plugin's page, as the browser asks for it: /plugins/<id>/<path> (and /plugins/farmhand-plugin.js), answered
  // the way the API's /plugins/<id>/page/<path> does. true when it was one of these.
  const pluginPageRequest = (req, res) => {
    const url = new URL(req.url, "http://mock");
    const send = (status, body, type = "text/html; charset=utf-8") => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(body);
      return true;
    };
    if (url.pathname === "/plugins/farmhand-plugin.js") return send(200, SCRIPT, "text/javascript");
    // /plugins/<id> without its "/" (nginx.conf does the same)
    if (/^\/plugins\/[a-z0-9-]+$/.test(url.pathname)) {
      res.writeHead(302, { Location: `${url.pathname}/${url.search}` });
      res.end();
      return true;
    }
    const m = url.pathname.match(/^\/plugins\/([a-z0-9-]+)(\/.*)$/);
    if (!m) return false;
    const p = plugins().find((x) => x.id === m[1]);
    if (!p) return send(404, messagePage("There's no such plugin", `No plugin called "${m[1]}" is added to Farmhand.`));
    if (!p.enabled) return send(403, messagePage("This plugin is switched off", `${p.name} is switched off. Switch it on on the Plugins page to use it.`));
    if (!ON_THE_NETWORK[p.address]) return send(502, messagePage("This plugin isn't running", UNREACHABLE(p.address)));
    if (m[2] === "/" && url.searchParams.get("view") === "settings" && ["stream", "twitch"].includes(p.id)) return send(200, settingsHtml(p));
    if (m[2] === "/") return send(200, pageHtml(p));
    if (m[2] === "/api/printers") {
      const printers = farm.printers.filter((x) => !x.decommissioned).map((x) => ({ id: x.id, name: x.name, connection_type: x.prusalink ? "prusalink" : "moonraker" }));
      return send(200, JSON.stringify({ printers }), "application/json");
    }
    return send(404, "not here", "text/plain");
  };

  // ------------------------------------------------------------------ the plugin API v1
  // (the real API also takes a token only from its plugin's address when asked to, and only so often: not mirrored here)
  const caller = (headers) => {
    const [scheme, token] = (headers.authorization || "").split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) throw new HttpError(401, NO_TOKEN);
    const p = plugins().find((x) => x.token === token && x.enabled);
    if (!p) throw new HttpError(401, BAD_TOKEN);
    p.tokenLastUsedAt = new Date().toISOString();
    return p;
  };
  const needs = (headers, permission) => {
    const p = caller(headers);
    if (!p.permissions.includes(permission)) throw new HttpError(403, `The "${p.id}" plugin hasn't been given the ${permission} permission, which this needs. Add it to the plugin's manifest; the operator grants it when installing the plugin.`);
    return p;
  };
  const active = () => farm.printers.filter((p) => !p.decommissioned).sort((a, b) => a.name.localeCompare(b.name));
  const kindOf = (p) => (p.prusalink ? "prusalink" : "moonraker");
  const api = (path) => `/plugin-api/v${API_VERSION}${path}`;

  on("GET", api("/me"), (_p, _b, _q, h) => {
    const p = caller(h);
    return { plugin_id: p.id, permissions: [...p.permissions].sort(), api_version: API_VERSION, boot: BOOT, address: p.address ?? `http://${p.id}:${p.manifest.port}` };
  });
  on("GET", api("/printers"), (_p, _b, _q, h) => {
    needs(h, "printers:read");
    return { printers: active().map((p) => ({
      id: p.id, name: p.name, kind: p.kind ?? null, connection_type: kindOf(p), status_from: (p.prusalink && p.statusFrom) || null,
      web_ui: webUiOf(p),
      printer_profiles: farm.subPrinters.filter((s) => s.printer_id === p.id).map((s) => s.name).sort(),
      default_printer_profile: farm.subPrinters.find((s) => s.id === p.defaultSubPrinterId)?.name ?? null,
      addresses: {
        wired_ip: p.wired_ip ?? null, wireless_ip: p.wireless_ip ?? null,
        moonraker_url: p.prusalink ? null : moonrakerUrl(p), mainsail_url: p.prusalink ? null : mainsailUrl(p),
        prusalink_url: prusalinkUrl(p), camera_address: p.cameraAddress ?? null,
      },
    })) };
  });
  on("GET", api("/cameras"), (_p, _b, _q, h) => {
    needs(h, "cameras:read");
    // a camera Farmhand relays is read from its go2rtc, at the address the plugin reached Farmhand at
    const relayed = (p) => `rtsp://${new URL(h.host ? `http://${h.host}` : "http://localhost").hostname}:8554/farmhand_${p.id}`;
    const camera = (name, kind, url, snapshot = null) => ({
      name, kind, url, ffmpeg_input: [...(kind === "mjpeg" ? MJPEG : RTSP), "-i", url], rotation: 0, flip_horizontal: false,
      flip_vertical: false, ffmpeg_filters: [], aspect_ratio: "16:9", target_fps: 15, snapshot_url: snapshot, error: null,
    });
    return { printers: active().map((p) => {
      const base = { printer_id: p.id, printer_name: p.name };
      if (p.prusalink) {
        if (!p.cameraAddress) return { ...base, cameras: [], error: "No camera address set. Add the Buddy3D camera's IP on the printer's Edit page" };
        return { ...base, cameras: [camera("Camera", "rtsp", relayed(p))], error: null };
      }
      if (p.cameraAddress) return { ...base, cameras: [camera("Bed", "rtsp", relayed(p))], error: null }; // played through Farmhand in Mainsail's place
      if (!p.moonraker) return { ...base, cameras: [], error: NO_MOONRAKER };
      if (!p.moonraker.reachable) return { ...base, cameras: [], error: p.moonraker.error };
      const web = mainsailUrl(p);
      return { ...base, cameras: [camera("Bed", "mjpeg", `${web}webcam/?action=stream`, `${web}webcam/?action=snapshot`)], error: null };
    }) };
  });
  // A plugin reporting a Prusa printer's status (the real one keeps it and records the printer's prints from it)
  on("PUT", api("/printers/:id/status"), ({ id }, body, _q, h) => {
    const plugin = needs(h, "printers:report");
    const p = printer(id);
    if (p.statusFrom !== plugin.id) {
      throw new HttpError(403, `Farmhand takes ${p.name}'s status from ${p.statusFrom ? `the "${p.statusFrom}" plugin` : "its PrusaLink"}, not this plugin. The operator can change that in Farmhand: Edit ${p.name}, Connection.`);
    }
    const reachable = body?.reachable !== false;
    return { recorded: reachable, error: reachable ? null : body?.error || `The "${plugin.id}" plugin can't reach ${p.name}.` };
  });
  on("GET", api("/printers/:id/print"), ({ id }, _b, _q, h) => {
    needs(h, "prints:read");
    return progressOf(printer(id));
  });
  // Server-sent events: the mockup's printers don't change on their own, so only the "still here" comments come
  // (and, as the real one, it ends once the token stops being taken: a new one made, switched off or removed)
  on("GET", api("/events"), (_p, _b, _q, h) => {
    const { token } = needs(h, "prints:read");
    return {
      stream(req, res) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        res.write(": connected\n\n");
        const timer = setInterval(() => {
          if (plugins().some((x) => x.token === token && x.enabled && x.permissions.includes("prints:read"))) return res.write(": still here\n\n");
          clearInterval(timer);
          res.end(": this plugin's token is no longer taken (a new one was made, or the plugin was switched off or removed)\n\n");
        }, 15000);
        req.on("close", () => clearInterval(timer));
      },
    };
  });
  // The prints that ended since a time, oldest first, from each printer's history (the real one: its print_jobs table)
  const OUTCOMES = { completed: "completed", cancelled: "cancelled" };
  const outcomeOf = (status) => (["in_progress", "unknown", null, undefined, ""].includes(status) ? null : OUTCOMES[status] || "error");
  on("GET", api("/prints"), (_p, _b, q, h) => {
    needs(h, "prints:read");
    const since = Date.parse(q.get("ended_since") ?? "");
    if (Number.isNaN(since)) throw new HttpError(422, "ended_since: give a time, like 2026-12-06T08:00:00Z");
    const ended = farm.printers.flatMap((p) => (farm.jobs[p.id] || []).filter((j) => j.status !== "in_progress").map((j) => ({
      printer_id: p.id, printer_name: p.name, job_id: j.job_id, file: j.filename || null,
      started: iso(j.start), ended: iso(j.start + j.totalS), outcome: outcomeOf(j.status),
    }))).filter((x) => Date.parse(x.ended) >= since).sort((a, b) => a.ended.localeCompare(b.ended));
    return { prints: ended.slice(0, 200), more: ended.length > 200 };
  });
  on("GET", api("/maintenance"), (_p, _b, _q, h) => {
    needs(h, "maintenance:read");
    return { printers: active().map((p) => {
      const s = service(p);
      const out = { printer_id: p.id, printer_name: p.name, reminders: [], error: null,
        service: { state: s.state, enabled: s.enabled, interval_hours: s.interval_hours, hours_since: s.hours_since, started_at: s.started_at } };
      try {
        out.reminders = maintenanceList(p).entries.filter((e) => e.state === "ok" || e.state === "due").map((e) => ({
          id: e.id, name: e.name, state: e.state, started_at: iso(e.start_time), checks: e.checks,
        }));
      } catch (e) {
        out.error = e.message;
      }
      return out;
    }) };
  });
  on("GET", api("/farm"), (_p, _b, _q, h) => {
    needs(h, "farm:read");
    const look = farm.config.appearance || {};
    const { colors, mode } = paletteFor(look.scheme || "farmhand", Number(look.contrast) || 0);
    if (look.file_name_color && look.file_name_color !== "auto") colors.fileName = look.file_name_color;
    return { scheme: look.scheme || "farmhand", mode, colors, time_zone: farm.config.preferences?.time_zone ?? null };
  });
  // stream:migrate: the Stream page set-up an older Farmhand saved, handed over once. The sample farm never had one:
  // an empty set-up, as the server answers for a Farmhand that never used its own Stream page
  on("GET", api("/stream/migrate"), (_p, _b, _q, h) => {
    const p = needs(h, "stream:migrate");
    return { available: !p.streamHandedOverAt, handed_over_at: p.streamHandedOverAt ?? null, has_settings: false };
  });
  on("POST", api("/stream/migrate"), (_p, _b, _q, h) => {
    const p = needs(h, "stream:migrate");
    if (p.streamHandedOverAt) throw new HttpError(410, `Farmhand already handed its Stream page set-up to this plugin (${p.streamHandedOverAt}), and hands it over only once. To take it again, remove the plugin on Farmhand's Plugins page and add it afresh.`);
    p.streamHandedOverAt = new Date().toISOString();
    return {
      settings: {}, layouts: [], stream_key: null,
      youtube: { client: null, refresh_token: null, channel: null, stream_id: null },
      stream_folder: null, handed_over_at: p.streamHandedOverAt,
    };
  });
  // A slicer plugin and the library (backend/app/services/plugins/library.py): the files sent to it, described by
  // their refs, and where a 3MF sliced from them would be filed. The mockup keeps no files, so downloading one, filing
  // a sliced 3MF and sending a G-code to a printer answer that they need the real backend.
  const REF = /^(model|3mf):(\d+)$|^(project-stl|project-3mf):(\d+):(\d+)$/;
  const refsOf = (q) => {
    const texts = q.getAll("ref").filter((t) => String(t).trim());
    if (!texts.length) throw new HttpError(422, "No file was named: send at least one ref, like model:12.");
    return [...new Set(texts)].map(found);
  };
  const stem = (name) => name.replace(/\.[^.]+$/, "").replace(/\s*ver\s*\d+$/i, "");
  const found = (text) => {
    const m = REF.exec(String(text).trim());
    if (!m) throw new HttpError(422, `"${text}" doesn't name a file in Farmhand. A file is named like model:12, 3mf:40, project-stl:3:7 or project-3mf:3:9.`);
    const gone = () => { throw new HttpError(404, `${text} isn't in Farmhand any more (it was deleted, or never there).`); };
    const base = { ref: text, printer_id: null, model_ids: [], bundle_id: null, project_id: null, project_name: null };
    if (m[1] === "model") {
      const mdl = farm.models.find((x) => x.id === Number(m[2])) || gone();
      const kind = mdl.file_type.toLowerCase();
      return { ...base, kind, name: mdl.name, version: mdl.versions[0]?.version ?? 0, available: mdl.versions.length > 0, sliceable: kind !== "step", model_ids: [mdl.id] };
    }
    if (m[1] === "3mf") {
      const b = farm.bundles.find((x) => x.versions.some((v) => v.id === Number(m[2]))) || gone();
      const v = b.versions.find((x) => x.id === Number(m[2]));
      return { ...base, kind: "3mf", name: v.filename, version: v.version, available: !!v.full_files_retained, sliceable: true, printer_id: b.printer_id, model_ids: [...b.source_model_ids], bundle_id: b.id };
    }
    const proj = farm.projects.find((x) => x.id === Number(m[4])) || gone();
    const f = proj[m[3] === "project-stl" ? "stl_files" : "threemf_files"].find((x) => x.id === Number(m[5])) || gone();
    const kind = m[3] === "project-3mf" ? "3mf" : (/\.obj$/i.test(f.versions[0].filename) ? "obj" : "stl");
    return { ...base, kind, name: f.versions[0].filename, version: f.versions[0].version, available: true, sliceable: true, printer_id: f.printer_id ?? null, project_id: proj.id, project_name: proj.name };
  };
  on("GET", api("/library/files"), (_p, _b, q, h) => {
    needs(h, "library:read");
    return { files: refsOf(q) };
  });
  on("GET", api("/library/file"), (_p, _b, q, h) => {
    needs(h, "library:read");
    refsOf(q);
    throw notInMockup("Downloading a file");
  });
  on("GET", api("/library/sliced/plan"), (_p, _b, q, h) => {
    needs(h, "library:write");
    const p = active().find((x) => x.id === Number(q.get("printer_id"))) || (() => { throw new HttpError(404, "Printer not found"); })();
    const files = refsOf(q);
    const projects = [...new Map(files.filter((f) => f.project_id).map((f) => [f.project_id, f.project_name])).entries()];
    if (projects.length > 1) throw new HttpError(422, `These files are from different projects (${projects.map(([, n]) => n).join(", ")}), and a 3MF can be filed in only one. Send files from one project at a time.`);
    const modelIds = [...new Set(files.flatMap((f) => f.model_ids))];
    const lone = files.length === 1 ? files[0] : null;
    const out = (action, name, extra = {}) => {
      const says = {
        new_version: `the next version of ${name} on ${p.name}`, new_3mf: `a new 3MF, ${name}, on ${p.name}`,
        new_3mf_and_project: `a new 3MF, ${name}, on ${p.name}, sliced from ${modelIds.length} models, and a new project, ${extra.project_name}, with those models and the 3MF`,
        project_3mf: `a new 3MF, ${name}, in the project ${extra.project_name}`, project_3mf_version: `the next version of ${name} in the project ${extra.project_name}`,
      }[action];
      return { action, name, printer_id: p.id, printer_name: p.name, model_ids: modelIds, bundle_id: null, project_id: null, project_name: null, file_id: null, ...extra, says: `Saved as ${says}.` };
    };
    const typed = q.get("name") ? stem(q.get("name")) : null;
    if (projects.length) {
      const [[pid, pname]] = projects;
      if (lone && lone.ref.startsWith("project-3mf") && lone.printer_id === p.id) return out("project_3mf_version", typed || stem(lone.name), { project_id: pid, project_name: pname });
      return out("project_3mf", typed || (lone ? stem(lone.name) : pname), { project_id: pid, project_name: pname });
    }
    if (lone && lone.bundle_id && lone.printer_id === p.id) return out("new_version", typed || stem(lone.name), { bundle_id: lone.bundle_id });
    if (!modelIds.length) throw new HttpError(422, "None of these files is a model in Farmhand, so there's nothing to file the 3MF under.");
    const models = modelIds.map((id) => farm.models.find((m) => m.id === id)).filter(Boolean);
    if (models.length === 1) return out("new_3mf", typed || stem(lone?.bundle_id ? lone.name : models[0].name));
    const stems = models.map((m) => stem(m.name));
    const wanted = String(q.get("project_name") || q.get("name") || (stems.length <= 3 ? stems.join(" + ") : `${stems[0]} + ${stems.length - 1} more`)).split(/\s+/).filter(Boolean).join(" ");
    const clash = farm.projects.find((x) => x.name.toLowerCase() === wanted.toLowerCase());
    if (clash) throw new HttpError(422, `There's already a project called ${clash.name}. Choose another name for the new project.`);
    return out("new_3mf_and_project", typed || wanted, { project_name: wanted });
  });
  on("POST", api("/library/sliced"), (_p, _b, _q, h) => {
    needs(h, "library:write");
    throw notInMockup("Saving a sliced 3MF");
  });
  on("POST", api("/printers/:id/print"), ({ id }, _b, _q, h) => {
    needs(h, "prints:send");
    printer(id);
    throw notInMockup("Sending a G-code to a printer");
  });
  return { pluginPageRequest, pluginNeeds: needs };
}
