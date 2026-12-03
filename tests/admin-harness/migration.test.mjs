// Phase 8 checks that need no live data.
//   node tests/admin-harness/migration.test.mjs
import assert from "node:assert/strict";
import { bookHst } from "../../src/js/admin/money.js";
import { buildExport } from "../../src/js/admin/exportBuild.js";
import { jobProfit } from "../../src/js/admin/bookkeeping.js";

let n = 0;
const ok = (name) => console.log(`ok ${++n} - ${name}`);
const eq = assert.equal;

// ---- 0000038: issued as $490 with no HST; the books treat it as HST-included
const adjusted = {
  id: "w38",
  bizId: "cm",
  type: "INVOICE",
  number: "0000038",
  issueDate: "2026-09-05",
  status: "paid",
  subtotal: 490,
  hst: 0,
  total: 490,
  amountPaid: 490,
  bookAdjustment: { kind: "hst-included", revenue: 433.63, hst: 56.37, note: "x" },
  billTo: { clientName: "Customer" },
};
const normal = { id: "w39", bizId: "cm", type: "INVOICE", number: "0000039", issueDate: "2026-09-10", status: "paid", subtotal: 150, hst: 19.5, total: 169.5, amountPaid: 169.5, billTo: { clientName: "Shop" } };

eq(bookHst(adjusted), 56.37);
eq(bookHst(normal), 19.5);
eq(bookHst({}), 0);
ok("booked HST: the adjustment when there is one, otherwise the document's HST");

const businesses = { cm: { id: "cm", name: "The Car Matcher", slug: "carmatcher", sort: 1 } };
const data = { businesses, docs: [adjusted, normal], payments: [], expenses: [], trips: [], vehicles: [], vehicleYears: [], subcontractors: [], payouts: [] };
const out = buildExport(data, { from: "2026-01-01", to: "2026-12-31", bizId: "" });
const H = out.hst.__all;
eq(H.line101, 433.63 + 150);
eq(H.line103, 56.37 + 19.5);
const inc = out.tabs.find((t) => t.name === "Income").rows.filter((r) => !r.__bold);
const r38 = inc.find((r) => r.number === "0000038");
eq(r38.subtotal, 433.63);
eq(r38.hst, 56.37);
eq(r38.total, 490);
assert.match(r38.note, /HST-included/);
ok("export + HST summary count $56.37 HST collected on 0000038; total stays $490");

const p = jobProfit({ doc: adjusted, costing: null, expenses: [] });
eq(p.revenue, 433.63);
ok("job profit uses revenue before booked HST");

// ---- numbering log: logged gaps are explained, not warned about; other gaps still warn
{
  const inv = (num, id) => ({ id, bizId: "cm", type: "INVOICE", number: num, issueDate: "2026-09-10", status: "paid", total: 1, hst: 0, amountPaid: 1, billTo: { clientName: "C", address: "a" } });
  const biz = { cm: { ...businesses.cm, numberingGaps: [{ type: "INVOICE", from: "0000001", to: "0000005", reason: "tests" }, { type: "INVOICE", from: "0000043", to: "0000043", reason: "draft" }] } };
  const docs = [inv("0000006", "a"), inv("0000042", "b"), inv("0000044", "c"), inv("0000046", "d")];
  for (let k = 7; k < 42; k++) docs.push(inv(String(k).padStart(7, "0"), `x${k}`));
  const o = buildExport({ ...data, businesses: biz, docs }, { from: "2026-01-01", to: "2026-12-31" });
  const warn = o.checks.find((c) => c.title === "Gaps in document numbering");
  eq(warn.items.length, 1);
  assert.match(warn.items[0], /0000045/);
  const info = o.checks.find((c) => c.title === "Numbering gaps explained in the numbering log");
  eq(info.items.length, 2);
  ok("numbering log: 0000043 explained; an unlogged gap (0000045) still warns");
}

// ---- converted old invoice whose payment was never recorded: receivable with a note, not "outstanding" on Overview
{
  const old = { id: "o1", bizId: "cm", type: "INVOICE", number: "INV-1002", issueDate: "2026-01-25", status: "unknown", total: 350, hst: 0, amountPaid: 0, balance: 350, billTo: { clientName: "J" } };
  const o = buildExport({ ...data, docs: [old] }, { from: "2026-01-01", to: "2026-12-31" });
  const rec = o.tabs.find((t) => t.name === "Receivables").rows.filter((r) => !r.__bold);
  eq(rec.length, 1);
  assert.match(rec[0].note, /payments not tracked/);
  ok("old invoice with no recorded payment: receivable flagged 'payments not tracked'");
}

console.log(`\nall ${n} migration checks passed`);
