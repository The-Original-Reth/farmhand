import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { checkApi, errorText, fetchAll, getPrinters, normalizeBundle, normalizePrinter, normalizeProject, normalizeSourceModel, wantsSignIn } from "./api.js";
import { back, onLost, retryDelay } from "./lib/connection.js";
import { searchableExtras } from "./lib/search.jsx";

const NONE = [];

const DataContext = createContext(null);

export function DataProvider({ children }) {
  const [state, setState] = useState({ printers: [], sourceModels: [], bundles: [], projects: [] });
  const [ready, setReady] = useState(false); // everything has been loaded once: from then on it stays shown
  // Why the last load failed, while it's tried again by itself: { text, answered } (answered: the API is there, but
  // says something's wrong). null when all is well.
  const [problem, setProblem] = useState(null);
  const load = useRef({ started: 0, shown: 0, busy: false, failures: 0, timer: null }).current;

  // Everything again. One that fails keeps what's shown and tries again, waiting a little longer each time; asking
  // for it meanwhile ("Retry now", another upload) tries at once. Never throws.
  const refresh = useCallback(async () => {
    clearTimeout(load.timer);
    load.timer = null;
    load.busy = true;
    const turn = ++load.started;
    try {
      const all = await fetchAll();
      if (turn < load.shown) return; // a load started after this one is already shown
      load.shown = turn;
      setState(all);
      setReady(true);
      setProblem(null);
      if (load.failures) back();
      load.failures = 0;
    } catch (e) {
      if (turn !== load.started) return; // a newer one is on its way
      setProblem({ text: errorText(e), answered: !!e.status });
      if (!wantsSignIn(e)) load.timer = setTimeout(refresh, retryDelay(load.failures)); // (App.jsx refreshes once it's given)
      load.failures += 1;
    } finally {
      if (turn === load.started) load.busy = false;
    }
  }, [load]);

  useEffect(() => {
    refresh();
    return () => {
      load.started += 1; // what's still on its way is no longer waited for
      clearTimeout(load.timer);
    };
  }, [refresh, load]);

  // Any request that got no answer: see whether the API is really away (one odd request isn't), and if so start
  // reconnecting. The network coming back, or returning to the tab, tries at once instead of at the next turn.
  useEffect(() => {
    let checking = false;
    let told = 0; // when the pages were last told to try again after a request that failed though the API is there
    const stopListening = onLost(async () => {
      if (checking || load.busy || load.timer) return;
      checking = true;
      try {
        await checkApi();
        if (Date.now() - told > 30000) {
          told = Date.now(); // not each time: one that always fails would be asked without end
          back();
        }
      } catch {
        refresh();
      } finally {
        checking = false;
      }
    });
    const tryNow = () => {
      if (load.timer && document.visibilityState === "visible") refresh();
    };
    window.addEventListener("online", tryNow);
    document.addEventListener("visibilitychange", tryNow);
    return () => {
      stopListening();
      window.removeEventListener("online", tryNow);
      document.removeEventListener("visibilitychange", tryNow);
    };
  }, [refresh, load]);

  // After a change to one printer, model or 3MF: put the server's answer for it in place (or add it), instead of
  // reloading everything. refresh() stays for uploads and deletes, which can touch several things at once.
  const put = useCallback((list, normalize) => (raw) => {
    const item = normalize(raw);
    setState((s) => {
      const items = s[list];
      const i = items.findIndex((x) => x.id === item.id);
      return { ...s, [list]: i < 0 ? [...items, item] : items.map((x, j) => (j === i ? item : x)) };
    });
    return item;
  }, []);
  const putPrinter = useMemo(() => put("printers", normalizePrinter), [put]);
  const putModel = useMemo(() => put("sourceModels", normalizeSourceModel), [put]);
  const putBundle = useMemo(() => put("bundles", normalizeBundle), [put]);
  const putProject = useMemo(() => put("projects", normalizeProject), [put]);
  // Just the printers (a sync moved their print hours and service on): the models and 3MFs haven't changed
  const refreshPrinters = useCallback(async () => {
    const printers = (await getPrinters()).map(normalizePrinter);
    setState((s) => ({ ...s, printers }));
  }, []);

  const value = useMemo(() => {
    const { printers, sourceModels, bundles, projects } = state;

    // bundles <-> source models is many-to-many (a mixed plate has several). Looked up through maps made once per
    // load, not by scanning every 3MF on each call (the Models list asks for every model's on every keystroke).
    const modelById = new Map(sourceModels.map((m) => [m.id, m]));
    const byModel = new Map();
    const byPrinter = new Map();
    for (const b of bundles) {
      b.sourceModelIds.forEach((id) => (byModel.get(id) ?? byModel.set(id, []).get(id)).push(b));
      (byPrinter.get(b.printerId) ?? byPrinter.set(b.printerId, []).get(b.printerId)).push(b);
    }
    const bundlesForModel = (modelId) => byModel.get(modelId) ?? NONE;
    const modelsForBundle = (bundle) => bundle.sourceModelIds.map((id) => modelById.get(id)).filter(Boolean);
    const bundlesForPrinter = (printerId) => byPrinter.get(printerId) ?? NONE;
    const modelsForPrinter = (printerId) => {
      const ids = new Set();
      bundlesForPrinter(printerId).forEach((b) => b.sourceModelIds.forEach((id) => ids.add(id)));
      return [...ids].map((id) => modelById.get(id)).filter(Boolean);
    };
    // What each model can be searched by besides its name (its 3MF files, printers, slicer, notes), lowercased once
    const searchIndex = new Map(sourceModels.map((m) => [m.id, searchableExtras(m, bundlesForModel(m.id), printers)]));
    const bundleTitle = (bundle) =>
      modelsForBundle(bundle).map((m) => m.name).join("  +  ");
    const compareLabel = (bundle) => {
      const printer = printers.find((p) => p.id === bundle.printerId);
      const shortNames = modelsForBundle(bundle)
        .map((m) => m.name.replace(/\.(stl|obj|step|stp)$/i, ""))
        .join(" + ");
      return `${printer?.name ?? "?"} · ${shortNames}`;
    };

    // Compare picks individual VERSIONS (v1 and v2 of the same 3MF, or any two anywhere), so look them up by id
    const versionIndex = {};
    bundles.forEach((b) => b.versions.forEach((v) => (versionIndex[v.id] = { bundle: b, version: v })));
    const versionLabel = (entry) => `${compareLabel(entry.bundle)} · v${entry.version.v}`;

    const versionsByBundle = Object.fromEntries(bundles.map((b) => [b.id, b.versions]));
    const sourceVersionsByModel = Object.fromEntries(sourceModels.map((m) => [m.id, m.versions]));

    return {
      printers,
      sourceModels,
      bundles,
      projects, // by name
      versionsByBundle,
      sourceVersionsByModel,
      bundlesForModel,
      modelsForBundle,
      bundlesForPrinter,
      modelsForPrinter,
      bundleTitle,
      versionIndex,
      versionLabel,
      searchIndex,
      refresh,
      refreshPrinters,
      putPrinter,
      putModel,
      putBundle,
      putProject,
      ready,
      problem,
    };
  }, [state, refresh, refreshPrinters, putPrinter, putModel, putBundle, putProject, ready, problem]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export const useData = () => {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData must be used inside <DataProvider>");
  return ctx;
};
