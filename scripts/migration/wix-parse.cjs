/**
 * Phase 8, Wix import (The Car Matcher), step 1: read the Wix export OFFLINE
 * and build an import plan. Writes nothing to Firebase.
 *
 *   node scripts/migration/wix-parse.cjs
 *
 * Input  (git-ignored): migration-data/wix/invoices (2).csv, invoices.pdf, Receipts/N.pdf
 * Output (git-ignored): migration-data/work/wix/plan.json, invoices/<number>.pdf, report.txt
 *
 * Every figure is taken from the Wix documents as issued; nothing is
 * recalculated. The checks below only compare sources with each other.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PDFDocument } = require("pdf-lib");

const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "migration-data/wix");
const OUT = path.join(ROOT, "migration-data/work/wix");
const PDFTOTEXT = process.env.PDFTOTEXT || "C:/Program Files/Git/mingw64/bin/pdftotext.exe";

// ---- decisions from the owner (phase 8 brief) ----
const SKIP = { "0000043": "Draft in Wix, never issued: not imported." };
const GAPS = [
  { from: "0000001", to: "0000005", reason: "System tests in Wix, never issued." },
  { from: "0000043", to: "0000043", reason: "Draft in Wix, never issued, not imported." },
];
const HST_FROM = 34; // 13% HST from 0000034; none before
const ADJUST = {
  "0000038": {
    kind: "hst-included",
    revenue: 433.63,
    hst: 56.37,
    note: "HST was left off this invoice by mistake and absorbed by the business: for the books, the $490.00 is treated as HST-included (revenue $433.63 + HST $56.37). Internal only, never shown to the customer.",
  },
};

const num = (s) => Number(String(s).replace(/[^0-9.-]/g, "")) || 0;
const cents = (n) => Math.round(n * 100);
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
function textDate(s) {
  const m = String(s).match(/([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})/);
  return m ? iso(m[3], MONTHS[m[1]], m[2]) : "";
}
const usDate = (s) => {
  const m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return "";
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  return iso(y, m[1], m[2]);
};
const pdfText = (file, page) =>
  execFileSync(PDFTOTEXT, [...(page ? ["-f", String(page), "-l", String(page)] : []), "-raw", "-enc", "UTF-8", file, "-"], { encoding: "utf8" });
const lines = (t) => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const VIN_RE = /\b[A-HJ-NPR-Z0-9]{17}\b/gi;

// ---------------------------------------------------------------- CSV
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") row.push(cur), (cur = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur);
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
      cur = "";
    } else cur += c;
  }
  if (cur || row.length) row.push(cur), rows.push(row);
  // ="..." is Excel's "keep as text" wrapper.
  return rows.map((r) => r.map((v) => v.replace(/^\uFEFF/, "").replace(/^="(.*)"$/s, "$1")));
}

// ---------------------------------------------------------------- items
/** Lines between the items header and "Subtotal" -> [{ name, details, qty, price, lineTotal }]. */
function parseItems(ls) {
  const out = [];
  let buf = [];
  const NUMS = /^(.*?)\s*(\d+(?:\.\d+)?)\s+CA\$([\d,]+\.\d\d)\s+CA\$([\d,]+\.\d\d)$/;
  for (const l of ls) {
    const m = l.match(NUMS);
    if (!m) {
      buf.push(l);
      continue;
    }
    const pre = m[1].trim();
    const all = [...buf, ...(pre ? [pre] : [])];
    out.push({ name: all[0] || "", details: all.slice(1).join(" "), qty: num(m[2]), price: num(m[3]), lineTotal: num(m[4]) });
    buf = [];
  }
  if (buf.length) out.push({ name: buf[0], details: buf.slice(1).join(" "), qty: 0, price: 0, lineTotal: 0, orphan: true });
  return out;
}
function vehiclesOf(items) {
  const v = [];
  for (const it of items) {
    if (!/mechanical check/i.test(it.name) || !it.details) continue;
    const vins = (it.details.match(VIN_RE) || []).map((x) => x.toUpperCase());
    const purchased = /\bpurchased\b/i.test(it.details);
    const description = it.details.replace(VIN_RE, "").replace(/\bpurchased\b/i, "").replace(/\s+/g, " ").trim();
    v.push({ description, vin: vins[0] || "", purchased });
  }
  return v;
}

