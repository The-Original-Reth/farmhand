import { Menu } from "lucide-react";
import { MaintenanceBanner } from "../printers/MaintenanceBanner.jsx";
import { c, fixed, fs, ui } from "../theme.js";
import { Crumb } from "./pages.jsx";
import { pluginSection } from "./useNavigation.js";

// The bar over every page: where you are, and what needs seeing to. On a phone, the button that opens the menu too.
export function TopBar({ nav, phone, menuOpen, onOpenMenu, printers, refreshPrinters }) {
  return (
    <div
      style={{
        padding: phone ? "10px 12px" : "16px 24px",
        borderBottom: `1px solid ${c.border}`,
        display: "flex",
        alignItems: "center",
        justifyContent: phone ? "flex-start" : "space-between",
        flexWrap: phone ? "wrap" : undefined,
        gap: phone ? 10 : undefined,
        position: "relative",
      }}
    >
      {phone && (
        <button
          type="button" data-testid="menu-open" onClick={onOpenMenu} aria-label="Open the menu" aria-expanded={menuOpen}
          style={{ background: "none", border: `1px solid ${c.border}`, borderRadius: 4, padding: 6, cursor: "pointer", display: "flex", flexShrink: 0 }}
        >
          <Menu size={20} color={c.textMuted} />
        </button>
      )}
      <Crumb items={nav.crumbs()} onJump={nav.jumpTo} />
      {/* the middle of the top bar (below the path on a phone): printers whose service is due, on every page, and on
          the Stream plugin's page the warning that the cameras see what the printers' panels reflect */}
      <div
        style={phone
          ? { width: "100%", display: "flex", flexDirection: "column", gap: 4 }
          : { position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", maxWidth: "50%",
              display: "flex", flexDirection: "column", alignItems: "center", gap: 2, textAlign: "center" }}
      >
        <MaintenanceBanner
          printers={printers}
          refreshPrinters={refreshPrinters}
          onOpenPrinter={(printerId) => nav.open("printers", { printerId })}
          phone={phone}
        />
        {nav.section === pluginSection("stream") && <div
          data-testid="panels-warning"
          style={{
            ...(phone ? { fontSize: fs(14) } : { whiteSpace: "nowrap", fontSize: fs(17) }),
            pointerEvents: "none", ...ui, fontWeight: 700, color: fixed.voronRed, letterSpacing: 0.3,
          }}
        >
          WARNING Panels are reflective. Put on pants.
        </div>}
      </div>
    </div>
  );
}
