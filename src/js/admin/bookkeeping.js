// src/js/admin/bookkeeping.js
// Pure calculations for expenses, mileage, job profit, partner shares,
// subcontractors and warranty (no database code, so they can be tested alone).
import { round2 } from "./money.js";

/**
 * CRA Form T2125 expense lines (starting list; each business can edit its own
 * in Settings > Businesses). The accountant confirms the final line for each.
 */
export const T2125_CATEGORIES = [
  { code: "8320", name: "Purchases / materials (cost of goods sold)" },
  { code: "8360", name: "Subcontracts" },
  { code: "8521", name: "Advertising" },
  { code: "8523", name: "Meals and entertainment" },
  { code: "8690", name: "Insurance" },
  { code: "8710", name: "Interest and bank charges" },
  { code: "8760", name: "Business taxes, licences and memberships" },
  { code: "8810", name: "Office expenses" },
  { code: "8811", name: "Office stationery and supplies" },
  { code: "8860", name: "Professional fees (legal, accounting)" },
  { code: "8871", name: "Management and administration fees" },
  { code: "8910", name: "Rent (incl. equipment and truck rental)" },
  { code: "8960", name: "Repairs and maintenance" },
  { code: "9060", name: "Salaries, wages and benefits" },
  { code: "9200", name: "Travel" },
  { code: "9220", name: "Telephone and utilities" },
  { code: "9224", name: "Fuel (not motor vehicle)" },
  { code: "9275", name: "Delivery, freight and express" },
  { code: "9281", name: "Motor vehicle expenses" },
  { code: "9270", name: "Other expenses (incl. software)" },
  { code: "9936", name: "Tools and equipment (capital cost allowance)" },
];

export const categoriesOf = (business) => (business?.expenseCategories?.length ? business.expenseCategories : T2125_CATEGORIES);

export const DEFAULT_WARRANTY_MONTHS = 12;
export const T5018_THRESHOLD = 500;

const num = (v) => Number(v) || 0;

/** Business part of an expense (receipts mixing business and personal items). */
export function businessPart(e) {
  const pct = e.businessPct === undefined || e.businessPct === null || e.businessPct === "" ? 100 : Math.min(100, Math.max(0, num(e.businessPct)));
  return { pct, subtotal: round2((num(e.subtotal) * pct) / 100), hst: round2((num(e.hst) * pct) / 100), total: round2((num(e.total) * pct) / 100) };
}

/** Totals of a list of expenses (void ones skipped): business amounts only. */
export function expenseTotals(list) {
  return list
    .filter((e) => !e.voided)
    .reduce(
      (t, e) => {
        const b = businessPart(e);
        return { subtotal: round2(t.subtotal + b.subtotal), hst: round2(t.hst + b.hst), total: round2(t.total + b.total), count: t.count + 1 };
      },
      { subtotal: 0, hst: 0, total: 0, count: 0 }
    );
}

/**
 * Job profit (all before HST):
 *   revenue - supplier costs - job costs - lead cost - subcontractors = profit before partner
 *   partner share = partner % of that profit (when positive)
 *   profit = profit before partner - partner share
 * Supplier costs: the job's actual expenses when any are entered, otherwise the
 * estimate from the quote's costing. Subcontractor payments are expenses
 * linked to a subcontractor.
 */
export function jobProfit({ doc, costing, expenses = [], partner = null }) {
  // Revenue before HST, less credit notes on this invoice (credits include HST,
  // so they are converted at the invoice's own before-HST ratio).
  const gross = num(doc?.total);
  const beforeHst = gross - num(doc?.hst);
  const ratio = gross ? beforeHst / gross : 1;
  const revenue = round2(beforeHst - num(doc?.creditTotal) * ratio);
  const live = expenses.filter((e) => !e.voided);
  const subs = live.filter((e) => e.subcontractorId);
  const supplies = live.filter((e) => !e.subcontractorId);
  const supplierActual = expenseTotals(supplies).subtotal;
  const supplierEstimated = round2(num(costing?.summary?.goodsCost));
  const usedActual = supplies.length > 0;
  const supplier = usedActual ? supplierActual : supplierEstimated;
  const jobCosts = round2(num(costing?.summary?.jobCostTotal));
  const leadCost = round2(num(costing?.leadCost));
  const subcontractors = expenseTotals(subs).subtotal;
  const beforePartner = round2(revenue - supplier - jobCosts - leadCost - subcontractors);
  const pct = partner?.name ? Math.min(100, Math.max(0, num(partner.pct))) : 0;
  const partnerShare = beforePartner > 0 ? round2((beforePartner * pct) / 100) : 0;
  return {
    revenue,
    supplier,
    supplierActual,
    supplierEstimated,
    usedActual,
    jobCosts,
    leadCost,
    subcontractors,
    beforePartner,
    partnerName: partner?.name || "",
    partnerPct: pct,
    partnerShare,
    profit: round2(beforePartner - partnerShare),
  };
}

