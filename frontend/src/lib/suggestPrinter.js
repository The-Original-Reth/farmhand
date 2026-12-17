// Which of the farm's printers a 3MF from an unknown printer most likely belongs to, or a printer that may be another's
// printer profile: one with a printer profile by that preset's name, else the one whose name (or type) is in the profile's
// name ("Snapmaker U1" in "Snapmaker U1 (0.4 nozzle) - MattMires"), the longest name first. null when none fits, or
// two fit as well.
const words = (text) => ` ${String(text || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

const only = (list) => (list.length === 1 ? list[0] : null);

export function suggestPrinter(printers, profileName, presetName = null) {
  const wanted = [profileName, presetName].filter(Boolean);
  if (!wanted.length) return null;
  const byProfile = printers.filter((p) => p.subPrinters.some((s) => wanted.includes(s.name) || (s.aliases || []).some((a) => wanted.includes(a))));
  if (byProfile.length) return only(byProfile);
  const inProfile = words(profileName);
  for (const field of ["name", "kind"]) {
    const fits = printers.filter((p) => words(p[field]).trim().length > 1 && inProfile.includes(words(p[field])));
    const longest = Math.max(0, ...fits.map((p) => words(p[field]).length));
    const found = only(fits.filter((p) => words(p[field]).length === longest));
    if (fits.length) return found;
  }
  return null;
}
