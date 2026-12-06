// Preview images and downloads, and a picture document shown full size.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES } from "../data.js";

// A project picture document as the real /view sends it (projects/pictures.js lists the same endings)
const PICTURE_TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml",
};
// the sample SVG: a logo (an <img> shows it; nothing in an SVG runs there)
const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240" width="400" height="240">
<rect width="400" height="240" rx="24" fill="#0E5A7A"/><circle cx="96" cy="120" r="56" fill="#F2C230"/>
<path d="M150 150 C 200 70, 280 70, 330 120 L 350 100 L 345 150 L 300 140 L 320 125 C 280 95, 220 100, 170 160 Z" fill="#E6E8EA"/>
<text x="200" y="210" font-family="sans-serif" font-size="26" text-anchor="middle" fill="#FFFFFF">Aquarium shop</text></svg>`;

export function filesRoutes(ctx) {
  const { fail404, fileVersion, model, png, version } = ctx;

  // ------------------------------------------------------------------ files: preview images and downloads
  const fileRoutes = [
    [/^\/bundles\/versions\/(\d+)\/thumbnail$/, (m) => png(version(m[1]).v.thumb)],
    [/^\/source-models\/(\d+)\/versions\/(\d+)\/thumbnail$/, (m) => png(model(m[1]).versions.find((v) => v.version === Number(m[2]))?.thumb)],
    [/^\/projects\/(\d+)\/(doc|cad|stl|threemf)\/(\d+)\/versions\/(\d+)\/preview$/, (m) => {
      const v = fileVersion(m[1], m[2], m[3], m[4]);
      return v.gone ? null : png(v.thumb); // a file that's gone: its preview can't be read either (as on a share that's offline)
    }],
  ];
  const downloadRoutes = [
    [/^\/bundles\/versions\/(\d+)\/download\/(3mf|gcode)$/, (m) => [version(m[1]).v.filename.replace(/\.3mf$/, m[2] === "gcode" ? ".gcode" : ".3mf")]],
    [/^\/source-models\/(\d+)\/versions\/(\d+)\/download$/, (m) => [model(m[1]).name]],
    [/^\/projects\/(\d+)\/(doc|cad|stl|threemf)\/(\d+)\/versions\/(\d+)\/download$/, (m) => [fileVersion(m[1], m[2], m[3], m[4]).filename]],
    [/^\/projects\/(\d+)\/threemf\/(\d+)\/versions\/(\d+)\/gcode$/, (m) => [fileVersion(m[1], "threemf", m[2], m[3]).gcode || fail404("No G-code")]],
  ];
  // A project file version opened in the browser, when it's a picture: { body, type }, the sample picture (or, for
  // one uploaded here, its stand-in preview); a 404 as the real one answers when its file is gone; null: not a picture
  const viewPicture = (v) => {
    const type = PICTURE_TYPES[(v.filename.match(/\.([^.]+)$/)?.[1] || "").toLowerCase()];
    if (!type) return null;
    if (v.gone) fail404("That file isn't available right now. If it's stored on a network share, check that the share is mounted and reachable.");
    if (type === "image/svg+xml") return { body: SAMPLE_SVG, type };
    if (v.sample) return { body: readFileSync(join(FIXTURES, "pictures", v.sample)), type };
    return { body: png(v.thumb || "stl-frog-keychain"), type: "image/png" };
  };
  return { fileRoutes, downloadRoutes, viewPicture };
}
