// The mockup's backend: a Vite plugin that answers the web UI's API calls under /mock-api from the sample farm in
// data.js, in exactly the shapes the real FastAPI backend uses. Changes (notes, stars, maintenance...) are kept in
// memory until the mockup restarts. Things that need real files or hardware (STL uploads, scanning, NAS mounting)
// answer with a plain "not in the mockup" message; a 3MF upload is read from its file name (see readThreemf). Only loaded by `npm run mock` (see vite.config.js).
//
// mock/core.js holds the farm and the helpers every part shares; each part's routes are in mock/routes/.
import { createCore, HttpError, PREFIX } from "./core.js";
import { withRoutes } from "./routes/index.js";
import { printerPageRequest } from "./printerPages.js";

// Uploads are taken slowly, as from a NAS over a busy network, so the page's upload progress bar can be seen moving:
// the body is read at UPLOAD_BYTES_PER_SECOND, then the answer waits UPLOAD_PROCESSING_MS (the "Processing…" part,
// while the real server saves the file and draws its previews). A file of 20 MB or more shows it best: a smaller
// one fits in the network's own buffers and is "sent" at once.
const UPLOAD_BYTES_PER_SECOND = 4 * 1024 * 1024;
const UPLOAD_PROCESSING_MS = 1500;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export function mockApi() {
  let awayUntil = 0; // POST /__outage?seconds=20: no request is answered until then, as when the API restarts
  const ctx = withRoutes(createCore());
  const { routes, resetFarm, fileRoutes, downloadRoutes, fileVersion, viewPicture, pluginPageRequest, signedIn } = ctx;

  // ------------------------------------------------------------------ the Vite plugin
  return {
    name: "farmhand-mock-api",
    configureServer(server) {
      // a plugin's page, as nginx passes /plugins/<id>/ on in the real Farmhand (the bare /plugins is the Plugins page)
      server.middlewares.use((req, res, next) => {
        if (!/^\/plugins\/[^/]/.test(req.url) || !pluginPageRequest(req, res)) next();
      });
      // the sample printers' own web pages (Mainsail, Fluidd, PrusaLink), to be shown inside Farmhand (printerPages.js)
      server.middlewares.use((req, res, next) => {
        if (!printerPageRequest(req, res)) next();
      });
      server.middlewares.use(PREFIX, async (req, res) => {
        const url = new URL(req.url, "http://mock");
        const send = (status, body, type = "application/json") => {
          res.statusCode = status;
          res.setHeader("Cache-Control", "no-store");
          if (body == null) return res.end();
          res.setHeader("Content-Type", type);
          res.end(type === "application/json" ? JSON.stringify(body) : body);
        };
        try {
          if (req.method === "POST" && url.pathname === "/__reset") {
            resetFarm();
            return send(200, { reset: true });
          }
          if (req.method === "POST" && url.pathname === "/__outage") {
            const seconds = Math.min(600, Number(url.searchParams.get("seconds") ?? 20) || 0);
            awayUntil = Date.now() + seconds * 1000;
            return send(200, { seconds });
          }
          if (Date.now() < awayUntil) return req.socket.destroy();
          if (req.method === "GET" && url.pathname === "/health") return send(200, { status: "ok" });
          if (!signedIn(req.method, url.pathname, req.headers)) return send(401, { detail: "Sign in to Farmhand first.", kind: "sign_in" });
          if (req.method === "GET") {
            for (const [re, get] of fileRoutes) {
              const m = url.pathname.match(re);
              if (m) {
                const image = get(m);
                if (image?.type) return send(200, image.body, image.type); // not a picture: { body, type }
                return image ? send(200, image, "image/png") : send(404, { detail: "No thumbnail for this version" });
              }
            }
            for (const [re, get] of downloadRoutes) {
              const m = url.pathname.match(re);
              if (m) {
                const [name] = get(m);
                res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
                return send(200, `Farmhand mockup: a stand-in for ${name}. The real file comes from the real backend.\n`, "text/plain");
              }
            }
            // a project file opened in the browser: shown (as the real one is), here as a stand-in
            const view = url.pathname.match(/^\/projects\/(\d+)\/(doc|cad|stl|threemf)\/(\d+)\/versions\/(\d+)\/view$/);
            if (view) {
              const ver = fileVersion(view[1], view[2], view[3], view[4]);
              const name = ver.filename;
              const picture = view[2] === "doc" ? viewPicture(ver) : null; // a picture document: the picture (404 when it's gone)
              res.setHeader("Content-Disposition", `inline; filename="${name}"`);
              if (picture) return send(200, picture.body, picture.type);
              return send(200, `Farmhand mockup: ${name} would open here. The real file comes from the real backend.\n`, "text/plain");
            }
          }
          const upload = (req.headers["content-type"] || "").includes("multipart/form-data");
          // (upload_limit.py: 1 GB of files, and a little for the form around them)
          if (upload && Number(req.headers["content-length"]) > 1025 * 1024 ** 2) {
            return send(413, { detail: "That's too big: at most 1 GB can be uploaded at a time." });
          }
          const chunks = [];
          for await (const chunk of req) {
            chunks.push(chunk);
            if (upload) await pause((chunk.length / UPLOAD_BYTES_PER_SECOND) * 1000); // read slowly (see the top)
          }
          if (upload) await pause(UPLOAD_PROCESSING_MS);
          const raw = Buffer.concat(chunks).toString("utf-8");
          let body = {};
          if (raw && (req.headers["content-type"] || "").includes("application/json")) body = JSON.parse(raw);
          // an upload: only the names of the files sent, and its text fields, are kept (the mockup doesn't store files)
          if (upload) {
            body = {
              files: [...raw.matchAll(/filename="([^"]*)"/g)].map((m) => m[1]),
              fields: Object.fromEntries([...raw.matchAll(/name="([^"]+)"\r\n\r\n([^\r]*)\r\n/g)].map((m) => [m[1], m[2]])),
            };
          }
          for (const r of routes) {
            if (r.method !== req.method) continue;
            const m = url.pathname.match(r.re);
            if (!m) continue;
            const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])); // decoded, as FastAPI does
            await new Promise((done) => setTimeout(done, 120 + Math.random() * 180)); // feels like a real network
            const out = await r.handler(params, body, url.searchParams, req.headers);
            if (typeof out?.stream === "function") return out.stream(req, res); // server-sent events (the plugin API's /events)
            if (out?.json) { // (the password's routes: an answer that comes with a cookie)
              if (out.setCookie) res.setHeader("Set-Cookie", out.setCookie);
              return send(200, out.json);
            }
            return Array.isArray(out) && typeof out[0] === "number" && out.length === 2 ? send(out[0], out[1]) : send(200, out);
          }
          return send(404, { detail: `The mockup doesn't know ${req.method} ${url.pathname}` });
        } catch (e) {
          if (e instanceof HttpError) return send(e.status, { detail: e.message, ...e.extra });
          console.error("[mock-api]", e);
          return send(500, { detail: `Mockup error: ${e.message}` });
        }
      });
      server.config.logger.info("  Farmhand mockup: sample data served at /mock-api (no backend needed)");
    },
  };
}
