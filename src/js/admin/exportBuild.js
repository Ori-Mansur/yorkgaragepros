// src/js/admin/exportBuild.js
// Accountant export: builds every tab, the annual HST summary and the checks
// from loaded data (no database code, so it can be tested). Everything is by
// invoice / expense / trip date, never by payment date (except the Payments tab).
// Uses the same calculations as the admin screens (jobProfit, businessPart...).
import { bookHst, round2 } from "./money.js";
import { T5018_THRESHOLD, businessPart, countsExpense, jobProfit, mileageYear, subcontractorYearTotals } from "./bookkeeping.js";

const num = (v) => Number(v) || 0;
const TYPE_LABEL = { INVOICE: "Invoice", RECEIPT: "Sales receipt", CREDIT_NOTE: "Credit note", QUOTE: "Quote" };

const slug = (s) =>
  String(s || "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 40) || "vendor";

/** Receipt file name in the ZIP: date_vendor_amount.ext (unique). */
export function receiptFileName(e, used = new Set()) {
  const ext = (String(e.receiptName || e.receiptPath || "").match(/\.([a-z0-9]{2,5})$/i)?.[1] || "jpg").toLowerCase();
  let name = `${e.date}_${slug(e.vendor)}_${num(e.total).toFixed(2)}`;
  let out = `${name}.${ext}`;
  for (let k = 2; used.has(out); k++) out = `${name}_${k}.${ext}`;
  used.add(out);
  return out;
}

const years = (from, to) => {
  const out = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) out.push(y);
  return out;
};

/**
 * data: { businesses, docs, payments, expenses, trips, vehicles, vehicleYears,
 *         subcontractors, payouts }  (docs normalized, with billTo + costing)
 * opts: { from, to, bizId }  bizId "" = all businesses combined
 */
