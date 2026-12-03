// src/js/admin/xlsx.js
// Minimal Excel (.xlsx) and CSV writer for the accountant export: one sheet per
// tab, bold frozen header row, numbers as numbers (2 decimals for money).
// An .xlsx file is a ZIP of XML parts; fflate does the zipping.
import { strToU8, zipSync } from "fflate";

const xmlEsc = (s) =>
  String(s ?? "")
    // characters XML 1.0 does not allow
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const colName = (i) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Excel sheet names: max 31 chars, none of []:*?/\ */
export const sheetName = (s) => String(s).replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || "Sheet";

/**
 * tab: { name, columns: [{ key, label, type: "money"|"number"|"text"|"date", width }], rows: [{...}] }
 * Money cells get style 2 (#,##0.00); header row style 1 (bold).
 */
function sheetXml(tab) {
  const cols = tab.columns;
  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');
  out.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
  out.push("<cols>");
  cols.forEach((c, i) => out.push(`<col min="${i + 1}" max="${i + 1}" width="${c.width || (c.type === "money" || c.type === "number" ? 14 : 22)}" customWidth="1"/>`));
  out.push("</cols><sheetData>");
  const cell = (ref, v, type, style) => {
    if (v === null || v === undefined || v === "") return "";
    if ((type === "money" || type === "number") && typeof v === "number" && isFinite(v)) {
      return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${v}</v></c>`;
    }
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
  };
  out.push(`<row r="1">${cols.map((c, i) => cell(`${colName(i)}1`, c.label, "text", 1)).join("")}</row>`);
  tab.rows.forEach((r, ri) => {
    const n = ri + 2;
    const bold = r.__bold ? 1 : 0;
    out.push(
      `<row r="${n}">${cols
        .map((c, i) => cell(`${colName(i)}${n}`, r[c.key], c.type, c.type === "money" ? (bold ? 3 : 2) : bold))
        .join("")}</row>`
    );
  });
  out.push("</sheetData></worksheet>");
  return out.join("");
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
</styleSheet>`;

/** Build the .xlsx bytes for a list of tabs. */
export function buildXlsx(tabs) {
  const names = [];
  for (const t of tabs) {
    let n = sheetName(t.name);
    for (let k = 2; names.includes(n); k++) n = sheetName(`${t.name.slice(0, 27)} ${k}`);
    names.push(n);
  }
  const files = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${tabs
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}</Types>`
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
        .map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${tabs
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}<Relationship Id="rId${tabs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ),
    "xl/styles.xml": strToU8(STYLES),
  };
  tabs.forEach((t, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(t))));
  return zipSync(files, { level: 6 });
}

/** CSV text for one tab (UTF-8 with BOM so Excel reads accents correctly). */
export function buildCsv(tab) {
  const q = (v) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "number" ? String(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [tab.columns.map((c) => q(c.label)).join(",")];
  for (const r of tab.rows) lines.push(tab.columns.map((c) => q(r[c.key])).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** ZIP of named files: { "name.csv": Uint8Array | string }. */
export function buildZip(files) {
  const out = {};
  for (const [name, data] of Object.entries(files)) out[name] = typeof data === "string" ? strToU8(data) : data;
  return zipSync(out, { level: 6 });
}

/** Trigger a download in the browser. */
export function download(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
