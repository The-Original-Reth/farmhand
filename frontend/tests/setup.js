// Before each test file: the mockup's sample farm (mock/) answering on a port of its own, the page's API address
// pointed at it, and the few things a browser has that jsdom doesn't. Each file gets a fresh farm.
import { createServer } from "node:http";
import { act, cleanup } from "@testing-library/react";
import { afterAll, afterEach, vi } from "vitest";
import { mockApi } from "../mock/server.js";

// what mockApi() asks of Vite's server: somewhere to add its handlers
const handlers = [];
mockApi().configureServer({
  middlewares: { use: (...args) => handlers.push(args.length === 2 ? args : ["", args[0]]) },
  config: { logger: { info() {} } },
});
const server = createServer((req, res) => {
  const next = (i) => {
    if (i === handlers.length) {
      res.statusCode = 404;
      return res.end();
    }
    const [prefix, handle] = handlers[i];
    if (!req.url.startsWith(prefix)) return next(i + 1);
    req.url = req.url.slice(prefix.length) || "/";
    return handle(req, res, () => next(i + 1));
  };
  next(0);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
export const API = `http://127.0.0.1:${server.address().port}/mock-api`;
vi.stubEnv("VITE_API_BASE", API); // read by src/api/client.js as it's first imported, after this

// Node's fetch keeps no cookies, and the sign-in is one
const nodeFetch = globalThis.fetch;
let cookie = "";
let waiting = 0; // requests still to be answered
globalThis.fetch = async (url, options = {}) => {
  waiting += 1;
  try {
    const res = await nodeFetch(url, { ...options, headers: { ...options.headers, ...(cookie && { cookie }) } });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  } finally {
    waiting -= 1;
  }
};
export const forgetSignIn = () => { cookie = ""; };

// Everything the page asked for has come and been drawn: nothing on its way for a moment
export const settled = async () => {
  for (let quiet = 0; quiet < 8;) {
    await act(() => new Promise((done) => setTimeout(done, 25))); // (short ones: React draws as each ends)
    quiet = waiting ? 0 : quiet + 1;
  }
};

// A computer's window, unless a test makes it a phone's (asPhone): then the width queries match
let phone = false;
export const asPhone = (is) => { phone = is; };
window.matchMedia = (media) => ({ media, matches: phone && media.includes("max-width"), addEventListener() {}, removeEventListener() {} });
class NoObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver ??= NoObserver;
window.IntersectionObserver ??= NoObserver;
Element.prototype.scrollIntoView ??= () => {};
HTMLCanvasElement.prototype.getContext = () => null;
HTMLMediaElement.prototype.play = async () => {};
HTMLMediaElement.prototype.pause = () => {};
HTMLMediaElement.prototype.load = () => {};

afterEach(() => {
  cleanup();
  phone = false;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
