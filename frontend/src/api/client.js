// The HTTP client every call goes through: where the API is, the request and its error, and request bodies.

import { lost } from "../lib/connection.js";

// Default to whatever host the browser is actually using, not a hardcoded
// "localhost" — that breaks the moment this is viewed from a different
// machine than the one running Docker (e.g. a phone/laptop hitting a
// Raspberry Pi's LAN IP). VITE_API_BASE still overrides this when set.
const defaultApiBase = `${window.location.protocol}//${window.location.hostname}:4545`;

export const API_BASE = import.meta.env.VITE_API_BASE || defaultApiBase;

// Every call carries this browser's sign-in, a cookie (services/access.py). An answer that says it's needed (kind
// "sign_in": Farmhand has a password, or a new one) is told to whoever asked with onSignInNeeded: access/AccessGate.jsx.
export const CREDENTIALS = "include";
const signInNeeded = new Set();
export const onSignInNeeded = (fn) => {
  signInNeeded.add(fn);
  return () => signInNeeded.delete(fn);
};

// A failed answer as the error thrown: the backend's own words (its detail) when it gave them, else the status
const httpError = (status, statusText, body) => {
  let detail = `${status} ${statusText}`;
  if (body?.detail) detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
  const error = new Error(detail);
  error.status = status;
  error.body = body;
  if (wantsSignIn(error)) signInNeeded.forEach((fn) => fn());
  return error;
};
// Whether a request failed for want of the sign-in: the sign-in page is up, and asking again before it's given is no use
export const wantsSignIn = (error) => error.status === 401 && error.body?.kind === "sign_in";

// The most that can be uploaded at a time, as the API has it (upload_limit.py). Said here before anything is sent: the
// API stops listening to one that's too big, which a browser may only show as a lost connection.
const MAX_UPLOAD_BYTES = 1024 ** 3;
const tooBig = (body) =>
  body instanceof FormData && [...body.values()].reduce((sum, v) => sum + (v instanceof File ? v.size : 0), 0) > MAX_UPLOAD_BYTES;

// options.onProgress (an upload): sent with sendWithProgress below, which says how far along it is
export async function request(path, options = {}) {
  if (tooBig(options.body)) throw httpError(413, "", { detail: "That's too big: at most 1 GB can be uploaded at a time." });
  if (options.onProgress) return sendWithProgress(path, options);
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { credentials: CREDENTIALS, ...options });
  } catch (e) {
    if (e instanceof TypeError) lost(); // no answer at all (one that was cancelled is an AbortError)
    throw e;
  }
  if (!res.ok) {
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* non-JSON error body */
    }
    throw httpError(res.status, res.statusText, body);
  }
  return res.status === 204 ? null : res.json();
}

// The error an upload stopped with Cancel throws (error.cancelled)
export const cancelledError = () => Object.assign(new Error("Upload cancelled."), { name: "AbortError", cancelled: true });

// An upload that says how far along it is: fetch can't, so it goes with XMLHttpRequest, answering and failing exactly
// as request() does. onProgress({ loaded, total }) as the body goes out (bytes of the whole request), then
// onProgress({ loaded: total, total, sent: true }) once all of it is sent and the server is still saving it.
// options.signal (an AbortController's) stops it: it fails with cancelledError().
function sendWithProgress(path, { method = "GET", headers, body, signal, onProgress }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelledError());
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${API_BASE}${path}`);
    xhr.withCredentials = true;
    for (const [name, value] of Object.entries(headers || {})) xhr.setRequestHeader(name, value);
    let total = 0;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) total = e.total;
      onProgress({ loaded: e.loaded, total });
    };
    xhr.upload.onload = () => onProgress({ loaded: total, total, sent: true });
    xhr.onload = () => {
      let parsed = null;
      let parseError = null;
      try {
        parsed = xhr.status === 204 ? null : JSON.parse(xhr.responseText);
      } catch (e) {
        parseError = e; // non-JSON body
      }
      if (xhr.status < 200 || xhr.status >= 300) reject(httpError(xhr.status, xhr.statusText, parsed));
      else if (parseError) reject(parseError);
      else resolve(parsed);
    };
    xhr.onerror = () => {
      lost();
      reject(new TypeError("Failed to fetch")); // as fetch says when the API can't be reached
    };
    xhr.onabort = () => reject(cancelledError());
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

// The words to show for a failed request (or anything else that went wrong)
export const errorText = (e) => e.message || String(e);

// Whether the API answers at all: a small question, asked when another request got no answer
export const checkApi = () => request("/health");

// A request whose body is JSON
export const jsonBody = (method, data) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});

// A request whose body is a form (files and text fields). Fields left undefined aren't sent. transfer: an upload's
// { onProgress, signal } (hooks/useUpload.js), so it says how far along it is and can be cancelled.
export const formBody = (method, fields, transfer) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) form.append(name, value);
  return { method, body: form, ...transfer };
};

// A delete. The API refuses deletes without confirm=true; the UI's own confirmation
// dialog is the real guard, so every delete is made after the user said yes.
export const del = (path) => request(`${path}${path.includes("?") ? "&" : "?"}confirm=true`, { method: "DELETE" });

// A POST that sends nothing but the asking ("sync now", "connect")
export const post = (path) => request(path, { method: "POST" });

// Notes, saved with the revision they were based on (a 409 answers with someone else's newer notes)
export const notesBody = (notes, baseRevision) => jsonBody("PUT", { notes, base_revision: baseRevision });

export const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—";

// ---- normalizers: API shape -> the shape the UI components use ----

// this browser's time zone ("Europe/Amsterdam"), or "" if it can't say
export const timeZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
})();
// "?tz=<this browser's time zone>", or nothing when the browser doesn't say
export const tzQuery = timeZone ? `?tz=${encodeURIComponent(timeZone)}` : "";

// A chosen folder's state, as the API answers it for every "where things are saved" setting
export const normalizeFolderStatus = (s) =>
  s && { exists: s.exists, writable: s.writable, markerOk: s.marker_ok, ready: s.ready };
// A folder setting with a default: { path, isDefault, defaultPath, status }
export const normalizeFolderLocation = (l) => ({
  path: l.path, isDefault: l.is_default, defaultPath: l.default_path, status: normalizeFolderStatus(l.status),
});
