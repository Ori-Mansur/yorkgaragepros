// Phase 10: vendors, recurring expenses, HST deadline reminders and overdue
// balances: the pure logic (src/js/admin/reminders.js, vendorLogic.js), the
// export changes, and the daily function (functions/reminders.js) against an
// in-memory Firestore.
//   node tests/admin-harness/reminders.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { createDb } from "./fake-admin-db.mjs";
import * as R from "../../src/js/admin/reminders.js";
import { STARTER_VENDORS, cleanVendor, findVendorByName, proposeVendorLinks, vendorKey, vendorYearTotals } from "../../src/js/admin/vendorLogic.js";
import { T2125_CATEGORIES, businessPart, countsExpense, expenseTotals, formatHstNumber, hstNumberIs9Only, validHstNumber } from "../../src/js/admin/bookkeeping.js";
import { buildExport } from "../../src/js/admin/exportBuild.js";
import { OUT, SRC, toCommonJs } from "../../scripts/sync-reminder-logic.mjs";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { _remindersTest: F } = require("./reminders.js");

const eq = assert.equal;
const deq = assert.deepEqual;
let n = 0;
const ok = (name) => console.log(`ok ${++n} - ${name}`);

// ------------------------------------------------------------------ HST dates

{
  const ind = R.hstSettings({});
  deq(ind, { frequency: "annual", fiscalYearEnd: "12-31", individual: true, isDefault: true });
  deq(R.hstDueDates(ind, "2026-12-31"), { paymentDue: "2027-04-30", filingDue: "2027-06-15" });
  const corp = R.hstSettings({ hstFiling: { frequency: "annual", fiscalYearEnd: "03-31", individual: false } });
  deq(R.hstDueDates(corp, "2026-03-31"), { paymentDue: "2026-06-30", filingDue: "2026-06-30" });
  const q = R.hstSettings({ hstFiling: { frequency: "quarterly", fiscalYearEnd: "12-31", individual: true } });
  const qs = R.hstPeriods(q, 2026, 2026);
  eq(qs.length, 4);
  deq(qs[0], { start: "2026-01-01", end: "2026-03-31", paymentDue: "2026-04-30", filingDue: "2026-04-30" });
  eq(R.shiftMonths("2026-01-31", 1), "2026-02-28");
  const s = R.hstSchedule({ hstFiling: { frequency: "annual", fiscalYearEnd: "12-31", individual: true } }, "2026-12-04");
  deq(s.nextPayment, { date: "2027-04-30", start: "2026-01-01", end: "2026-12-31", daysLeft: 147 });
  eq(s.nextFiling.date, "2027-06-15");
  ok("HST due dates: annual sole proprietor (Apr 30 / Jun 15), corporation (+3 months), quarterly (+1 month)");
}

{
  // Both businesses share one HST number: one reminder per date, not two.
  const bizs = [
    { id: "a", name: "Biz A", hstNumber: "72148 0762 RT0001" },
    { id: "b", name: "Biz B", hstNumber: "721480762RT0001" },
    { id: "c", name: "Old", hstNumber: "1", active: false },
  ];
  eq(R.hstReminders(bizs, "2027-03-30").length, 0); // 31 days before Apr 30
  const d30 = R.hstReminders(bizs, "2027-03-31");
  eq(d30.length, 1);
  eq(d30[0].key, "hst_721480762RT0001_payment_2027-04-30_30");
  assert.match(d30[0].text, /^HST payment due Apr 30, 2027 \(30 days\) for 2026-01-01 to 2026-12-31: Biz A \+ Biz B\./);
  // A missed morning is caught up with the same key (sent once).
  eq(R.hstReminders(bizs, "2027-04-02")[0].key, d30[0].key);
  eq(R.hstReminders(bizs, "2027-04-23")[0].key, "hst_721480762RT0001_payment_2027-04-30_7");
  const may = R.hstReminders(bizs, "2027-05-16");
  deq(may.map((r) => r.key), ["hst_721480762RT0001_filing_2027-06-15_30"]);
  ok("HST reminders: 30 and 7 days before, one per shared HST number, caught up after a missed day");
}

