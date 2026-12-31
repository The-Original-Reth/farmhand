// A small PDF writer for reports made in the browser (the Reports page's Download PDF): pages of text, lines and filled
// boxes in the two fonts every PDF reader has built in (Helvetica and Helvetica-Bold), so nothing is embedded and
// no library is needed. Text is WinAnsi (Latin-1 and a few more): a character outside it is printed as "?".
//
//   const doc = new Pdf({ width: 842, height: 595 });   // points (1/72 inch); A4 landscape
//   doc.text(36, 50, "Hello", { size: 12, bold: true, color: "#1A1D21", align: "left" });  // y down from the top
//   doc.rect(36, 60, 100, 20, "#EEF1F4"); doc.line(36, 80, 136, 80, "#C9CED4", 0.5);
//   doc.addPage(); doc.pages; doc.page = 0;  // draw on an earlier page (page numbers, once all are made)
//   const blob = doc.blob();

// Each character's width in thousandths of the type size (Adobe's metrics for the two fonts), ASCII 32 to 126
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611,
  611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
// WinAnsi's characters beyond Latin-1 that reports use: [code, regular width, bold width]
const EXTRA = {
  "—": [0x97, 1000, 1000], // — (a figure that isn't known)
  "–": [0x96, 556, 556], // –
  "…": [0x85, 1000, 1000], // …
  "’": [0x92, 222, 278], // ’
  "‘": [0x91, 222, 278], // ‘
  "“": [0x93, 333, 500], // “
  "”": [0x94, 333, 500], // ”
  "•": [0x95, 350, 350], // •
  "€": [0x80, 556, 556], // €
};
// Characters toLocaleString() may put in numbers that WinAnsi lacks
const SWAP = { " ": " ", " ": " ", "−": "-", "≈": "~" };

// A string as WinAnsi bytes (one character each) and its width at size 1000
function encode(text, bold) {
  const widths = bold ? BOLD : REGULAR;
  let out = "";
  let width = 0;
  for (const raw of String(text)) {
    const ch = SWAP[raw] ?? raw;
    const code = ch.codePointAt(0);
    if (code >= 32 && code <= 126) {
      out += ch;
      width += widths[code - 32];
    } else if (EXTRA[ch]) {
      out += String.fromCharCode(EXTRA[ch][0]);
      width += EXTRA[ch][bold ? 2 : 1];
    } else if (code >= 160 && code <= 255) {
      out += ch; // Latin-1 letters (é, ü, ñ...) are the same in WinAnsi; about the width of a lower-case letter
      width += 556;
    } else {
      out += "?";
      width += widths["?".charCodeAt(0) - 32];
    }
  }
  return { bytes: out, width };
}

const num = (v) => (Math.round(v * 100) / 100).toString();
// "#1A1D21" as the fill or stroke colour operator's three numbers
const rgb = (hex) => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => num(parseInt(h.slice(i, i + 2), 16) / 255)).join(" ");
};
const escape = (bytes) => bytes.replace(/[\\()]/g, (c) => `\\${c}`).replace(/\r/g, "\\r").replace(/\n/g, "\\n");

export class Pdf {
  constructor({ width = 842, height = 595 } = {}) {
    this.width = width;
    this.height = height;
    this.pages = [];
    this.addPage();
  }

  addPage() {
    this.pages.push([]);
    this.page = this.pages.length - 1;
  }

  // How wide `text` is at `size` points
  measure(text, size, bold = false) {
    return (encode(text, bold).width * size) / 1000;
  }

  // `text` cut short with "…" to fit `width` points
  fit(text, width, size, bold = false) {
    const s = String(text);
    if (this.measure(s, size, bold) <= width) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.measure(`${s.slice(0, mid).trimEnd()}…`, size, bold) <= width) lo = mid;
      else hi = mid - 1;
    }
    return `${s.slice(0, lo).trimEnd()}…`;
  }

  // `text` broken into lines no wider than `width`, at spaces
  wrap(text, width, size, bold = false) {
    const lines = [];
    let line = "";
    for (const word of String(text).split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && this.measure(next, size, bold) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }

  // Text whose baseline is `y` points down from the top; align "left" (x is its start), "right" (x is its end) or "center"
  text(x, y, text, { size = 10, bold = false, color = "#000000", align = "left" } = {}) {
    const { bytes, width } = encode(text, bold);
    const w = (width * size) / 1000;
    const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    this.pages[this.page].push(`BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${rgb(color)} rg ${num(left)} ${num(this.height - y)} Td (${escape(bytes)}) Tj ET`);
  }

  // A filled box, its top-left corner `y` points down from the top
  rect(x, y, w, h, fill) {
    this.pages[this.page].push(`${rgb(fill)} rg ${num(x)} ${num(this.height - y - h)} ${num(w)} ${num(h)} re f`);
  }

  line(x1, y1, x2, y2, color = "#000000", width = 0.5) {
    this.pages[this.page].push(`${rgb(color)} RG ${num(width)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
  }

  // The finished file (title: shown by PDF readers in their title bar)
  blob(title = "") {
    const objects = []; // each object's body, numbered from 1
    const add = (body) => objects.push(body); // its number: push answers the new length
    const catalog = add(null);
    const pagesId = add(null);
    const regular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const kids = this.pages.map((ops) => {
      const stream = ops.join("\n");
      const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Contents ${content} 0 R /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> >>`);
    });
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const info = add(`<< /Title (${escape(encode(title, false).bytes)}) /Producer (Farmhand) >>`);

    let out = "%PDF-1.4\n%âãÏÓ\n";
    const offsets = objects.map((body, i) => {
      const at = out.length;
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    // every character is one byte (WinAnsi), so the offsets above are byte offsets
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return new Blob([bytes], { type: "application/pdf" });
  }
}
