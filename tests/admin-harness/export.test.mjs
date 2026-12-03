// node tests/admin-harness/export.test.mjs OUT_DIR
// Checks the accountant export against hand-worked numbers and writes a real
// .xlsx / CSV / ZIP to OUT_DIR for opening in Excel.
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildExport, receiptFileName } from "../../src/js/admin/exportBuild.js";
import { buildCsv, buildXlsx, buildZip } from "../../src/js/admin/xlsx.js";
const eq = assert.equal;
const outDir = process.argv[2] || ".";
const Y = 2025;
const d = (m, day) => `${Y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

const businesses = {
  ygp: { id: "ygp", name: "York Garage Pros", slug: "ygp", sort: 1 },
  cm: { id: "cm", name: "The Car Matcher", slug: "carmatcher", sort: 2 },
};
const billTo = (n) => ({ clientName: n, address: "1 Main St, Newmarket, ON L3X 1A1" });
const docs = [
  // YGP: invoice $2000 + HST, paid 900 in range and 1000 AFTER the range end
  { id: "i1", bizId: "ygp", type: "INVOICE", number: "INV-1001", issueDate: d(3, 10), status: "partially_paid", total: 2260, hst: 260, amountPaid: 1900, creditTotal: 113, billTo: billTo("Matthew"), costing: { leadCost: 50, jobCosts: [{ label: "Trailer / delivery", amount: 50, per: "job", categoryCode: "8910" }], summary: { goodsCost: 1500, doors: 1 }, partner: { name: "Alex", pct: 50 } } },
  { id: "r1", bizId: "ygp", type: "RECEIPT", number: "RCP-2001", issueDate: d(5, 2), status: "paid", total: 367.25, hst: 42.25, billTo: billTo("") , costing: null },
  { id: "c1", bizId: "ygp", type: "CREDIT_NOTE", number: "CN-1", issueDate: d(6, 1), status: "issued", total: 113, hst: 13, revisesDocId: "i1", revisesNumber: "INV-1001", billTo: billTo("Matthew") },
  { id: "i2", bizId: "ygp", type: "INVOICE", number: "INV-1003", issueDate: d(7, 1), status: "void", voidReason: "Duplicate", total: 500, hst: 57.52, billTo: billTo("X") },
  { id: "q1", bizId: "ygp", type: "QUOTE", number: "QTE-1", issueDate: d(7, 2), status: "open", total: 999, hst: 0, billTo: billTo("Q") },
  { id: "i9", bizId: "ygp", type: "INVOICE", number: "INV-1009", issueDate: `${Y + 1}-01-05`, status: "unpaid", total: 100, hst: 0, billTo: billTo("Next year") },
  // Car Matcher: one invoice, unpaid
  { id: "m1", bizId: "cm", type: "INVOICE", number: "0000047", issueDate: d(4, 9), status: "unpaid", total: 203.4, hst: 23.4, billTo: { clientName: "Kevin", address: "" }, costing: null },
];
const payments = [
  { id: "p1", bizId: "ygp", kind: "payment", invoiceId: "i1", docId: "i1", docNumber: "INV-1001", receiptNumber: "RCP-2000", date: d(3, 10), amount: 900, method: "E-Transfer" },
  { id: "p2", bizId: "ygp", kind: "payment", invoiceId: "i1", docId: "i1", docNumber: "INV-1001", receiptNumber: "RCP-2002", date: `${Y + 1}-01-10`, amount: 1000, method: "Cash" },
  { id: "p3", bizId: "ygp", kind: "sale", invoiceId: "r1", docId: "r1", docNumber: "RCP-2001", receiptNumber: "RCP-2001", date: d(5, 2), amount: 367.25, method: "Debit" },
];
const expenses = [
  { id: "e1", bizId: "ygp", date: d(3, 9), vendor: "Door Supplier Inc.", subtotal: 1450, hst: 188.5, total: 1638.5, category: "Purchases", categoryCode: "8320", jobId: "i1", jobNumber: "INV-1001", receiptPath: "docs/ygp/receipts/e1/1_door.pdf", receiptName: "door.pdf" },
  { id: "e2", bizId: "ygp", date: d(3, 10), vendor: "U-Haul", subtotal: 65, hst: 8.45, total: 73.45, category: "Rent", categoryCode: "8910", jobId: "i1", receiptPath: "docs/ygp/receipts/e2/x.jpg" },
  { id: "e3", bizId: "ygp", date: d(4, 2), vendor: "Home Depot", subtotal: 200, hst: 26, total: 226, category: "Tools", categoryCode: "9936", businessPct: 60 },
  { id: "e4", bizId: "ygp", date: d(4, 3), vendor: "Joe Helper", subtotal: 600, hst: 0, total: 600, category: "Subcontracts", categoryCode: "8360", jobId: "i1", subcontractorId: "s1", subcontractorName: "Joe Helper", receiptPath: "docs/ygp/receipts/e4/j.png" },
  { id: "e5", bizId: "ygp", date: d(4, 4), vendor: "Wrong", subtotal: 10, hst: 1.3, total: 11.3, category: "", voided: true, voidReason: "Entered twice" },
  { id: "e6", bizId: "cm", date: d(4, 8), vendor: "RockAuto", subtotal: 120, hst: 15.6, total: 135.6, category: "Purchases", categoryCode: "8320", receiptPath: "docs/cm/receipts/e6/r.jpg" },
];
const vehicles = [{ id: "VIN1", name: "Golf", vin: "3VWC57BU6KM123456", plate: "ABC 123", year: "2019", make: "Volkswagen", model: "Golf" }];
const trips = [
  { id: "t1", bizId: "ygp", vehicleId: "VIN1", date: d(3, 20), km: 4000, isBusiness: true },
  { id: "t2", bizId: "cm", vehicleId: "VIN1", date: d(4, 9), km: 2000, isBusiness: true },
  { id: "t3", bizId: "ygp", vehicleId: "VIN1", date: d(4, 10), km: 1000, isBusiness: false },
  { id: "t4", bizId: "cm", vehicleId: null, date: d(5, 1), km: 15, isBusiness: true },
];
const vehicleYears = [{ vehicleId: "VIN1", year: Y, startOdometer: 10000, endOdometer: 30000 }];
const subcontractors = [{ id: "s1", bizId: "ygp", name: "Joe Helper", businessNumber: "123", address: "1 Helper Rd" }];
const payouts = [{ id: "po1", bizId: "ygp", partnerName: "Alex", date: d(5, 1), amount: 50 }];
const data = { businesses, docs, payments, expenses, trips, vehicles, vehicleYears, subcontractors, payouts };

const out = buildExport(data, { from: `${Y}-01-01`, to: `${Y}-12-31`, bizId: "" });
const tab = (n) => out.tabs.find((t) => t.name === n);
eq(out.tabs[0].name, "Summary"); eq(out.tabs[1].name, "HST summary");

// Income: invoice + receipt + credit note (negative) for both businesses; void and quote excluded
const inc = tab("Income").rows.filter((r) => !r.__bold);
assert.deepEqual(inc.map((r) => r.number), ["INV-1001", "0000047", "RCP-2001", "CN-1"]);
eq(inc.find((r) => r.number === "CN-1").subtotal, -100);
const incTotal = tab("Income").rows.find((r) => r.__bold);
eq(incTotal.subtotal, 2000 + 180 + 325 - 100); // 2405
eq(incTotal.hst, 260 + 23.4 + 42.25 - 13); // 312.65
eq(tab("Voided").rows.length, 2); // INV-1003 + voided expense
assert.ok(tab("Voided").rows.some((r) => r.reason === "Duplicate"));

// HST lines: combined = one return
const H = out.hst.__all;
eq(H.line101, 2405); eq(H.line103, 312.65);
eq(H.line106, 228.15); // 188.50 + 8.45 + 15.60 (60% of 26) + 15.60 (Car Matcher) = 15.6 for the mixed receipt; voided excluded
eq(H.line109, Math.round((312.65 - 228.15) * 100) / 100);
eq(out.hst.ygp.line101, 2225); eq(out.hst.cm.line103, 23.4);

// Payments: by payment date, the payment after the range is not included
const pay = tab("Payments").rows.filter((r) => !r.__bold);
eq(pay.length, 2); eq(tab("Payments").rows.find((r) => r.__bold).amount, 1267.25);

// Receivables at Dec 31: INV-1001 = 2260 - 113 credit - 900 paid in range = 1247; Car Matcher 203.40; next-year invoice excluded
const rec = tab("Receivables").rows.filter((r) => !r.__bold);
eq(rec.find((r) => r.number === "INV-1001").balance, 1247);
eq(rec.find((r) => r.number === "0000047").balance, 203.4);
eq(rec.some((r) => r.number === "INV-1009"), false);

// Expenses: business portion, receipt names, categories
const exp = tab("Expenses").rows.filter((r) => !r.__bold);
eq(exp.length, 5); // voided one excluded
const hd = exp.find((r) => r.vendor === "Home Depot"); eq(hd.pct, 60); eq(hd.bizSubtotal, 120); eq(hd.bizHst, 15.6); eq(hd.job, "Overhead");
eq(exp.find((r) => r.vendor === "Door Supplier Inc.").receipt, `${Y}-03-09_Door-Supplier-Inc_1638.50.pdf`);
eq(receiptFileName({ date: "2025-01-01", vendor: "A/B & C", total: 5, receiptPath: "x.jpeg" }), "2025-01-01_AB-C_5.00.jpeg");
eq(Object.keys(out.receiptNames).length, 4);

// Mileage: one vehicle, two businesses + personal
const mil = tab("Mileage by vehicle").rows;
eq(mil.find((r) => r.who === "All businesses").pct, 30);
eq(mil.find((r) => r.who === "York Garage Pros").km, 4000); eq(mil.find((r) => r.who === "York Garage Pros").pct, 20);
eq(mil.find((r) => r.who === "The Car Matcher").pct, 10);
eq(mil.find((r) => r.who === "All businesses").vin, "3VWC57BU6KM123456");

// Job profit (INV-1001): revenue 2000 - credit 100 = 1900; supplier actual 1450; trailer actual 65; lead estimate 50; sub 600
const job = tab("Job profit").rows.find((r) => r.job === "INV-1001");
eq(job.revenue, 1900); eq(job.supplier, 1450); eq(job.supplierBasis, "actual"); eq(job.jobCosts, 65); eq(job.lead, 50); eq(job.leadBasis, "estimate"); eq(job.subs, 600);
eq(job.before, 1900 - 1450 - 65 - 50 - 600); // -265: a loss, partner gets nothing
eq(job.share, 0); eq(job.profit, -265);

// Subcontractors: Joe $600 -> T5018 review
const sub = tab("Subcontractors").rows[0]; eq(sub.total, 600); assert.match(sub.t5018, /Review/);
// Partners: share 0 earned (loss), 50 paid -> owed -50
const pt = tab("Partners").rows[0]; eq(pt.earned, 0); eq(pt.paid, 50); eq(pt.owed, -50);

// Summary matches HST + expenses
const S = out.sums.__all; eq(S.revenue, 2405); eq(S.expenses, 1450 + 65 + 120 + 600 + 120); eq(S.net, Math.round((2405 - 2355) * 100) / 100); eq(S.payouts, 50); eq(S.km, 6015); // includes the 15 km trip with no vehicle (flagged by the checks)

// One business only
const only = buildExport(data, { from: `${Y}-01-01`, to: `${Y}-12-31`, bizId: "cm" });
eq(only.hst.__all, undefined); eq(only.hst.cm.line101, 180);
assert.ok(only.tabs.find((t) => t.name === "Income").rows.every((r) => r.__bold || r.business === "The Car Matcher"));

// Checks
const check = (t) => out.checks.find((c) => c.title.startsWith(t));
eq(check("Expenses with no receipt").count, 1); // Home Depot
eq(check("Expenses with $0 HST").count, 1); // Joe Helper
eq(check("Invoices with no customer name").count, 1); // RCP-2001
eq(check("Invoices with no customer address").count, 1); // Kevin
assert.ok(check("Gaps in document numbering").items.some((s) => s.includes("INV-1002"))); // INV-1001, 1003, 1009 -> 1002 missing ...
assert.ok(check("Gaps in document numbering").items.some((s) => s.includes("INV-1004")));
eq(check("Trips with no vehicle").count, 1);
eq(check("Jobs with estimate-only costs"), undefined); // INV-1001 has actual expenses

// Real files to open in Excel
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(`${outDir}/export-test.xlsx`, buildXlsx(out.tabs));
fs.writeFileSync(`${outDir}/export-test_csv.zip`, buildZip(Object.fromEntries(out.tabs.map((t) => [`${t.name}.csv`, buildCsv(t)]))));
assert.ok(buildCsv(tab("Income")).startsWith("﻿Business,Number"));
console.log("export tests passed; files in", outDir);