// ------------------------------------------------------------------ recurring

{
  const r = { id: "r1", bizId: "ygp", vendorId: "v1", vendorName: "Koodo", vendorHstNumber: "123456789RT0001", subtotal: 50, hst: 6.5, category: "Telephone and utilities", categoryCode: "9220", businessPct: 80, frequency: "monthly", startDate: "2026-01-31" };
  deq(R.recurringDue(r, "2026-04-15"), [
    { period: "2026-01", date: "2026-01-31" },
    { period: "2026-02", date: "2026-02-28" },
    { period: "2026-03", date: "2026-03-31" },
  ]);
  eq(R.recurringDue({ ...r, endDate: "2026-02-28" }, "2026-12-31").length, 2);
  eq(R.recurringDue({ ...r, active: false }, "2026-12-31").length, 0);
  eq(R.recurringDue({ ...r, startDate: "2027-01-01" }, "2026-12-31").length, 0);
  deq(R.recurringDue({ ...r, frequency: "yearly", startDate: "2024-02-29" }, "2026-12-31").map((p) => p.date), ["2024-02-29", "2025-02-28", "2026-02-28"]);
  eq(R.recurringDraftId(r, "2026-02"), "rec_r1_2026-02");
  const dr = R.recurringDraft(r, { period: "2026-02", date: "2026-02-28" });
  eq(dr.draft, true);
  eq(dr.needsReceipt, true);
  eq(dr.total, 56.5);
  eq(dr.businessPct, 80);
  eq(dr.vendorHstNumber, "123456789RT0001");
  eq(countsExpense(dr), false);
  eq(countsExpense({ ...dr, draft: false }), true);
  // Drafts never count in the totals.
  deq(expenseTotals([dr, { ...dr, draft: false }]), expenseTotals([{ ...dr, draft: false }]));
  ok("recurring: monthly on the start day (month end in short months), yearly, end date, drafts not counted");
}

// ------------------------------------------------------------------ overdue

{
  const docs = [
    { id: "a", type: "INVOICE", number: "INV-1", status: "partially_paid", balance: 260, issueDate: "2026-11-01", dueDate: "2026-11-15", balanceNote: "weather stripping" },
    { id: "b", type: "INVOICE", number: "INV-2", status: "issued", balance: 2128, issueDate: "2026-10-20" },
    { id: "c", type: "INVOICE", number: "INV-3", status: "void", balance: 500, issueDate: "2026-01-01" },
    { id: "d", type: "INVOICE", number: "INV-4", status: "unknown", balance: 500, issueDate: "2026-01-01" },
    { id: "e", type: "INVOICE", number: "INV-5", status: "paid", balance: 0, issueDate: "2026-01-01" },
    { id: "f", type: "INVOICE", number: "INV-6", status: "issued", balance: 100, issueDate: "2026-12-01", dueDate: "2026-12-31" },
    { id: "g", type: "QUOTE", number: "QTE-1", status: "issued", balance: 100, issueDate: "2026-01-01" },
  ];
  const rows = R.overdueInvoices(docs, "2026-12-04");
  deq(rows.map((r) => [r.number, r.daysOverdue]), [["INV-2", 45], ["INV-1", 19]]);
  rows[0].clientName = "Jane Smith";
  rows[1].clientName = "Sam";
  eq(R.overdueText(rows), "Overdue: 2 invoices, $2,388.00. INV-2 Jane S. $2,128.00, 45d; INV-1 Sam $260.00, 19d (weather stripping). Admin > Overview.");
  const many = Array.from({ length: 6 }, (_, i) => ({ number: `INV-${i}`, clientName: "A B", balance: 10, daysOverdue: 5 }));
  assert.match(R.overdueText(many), / \+2 more\. Admin > Overview\.$/);
  eq(R.overdueText([]), "");
  ok("overdue: past due date with a balance (void, untracked, paid and quotes left out), short text");
}

