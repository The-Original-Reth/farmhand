import { useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Cable, Lock, Printer, ScanSearch, StickyNote, Wifi, Wrench } from "lucide-react";
import { c, fs, ui } from "../theme.js";
import { headerButton, monoText, toolButton, uiText } from "../styles.js";
import { useData } from "../data.jsx";
import { useRowKeys } from "../hooks/useRowKeys.js";
import { usePhone } from "../hooks/useMediaQuery.js";

import { Modal } from "../components/common/dialogs.jsx";
import { Badge, Row } from "../components/common/ui.jsx";
import { nameCollator } from "../lib/order.js";
import { AddPrinterForm } from "./PrinterForms.jsx";
import { ScanPrintersDialog } from "./ScanPrintersDialog.jsx";
import { PRINTER_SORTS } from "./printerSort.js";
import { WebUiButton } from "./PrinterWebUi.jsx";
import { notesHint } from "../lib/format.js";

const SORTS = PRINTER_SORTS; // the columns the list sorts by

// IP addresses in number order (10.0.6.9 before 10.0.6.21); anything else after them, by its text
const ipKey = (ip) => {
  const parts = /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? ip.split(".").map(Number) : null;
  return parts ? parts.reduce((n, x) => n * 256 + x, 0) : null;
};
function compareIp(a, b) {
  const x = ipKey(a), y = ipKey(b);
  if (x !== null && y !== null) return x - y;
  if (x !== null || y !== null) return x !== null ? -1 : 1;
  return nameCollator.compare(a, b);
}

// The printers in the chosen order. Ones without the value sorted by (no wireless IP, say) go last either way, and
// ties go by name.
function sorted(printers, { key, dir }) {
  const sign = dir === "desc" ? -1 : 1;
  const byName = (a, b) => nameCollator.compare(a.name, b.name);
  return [...printers].sort((a, b) => {
    if (key === "name") return sign * byName(a, b);
    const x = a[key] || "", y = b[key] || "";
    if (!x || !y) return x === y ? byName(a, b) : x ? -1 : 1;
    const d = key === "kind" ? nameCollator.compare(x, y) : compareIp(x, y);
    return d ? sign * d : byName(a, b);
  });
}
const COLUMNS = "1fr 1fr 120px 140px 140px 90px"; // name, type, web UI, wired IP, wireless IP, status