// ---------------------------------------------------------------- invoice PDF
function parseInvoice(ls) {
  const get = (re) => {
    const l = ls.find((x) => re.test(x));
    return l ? l.match(re) : null;
  };
  const inv = { number: get(/^Invoice #\s*(\d+)/)[1] };
  inv.issueDate = textDate(get(/^Issue Date:\s*(.*)$/)?.[1]);
  inv.dueDate = textDate(get(/^Due Date:\s*(.*)$/)?.[1]);

  // Customer
  const iBill = ls.indexOf("Bill to:");
  const iInfo = ls.findIndex((l) => /^(Additional )?Customer Info:$/.test(l));
  const iItems = ls.findIndex((l) => /^Product or Service/.test(l));
  const c = { name: "", addressLines: [], email: "", phone: "" };
  if (iBill >= 0) {
    const block = ls.slice(iBill + 1, iInfo > iBill ? iInfo : iItems);
    c.name = block[0] || "";
    c.addressLines = block.slice(1).filter((l) => l !== "Canada");
  }
  if (iInfo >= 0) {
    const block = ls.slice(iInfo + 1, iItems);
    if (iBill < 0) c.name = block.find((l) => !l.includes("@") && !/^Phone:/.test(l)) || "";
    c.email = block.find((l) => l.includes("@")) || "";
    c.phone = (block.find((l) => /^Phone:/.test(l)) || "").replace(/^Phone:\s*/, "");
  }
  inv.customer = c;

  const iSub = ls.findIndex((l, i) => i > iItems && /^Subtotal\s/.test(l));
  inv.items = parseItems(ls.slice(iItems + 1, iSub));
  const money = (re) => {
    const m = get(re);
    return m ? num(m[m.length - 1]) : null;
  };
  inv.subtotal = money(/^Subtotal\s+CA\$([\d,.]+)/);
  const disc = get(/^Discount\s*\(([\d.]+)%\)\s+CA\$([\d,.]+)/);
  inv.discountPct = disc ? num(disc[1]) : 0;
  inv.discount = disc ? num(disc[2]) : 0;
  inv.hst = money(/^HST \(13%\)\s+CA\$([\d,.]+)/) ?? 0;
  inv.taxesZeroLine = ls.some((l) => /^Taxes\s+CA\$0\.00$/.test(l));
  inv.total = money(/^Invoice Total\s+CA\$([\d,.]+)/);
  inv.amountPaid = money(/^Amount Paid\s+CA\$([\d,.]+)/);
  inv.balanceDue = money(/^Balance Due\s+CA\$([\d,.]+)/);
  const iBal = ls.findIndex((l) => /^Balance Due/.test(l));
  inv.notes = iBal >= 0 ? ls.slice(iBal + 1).join("\n") : "";
  inv.vehicles = vehiclesOf(inv.items);
  return inv;
}

// ---------------------------------------------------------------- receipts
const METHOD = { creditcard: "Credit Card", "credit card": "Credit Card", cash: "Cash", "bank transfer": "E-Transfer", transfer: "E-Transfer", etransfer: "E-Transfer", "e-transfer": "E-Transfer", debit: "Debit", cheque: "Cheque" };
function parseReceipt(ls, file) {
  const r = { file };
  r.receiptNumber = (ls.find((l) => /^Receipt\s+\d+$/.test(l)) || "").replace(/^Receipt\s+/, "");
  r.date = textDate(ls.find((l) => /[A-Z][a-z]{2}\s+\d{1,2},\s*\d{4}/.test(l)) || "");
  r.invoiceNumber = (ls.find((l) => /^Invoice #\s*\d+/.test(l)) || "").replace(/^Invoice #\s*/, "");
  const m = (re) => {
    const l = ls.find((x) => re.test(x));
    return l ? num(l.match(re)[1]) : null;
  };
  r.subtotal = m(/^Subtotal\s+CA\$([\d,.]+)/);
  r.taxes = m(/^Taxes\s+CA\$([\d,.]+)/);
  r.total = m(/^Total\s+CA\$([\d,.]+)/);
  r.totalPaid = m(/^Total paid\s+CA\$([\d,.]+)/);
  const iPay = ls.indexOf("Payment details");
  r.payments = ls
    .slice(iPay + 1)
    .map((l) => l.match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})\s+(.+?)\s+CA\$([\d,.]+)$/))
    .filter(Boolean)
    .map((x) => ({ date: usDate(x[1]), wixMethod: x[2], method: METHOD[x[2].toLowerCase()] || null, amount: num(x[3]) }));
  return r;
}

// ---------------------------------------------------------------- main
(async () => {
  fs.mkdirSync(path.join(OUT, "invoices"), { recursive: true });
  const problems = [];
  const notes = [];

  // CSV
  const csvRows = parseCsv(fs.readFileSync(path.join(SRC, "invoices (2).csv"), "utf8"));
  const head = csvRows[0];
  const csv = new Map(
    csvRows.slice(1).map((r) => {
      const o = Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""]));
      return [
        o["Invoice number"],
        {
          customer: o.Customer.trim(),
          number: o["Invoice number"],
          status: o["Invoice status"],
          issueDate: usDate(o["Date issued"]),
          dueDate: usDate(o["Due Date"]),
          subtotal: num(o.Subtotal),
          discount: num(o.Discount),
          taxes: num(o.Taxes),
          total: num(o.Total),
        },
      ];
    })
  );

  // Invoice PDF: page -> invoice number, then split
  const srcPdf = await PDFDocument.load(fs.readFileSync(path.join(SRC, "invoices.pdf")));
  const pageCount = srcPdf.getPageCount();
  const pagesOf = new Map();
  const textOf = new Map();
  let current = null;
  for (let p = 1; p <= pageCount; p++) {
    const t = pdfText(path.join(SRC, "invoices.pdf"), p);
    const m = t.match(/Invoice #\s*(\d{7})/);
    if (m) current = m[1];
    if (!current) {
      problems.push(`Page ${p} comes before any "Invoice #".`);
      continue;
    }
    if (!pagesOf.has(current)) pagesOf.set(current, []);
    pagesOf.get(current).push(p);
    textOf.set(current, (textOf.get(current) || "") + "\n" + t);
  }
  for (const [n, pages] of pagesOf) {
    const out = await PDFDocument.create();
    const copied = await out.copyPages(srcPdf, pages.map((p) => p - 1));
    copied.forEach((pg) => out.addPage(pg));
    fs.writeFileSync(path.join(OUT, "invoices", `${n}.pdf`), await out.save());
  }

  // Receipts
  const rdir = path.join(SRC, "Receipts");
  const receipts = fs
    .readdirSync(rdir)
    .filter((f) => /^\d+\.pdf$/i.test(f))
    .map((f) => parseReceipt(lines(pdfText(path.join(rdir, f))), `Receipts/${f}`))
    .sort((a, b) => Number(a.receiptNumber) - Number(b.receiptNumber));
  for (const r of receipts) {
    if (`${r.receiptNumber}.pdf` !== path.basename(r.file)) notes.push(`${r.file} is receipt ${r.receiptNumber} (file name differs).`);
    if (!r.payments.length) problems.push(`${r.file}: no payment line found.`);
    for (const p of r.payments) if (!p.method) problems.push(`${r.file}: unknown payment method "${p.wixMethod}".`);
    const paid = r.payments.reduce((s, p) => s + p.amount, 0);
    if (cents(paid) !== cents(r.totalPaid)) problems.push(`${r.file}: payment lines ${paid} != total paid ${r.totalPaid}.`);
  }

  // Invoices
  const invoices = [];
  for (const [n, c] of [...csv].sort()) {
    if (SKIP[n]) {
      notes.push(`${n} (${c.customer}): ${SKIP[n]}`);
      continue;
    }
    if (!textOf.has(n)) {
      problems.push(`${n}: in the CSV but not in invoices.pdf.`);
      continue;
    }
    const inv = parseInvoice(lines(textOf.get(n)));
    inv.pages = pagesOf.get(n);
    inv.csv = c;
    const seq = Number(n);
    const chk = (cond, msg) => {
      if (!cond) problems.push(`${n}: ${msg}`);
    };
    // Sources agree with each other
    chk(c.status === "Paid", `Wix status is "${c.status}".`);
    chk(inv.customer.name.trim() === c.customer, `name on PDF "${inv.customer.name}" vs CSV "${c.customer}".`);
    if (inv.issueDate !== c.issueDate) notes.push(`${n}: issue date on the PDF ${inv.issueDate}, CSV ${c.issueDate} (the PDF date is used: it is what the customer received).`);
    if (inv.dueDate !== c.dueDate) notes.push(`${n}: due date on the PDF ${inv.dueDate}, CSV ${c.dueDate} (PDF used).`);
    chk(cents(inv.subtotal) === cents(c.subtotal), `subtotal PDF ${inv.subtotal} vs CSV ${c.subtotal}.`);
    chk(cents(inv.discount) === cents(c.discount), `discount PDF ${inv.discount} vs CSV ${c.discount}.`);
    chk(cents(inv.hst) === cents(c.taxes), `tax PDF ${inv.hst} vs CSV ${c.taxes}.`);
    chk(cents(inv.total) === cents(c.total), `total PDF ${inv.total} vs CSV ${c.total}.`);
    // Arithmetic on the document as issued (checked, never changed)
    const lineSum = inv.items.reduce((s, i) => s + i.lineTotal, 0);
    chk(!inv.items.some((i) => i.orphan), `an item line has no quantity/price: "${inv.items.find((i) => i.orphan)?.name}".`);
    chk(inv.items.every((i) => cents(i.qty * i.price) === cents(i.lineTotal)), "a line total is not quantity x price.");
    chk(cents(lineSum) === cents(inv.subtotal), `line items add up to ${lineSum.toFixed(2)}, subtotal is ${inv.subtotal}.`);
    chk(cents(inv.subtotal - inv.discount + inv.hst) === cents(inv.total), "subtotal - discount + tax is not the total.");
    // Tax rule from the brief
    if (seq < HST_FROM) chk(inv.hst === 0, "has HST before 0000034.");
    else if (!ADJUST[n]) chk(cents(inv.hst) === cents(Math.round((inv.subtotal - inv.discount) * 13) / 100), `HST ${inv.hst} is not 13% of ${(inv.subtotal - inv.discount).toFixed(2)}.`);
    else chk(inv.hst === 0, "expected no HST shown (owner's note).");
    // Payments: receipts for this invoice
    const rs = receipts.filter((r) => r.invoiceNumber === n);
    inv.receipts = rs.map((r) => r.receiptNumber);
    const paid = rs.reduce((s, r) => s + r.payments.reduce((a, p) => a + p.amount, 0), 0);
    chk(rs.length > 0, "no Wix receipt points to it.");
    chk(cents(paid) === cents(inv.total), `receipts add up to ${paid.toFixed(2)}, invoice total ${inv.total}.`);
    chk(cents(inv.amountPaid) === cents(inv.total) && cents(inv.balanceDue) === 0, `PDF shows paid ${inv.amountPaid}, balance ${inv.balanceDue}.`);
    for (const r of rs) {
      chk(cents(r.total) === cents(inv.total), `receipt ${r.receiptNumber} shows total ${r.total}.`);
    }
    if (ADJUST[n]) {
      chk(cents(ADJUST[n].revenue + ADJUST[n].hst) === cents(inv.total), "adjustment does not add up to the total.");
      inv.bookAdjustment = ADJUST[n];
    }
    if (inv.vehicles.some((v) => !v.vin)) notes.push(`${n}: ${inv.vehicles.filter((v) => !v.vin).length} mechanical check line(s) with no VIN (${inv.vehicles.filter((v) => !v.vin).map((v) => v.description).join("; ")}).`);
    if (inv.vehicles.filter((v) => v.purchased).length > 1) notes.push(`${n}: more than one vehicle marked purchased.`);
    invoices.push(inv);
  }
  for (const r of receipts) if (!invoices.some((i) => i.number === r.invoiceNumber)) problems.push(`Receipt ${r.receiptNumber} points to ${r.invoiceNumber}, which is not imported.`);

  // Numbering: only the noted gaps
  const nums = [...csv.keys()].map(Number).sort((a, b) => a - b);
  const gapNums = [];
  for (let k = 1; k <= nums[nums.length - 1]; k++) if (!invoices.some((i) => Number(i.number) === k)) gapNums.push(k);
  const expectedGaps = new Set(GAPS.flatMap((g) => Array.from({ length: Number(g.to) - Number(g.from) + 1 }, (_, i) => Number(g.from) + i)));
  const unexpected = gapNums.filter((k) => !expectedGaps.has(k));
  if (unexpected.length) problems.push(`Unexpected gaps in invoice numbers: ${unexpected.join(", ")}.`);
  const rnums = receipts.map((r) => Number(r.receiptNumber));
  for (let k = 1; k <= Math.max(...rnums); k++) if (!rnums.includes(k)) problems.push(`Wix receipt ${k} is missing.`);

  // Customers: group repeats by normalised name, then email/phone
  const key = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const phoneKey = (s) => String(s || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const groups = [];
  for (const inv of invoices) {
    const c = inv.customer;
    let g = groups.find((x) => x.nameKey === key(c.name) || (c.email && x.emails.has(key(c.email))) || (phoneKey(c.phone) && x.phones.has(phoneKey(c.phone))));
    if (!g) {
      g = { nameKey: key(c.name), names: new Set(), emails: new Set(), phones: new Set(), addresses: new Set(), invoices: [] };
      groups.push(g);
    }
    g.names.add(c.name.trim().replace(/\s+/g, " "));
    if (c.email) g.emails.add(key(c.email));
    if (phoneKey(c.phone)) g.phones.add(phoneKey(c.phone));
    if (c.addressLines.length) g.addresses.add(c.addressLines.join(", "));
    g.invoices.push(inv.number);
    inv.customerGroup = groups.indexOf(g);
  }
  const customers = groups.map((g, i) => ({
    group: i,
    names: [...g.names],
    emails: [...g.emails],
    phones: [...g.phones],
    addresses: [...g.addresses],
    invoices: g.invoices,
    conflict: g.names.size > 1 || g.emails.size > 1 || g.phones.size > 1 || g.addresses.size > 1,
  }));

  const totals = (list) => ({
    count: list.length,
    subtotal: +list.reduce((s, i) => s + i.subtotal, 0).toFixed(2),
    discount: +list.reduce((s, i) => s + i.discount, 0).toFixed(2),
    hstShown: +list.reduce((s, i) => s + i.hst, 0).toFixed(2),
    hstBooks: +list.reduce((s, i) => s + (i.bookAdjustment ? i.bookAdjustment.hst : i.hst), 0).toFixed(2),
    total: +list.reduce((s, i) => s + i.total, 0).toFixed(2),
  });
  const plan = {
    builtAtISO: new Date().toISOString(),
    source: "Wix export (migration-data/wix.zip)",
    invoices,
    receipts,
    customers,
    gaps: GAPS,
    skipped: SKIP,
    totals: totals(invoices),
    paymentsTotal: +receipts.reduce((s, r) => s + r.totalPaid, 0).toFixed(2),
    problems,
    notes,
  };
  fs.writeFileSync(path.join(OUT, "plan.json"), JSON.stringify(plan, null, 2));

  const T = plan.totals;
  const rep = [
    `Wix import plan: ${invoices.length} invoices (${invoices[0]?.number}–${invoices[invoices.length - 1]?.number}), ${receipts.length} receipts, ${customers.length} customers, ${pageCount} PDF pages split into ${pagesOf.size} files.`,
    `Totals as issued: subtotal $${T.subtotal}, discounts $${T.discount}, HST shown $${T.hstShown}, HST for the books $${T.hstBooks}, total $${T.total}. Payments $${plan.paymentsTotal}.`,
    "",
    `PROBLEMS (${problems.length}):`,
    ...problems.map((p) => `  - ${p}`),
    "",
    `NOTES (${notes.length}):`,
    ...notes.map((p) => `  - ${p}`),
    "",
    "REPEAT CUSTOMERS:",
    ...customers.filter((c) => c.invoices.length > 1 || c.conflict).map((c) => `  - ${c.names.join(" / ")}: ${c.invoices.join(", ")}${c.conflict ? "  (details differ between invoices)" : ""}`),
  ].join("\n");
  fs.writeFileSync(path.join(OUT, "report.txt"), rep);
  console.log(rep);
})().catch((e) => {
  console.error("ERROR:", e.stack || e.message);
  process.exit(1);
});
