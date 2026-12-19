import { createContext, useContext } from "react";

// A printer's own web page: PrusaLink for a Prusa reached that way, Mainsail or Fluidd for a Klipper one (whichever
// Farmhand found it runs). { url, name }, or null when Farmhand has no address for it. Used by the Mainsail / Fluidd /
// PrusaLink buttons and the links on Monitor's cameras.
// What a Prusa printer is reached through, by name: "PrusaLink", or the plugin it's connected through ("Prusa Connect")
export const prusaVia = (printer) => (printer.statusFrom ? printer.statusFromName || "Prusa Connect" : "PrusaLink");

// The web page a Klipper printer runs, by name, for buttons and wording: "Mainsail" or "Fluidd"
export const klipperUi = (printer) => printer?.webUi || "Mainsail";

export function webUiOf(printer) {
  // connected through a plugin (Prusa Connect): its page there, never its PrusaLink
  if (printer.statusFrom) return printer.statusLink ? { url: printer.statusLink, name: printer.statusFromName || "Prusa Connect" } : null;
  const prusa = printer.connectionType === "prusalink";
  const url = prusa ? printer.prusalinkUrl : printer.mainsailUrl;
  return url ? { url, name: prusa ? "PrusaLink" : klipperUi(printer) } : null;
}

// Opening a printer's web page inside Farmhand (the "printer's own page" step under it on the Printers page): App
// provides the function, (printerId) => void; without it (null) the buttons only open a new window.
export const OpenPrinterUiContext = createContext(null);
export const useOpenPrinterUi = () => useContext(OpenPrinterUiContext);

// Whether the browser will refuse to show `url` inside this page as mixed content: Farmhand served over HTTPS and the
// printer over plain HTTP. (Browsers let an http://localhost page through, but no printer is on localhost.)
export function blockedAsMixedContent(url, page = window.location) {
  if (page.protocol !== "https:") return false;
  try {
    return new URL(url, page.href).protocol === "http:";
  } catch {
    return false;
  }
}