// ------------------------------------------------------------------ vendors

{
  assert.ok(validHstNumber("72148 0762 RT0001"));
  assert.ok(validHstNumber("123456789rt0001"));
  assert.ok(!validHstNumber("12345678RT0001"));
  assert.ok(!validHstNumber("123456789RP0001"));
  // 9 digits alone (as some suppliers print it) is accepted, noted, never padded.
  assert.ok(validHstNumber("781004817"));
  assert.ok(validHstNumber("78100 4817"));
  assert.ok(!validHstNumber("78100481"));
  assert.ok(!validHstNumber("7810048170"));
  assert.ok(hstNumberIs9Only("781004817"));
  assert.ok(!hstNumberIs9Only("781004817RT0001"));
  eq(cleanVendor({ name: "Dornett", hstNumber: " 781004817 " }, "ygp", T2125_CATEGORIES).hstNumber, "781004817");
  eq(formatHstNumber("721480762RT0001"), "72148 0762 RT0001");
  const cats = T2125_CATEGORIES;
  const v = cleanVendor({ name: " Home Depot ", categoryCode: "8320", hstNumber: "123456789 rt 0001", aliases: "The Home Depot, ", cardNumber: "4111" }, "ygp", cats);
  eq(v.hstNumber, "123456789 rt 0001"); // stored exactly as entered
  eq(v.category, cats.find((c) => c.code === "8320").name);
  deq(v.aliases, ["The Home Depot"]);
  eq("cardNumber" in v, false);
  assert.throws(() => cleanVendor({ name: "X", hstNumber: "123" }, "ygp", cats), /9 digits \(e\.g\. 781004817\) or 9 digits \+ RT \+ 4 digits/);
  assert.throws(() => cleanVendor({ name: " " }, "ygp", cats), /required/);
  eq(STARTER_VENDORS.length, 11);
  for (const s of STARTER_VENDORS) assert.ok(cats.some((c) => c.code === s.categoryCode), `${s.name} category ${s.categoryCode}`);
  ok("vendors: GST/HST number validation, only kept fields, starter list uses real T2125 lines");
}

{
  const vendors = [
    { id: "hd", name: "Home Depot", aliases: ["The Home Depot"] },
    { id: "ct", name: "Canadian Tire", aliases: [] },
    { id: "fuel", name: "Fuel stations", aliases: ["Esso", "Petro-Canada"] },
    { id: "old", name: "Lowes", mergedInto: "lw", aliases: [] },
  ];
  eq(vendorKey("Lowe's #1234"), "lowes 1234");
  eq(findVendorByName(vendors, "the home depot")?.id, "hd");
  eq(findVendorByName(vendors, "HomeDepot")?.id, "hd");
  eq(findVendorByName(vendors, "Lowes"), null); // merged vendors are not offered
  const exp = [
    { id: "1", vendor: "Home Depot" },
    { id: "2", vendor: "Home Depot #7051" },
    { id: "3", vendor: "Canadian Tire Gas Bar" },
    { id: "4", vendor: "PETRO-CANADA" },
    { id: "5", vendor: "Shellfish Co" },
    { id: "6", vendor: "Home Depot", vendorId: "hd" },
    { id: "7", vendor: "Home Depot", voided: true },
  ];
  const p = proposeVendorLinks(exp, vendors);
  deq(p.map((m) => [m.expense.id, m.vendor.id, m.kind]), [["1", "hd", "exact"], ["4", "fuel", "exact"], ["3", "ct", "partial"], ["2", "hd", "partial"]]);
  const yt = vendorYearTotals(
    [
      { date: "2025-03-01", subtotal: 100, hst: 13, total: 113 },
      { date: "2026-03-01", subtotal: 100, hst: 13, total: 113, businessPct: 50 },
      { date: "2026-04-01", subtotal: 100, hst: 13, total: 113, draft: true },
      { date: "2026-05-01", subtotal: 100, hst: 13, total: 113, voided: true },
    ],
    businessPart,
    countsExpense
  );
  deq(yt, [{ year: "2026", count: 1, subtotal: 50, hst: 6.5, total: 56.5 }, { year: "2025", count: 1, subtotal: 100, hst: 13, total: 113 }]);
  ok("vendors: name matching (exact / partial proposals, linked/void/merged skipped), yearly totals skip drafts and void");
}