/**
 * Mileage for one year: business km from the logbook, total km from the start
 * and end odometer readings, business-use %. The per-km figure is only an
 * estimate (rate x business km); the accountant decides the method.
 */
export function mileageYear(trips, year = {}) {
  const live = trips.filter((t) => !t.voided);
  const businessKm = round2(live.filter((t) => t.isBusiness !== false).reduce((s, t) => s + num(t.km), 0));
  const personalLogged = round2(live.filter((t) => t.isBusiness === false).reduce((s, t) => s + num(t.km), 0));
  const start = year.startOdometer === "" || year.startOdometer == null ? null : num(year.startOdometer);
  const end = year.endOdometer === "" || year.endOdometer == null ? null : num(year.endOdometer);
  const totalKm = start !== null && end !== null && end > start ? round2(end - start) : null;
  const businessPct = totalKm ? round2(Math.min(100, (businessKm / totalKm) * 100)) : null;
  const rate = year.estimateRate === "" || year.estimateRate == null ? null : num(year.estimateRate);
  return { businessKm, personalLogged, totalKm, businessPct, estimate: rate !== null ? round2(businessKm * rate) : null, rate, trips: live.length };
}

/** Subcontractor totals for a calendar year, with the T5018 review flag ($500+). */
export function subcontractorYearTotals(expenses, yearNumber) {
  const out = {};
  for (const e of expenses) {
    if (e.voided || !e.subcontractorId || !String(e.date || "").startsWith(String(yearNumber))) continue;
    const t = (out[e.subcontractorId] ||= { subcontractorId: e.subcontractorId, name: e.subcontractorName || "", total: 0, hst: 0, payments: 0 });
    const b = businessPart(e);
    t.total = round2(t.total + b.subtotal);
    t.hst = round2(t.hst + b.hst);
    t.payments += 1;
  }
  for (const t of Object.values(out)) t.t5018 = t.total >= T5018_THRESHOLD;
  return out;
}

/** Partner totals: shares earned on jobs vs payouts made. */
export function partnerTotals(shares, payouts) {
  const out = {};
  for (const s of shares) {
    if (!s.partnerName) continue;
    const t = (out[s.partnerName] ||= { name: s.partnerName, owed: 0, paid: 0, jobs: 0 });
    t.owed = round2(t.owed + num(s.amount));
    t.jobs += 1;
  }
  for (const p of payouts) {
    if (p.voided || !p.partnerName) continue;
    const t = (out[p.partnerName] ||= { name: p.partnerName, owed: 0, paid: 0, jobs: 0 });
    t.paid = round2(t.paid + num(p.amount));
  }
  for (const t of Object.values(out)) t.balance = round2(t.owed - t.paid);
  return out;
}

/** Warranty end = install date + months (local dates, YYYY-MM-DD). */
export function warrantyEnd(installDate, months = DEFAULT_WARRANTY_MONTHS) {
  if (!installDate) return "";
  const [y, m, d] = installDate.split("-").map(Number);
  const dt = new Date(y, m - 1 + Number(months || 0), d);
  // Month overflow (e.g. Jan 31 + 1 month) clamps to the month's last day.
  if (dt.getDate() !== d) dt.setDate(0);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export const daysUntil = (iso, today = new Date()) => {
  if (!iso) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round((new Date(y, m - 1, d) - t) / 86400000);
};