// Every printer, in the order chosen by its column headings (`sort`, saved with the settings: onSortChange), with
// "Add printer"
export function PrinterList({ setPath, sort: printerSort, onSortChange }) {
  const { printers, bundlesForPrinter } = useData();
  const [addPrinterOpen, setAddPrinterOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const listKeys = useRowKeys();
  const phone = usePhone(); // a card per printer, rather than a row of columns
  // a column's arrow: the first click sorts by it A→Z (or low to high), the next reverses it
  const sortBy = (key) => onSortChange({ key, dir: printerSort.key === key && printerSort.dir === "asc" ? "desc" : "asc" });

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 14 }}>
        <button onClick={() => setScanOpen(true)} style={toolButton(13)} title="Find Klipper and Prusa printers on your network that aren't in Farmhand yet">
          <ScanSearch size={13} />
          Scan network
        </button>
        <button
          onClick={() => setAddPrinterOpen(true)}
          style={toolButton(13)}
        >
          <Printer size={13} />
          Add printer
        </button>
      </div>
      {scanOpen && (
        <Modal title="Scan the network for printers" width={640} closeOnBackdrop={false} onClose={() => setScanOpen(false)}>
          <ScanPrintersDialog onClose={() => setScanOpen(false)} />
        </Modal>
      )}
      {addPrinterOpen && (
        <Modal title="Add printer" onClose={() => setAddPrinterOpen(false)}>
          <AddPrinterForm onClose={() => setAddPrinterOpen(false)} />
        </Modal>
      )}
      <div {...listKeys} style={{ border: `1px solid ${c.border}`, borderRadius: 4, overflow: "hidden" }}>
        {/* the column headings; on a phone, just the ones that sort, in a line above the cards */}
        <div
          data-testid="printer-list-heading"
          style={{
            ...(phone
              ? { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px" }
              : { display: "grid", gridTemplateColumns: COLUMNS }),
            padding: phone ? "8px 12px" : "8px 16px",
            fontSize: fs(12),
            color: c.textFaint,
            borderBottom: `1px solid ${c.border}`,
            background: c.panelAlt,
          }}
        >
          {phone && <span>Sort by</span>}
          <SortHeading id="name" sort={printerSort} onSort={sortBy} />
          <SortHeading id="kind" sort={printerSort} onSort={sortBy} />
          {!phone && <div>Web UI</div>}
          <SortHeading id="wired" sort={printerSort} onSort={sortBy} />
          <SortHeading id="wireless" sort={printerSort} onSort={sortBy} />
          {!phone && <div>Status</div>}
        </div>
        {sorted(printers, printerSort).map((p) => {
          const bCount = bundlesForPrinter(p.id).length;
          const name = (
            <div style={uiText(14, c.heading, { display: "flex", alignItems: "center", gap: 8, flexWrap: phone ? "wrap" : undefined })}>
              <Printer size={15} color={c.textFaint} />
              {p.name}
              {bCount > 0 && <Lock size={12} color={c.textFaint} />}
              {p.notes && (
                <span data-testid="printer-has-notes" title={notesHint(p.notes)} style={{ display: "flex" }}>
                  <StickyNote size={13} color={c.textFaint} />
                </span>
              )}
              {p.service.state === "due" && (
                <span data-testid="printer-service-due" title={`${Math.floor(p.service.hoursSince).toLocaleString()} print hours since the last service`}>
                  <Badge tone="danger">
                    <Wrench size={11} />
                    {p.service.intervalHours.toLocaleString()} h service due
                  </Badge>
                </span>
              )}
            </div>
          );
          const kind = <div style={uiText(13, c.textMuted)}>{p.kind}</div>;
          const wired = (
            <div style={monoText(12, p.wired ? c.textPrimary : c.textFaint, { display: "flex", alignItems: "center", gap: 6 })}>
              {p.wired && <Cable size={12} color={c.teal} />}
              {p.wired || "—"}
            </div>
          );
          const wireless = (
            <div style={monoText(12, p.wireless ? c.heading : c.textFaint, { display: "flex", alignItems: "center", gap: 6 })}>
              {p.wireless && <Wifi size={12} color={c.textFaint} />}
              {p.wireless || "—"}
            </div>
          );
          const status = p.decommissioned ? <Badge>decommissioned</Badge> : <Badge tone="green">active</Badge>;
          return (
            <Row key={p.id} role="group" aria-label={`${p.name}, ${p.kind}. Enter opens its page`} onClick={() => setPath([{ label: "Printers" }, { printerId: p.id }])}>
              {phone ? (
                // a card: the name and status, the type, then the addresses with the web UI button
                <div data-testid="printer-card" style={{ display: "flex", flexDirection: "column", gap: 6, width: "100%", minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                    {name}
                    <div style={{ flexShrink: 0 }}>{status}</div>
                  </div>
                  {kind}
                  <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px 14px" }}>
                    {p.wired && wired}
                    {p.wireless && wireless}
                    <div style={{ marginLeft: "auto" }}>
                      <WebUiButton printer={p} orDash={false} style={{ ...headerButton(), height: 32 }} />
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: COLUMNS, width: "100%", alignItems: "center" }}>
                  {name}
                  {kind}
                  <div>
                    <WebUiButton printer={p} />
                  </div>
                  {wired}
                  {wireless}
                  <div>{status}</div>
                </div>
              )}
            </Row>
          );
        })}
      </div>
    </div>
  );
}

// A column heading that sorts the list by it: its arrow shows which way, or that it can (when another column is used)
function SortHeading({ id, sort, onSort }) {
  const label = SORTS[id];
  const on = sort.key === id;
  const words = id === "name" || id === "kind" ? ["A→Z", "Z→A"] : ["low to high", "high to low"];
  const now = on ? (sort.dir === "asc" ? words[0] : words[1]) : null;
  return (
    <button
      data-testid={`printer-sort-${id}`}
      onClick={() => onSort(id)}
      title={on ? `Sorted ${now}. Click to reverse` : `Sort by ${label.toLowerCase().replace("ip", "IP")}`}
      aria-label={on ? `${label}, sorted ${now}. Click to reverse` : `Sort by ${label}`}
      style={{
        display: "flex", alignItems: "center", gap: 4, background: "none", border: "none", padding: 0, cursor: "pointer",
        color: on ? c.textMuted : c.textFaint, ...ui, fontSize: fs(12), justifySelf: "start",
      }}
    >
      {label}
      {!on ? <ArrowUpDown size={12} style={{ opacity: 0.6 }} /> : sort.dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
    </button>
  );
}
