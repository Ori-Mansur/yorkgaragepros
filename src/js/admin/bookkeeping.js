// src/js/admin/bookkeeping.js
// Pure calculations for expenses, mileage, job profit, partner shares,
// subcontractors and warranty (no database code, so they can be tested alone).
import { bookHst, round2 } from "./money.js";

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

/**
 * GST/HST registration numbers: the 9-digit business number, either alone
 * (as some suppliers print it, e.g. 781004817) or + "RT" + 4 digits.
 * Supplier numbers are stored exactly as printed (trimmed, nothing added);
 * spaces and dashes are ignored only when checking them.
 */
export const normalizeHstNumber = (s) => String(s || "").toUpperCase().replace(/[\s-]/g, "");
export const validHstNumber = (s) => /^\d{9}(RT\d{4})?$/.test(normalizeHstNumber(s));
/** True for a number printed without the RT program account (9 digits only). */
export const hstNumberIs9Only = (s) => /^\d{9}$/.test(normalizeHstNumber(s));
/** A supplier's number as printed: trimmed, nothing added or reformatted. */
export const cleanHstNumber = (s) => String(s || "").trim();
export const formatHstNumber = (s) => {
  const n = normalizeHstNumber(s);
  return /^\d{9}RT\d{4}$/.test(n) ? `${n.slice(0, 5)} ${n.slice(5, 9)} ${n.slice(9)}` : String(s || "").trim();
};

/**
 * Whether an expense counts in any total: not void, and not a draft. Drafts
 * (e.g. from a recurring expense, marked "Needs receipt") count only once confirmed.
 */
export const countsExpense = (e) => !!e && !e.voided && !e.draft;

/** Totals of a list of expenses (void ones and drafts skipped): business amounts only. */
export function expenseTotals(list) {
  return list
    .filter(countsExpense)
    .reduce(
      (t, e) => {
        const b = businessPart(e);
        return { subtotal: round2(t.subtotal + b.subtotal), hst: round2(t.hst + b.hst), total: round2(t.total + b.total), count: t.count + 1 };
      },
      { subtotal: 0, hst: 0, total: 0, count: 0 }
    );
}

/** Expense category (CRA line code) that replaces each kind of estimate. */
export const LEAD_COST_CODE = "8521"; // Advertising (e.g. HomeStars lead charges)

/**
 * Category code for an estimated job cost line, from its label, when the
 * line has none set in Pricing (generic keywords, no business names).
 */
export function guessJobCostCode(label) {
  const l = String(label || "").toLowerCase();
  if (/trailer|truck|rental|equipment/.test(l)) return "8910"; // Rent (incl. equipment and truck rental)
  if (/deliver|freight|shipping|courier/.test(l)) return "9275"; // Delivery, freight and express
  if (/dispos|dump|waste|recycl/.test(l)) return "9270"; // Other expenses
  if (/fuel|gas/.test(l)) return "9281"; // Motor vehicle expenses
  return "";
}

/**
 * Job profit (all before HST), line by line, with no double counting:
 *   - each estimated job cost (e.g. trailer, disposal) is replaced by the job's
 *     actual expenses in that line's category, when any are entered;
 *   - the estimated lead cost is replaced by actual expenses in the lead
 *     category (Advertising, 8521);
 *   - the estimated supplier cost is replaced by the job's other actual
 *     expenses (not subcontractors, not matched above);
 *   - subcontractor payments are expenses linked to a subcontractor.
 *   profit before partner = revenue - all of the above
 *   partner share = partner % of that (when positive); profit = the rest.
 * jobCostLines: [{ label, amount, categoryCode }] with amount already for the
 * whole job (per-door costs multiplied out).
 */
