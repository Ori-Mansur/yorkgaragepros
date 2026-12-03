/**
 * Phase 8 audit (read-only) of the old York Garage Pros records, from a
 * snapshot (snapshot.cjs) and their PDFs (fetch-pdfs.cjs). Compares every
 * record with the PDF the customer received.
 *   node scripts/migration/ygp-audit.cjs [snapshotLabel]
 * Output: migration-data/ygp/audit.json + audit.txt (git-ignored)
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const label = process.argv[2] || "before-phase8";
const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots", label, "firestore.json"), "utf8"));
const PDF_DIR = path.join(ROOT, "migration-data/ygp/pdfs");
const meta = JSON.parse(fs.readFileSync(path.join(PDF_DIR, "meta.json"), "utf8"));

const num = (s) => Number(String(s).replace(/[^0-9.-]/g, "")) || 0;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cents = (n) => Math.round((Number(n) || 0) * 100);
const norm = (s) => String(s || "").toLowerCase().replace(/[®™–—]/g, "").replace(/\s+/g, " ").trim();
const tsIso = (v) => (v && v.__ts ? new Date(v.__ts[0] * 1000).toISOString() : null);

/** Text of one of our generated PDFs -> fields. */
function parsePdf(txt) {
  const ls = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = { type: "", number: "", date: "", due: "", validUntil: "", paidVia: "", bill: [], items: [], notes: [] };
  out.type = (ls.find((l) => /^(INVOICE|RECEIPT|QUOTE|ESTIMATE)$/.test(l)) || "").toUpperCase();
  const numLine = ls.find((l) => /^(INVOICE|RECEIPT|QUOTE|ESTIMATE) #:/.test(l));
  out.number = numLine ? numLine.split(":")[1].trim() : "";
  const val = (re) => (ls.find((l) => re.test(l)) || "").replace(re, "").trim();
  out.date = val(/^Date:\s*/);
  out.due = val(/^Due Date:\s*/);
  out.validUntil = val(/^Valid Until:\s*/);
  out.paidVia = val(/^PAID VIA:\s*/);
  const iBill = ls.findIndex((l) => /^(BILL TO|CUSTOMER DETAILS|PREPARED FOR|PROPOSAL FOR|CUSTOMER):?$/.test(l));
  const iInfo = ls.findIndex((l) => /^DOCUMENT INFO:?$/.test(l));
  if (iBill >= 0) out.bill = ls.slice(iBill + 1, iInfo > iBill ? iInfo : iBill + 5);
  const iItems = ls.findIndex((l) => /^DESCRIPTION QTY PRICE TOTAL$/.test(l));
  const iSub = ls.findIndex((l) => /^Subtotal:/.test(l));
  // Item lines end with "qty $price $total"; a description may wrap onto earlier lines.
  let buf = [];
  for (const l of ls.slice(iItems + 1, iSub)) {
    const m = l.match(/^(.*?)\s*(\d+(?:\.\d+)?)\s+\$(-?[\d,]+\.\d\d)\s+\$(-?[\d,]+\.\d\d)$/);
    if (!m) {
      buf.push(l);
      continue;
    }
    out.items.push({ desc: [...buf, m[1]].join(" ").trim(), qty: num(m[2]), price: num(m[3]), lineTotal: num(m[4]) });
    buf = [];
  }
  if (buf.length) out.items.push({ desc: buf.join(" "), orphan: true });
  out.subtotal = num(val(/^Subtotal:\s*/));
  const iDisc = ls.findIndex((l) => /^Discount/.test(l));
  const disc = iDisc < 0 ? "" : /:\s*$/.test(ls[iDisc]) ? ls[iDisc] + " " + ls[iDisc + 1] : ls[iDisc];
  out.discountLabel = disc ? disc.replace(/:.*$/, "") : "";
  out.discount = disc ? Math.abs(num(disc.split(":").pop())) : 0;
  const hst = ls.find((l) => /^HST \(/.test(l));
  out.hstShown = !!hst;
  out.hst = hst ? num(hst.split(":").pop()) : 0;
  const tot = ls.find((l) => /^(TOTAL DUE|TOTAL PAID|ESTIMATED TOTAL|TOTAL)\b/.test(l));
  out.totalLabel = tot ? tot.replace(/\s*\$.*$/, "") : "";
  out.total = tot ? num(tot.replace(/^[A-Z ]+/, "")) : null;
  const dep = ls.find((l) => /deposit/i.test(l));
  out.depositText = dep || "";
  const iNotes = ls.findIndex((l) => /^NOTES & REMARKS:?$/.test(l));
  out.notes = iNotes >= 0 ? ls.slice(iNotes + 1) : [];
  out.lines = ls;
  return out;
}

const docs = Object.entries(snap)
  .filter(([p, d]) => /^documents\/[^/]+$/.test(p) && !d.bizId)
  .map(([p, d]) => ({ id: p.split("/")[1], ...d }));

const findings = [];
const add = (id, kind, text) => findings.push({ id, kind, text });
const rows = [];
for (const d of docs) {
  const m = meta[d.id] || {};
  const txtPath = path.join(PDF_DIR, `${d.id}.txt`);
  const pdf = fs.existsSync(txtPath) ? parsePdf(fs.readFileSync(txtPath, "utf8")) : null;
  const items = (d.items || []).map((i) => ({ desc: i.description ?? i.desc ?? i.name ?? "", qty: Number(i.quantity ?? i.qty ?? 1), price: Number(i.price ?? i.unitPrice ?? 0) }));
  const sub = r2(items.reduce((s, i) => s + i.qty * i.price, 0));
  const row = { id: d.id, type: d.type, number: d.number, issueDate: d.issueDate, dueDate: d.dueDate, clientName: d.clientName, createdAtISO: tsIso(d.createdAt), recordItems: items, recordSubtotal: sub, recordDiscount: r2(d.discountValue), pdf: pdf && { ...pdf, lines: undefined }, storage: m, problems: [] };
  const prob = (text) => {
    row.problems.push(text);
    add(d.id, "mismatch", `${d.number} (${d.id.slice(0, 6)}): ${text}`);
  };
  if (!pdf) prob("no PDF text");
  else {
    if (pdf.number !== d.number) prob(`number on PDF ${pdf.number}`);
    if (pdf.date !== d.issueDate) prob(`date on PDF ${pdf.date}, record ${d.issueDate}`);
    if (d.type === "INVOICE" && pdf.due !== (d.dueDate || "")) prob(`due date on PDF ${pdf.due}, record ${d.dueDate}`);
    if (norm(pdf.bill[0]) !== norm(d.clientName)) prob(`name on PDF "${pdf.bill[0]}", record "${d.clientName}"`);
    const billText = norm(pdf.bill.join(" "));
    for (const [k, v] of [["address", d.address], ["phone", d.phone], ["email", d.email]]) if (v && !billText.includes(norm(v))) prob(`${k} on record not on PDF ("${v}")`);
    if (pdf.items.some((i) => i.orphan)) prob("could not read every PDF line");
    if (pdf.items.length !== items.length) prob(`${pdf.items.length} lines on PDF, ${items.length} on record`);
    pdf.items.forEach((pi, k) => {
      const ri = items[k];
      if (!ri) return;
      if (norm(pi.desc) !== norm(ri.desc)) prob(`line ${k + 1} text differs: PDF "${pi.desc}" / record "${ri.desc}"`);
      if (cents(pi.price) !== cents(ri.price) || pi.qty !== ri.qty) prob(`line ${k + 1} amount differs: PDF ${pi.qty} x ${pi.price} / record ${ri.qty} x ${ri.price}`);
      if (cents(pi.qty * pi.price) !== cents(pi.lineTotal)) prob(`line ${k + 1} on PDF: ${pi.qty} x ${pi.price} is not ${pi.lineTotal}`);
    });
    if (cents(pdf.subtotal) !== cents(sub)) prob(`subtotal PDF ${pdf.subtotal}, record lines add to ${sub}`);
    if (cents(pdf.discount) !== cents(d.discountValue || 0)) prob(`discount PDF ${pdf.discount}, record ${d.discountValue}`);
    const expectHst = pdf.hstShown ? r2((pdf.subtotal - pdf.discount) * 0.13) : 0;
    if (pdf.hstShown && cents(pdf.hst) !== cents(expectHst)) prob(`HST on PDF ${pdf.hst} is not 13% of ${r2(pdf.subtotal - pdf.discount)} (${expectHst})`);
    if (cents(pdf.subtotal - pdf.discount + pdf.hst) !== cents(pdf.total)) prob(`PDF total ${pdf.total} is not subtotal - discount + HST`);
    row.saved = { subtotal: pdf.subtotal, discount: pdf.discount, hstShown: pdf.hstShown, hst: pdf.hst, total: pdf.total, paidVia: pdf.paidVia, validUntil: pdf.validUntil };
  }
  // Storage: PDF written long after the record, or overwritten
  if (m.timeCreated && row.createdAtISO) {
    const lagMin = (Date.parse(m.timeCreated) - Date.parse(row.createdAtISO)) / 60000;
    row.pdfLagMin = Math.round(lagMin);
    if (Math.abs(lagMin) > 30) add(d.id, "timing", `${d.number} (${d.id.slice(0, 6)}): PDF stored ${Math.round(lagMin)} min after the record was created`);
  }
  if (m.updated && m.timeCreated && m.updated !== m.timeCreated) add(d.id, "timing", `${d.number} (${d.id.slice(0, 6)}): PDF changed after it was stored (${m.timeCreated} -> ${m.updated})`);
  if (Number(m.generation) && Number(m.metageneration) > 2) add(d.id, "timing", `${d.number}: PDF metadata changed ${m.metageneration} times`);
  if (d.storagePath && !d.storagePath.includes(d.number)) add(d.id, "pattern", `${d.number}: PDF path does not contain the number (${d.storagePath})`);
  if (!d.bizId) row.noBusiness = true;
  rows.push(row);
}

// Duplicates and numbering
const byNumber = {};
rows.forEach((r) => (byNumber[`${r.type}|${r.number}`] ||= []).push(r));
const duplicates = Object.entries(byNumber)
  .filter(([, l]) => l.length > 1)
  .map(([k, l]) => ({ key: k, ids: l.map((r) => r.id) }));
const seqs = {};
rows.forEach((r) => {
  const m = String(r.number).match(/^([A-Z]+)-(\d+)$/);
  if (m) (seqs[m[1]] ||= new Set()).add(Number(m[2]));
  else add(r.id, "pattern", `${r.number}: unusual number format`);
});
const gaps = Object.fromEntries(
  Object.entries(seqs).map(([p, s]) => {
    const l = [...s].sort((a, b) => a - b);
    const miss = [];
    for (let k = l[0]; k <= l[l.length - 1]; k++) if (!s.has(k)) miss.push(`${p}-${k}`);
    return [p, { from: l[0], to: l[l.length - 1], missing: miss }];
  })
);

// Leads
const leads = Object.entries(snap)
  .filter(([p]) => /^(contacts|quote_requests|bookings)\/[^/]+$/.test(p))
  .map(([p, d]) => ({ path: p, collection: p.split("/")[0], name: d.name || d.fullName || d.clientName || [d.firstName, d.lastName].filter(Boolean).join(" "), email: d.email || "", phone: d.phone || d.phoneNumber || "", createdAtISO: tsIso(d.createdAt || d.timestamp || d.submittedAt), keys: Object.keys(d) }));

fs.writeFileSync(path.join(ROOT, "migration-data/ygp/audit.json"), JSON.stringify({ label, rows, duplicates, gaps, findings, leads }, null, 1));

const lines = [];
lines.push(`Old York Garage Pros records: ${rows.length} (no business: ${rows.filter((r) => r.noBusiness).length}; with PDF: ${rows.filter((r) => r.pdf).length})`);
lines.push(`By type: ${Object.entries(rows.reduce((a, r) => ((a[r.type] = (a[r.type] || 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(", ")}`);
lines.push(`Numbers: ${Object.entries(gaps).map(([p, g]) => `${p}-${g.from}..${g.to}${g.missing.length ? ` missing ${g.missing.join(", ")}` : ""}`).join("; ")}`);
lines.push(`Same number used more than once: ${duplicates.map((x) => `${x.key.split("|")[1]} x${x.ids.length}`).join(", ") || "none"}`);
lines.push("");
lines.push(`Record vs PDF mismatches (${findings.filter((f) => f.kind === "mismatch").length}):`);
findings.filter((f) => f.kind === "mismatch").forEach((f) => lines.push(`  - ${f.text}`));
lines.push(`Timing / pattern notes (${findings.filter((f) => f.kind !== "mismatch").length}):`);
findings.filter((f) => f.kind !== "mismatch").forEach((f) => lines.push(`  - ${f.text}`));
lines.push("");
lines.push("Totals from the PDFs:");
for (const r of [...rows].sort((a, b) => `${a.type}${a.number}${a.createdAtISO}`.localeCompare(`${b.type}${b.number}${b.createdAtISO}`))) {
  const s = r.saved || {};
  lines.push(`  ${r.number.padEnd(9)} ${r.id.slice(0, 6)} ${r.issueDate} ${String(r.clientName).slice(0, 22).padEnd(22)} sub ${s.subtotal} disc ${s.discount} HST ${s.hstShown ? s.hst : "none"} total ${s.total}${s.paidVia ? ` paid ${s.paidVia}` : ""} | created ${r.createdAtISO?.slice(0, 16)} pdf+${r.pdfLagMin}m${r.problems.length ? "  <-- " + r.problems.length + " problem(s)" : ""}`);
}
lines.push("");
lines.push(`Leads: ${leads.length} (${Object.entries(leads.reduce((a, l) => ((a[l.collection] = (a[l.collection] || 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(", ")})`);
fs.writeFileSync(path.join(ROOT, "migration-data/ygp/audit.txt"), lines.join("\n"));
console.log(lines.join("\n"));