// ------------------------------------------------------------------ export

{
  const businesses = { ygp: { id: "ygp", name: "Biz One", slug: "ygp", sort: 1 } };
  const expenses = [
    { id: "e1", bizId: "ygp", date: "2026-03-01", vendor: "Home Depot", vendorId: "hd", vendorHstNumber: "123456789RT0001", subtotal: 100, hst: 13, total: 113, category: "Purchases", categoryCode: "8320" },
    { id: "e2", bizId: "ygp", date: "2026-03-02", vendor: "Corner Store", subtotal: 50, hst: 6.5, total: 56.5, category: "Purchases", categoryCode: "8320" },
    { id: "e3", bizId: "ygp", date: "2026-03-03", vendor: "Koodo", subtotal: 40, hst: 5.2, total: 45.2, category: "Telephone", categoryCode: "9220", draft: true, needsReceipt: true },
  ];
  const data = { businesses, docs: [], payments: [], expenses, trips: [], vehicles: [], vehicleYears: [], subcontractors: [], payouts: [] };
  const out = buildExport(data, { from: "2026-01-01", to: "2026-12-31", bizId: "" });
  eq(out.sums.__all.expenses, 150); // the draft is not counted
  const sheet = out.tabs.find((s) => s.name === "Expenses");
  assert.ok(sheet, "expenses sheet has a Supplier HST # column");
  const cols = sheet.columns.map((c) => c.key);
  eq(cols[cols.indexOf("hst") + 1], "supplierHst");
  const rows = sheet.rows.filter((r) => r.vendor && r.business !== "TOTAL");
  deq(rows.map((r) => [r.vendor, r.supplierHst]), [["Home Depot", "123456789RT0001"], ["Corner Store", ""]]);
  const check = out.checks.find((c) => c.title.startsWith("Expenses with HST paid but no supplier HST number"));
  assert.ok(check && check.level === "warn");
  eq(check.items.length, 1);
  assert.match(JSON.stringify(check.items), /Corner Store/);
  ok("export: drafts left out, Supplier HST # next to HST paid, missing numbers flagged");
}

// ------------------------------------------------------------------ functions copy