export function jobProfit({ doc, costing, expenses = [], partner = null, jobCostLines = null }) {
  // Revenue before HST, less credit notes on this invoice (credits include HST,
  // so they are converted at the invoice's own before-HST ratio).
  const gross = num(doc?.total);
  const beforeHst = gross - bookHst(doc);
  const ratio = gross ? beforeHst / gross : 1;
  const revenue = round2(beforeHst - num(doc?.creditTotal) * ratio);

  const live = expenses.filter(countsExpense);
  const subs = live.filter((e) => e.subcontractorId);
  const pool = live.filter((e) => !e.subcontractorId);
  const used = new Set();
  const take = (code) => {
    const hit = code ? pool.filter((e) => !used.has(e) && String(e.categoryCode || "") === code) : [];
    hit.forEach((e) => used.add(e));
    return hit;
  };
  const line = (label, estimate, code) => {
    const hit = take(code);
    const actual = expenseTotals(hit).subtotal;
    return { label, categoryCode: code, estimate: round2(estimate), actual, used: hit.length ? "actual" : "estimate", amount: hit.length ? actual : round2(estimate), count: hit.length };
  };

  const doors = Math.max(1, num(costing?.summary?.doors) || 1);
  const jobLines = (jobCostLines ||
    (costing?.jobCosts || []).map((j) => ({ label: j.label, amount: num(j.amount) * (j.per === "door" ? doors : 1), categoryCode: j.categoryCode || guessJobCostCode(j.label) }))
  ).map((j) => line(j.label || "Job cost", num(j.amount), j.categoryCode || guessJobCostCode(j.label)));
  // Older costing without line detail: one combined estimate line.
  if (!jobLines.length && num(costing?.summary?.jobCostTotal)) jobLines.push(line("Job costs", num(costing.summary.jobCostTotal), ""));
  const lead = line("Lead cost", num(costing?.leadCost), LEAD_COST_CODE);
  // Everything else the job bought replaces the supplier estimate.
  const rest = pool.filter((e) => !used.has(e));
  const supplierActual = expenseTotals(rest).subtotal;
  const supplierEstimated = round2(num(costing?.summary?.goodsCost));
  const usedActual = rest.length > 0;
  const supplierLine = { label: "Supplier costs", estimate: supplierEstimated, actual: supplierActual, used: usedActual ? "actual" : "estimate", amount: usedActual ? supplierActual : supplierEstimated, count: rest.length };

  const subcontractors = expenseTotals(subs).subtotal;
  const jobCosts = round2(jobLines.reduce((s, l) => s + l.amount, 0));
  const beforePartner = round2(revenue - supplierLine.amount - jobCosts - lead.amount - subcontractors);
  const pct = partner?.name ? Math.min(100, Math.max(0, num(partner.pct))) : 0;
  const partnerShare = beforePartner > 0 ? round2((beforePartner * pct) / 100) : 0;
  return {
    revenue,
    lines: [supplierLine, ...jobLines, lead],
    supplier: supplierLine.amount,
    supplierActual,
    supplierEstimated,
    usedActual,
    jobCosts,
    leadCost: lead.amount,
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
  // Business km per business (one vehicle can serve several businesses).
  const byBiz = {};
  for (const t of live) if (t.isBusiness !== false) byBiz[t.bizId || ""] = round2((byBiz[t.bizId || ""] || 0) + num(t.km));
  const personalLogged = round2(live.filter((t) => t.isBusiness === false).reduce((s, t) => s + num(t.km), 0));
  const start = year.startOdometer === "" || year.startOdometer == null ? null : num(year.startOdometer);
  const end = year.endOdometer === "" || year.endOdometer == null ? null : num(year.endOdometer);
  const totalKm = start !== null && end !== null && end > start ? round2(end - start) : null;
  const businessPct = totalKm ? round2(Math.min(100, (businessKm / totalKm) * 100)) : null;
  const rate = year.estimateRate === "" || year.estimateRate == null ? null : num(year.estimateRate);
  const byBizPct = Object.fromEntries(Object.entries(byBiz).map(([b, km]) => [b, totalKm ? round2((km / totalKm) * 100) : null]));
  return { businessKm, personalLogged, totalKm, businessPct, byBiz, byBizPct, estimate: rate !== null ? round2(businessKm * rate) : null, rate, trips: live.length };
}

/** Subcontractor totals for a calendar year, with the T5018 review flag ($500+). */
export function subcontractorYearTotals(expenses, yearNumber) {
  const out = {};
  for (const e of expenses) {
    if (!countsExpense(e) || !e.subcontractorId || !String(e.date || "").startsWith(String(yearNumber))) continue;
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
