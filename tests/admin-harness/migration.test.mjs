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

console.log(`\nall ${n} migration checks passed`);