export function buildExport(data, { from, to, bizId = "" }) {
  const B = data.businesses || {};
  const bname = (id) => B[id]?.name || id || "";
  const bizOk = (id) => !bizId || id === bizId;
  const inR = (d) => !!d && d >= from && d <= to;
  const bizList = Object.values(B)
    .filter((b) => bizOk(b.id))
    .sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99));
  const docs = data.docs.filter((d) => bizOk(d.bizId));
  const byId = Object.fromEntries(data.docs.map((d) => [d.id, d]));
  const payments = data.payments.filter((p) => bizOk(p.bizId));
  const expenses = data.expenses.filter((e) => bizOk(e.bizId));
  const trips = data.trips.filter((t) => bizOk(t.bizId));
  const tabs = [];
  const tab = (name, columns, rows, note = "") => {
    const t = { name, columns, rows, note };
    tabs.push(t);
    return t;
  };
  const M = (key, label, width) => ({ key, label, type: "money", width });
  const T = (key, label, width) => ({ key, label, type: "text", width });
  const N = (key, label, width) => ({ key, label, type: "number", width });

  // ---------------------------------------------------------------- Income
  const SALES = ["INVOICE", "RECEIPT", "CREDIT_NOTE"];
  const salesDocs = docs.filter((d) => SALES.includes(d.type) && inR(d.issueDate)).sort((a, b) => a.issueDate.localeCompare(b.issueDate) || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
  const live = salesDocs.filter((d) => d.status !== "void");
  const sign = (d) => (d.type === "CREDIT_NOTE" ? -1 : 1);
  const incomeRow = (d) => ({
    business: bname(d.bizId),
    number: d.number,
    type: TYPE_LABEL[d.type] || d.type,
    date: d.issueDate,
    customer: d.billTo?.clientName || "",
    subtotal: round2(sign(d) * (num(d.total) - bookHst(d))),
    hst: round2(sign(d) * bookHst(d)),
    total: round2(sign(d) * num(d.total)),
    status: d.status,
    creditFor: d.revisesNumber || "",
    note: d.totalsEstimated ? "Old record: totals recalculated from line items" : d.bookAdjustment ? "Books: total treated as HST-included (internal adjustment)" : "",
  });
  const incomeRows = live.map(incomeRow);
  const incomeTotal = incomeRows.reduce((t, r) => ({ subtotal: round2(t.subtotal + r.subtotal), hst: round2(t.hst + r.hst), total: round2(t.total + r.total) }), { subtotal: 0, hst: 0, total: 0 });
  tab(
    "Income",
    [T("business", "Business"), T("number", "Number", 14), T("type", "Type", 14), T("date", "Invoice date", 12), T("customer", "Customer", 26), M("subtotal", "Subtotal (before HST)"), M("hst", "HST"), M("total", "Total"), T("status", "Status", 14), T("creditFor", "Credit for", 12), T("note", "Note", 30)],
    [...incomeRows, { business: "TOTAL", ...incomeTotal, __bold: true }],
    "Invoices, sales receipts and credit notes (negative) by invoice date. Void documents are on the Voided tab."
  );
  tab(
    "Voided",
    [T("business", "Business"), T("number", "Number", 14), T("type", "Type", 14), T("date", "Date", 12), T("customer", "Customer", 26), M("total", "Total"), T("reason", "Void reason", 40)],
    [
      ...salesDocs.filter((d) => d.status === "void").map((d) => ({ business: bname(d.bizId), number: d.number, type: TYPE_LABEL[d.type], date: d.issueDate, customer: d.billTo?.clientName || "", total: num(d.total), reason: d.voidReason || "" })),
      ...expenses.filter((e) => e.voided && inR(e.date)).map((e) => ({ business: bname(e.bizId), number: "", type: "Expense", date: e.date, customer: e.vendor, total: num(e.total), reason: e.voidReason || "" })),
    ],
    "Voided invoices, receipts, credit notes and expenses in the range, with the reason. They are not counted anywhere else."
  );

  // ---------------------------------------------------------------- Payments
  const payRows = payments
    .filter((p) => !p.voided && inR(p.date))
    .map((p) => ({ business: bname(p.bizId), date: p.date, receipt: p.receiptNumber, invoice: p.docNumber || byId[p.invoiceId || p.docId]?.number || "", kind: p.kind === "deposit" ? "Deposit" : p.kind === "sale" ? "Sales receipt" : "Payment", method: p.method || "", amount: num(p.amount), tip: num(p.tip) }));
  // Old sales receipts (before payment tracking) were paid in full on the day.
  for (const d of live) if (d.legacy && d.type === "RECEIPT") payRows.push({ business: bname(d.bizId), date: d.issueDate, receipt: d.number, invoice: d.number, kind: "Sales receipt (old record)", method: d.paymentMethod || "", amount: num(d.total), tip: 0 });
  payRows.sort((a, b) => a.date.localeCompare(b.date));
  const payTotal = payRows.reduce((t, r) => ({ amount: round2(t.amount + r.amount), tip: round2(t.tip + r.tip) }), { amount: 0, tip: 0 });
  tab(
    "Payments",
    [T("business", "Business"), T("date", "Payment date", 12), T("receipt", "Receipt #", 14), T("invoice", "Invoice #", 14), T("kind", "Type", 16), T("method", "Method", 14), M("amount", "Amount"), M("tip", "Tip")],
    [...payRows, { business: "TOTAL", ...payTotal, __bold: true }],
    "Money received in the range, by payment date (tips are not part of the invoice)."
  );

  // ---------------------------------------------------------------- Receivables at the end date
  const recRows = [];
  for (const d of docs) {
    if (d.type !== "INVOICE" || d.status === "void" || !d.issueDate || d.issueDate > to) continue;
    let paid;
    let note = "";
    if (d.legacy || d.status === "unknown") {
      paid = num(d.amountPaid);
      note = "Old record: payments not tracked; check before relying on it";
    } else {
      paid = data.payments.filter((p) => !p.voided && (p.invoiceId || p.docId) === d.id && p.date <= to).reduce((s, p) => s + num(p.amount), 0);
    }
    const credits = data.docs.filter((c) => c.type === "CREDIT_NOTE" && c.status !== "void" && c.revisesDocId === d.id && c.issueDate <= to).reduce((s, c) => s + num(c.total), 0);
    const balance = round2(num(d.total) - credits - paid);
    if (balance <= 0.004) continue;
    const days = Math.round((new Date(`${to}T00:00:00`) - new Date(`${d.issueDate}T00:00:00`)) / 86400000);
    recRows.push({ business: bname(d.bizId), number: d.number, date: d.issueDate, customer: d.billTo?.clientName || "", total: num(d.total), paid: round2(paid), credits: round2(credits), balance, days, note });
  }
  recRows.sort((a, b) => a.date.localeCompare(b.date));
  tab(
    "Receivables",
    [T("business", "Business"), T("number", "Invoice", 14), T("date", "Invoice date", 12), T("customer", "Customer", 26), M("total", "Total"), M("paid", `Paid by ${to}`), M("credits", "Credits"), M("balance", `Balance at ${to}`), N("days", "Days outstanding", 12), T("note", "Note", 34)],
    [...recRows, { business: "TOTAL", balance: round2(recRows.reduce((s, r) => s + r.balance, 0)), __bold: true }],
    `Unpaid invoice balances as of ${to} (payments and credits dated after ${to} are not counted).`
  );

  // ---------------------------------------------------------------- Expenses
  const used = new Set();
  const liveExp = expenses.filter((e) => countsExpense(e) && inR(e.date)).sort((a, b) => a.date.localeCompare(b.date));
  const receiptNames = {};
  for (const e of liveExp) if (e.receiptPath) receiptNames[e.id] = receiptFileName(e, used);
  const expRows = liveExp.map((e) => {
    const b = businessPart(e);
    return {
      business: bname(e.bizId),
      date: e.date,
      vendor: e.vendor,
      code: e.categoryCode || "",
      category: e.category || "",
      job: e.jobId ? e.jobNumber || byId[e.jobId]?.number || "job" : "Overhead",
      subcontractor: e.subcontractorName || "",
      subtotal: num(e.subtotal),
      hst: num(e.hst),
      supplierHst: String(e.vendorHstNumber || "").trim(), // as printed by the supplier
      total: num(e.total),
      pct: b.pct,
      bizSubtotal: b.subtotal,
      bizHst: b.hst,
      method: e.paymentMethod || "",
      receipt: receiptNames[e.id] || "",
      note: e.note || "",
    };
  });
  const expTotal = expRows.reduce((t, r) => ({ subtotal: round2(t.subtotal + r.subtotal), hst: round2(t.hst + r.hst), total: round2(t.total + r.total), bizSubtotal: round2(t.bizSubtotal + r.bizSubtotal), bizHst: round2(t.bizHst + r.bizHst) }), { subtotal: 0, hst: 0, total: 0, bizSubtotal: 0, bizHst: 0 });
  tab(
    "Expenses",
    [T("business", "Business"), T("date", "Date", 12), T("vendor", "Vendor", 24), T("code", "T2125 line", 10), T("category", "Category", 30), T("job", "Job / overhead", 14), T("subcontractor", "Subcontractor", 18), M("subtotal", "Subtotal"), M("hst", "HST paid"), T("supplierHst", "Supplier HST #", 18), M("total", "Total"), N("pct", "Business %", 10), M("bizSubtotal", "Business portion"), M("bizHst", "Business HST (ITC)"), T("method", "Paid with", 12), T("receipt", "Receipt file", 30), T("note", "Note", 24)],
    [...expRows, { business: "TOTAL", ...expTotal, __bold: true }],
    "Every expense by date. Business portion = amount x business-use %; only the business portion counts."
  );
  const cats = {};
  for (const r of expRows) {
    const k = `${r.business}|${r.code}|${r.category}`;
    const c = (cats[k] ||= { business: r.business, code: r.code, category: r.category || "(no category)", count: 0, bizSubtotal: 0, bizHst: 0 });
    c.count += 1;
    c.bizSubtotal = round2(c.bizSubtotal + r.bizSubtotal);
    c.bizHst = round2(c.bizHst + r.bizHst);
  }
  tab(
    "Expenses by category",
    [T("business", "Business"), T("code", "T2125 line", 10), T("category", "Category", 34), N("count", "Expenses", 10), M("bizSubtotal", "Business portion (before HST)"), M("bizHst", "HST paid (ITC)")],
    [...Object.values(cats).sort((a, b) => a.business.localeCompare(b.business) || a.code.localeCompare(b.code)), { business: "TOTAL", bizSubtotal: expTotal.bizSubtotal, bizHst: expTotal.bizHst, __bold: true }],
    "Business portion by CRA T2125 line. Your accountant confirms each line."
  );

  // ---------------------------------------------------------------- Mileage (per vehicle)
  const vehicles = data.vehicles || [];
  const vName = (id) => vehicles.find((v) => v.id === id)?.name || "";
  const mileageRows = [];
  for (const v of vehicles) {
    for (const y of years(from, to)) {
      const yd = (data.vehicleYears || []).find((x) => x.vehicleId === v.id && Number(x.year) === y) || {};
      // Business-use % is per vehicle across ALL businesses (owner export).
      const all = data.trips.filter((t) => t.vehicleId === v.id && !t.voided && String(t.date).startsWith(String(y)));
      if (!all.length && yd.startOdometer == null) continue;
      const s = mileageYear(all, yd);
      const base = { vehicle: v.name, vin: v.vin || "", plate: v.plate || "", desc: [v.year, v.make, v.model, v.trim].filter(Boolean).join(" "), year: y, start: yd.startOdometer ?? "", end: yd.endOdometer ?? "", totalKm: s.totalKm ?? "" };
      mileageRows.push({ ...base, who: "All businesses", km: s.businessKm, pct: s.businessPct ?? "", __bold: true });
      for (const [b, km] of Object.entries(s.byBiz)) if (bizOk(b)) mileageRows.push({ ...base, who: bname(b), km, pct: s.byBizPct[b] ?? "" });
      mileageRows.push({ ...base, who: "Personal (logged)", km: s.personalLogged, pct: s.totalKm ? round2((s.personalLogged / s.totalKm) * 100) : "" });
    }
  }
  tab(
    "Mileage by vehicle",
    [T("vehicle", "Vehicle", 14), T("vin", "VIN", 20), T("plate", "Plate", 10), T("desc", "Year / make / model", 26), N("year", "Year", 8), N("start", "Odometer start", 14), N("end", "Odometer end", 14), N("totalKm", "Total km", 12), T("who", "Business", 20), N("km", "Km", 10), N("pct", "% of total km", 12)],
    mileageRows,
    "Business-use % = business km / total km on the odometer, for the whole calendar year. A per-km figure is only an estimate; your accountant decides the method."
  );
  tab(
    "Trip log",
    [T("date", "Date", 12), T("vehicle", "Vehicle", 14), T("vin", "VIN", 20), T("business", "Business", 18), T("type", "Trip", 10), T("from", "From", 22), T("to", "To", 22), N("km", "Km", 10), T("purpose", "Purpose", 26), T("job", "Job", 12)],
    trips
      .filter((t) => !t.voided && inR(t.date))
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((t) => ({ date: t.date, vehicle: t.vehicleName || vName(t.vehicleId), vin: vehicles.find((v) => v.id === t.vehicleId)?.vin || "", business: bname(t.bizId), type: t.isBusiness === false ? "Personal" : "Business", from: t.from, to: t.to, km: num(t.km), purpose: t.purpose, job: t.jobNumber || "" }))
  );

  // ---------------------------------------------------------------- Job profit
  const expByJob = {};
  for (const e of data.expenses) if (e.jobId) (expByJob[e.jobId] ||= []).push(e);
  const jobs = live.filter((d) => d.type === "INVOICE" || d.type === "RECEIPT");
  const jobRows = jobs.map((d) => {
    const p = jobProfit({ doc: d, costing: d.costing, expenses: expByJob[d.id] || [], partner: d.costing?.partner });
    const line = (label) => p.lines.find((l) => l.label === label);
    const others = p.lines.filter((l) => !["Supplier costs", "Lead cost"].includes(l.label));
    return {
      business: bname(d.bizId),
      job: d.number,
      date: d.issueDate,
      customer: d.billTo?.clientName || "",
      revenue: p.revenue,
      supplier: p.supplier,
      supplierBasis: line("Supplier costs")?.used || "",
      jobCosts: p.jobCosts,
      jobCostsDetail: others.map((l) => `${l.label} ${l.amount.toFixed(2)} (${l.used})`).join("; "),
      lead: p.leadCost,
      leadBasis: line("Lead cost")?.used || "",
      subs: p.subcontractors,
      before: p.beforePartner,
      partner: p.partnerName,
      partnerPct: p.partnerPct || "",
      share: p.partnerShare,
      profit: p.profit,
      note: d.costing ? "" : "No costing saved (old record or no quote): costs count as $0",
    };
  });
  const jt = (k) => round2(jobRows.reduce((s, r) => s + num(r[k]), 0));
  tab(
    "Job profit",
    [T("business", "Business"), T("job", "Job", 12), T("date", "Date", 12), T("customer", "Customer", 24), M("revenue", "Revenue (before HST)"), M("supplier", "Supplier costs"), T("supplierBasis", "Actual / estimate", 10), M("jobCosts", "Job costs"), T("jobCostsDetail", "Job cost lines", 40), M("lead", "Lead cost"), T("leadBasis", "Actual / estimate", 10), M("subs", "Subcontractors"), M("before", "Profit before partner"), T("partner", "Partner", 14), N("partnerPct", "Partner %", 9), M("share", "Partner share"), M("profit", "Profit"), T("note", "Note", 30)],
    [...jobRows, { business: "TOTAL", revenue: jt("revenue"), supplier: jt("supplier"), jobCosts: jt("jobCosts"), lead: jt("lead"), subs: jt("subs"), before: jt("before"), share: jt("share"), profit: jt("profit"), __bold: true }],
    "Each cost uses the job's actual expenses when entered, otherwise the quote's estimate (never both)."
  );

  // ---------------------------------------------------------------- Subcontractors (calendar years)
  const subRows = [];
  for (const y of years(from, to)) {
    const totals = subcontractorYearTotals(expenses, y);
    for (const t of Object.values(totals)) {
      const s = (data.subcontractors || []).find((x) => x.id === t.subcontractorId) || {};
      subRows.push({ business: bname(s.bizId), year: y, name: s.name || t.name, bn: s.businessNumber || "", address: s.address || "", total: t.total, hst: t.hst, payments: t.payments, t5018: t.t5018 ? `Review: $${T5018_THRESHOLD}+ (possible T5018 slip)` : "" });
    }
  }
  tab(
    "Subcontractors",
    [T("business", "Business"), N("year", "Year", 8), T("name", "Subcontractor", 22), T("bn", "Business number", 18), T("address", "Address", 30), M("total", "Paid (before HST)"), M("hst", "HST"), N("payments", "Payments", 10), T("t5018", "T5018", 30)],
    subRows,
    "Calendar-year totals. Anyone paid $500 or more is flagged for possible T5018 slips; your accountant confirms."
  );

  // ---------------------------------------------------------------- Partners
  const partners = {};
  const partnerRow = (business, partner) => (partners[`${business}|${partner}`] ||= { business, partner, jobs: 0, earned: 0, paid: 0 });
  for (const r of jobRows) {
    if (!r.partner) continue;
    const p = partnerRow(r.business, r.partner);
    p.jobs += 1;
    p.earned = round2(p.earned + r.share);
  }
  const payoutRows = (data.payouts || []).filter((p) => !p.voided && bizOk(p.bizId) && inR(p.date)).sort((a, b) => a.date.localeCompare(b.date));
  for (const po of payoutRows) {
    const p = partnerRow(bname(po.bizId), po.partnerName);
    p.paid = round2(p.paid + num(po.amount));
  }
  tab(
    "Partners",
    [T("business", "Business"), T("partner", "Partner", 18), N("jobs", "Jobs", 8), M("earned", "Share earned (jobs in range)"), M("paid", "Paid (payouts in range)"), M("owed", "Still owed")],
    Object.values(partners).map((p) => ({ ...p, owed: round2(p.earned - p.paid) })),
    "Share earned = partner % of each job's profit before the split. Your accountant decides how payouts are reported."
  );
  tab(
    "Partner payouts",
    [T("business", "Business"), T("date", "Date", 12), T("partner", "Partner", 18), M("amount", "Amount"), T("job", "Job", 12), T("method", "Method", 14), T("note", "Note", 30)],
    payoutRows.map((p) => ({ business: bname(p.bizId), date: p.date, partner: p.partnerName, amount: num(p.amount), job: p.jobNumber || "", method: p.method || "", note: p.note || "" }))
  );

  // ---------------------------------------------------------------- Summary + HST (per business and combined)
  const sumFor = (id) => {
    const f = (x) => !id || x.bizId === id;
    const inc = live.filter(f);
    const revenue = round2(inc.reduce((s, d) => s + sign(d) * (num(d.total) - bookHst(d)), 0));
    const hst = round2(inc.reduce((s, d) => s + sign(d) * bookHst(d), 0));
    const ex = liveExp.filter(f).map(businessPart);
    const expensesBiz = round2(ex.reduce((s, b) => s + b.subtotal, 0));
    const itc = round2(ex.reduce((s, b) => s + b.hst, 0));
    const received = round2(payRows.filter((r) => !id || r.business === bname(id)).reduce((s, r) => s + r.amount, 0));
    const payouts = round2(payoutRows.filter(f).reduce((s, p) => s + num(p.amount), 0));
    const outstanding = round2(recRows.filter((r) => !id || r.business === bname(id)).reduce((s, r) => s + r.balance, 0));
    const km = round2(trips.filter((t) => f(t) && !t.voided && t.isBusiness !== false && inR(t.date)).reduce((s, t) => s + num(t.km), 0));
    const net = round2(revenue - expensesBiz);
    return { revenue, hst, received, expenses: expensesBiz, itc, net, payouts, myShare: round2(net - payouts), outstanding, km };
  };
  const scopes = [...bizList.map((b) => ({ id: b.id, name: b.name })), ...(bizId ? [] : [{ id: "", name: "All businesses" }])];
  const sums = Object.fromEntries(scopes.map((s) => [s.id || "__all", { name: s.name, ...sumFor(s.id) }]));
  const SUM_ROWS = [
    ["revenue", "Revenue (before HST)"],
    ["hst", "HST collected"],
    ["received", "Payments received"],
    ["expenses", "Expenses (business portion, before HST)"],
    ["itc", "HST paid on expenses (ITCs)"],
    ["net", "Net profit (before partner share)"],
    ["payouts", "Partner payouts"],
    ["myShare", "My share (after partner payouts)"],
    ["outstanding", `Outstanding at ${to}`],
    ["km", "Business km"],
  ];
  const scopeKeys = scopes.map((s) => s.id || "__all");
  tab(
    "Summary",
    [T("item", "", 38), ...scopes.map((s, i) => ({ key: `s${i}`, label: s.name, type: "money", width: 18 }))],
    SUM_ROWS.map(([k, label]) => Object.fromEntries([["item", label], ...scopeKeys.map((sk, i) => [`s${i}`, sums[sk][k]])])),
    `${from} to ${to}. Same figures as the Overview (outstanding is as of ${to}). Business km is a distance, not money.`
  );

  const hst = Object.fromEntries(
    scopeKeys.map((sk) => {
      const s = sums[sk];
      return [sk, { name: s.name, line101: s.revenue, line103: s.hst, line104: 0, line105: s.hst, line106: s.itc, line107: 0, line108: s.itc, line109: round2(s.hst - s.itc) }];
    })
  );
  const HST_ROWS = [
    ["line101", "101", "Sales and other revenue (before HST)"],
    ["line103", "103", "GST/HST collected or collectible"],
    ["line104", "104", "Adjustments (not tracked here)"],
    ["line105", "105", "Total GST/HST and adjustments (103 + 104)"],
    ["line106", "106", "Input tax credits (HST paid on business expenses, business portion)"],
    ["line107", "107", "Adjustments to ITCs (not tracked here)"],
    ["line108", "108", "Total ITCs and adjustments (106 + 107)"],
    ["line109", "109", "Net tax (105 - 108); negative = refund"],
  ];
  tab(
    "HST summary",
    [T("line", "Line (guide only)", 10), T("item", "Item", 52), ...scopes.map((s, i) => ({ key: `s${i}`, label: s.name, type: "money", width: 18 }))],
    HST_ROWS.map(([k, line, label]) => Object.fromEntries([["line", line], ["item", label], ...scopeKeys.map((sk, i) => [`s${i}`, hst[sk][k]])])),
    "Guide only: line numbers of the GST/HST return, by invoice and expense date (accrual). All businesses share one HST account, so the combined column is the one that matches a single return. Your accountant files it."
  );

  // Summary and HST summary first, then the rest in the order built.
  const first = ["Summary", "HST summary"].map((n) => tabs.find((t) => t.name === n));
  const ordered = [...first, ...tabs.filter((t) => !first.includes(t))];
  tabs.splice(0, tabs.length, ...ordered);

  return { tabs, hst, sums, scopes, receiptNames, checks: buildChecks({ data, docs, live, liveExp, jobs, expByJob, payments, trips, from, to, bizOk, bname, inR, vehicles }) };
}

