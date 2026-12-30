// Every part's routes, in the order they're added: each gets the helpers of core.js and of the parts before it (ctx),
// so a part comes after those whose helpers it uses. server.js and scripts/check-mock.mjs both use this list.
import { accessRoutes } from "./access.js";
import { projectsRoutes } from "./projects.js";
import { printersRoutes } from "./printers.js";
import { libraryRoutes } from "./library.js";
import { printingRoutes } from "./printing.js";
import { camerasRoutes } from "./cameras.js";
import { costsRoutes } from "./costs.js";
import { saveLocationRoutes } from "./saveLocation.js";
import { maintenanceRoutes } from "./maintenance.js";
import { statsRoutes } from "./stats.js";
import { reportsRoutes } from "./reports.js";
import { settingsRoutes } from "./settings.js";
import { filesRoutes } from "./files.js";
import { pluginsRoutes } from "./plugins.js";
import { streamControlRoutes } from "./streamControl.js";
import { backupsRoutes } from "./backups.js";

export const ROUTE_PARTS = [
  accessRoutes, projectsRoutes, printersRoutes, libraryRoutes, printingRoutes, camerasRoutes, costsRoutes, saveLocationRoutes,
  maintenanceRoutes, statsRoutes, reportsRoutes, settingsRoutes, filesRoutes, pluginsRoutes, streamControlRoutes, backupsRoutes,
];

// the farm and its helpers, with every part's routes added (ctx.routes)
export function withRoutes(ctx) {
  for (const add of ROUTE_PARTS) Object.assign(ctx, add(ctx));
  return ctx;
}