{
  eq(fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n"), toCommonJs(fs.readFileSync(SRC, "utf8")), "functions/reminderLogic.js is out of date: node scripts/sync-reminder-logic.mjs");
  const C = require("./reminderLogic.js");
  deq(Object.keys(C).sort(), Object.keys(R).sort());
  deq(C.hstReminders([{ id: "a", name: "A" }], "2027-03-31"), R.hstReminders([{ id: "a", name: "A" }], "2027-03-31"));
  ok("functions/reminderLogic.js is the generated copy of src/js/admin/reminders.js");
}

// ------------------------------------------------------------------ daily function

{
  const MON = Date.parse("2027-03-29T13:00:00Z"); // Monday 09:00 Toronto
  eq(F.localDate(MON), "2027-03-29");
  eq(F.weekday("2027-03-29"), 1);
  const db = createDb({
    "businesses/ygp": { name: "Biz One", hstNumber: "721480762RT0001", hstFiling: { frequency: "annual", fiscalYearEnd: "12-31", individual: true } },
    "businesses/cm": { name: "Biz Two", hstNumber: "72148 0762 RT0001" },
    "recurringExpenses/r1": { bizId: "ygp", vendorId: "v1", vendorName: "Koodo", subtotal: 50, hst: 6.5, frequency: "monthly", startDate: "2027-01-15", active: true },
    "recurringExpenses/r2": { bizId: "ygp", vendorName: "Stopped", subtotal: 9, hst: 0, frequency: "monthly", startDate: "2027-01-01", active: false },
    // Already confirmed by the owner: must never be re-created or changed.
    "expenses/rec_r1_2027-01": { bizId: "ygp", vendor: "Koodo", subtotal: 55, hst: 7.15, total: 62.15, draft: false, recurringId: "r1" },
    "documents/i1": { type: "INVOICE", bizId: "ygp", number: "INV-1", status: "partially_paid", balance: 260, issueDate: "2027-03-01", balanceNote: "weather stripping" },
    "documents/i1/private/billTo": { clientName: "Jane Smith", phone: "(905) 555-0000" },
    "documents/i2": { type: "INVOICE", bizId: "ygp", number: "INV-2", status: "paid", balance: 0, issueDate: "2027-01-01" },
  });
  const sent = [];
  let fail = false;
  let clock = MON + 2 * 86400000; // Wednesday Mar 31: 30 days before Apr 30
  const deps = { db, now: () => clock, sendText: async (t) => (fail ? Promise.reject(new Error("gateway down")) : sent.push(t)) };
  const r1 = await F.makeReminders(deps).run();
  eq(r1.today, "2027-03-31");
  eq(r1.drafts, 2); // Feb and Mar; Jan exists (confirmed)
  eq(db.store.get("expenses/rec_r1_2027-01").subtotal, 55);
  eq(db.store.get("expenses/rec_r1_2027-02").draft, true);
  eq(db.store.get("expenses/rec_r1_2027-03").date, "2027-03-15");
  eq([...db.store.keys()].filter((k) => k.startsWith("expenses/rec_r2")).length, 0);
  eq(sent.length, 1);
  assert.match(sent[0], /^HST payment due Apr 30, 2027 \(30 days\).*Biz One \+ Biz Two/);
  eq(r1.texts.length, 1);
  eq(db.store.get(`reminderLog/${r1.texts[0]}`).status, "sent");

  // Same day again: nothing new created or sent.
  const r2 = await F.makeReminders(deps).run();
  eq(r2.drafts, 0);
  eq(sent.length, 1);
  deq(r2.skipped, r1.texts);

  // 7-day stage with the gateway down: marked failed, retried the next day.
  clock = Date.parse("2027-04-23T13:00:00Z");
  fail = true;
  const r3 = await F.makeReminders(deps).run();
  eq(r3.errors.length, 1);
  const key7 = "hst_721480762RT0001_payment_2027-04-30_7";
  eq(db.store.get(`reminderLog/${key7}`).status, "failed");
  fail = false;
  clock += 86400000;
  const r4 = await F.makeReminders(deps).run();
  deq(r4.texts, [key7]);
  eq(db.store.get(`reminderLog/${key7}`).attempts, 2);
  eq(sent.length, 2);
  assert.match(sent[1], /\(6 days\)/);
  eq(r3.drafts, 1); // April draft, made even while texting failed
  eq(r4.drafts, 0);

  // Monday: one overdue text to the owner (customers are never texted).
  clock = Date.parse("2027-04-26T13:00:00Z");
  const r5 = await F.makeReminders(deps).run();
  eq(sent.length, 3);
  eq(sent[2], "Overdue: 1 invoice, $260.00. INV-1 Jane S. $260.00, 56d (weather stripping). Admin > Overview.");
  deq(r5.texts, ["overdue_2027-04-26"]);
  await F.makeReminders(deps).run();
  eq(sent.length, 3); // not twice on the same Monday
  clock = Date.parse("2027-04-27T13:00:00Z"); // Tuesday: no overdue text
  await F.makeReminders(deps).run();
  eq(sent.length, 3);
  ok("daily function: drafts once per period (confirmed ones untouched), HST texts once per stage with retry, Monday overdue text");
}

console.log(`\nall ${n} reminder checks passed`);
