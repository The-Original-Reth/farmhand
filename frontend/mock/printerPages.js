// Stand-ins for the printers' own web pages (Mainsail, Fluidd, PrusaLink), so showing one inside Farmhand can be tried
// in the mockup. A sample printer's `webPage` (data.js) is one of these, in place of http://<its IP>/:
//   /mock-printer-page/ok/<name>/      a page that may be framed: what a stock Mainsail, Fluidd or PrusaLink does
//   /mock-printer-page/refuses/<name>/ the same, sent with X-Frame-Options: DENY and CSP frame-ancestors 'none', as a
//                                      printer whose web server is set to refuse being shown inside another page
//   /mock-printer-page/silent/<name>/  never answers, as a printer that's off or a wrong address that hangs
//   /mock-printer-page/slow/<name>/    answers after 25 seconds, after Farmhand has said it didn't load (no sample
//                                      printer uses it: give one it as its PrusaLink address to try it)
// They're the printer's side, not Farmhand's, so they keep their own plain colours.
const PAGE = /^\/mock-printer-page\/(ok|refuses|silent|slow)\/([A-Za-z]+)\/?/;

export function printerPageRequest(req, res) {
  const m = req.url.match(PAGE);
  if (!m) return false;
  const [, how, name] = m;
  if (how === "silent") {
    req.on("close", () => res.end()); // held open until the browser gives up
  } else if (how === "slow") {
    const later = setTimeout(() => answer(res, req.url, name, false), 25000);
    req.on("close", () => clearTimeout(later));
  } else {
    answer(res, req.url, name, how === "refuses");
  }
  return true;
}

function answer(res, url, name, refuses) {
  if (refuses) {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>
<style>body{margin:0;font:14px system-ui,sans-serif;background:#1e1e1e;color:#e0e0e0}header{padding:12px 18px;background:#2b2b2b;
border-bottom:1px solid #444;font-weight:600}main{padding:18px;line-height:1.6}code{color:#9cdcfe}</style></head>
<body><header>${name} (mockup stand-in)</header><main>
<p>This stands in for the printer's own ${name} page. A real one shows the printer's temperatures, its files, the console
and its camera here.</p><p>Served from <code>${url}</code>${refuses ? ", refusing to be shown inside another page" : ""}.</p>
</main></body></html>`);
}
