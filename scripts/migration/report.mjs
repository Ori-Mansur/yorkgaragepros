// Read-only: counts and totals from a snapshot, computed with the app's own code
// (normalizeDoc, buildExport and the Overview sums), per business.
//   node scripts/migration/report.mjs <snapshotLabel> [from] [to]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeDoc, bookHst, round2 } from "../../src/js/admin/money.js";
import { buildExport } from "../../src/js/admin/exportBuild.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [label = "after-phase8", from = "2025-01-01", to = "2026-12-31"] = process.argv.slice(2);
const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots", label, "firestore.json"), "utf8"));
const top = (c) => Object.entries(snap).filter(([p]) => p.startsWith(`${c}/`) && p.split("/").length === 2).map(([p, d]) => ({ id: p.split("/")[1], ...d }));

const businesses = Object.fromEntries(top("businesses").map((b) => [b.id, b]));
const legacyOwner = Object.values(businesses).find((b) => b.ownsLegacyRecords)?.id || null;
const priv = {};
for (const [p, d] of Object.entries(snap)) {
  const m = p.match(/^documents\/([^/]+)\/private\/([^/]+)$/);
  if (m) (priv[m[1]] ||= {})[m[2]] = d;
}
const allDocs = top("documents").map((raw) => {
  const n = normalizeDoc(raw, legacyOwner);
  return { ...n, id: raw.id, billTo: n.legacy ? { clientName: raw.clientName || "" } : priv[raw.id]?.billTo || {}, costing: priv[raw.id]?.costing || null };
});
const docs = allDocs.filter((d) => d.bizId);
const data = { businesses, docs, payments: top("payments"), expenses: top("expenses"), trips: top("mileage"), vehicles: top("vehicles"), vehicleYears: top("vehicleYears"), subcontractors: top("subcontractors"), payouts: top("partnerPayouts") };

// ---- counts
const count = (list, key) => list.reduce((a, x) => ((a[key(x)] = (a[key(x)] || 0) + 1), a), {});
console.log(`Snapshot ${label}, ${from} to ${to}`);
console.log("Documents by business/type/status:", JSON.stringify(count(allDocs, (d) => `${d.bizId || "(no business)"} ${d.type} ${d.status}`)));
console.log("Totals estimated (≈):", allDocs.filter((d) => d.totalsEstimated).length, "| old records without a business:", allDocs.filter((d) => d.legacy && !d.bizId).length);
console.log("Payments by business/kind:", JSON.stringify(count(data.payments, (p) => `${p.bizId} ${p.kind}`)));
const custLinks = Object.entries(snap).filter(([p]) => /^customers\/[^/]+\/byBusiness\//.test(p)).map(([, d]) => d);
console.log("Customers per business:", JSON.stringify(count(custLinks, (l) => l.bizId)), "| leads linked:", JSON.stringify(custLinks.filter((l) => l.leadSource).map((l) => l.leadSource)));
console.log("Counters:", top("counters").map((c) => `${c.id} next ${c.prefix ? c.prefix + "-" : ""}${String(c.next).padStart(c.pad || 0, "0")}`).join(", ") || "none");

// ---- Overview (same sums as OverviewPage.vue)
const inRange = (d) => d && d >= from && d <= to;
const sign = (d) => (d.type === "CREDIT_NOTE" ? -1 : 1);
const ov = {};
const add = (biz, key, v) => {
  for (const id of [biz, "ALL"]) ((ov[id] ||= {})[key] = round2((ov[id][key] || 0) + v));
};
for (const d of docs.filter((x) => ["INVOICE", "RECEIPT", "CREDIT_NOTE"].includes(x.type) && x.status !== "void")) {
  if (!inRange(d.issueDate)) continue;
  add(d.bizId, "revenue", sign(d) * (d.total - bookHst(d)));
  add(d.bizId, "hst", sign(d) * bookHst(d));
}
for (const p of data.payments) if (!p.voided && inRange(p.date)) add(p.bizId, "received", Number(p.amount) || 0);
for (const d of docs) if (d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0) add(d.bizId, "outstanding", d.balance);
console.log("\nOverview:");
for (const [id, v] of Object.entries(ov)) console.log(`  ${id.padEnd(11)} revenue ${v.revenue ?? 0}  HST ${v.hst ?? 0}  received ${v.received ?? 0}  outstanding ${v.outstanding ?? 0}`);

// ---- Export (buildExport): summary + HST + checks
const ex = buildExport(data, { from, to });
console.log("\nExport summary:");
for (const [id, s] of Object.entries(ex.sums)) console.log(`  ${s.name.padEnd(17)} revenue ${s.revenue}  HST ${s.hst}  received ${s.received}  expenses ${s.expenses}  ITCs ${s.itc}  net ${s.net}  outstanding ${s.outstanding}`);
console.log("\nHST summary:", JSON.stringify(ex.hst));
for (const t of ex.tabs) {
  const tot = t.rows.find((r) => r.business === "TOTAL");
  console.log(`  tab ${t.name}: ${t.rows.length - (tot ? 1 : 0)} rows${tot ? ` total ${JSON.stringify(Object.fromEntries(Object.entries(tot).filter(([k]) => !["business", "__bold"].includes(k))))}` : ""}`);
}
console.log("\nChecks:");
for (const c of ex.checks) if (c.items?.length) console.log(`  [${c.level}] ${c.title}: ${c.items.join("; ")}`);