// ---------------------------------------------------------------- checks before export

function buildChecks({ data, live, liveExp, jobs, expByJob, trips, from, to, bizOk, bname, inR, vehicles }) {
  const checks = [];
  const add = (level, title, items, help = "") => items.length && checks.push({ level, title, items, count: items.length, help });
  const ex = (e) => `${e.date} ${e.vendor} $${num(e.total).toFixed(2)} (${bname(e.bizId)})`;

  add("warn", "Expenses with no receipt file", liveExp.filter((e) => !e.receiptPath).map(ex), "CRA expects a receipt for each expense and ITC claim.");
  add("warn", "Expenses with no category", liveExp.filter((e) => !e.category).map(ex), "They cannot be placed on a T2125 line.");
  add("warn", "Expenses with HST paid but no supplier HST number", liveExp.filter((e) => num(e.hst) > 0 && !String(e.vendorHstNumber || "").trim()).map(ex), "An input tax credit needs the supplier's GST/HST number on file (purchases of $30 or more). Add it on the vendor, then re-save the expense.");
  add("warn", "Expenses with $0 HST", liveExp.filter((e) => !(num(e.hst) > 0)).map(ex), "Fine if the vendor charged no HST (e.g. not registered); otherwise an ITC is missing.");
  add("warn", "Invoices with no customer name", live.filter((d) => !String(d.billTo?.clientName || "").trim()).map((d) => `${d.number} ${d.issueDate} (${bname(d.bizId)})`), "CRA requires the customer's name on invoices.");
  add("info", "Invoices with no customer address", live.filter((d) => String(d.billTo?.clientName || "").trim() && !String(d.billTo?.address || "").trim()).map((d) => `${d.number} ${d.billTo.clientName}`));
  add(
    "warn",
    "Jobs with estimate-only costs (no actual expenses linked)",
    jobs.filter((d) => !(expByJob[d.id] || []).some(countsExpense) && (d.costing?.summary?.goodsCost || d.costing?.jobCosts?.length)).map((d) => `${d.number} ${d.issueDate} ${d.billTo?.clientName || ""}`),
    "Job profit uses the quote's estimates; add the real receipts to the job."
  );
  add("info", "Old records with recalculated totals", live.filter((d) => d.totalsEstimated).map((d) => `${d.number} ${d.issueDate}`), "Created before phase 2; totals rebuilt from line items (13% HST assumed). The data cleanup will confirm them.");

  // Numbering gaps per business and sequence (document numbers + payment receipt numbers).
  const seqs = {};
  const put = (bizId, type, number) => {
    const m = String(number || "").match(/^(.*?)(\d+)$/);
    if (!m) return;
    const k = `${bizId}|${type}|${m[1]}`;
    (seqs[k] ||= { bizId, type, prefix: m[1], nums: new Set(), width: m[2].length }).nums.add(Number(m[2]));
  };
  for (const d of data.docs) if (bizOk(d.bizId) && d.number && d.type) put(d.bizId, d.type === "RECEIPT" ? "RECEIPT" : d.type, d.number);
  for (const p of data.payments) if (bizOk(p.bizId) && p.receiptNumber && p.kind !== "sale") put(p.bizId, "RECEIPT", p.receiptNumber);
  const gaps = [];
  // Gaps explained in the business's numbering log (e.g. test numbers, drafts never issued).
  const B = data.businesses || {};
  const logged = (s, x) =>
    (B[s.bizId]?.numberingGaps || []).some((g) => g.type === s.type && String(g.from).startsWith(s.prefix) && x >= Number(String(g.from).slice(s.prefix.length)) && x <= Number(String(g.to).slice(s.prefix.length)));
  const explained = [];
  for (const b of Object.values(B)) for (const g of b.numberingGaps || []) if (bizOk(b.id)) explained.push(`${b.name}: ${g.from === g.to ? g.from : `${g.from} to ${g.to}`} (${g.reason})`);
  for (const s of Object.values(seqs)) {
    const n = [...s.nums].sort((a, b) => a - b);
    const fmt = (x) => `${s.prefix}${String(x).padStart(s.width, "0")}`;
    for (let i = 1; i < n.length; i++) {
      if (logged(s, n[i - 1] + 1) && logged(s, n[i] - 1)) continue;
      const missing = n[i] - n[i - 1] - 1;
      if (missing <= 0) continue;
      if (missing > 20) gaps.push(`${bname(s.bizId)}: jump from ${fmt(n[i - 1])} to ${fmt(n[i])} (${missing} numbers; old random numbering?)`);
      else gaps.push(`${bname(s.bizId)}: missing ${Array.from({ length: missing }, (_, k) => fmt(n[i - 1] + k + 1)).join(", ")}`);
    }
  }
  add("warn", "Gaps in document numbering", gaps, "Every number should exist (voided ones included). A gap can mean a missing record.");
  add("info", "Numbering gaps explained in the numbering log", explained, "Numbers that were never issued, with the reason recorded at the time.");

  // Mileage
  add("warn", "Trips with no vehicle", trips.filter((t) => !t.voided && inR(t.date) && !t.vehicleId).map((t) => `${t.date} ${t.km} km ${t.purpose || ""} (${bname(t.bizId)})`));
  const noOdo = [];
  for (const v of vehicles) {
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
      const has = data.trips.some((t) => t.vehicleId === v.id && !t.voided && String(t.date).startsWith(String(y)));
      const yd = (data.vehicleYears || []).find((x) => x.vehicleId === v.id && Number(x.year) === y);
      if (has && (yd?.startOdometer == null || yd?.endOdometer == null)) noOdo.push(`${v.name} ${y}`);
    }
  }
  add("warn", "Vehicles with trips but no start/end odometer", noOdo, "Business-use % cannot be calculated without both readings.");
  return checks;
}
