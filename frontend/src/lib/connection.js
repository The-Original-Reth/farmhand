// Whether the API answers, as the pages need to know it. The HTTP client (api/client.js) calls lost() when a request
// gets no answer at all; the data provider (data.jsx) then checks, shows "Reconnecting…" while it keeps trying, and calls
// back() once the API answers again, so what couldn't be read in the meantime is read then (hooks/useTryAgain.js).
const listeners = { lost: new Set(), back: new Set() };
const on = (event) => (fn) => {
  listeners[event].add(fn);
  return () => listeners[event].delete(fn);
};
const tell = (event) => () => [...listeners[event]].forEach((fn) => fn());

export const onLost = on("lost");
export const onBack = on("back");
export const lost = tell("lost");
export const back = tell("back");

// How long to wait before trying again after `failures` failed tries before this one: 1, 2, 4, 8, 15, then every 15 s
export const retryDelay = (failures) => Math.min(15000, 1000 * 2 ** failures);
