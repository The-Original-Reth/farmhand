import { useEffect, useState } from "react";
import { AccessGate } from "./access/AccessGate.jsx";
import { CompareTray } from "./compare/CompareTray.jsx";
import { DiffView } from "./compare/DiffView.jsx";
import { Modal } from "./components/common/dialogs.jsx";
import { DataProvider, useData } from "./data.jsx";
import { usePhone } from "./hooks/useMediaQuery.js";
import { back } from "./lib/connection.js";
import { EnergyPricesContext } from "./lib/energyPrice.js";
import { SendFilesContext } from "./plugins/sendFiles.jsx";
import { usePlugins } from "./plugins/usePlugins.js";
import { OpenPrinterUiContext } from "./printers/webUi.js";
import { ErrorBoundary } from "./shell/ErrorBoundary.jsx";
import { LoadingPage, ReconnectingBar, ReconnectingPage } from "./shell/pages.jsx";
import { SectionPage, STREAM_CONTROL } from "./shell/SectionPage.jsx";
import { Sidebar } from "./shell/Sidebar.jsx";
import { TopBar } from "./shell/TopBar.jsx";
import { useCompare } from "./shell/useCompare.js";
import { useFileSending } from "./shell/useFileSending.js";
import { PLUGIN_SECTION, pluginSection, useNavigation } from "./shell/useNavigation.js";
import { useSavedSettings } from "./shell/useSavedSettings.js";
import { c, ui } from "./theme.js";

function FarmhandApp({ signIns }) {
  const { printers, sourceModels, bundles, projects, bundleTitle, versionIndex, ready, problem, refresh, refreshPrinters } = useData();
  // Signed in again: what had failed for want of it is read now (the lists' own refresh tells the pages by itself)
  useEffect(() => {
    if (signIns) problem ? refresh() : back();
  }, [signIns]);
  // Held HERE (not in a provider above) so that a change of look re-renders everything below
  const settings = useSavedSettings();
  const plugins = usePlugins(); // for the menu's plugin pages and the Plugins page
  const sending = useFileSending(plugins);
  // an unsaved look is undone when you leave the Appearance page
  const nav = useNavigation({
    printers,
    sourceModels,
    bundles,
    projects,
    bundleTitle,
    pluginName: (id) => [...plugins.builtin, ...plugins.plugins].find((p) => p.id === id)?.page?.menu || id,
    onLeave: (to) => {
      sending.forget(); // a plugin's page opened from the menu starts at its own page again
      if (to !== "appearance") settings.appearance.discard();
    },
  });
  const compare = useCompare(versionIndex);
  // on a phone the menu is a drawer, opened from the button at the left of the top bar
  const phone = usePhone();
  const [menuOpen, setMenuOpen] = useState(false);
  const gap = phone ? 12 : 24; // the space around a page

  if (!ready) return problem ? <ReconnectingPage problem={problem} onRetry={refresh} /> : <LoadingPage />;

  const page = <SectionPage section={nav.section} nav={nav} compare={compare} settings={settings} plugins={plugins} pluginTarget={sending.target} />;
  // a plugin's page, or a printer's own web page, fills the space under the top bar, and scrolls itself
  const fills = nav.fillsPage || (PLUGIN_SECTION.test(nav.section) && nav.section !== pluginSection(STREAM_CONTROL));
  return (
    <EnergyPricesContext.Provider value={settings.energy.prices}>
    <SendFilesContext.Provider value={sending.sendFilesWith(nav.goTo)}>
    <OpenPrinterUiContext.Provider value={nav.openPrinterUi}>
    <div
      style={{
        ...ui,
        display: "flex",
        height: phone ? "100dvh" : "100vh", // a phone's own address bar comes and goes; dvh is what's left beside it
        background: c.bg,
        color: c.textPrimary,
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');
        * { box-sizing: border-box; }
      `}</style>

      <Sidebar
        current={nav.section}
        counts={{ models: sourceModels.length, projects: projects.length, printers: printers.length }}
        plugins={plugins.withPages}
        onOpen={nav.goTo}
        phone={phone}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      />

      {/* Main */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        {problem && <ReconnectingBar problem={problem} onRetry={refresh} />}
        <TopBar nav={nav} phone={phone} menuOpen={menuOpen} onOpenMenu={() => setMenuOpen(true)} printers={printers} refreshPrinters={refreshPrinters} />
        {fills ? (
          <div style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>{page}</div>
        ) : (
          <div style={{ padding: gap, paddingBottom: compare.selection.length > 0 ? 80 : gap, overflow: "auto", flex: 1 }}>
            {page}
          </div>
        )}
      </div>

      <CompareTray selection={compare.selection} onRemove={compare.remove} onClear={compare.clear} onCompare={compare.show} />

      {compare.open && (
        <Modal title="Compare 3MF files" onClose={compare.close} width={1500}>
          <DiffView left={compare.open[0]} right={compare.open[1]} />
        </Modal>
      )}
    </div>
    </OpenPrinterUiContext.Provider>
    </SendFilesContext.Provider>
    </EnergyPricesContext.Provider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AccessGate>
        {({ signIns }) => (
          <DataProvider>
            <FarmhandApp signIns={signIns} />
          </DataProvider>
        )}
      </AccessGate>
    </ErrorBoundary>
  );
}
