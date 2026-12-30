// Farmhand's one password, as the real API's routers/access.py: kept in memory, with a made-up sign-in per password.
// server.js asks `signedIn` before every other route (but its own: /health, /__reset, /__outage). (The password is only ever compared here: it's a mockup.)
import { HttpError } from "../core.js";

const COOKIE = "farmhand_mock_session";
const OPEN = new Set(["GET /access", "POST /access/sign-in", "POST /access/sign-out"]);

export function accessRoutes(ctx) {
  const { farm, on } = ctx;
  let wrong = 0;
  const cookie = (value, age) => `${COOKIE}=${value}; Max-Age=${age}; Path=/; HttpOnly; SameSite=Strict`;
  const has = (headers) => !farm.access || (headers.cookie || "").split(/;\s*/).includes(`${COOKIE}=${farm.access.session}`);
  const signedIn = (method, path, headers) => OPEN.has(`${method} ${path}`) || path.startsWith("/plugin-api/") || path.startsWith("/stream-control/fonts/") || has(headers);
  const check = (password) => {
    if (password !== farm.access.password) {
      wrong += 1;
      throw wrong > 5 ? new HttpError(429, "Too many wrong passwords. Try again in 30 seconds.") : new HttpError(403, "That's not the password.");
    }
    wrong = 0;
  };
  const out = (isIn, setCookie) => ({ json: { password_set: !!farm.access, signed_in: isIn }, setCookie });

  on("GET", "/access", (_, _b, _q, headers) => out(has(headers)));
  on("GET", "/access/check", () => [204, null]);
  on("POST", "/access/sign-in", (_, body) => {
    if (!farm.access) return out(true);
    check(body.password);
    return out(true, cookie(farm.access.session, 31536000));
  });
  on("POST", "/access/sign-out", () => out(!farm.access, cookie("", 0)));
  on("PUT", "/access/password", (_, body) => {
    if (farm.access) check(body.current);
    if (body.password == null) {
      farm.access = null;
      return out(true, cookie("", 0));
    }
    if (body.password.length < 8) throw new HttpError(422, "Choose a password of at least 8 characters.");
    farm.access = { password: body.password, session: Math.random().toString(36).slice(2) };
    return out(true, cookie(farm.access.session, 31536000));
  });
  return { signedIn };
}
