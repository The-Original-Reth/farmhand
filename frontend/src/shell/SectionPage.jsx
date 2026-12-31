import { c, fs, ui } from "../theme.js";
import { ModelsSection } from "../models/ModelsSection.jsx";
import { ProjectsSection } from "../projects/ProjectsSection.jsx";
import { PrintersSection } from "../printers/PrintersSection.jsx";
import { PowerSection } from "../power/PowerSection.jsx";
import { FarmCostSection } from "../farmcost/FarmCostSection.jsx";
import { StatsSection } from "../stats/StatsSection.jsx";
import { ReportsSection } from "../reports/ReportsSection.jsx";
import { MonitorSection } from "../monitor/MonitorSection.jsx";
import { StorageSection } from "../storage/StorageSection.jsx";
import { ToolsSection } from "../tools/ToolsSection.jsx";
import { PluginsSection } from "../plugins/PluginsSection.jsx";
import { PluginPage } from "../plugins/PluginPage.jsx";
import { StreamControlSection } from "../streamControl/StreamControlSection.jsx";
import { AppearancePage } from "./pages.jsx";
import { PLUGIN_SECTION, pluginSection } from "./useNavigation.js";

export const STREAM_CONTROL = "stream-control"; // the plugin built into Farmhand: its page is Farmhand's own, not a plugin's iframe

// The page of the section open now
export function SectionPage({ section, nav, compare, settings, plugins, pluginTarget }) {
  const { appearance, energy, farmCost, monitor, modelSort, printerSort, saveState, tools } = settings;
  const comparing = { compareSelection: compare.selection, toggleCompareSelect: compare.toggle };
  const pluginId = section.match(PLUGIN_SECTION)?.[1];
  if (pluginId === STREAM_CONTROL) {
    return <StreamControlPage nav={nav} plugins={plugins} />;
  }
  if (pluginId) {
    return (
      <PluginPage
        pluginId={pluginId}
        plugin={plugins.withPages.find((p) => p.id === pluginId)}
        // files sent to it ("Send to <plugin>"): its page opened at its send_files path, with them in the address
        target={pluginTarget?.id === pluginId ? pluginTarget : null}
        loaded={plugins.loaded}
        onRetry={plugins.refresh}
        onOpenPlugins={() => nav.goTo("plugins")}
      />
    );
  }
  switch (section) {
    case "printers":
      return (
        <PrintersSection path={nav.printers.path} setPath={nav.printers.setPath} {...comparing} sort={printerSort.value} onSortChange={printerSort.change} />
      );
    case "models":
      return (
        <ModelsSection path={nav.models.path} setPath={nav.models.setPath} {...comparing} sort={modelSort.value} onSortChange={modelSort.change} />
      );
    case "projects":
      return (
        <ProjectsSection
          path={nav.projects.path}
          setPath={nav.projects.setPath}
          onOpenModel={(modelId) => nav.open("models", { modelId })}
          onOpenPrinter={(printerId) => nav.open("printers", { printerId })}
        />
      );
    case "farm-cost":
      return <FarmCostSection order={farmCost.order} onOrder={farmCost.changeOrder} />;
    case "stats":
      return <StatsSection />;
    case "reports":
      return <ReportsSection />;
    case "power":
      return <PowerSection prices={energy.prices} onEnergyPrice={energy.changePrice} onMonthPrice={energy.changeMonthPrice} saveState={saveState} />;
    case "monitor":
      return <MonitorSection order={monitor.order} hidden={monitor.hidden} onSave={monitor.saveOrder} maxZoom={monitor.maxZoom} onMaxZoom={monitor.changeMaxZoom} />;
    case "tools":
      return <ToolsSection links={tools.links} onSave={tools.save} />;
    case "plugins":
      return <PluginsSection plugins={plugins.plugins} builtin={plugins.builtin} onChanged={plugins.refresh} onOpenPage={(id) => nav.goTo(pluginSection(id))} />;
    case "appearance":
      return (
        <AppearancePage
          appearance={appearance.shown}
          saved={appearance.saved}
          onChange={appearance.change}
          onSave={appearance.save}
          onDiscard={appearance.discard}
          saveState={saveState}
        />
      );
    default:
      return (
        <StorageSection
          onSettingsRestored={settings.loadServerConfig}
          plugins={plugins.plugins}
          onOpenPluginPage={(id) => nav.goTo(pluginSection(id))}
          onOpenPlugins={() => nav.goTo("plugins")}
        />
      );
  }
}

// Stream control is built into Farmhand: its own page, while it's switched on
function StreamControlPage({ nav, plugins }) {
  const on = plugins.builtin.find((p) => p.id === STREAM_CONTROL)?.enabled;
  if (!on) {
    return (
      <div data-testid="stream-control-off" style={{ ...ui, fontSize: fs(13), color: c.textMuted }}>
        {plugins.loaded ? (
          <>
            Stream control is switched off.{" "}
            <button type="button" onClick={() => nav.goTo("plugins")} style={{ ...ui, fontSize: fs(13), background: "none", border: "none", padding: 0, color: c.amber, textDecoration: "underline", cursor: "pointer" }}>
              Switch it on on the Plugins page
            </button>{" "}
            to use it.
          </>
        ) : "Loading…"}
      </div>
    );
  }
  return <StreamControlSection onOpenPlugin={(id) => nav.goTo(pluginSection(id))} onOpenPlugins={() => nav.goTo("plugins")} />;
}
