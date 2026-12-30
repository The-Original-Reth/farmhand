// Farmhand's one password (the backend's routers/access.py): whether one is set, signing this browser in and out, and
// setting it. The sign-in itself is a cookie the page never sees.
import { jsonBody, post, request } from "./client.js";

const normalizeAccess = (a) => ({ passwordSet: a.password_set, signedIn: a.signed_in });

export const getAccess = async () => normalizeAccess(await request("/access", { cache: "no-store" }));
export const signIn = async (password) => normalizeAccess(await request("/access/sign-in", jsonBody("POST", { password })));
export const signOut = async () => normalizeAccess(await post("/access/sign-out"));
// password: the new one, or null to take it away; current: the one there is, when there is one
export const setPassword = async (password, current) =>
  normalizeAccess(await request("/access/password", jsonBody("PUT", { password, current: current || null })));
