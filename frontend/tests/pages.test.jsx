// Every page of the menu opens on the sample farm and shows what it's for, with nothing going wrong on the way.
import { afterEach, beforeEach, expect, test } from "vitest";
import { openAt, watchErrors } from "./open.jsx";

let noErrors;
beforeEach(() => { noErrors = watchErrors(); });
afterEach(() => noErrors());

test.each([
  ["/", ["Upload 3MF", "Flexi-Starfish.stl", "MMMini_GreatWhiteShark_v01.stl"]],
  ["/models", ["Upload 3MF", "Flexi-Starfish.stl"]],
  ["/projects", ["New project", "Aquarium shop order", "Frog keychains for the fair"]],
  ["/printers", ["Add printer", "V2 BOG", "Core One", "decommissioned"]],
  ["/power", ["VT 1190", "kWh", "Whole farm"]],
  ["/farm-cost", ["Filament:", "Electricity:", "VT 1190"]],
  ["/stats", ["Utilization is printing time", "Farmhand's copy of the print histories"]],
  ["/monitor", ["Max zoom", "Save layout", "V2 BOG · rear"]],
  ["/tools", ["Klipper documentation"]],
  ["/reports", ["The same figures as the Statistics, Farm cost and Power pages"]],
  ["/settings", ["Load all settings", ".farmhand-storage"]],
  ["/plugins", ["It may:", "Stream control"]],
  ["/appearance", ["Violet", "Text size", "Reset to defaults"]],
  ["/plugin/stream-control", ["Stream control is switched off."]],
  ["/plugin/stream", ["WARNING Panels are reflective."]],
])("%s", async (address, shows) => {
  const { container } = await openAt(address);
  for (const text of shows) expect(container.textContent).toContain(text);
});
