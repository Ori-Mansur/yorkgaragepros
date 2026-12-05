// GENERATED from src/js/admin/reminders.js by scripts/sync-reminder-logic.mjs. Do not edit here.
"use strict";
// src/js/admin/reminders.js
// Pure date logic (no database code) for HST filing deadlines, recurring
// expenses and overdue balances. The same logic runs in the daily reminder
// function: functions/reminderLogic.js is generated from this file
// node scripts/sync-reminder-logic.mjs; checked by
// tests/admin-harness/reminders.test.mjs), because Cloud Functions cannot
// import from src/. Dates are local "YYYY-MM-DD" strings.

const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const parts = (s) => String(s).split("-").map(Number);

/** Whole days from a to b (b later = positive). */
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Date k months later (or earlier); a month-end date stays a month-end date. */
function shiftMonths(date, k) {
  const [y, m, d] = parts(date);
  const idx = y * 12 + (m - 1) + k;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const end = d === daysInMonth(y, m);
  return iso(ny, nm, end ? daysInMonth(ny, nm) : Math.min(d, daysInMonth(ny, nm)));
}
const addDays = (date, k) => new Date(Date.parse(`${date}T00:00:00Z`) + k * 86400000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- HST filing

const HST_FREQUENCIES = [
  { value: "annual", label: "Annual" },
  { value: "quarterly", label: "Quarterly" },
  { value: "monthly", label: "Monthly" },
];

/** A business's HST filing settings (business.hstFiling), with defaults: annual, Dec 31, sole proprietor. */
function hstSettings(business) {
  const h = business?.hstFiling || {};
  return {
    frequency: ["annual", "quarterly", "monthly"].includes(h.frequency) ? h.frequency : "annual",
    fiscalYearEnd: /^\d{2}-\d{2}$/.test(h.fiscalYearEnd || "") ? h.fiscalYearEnd : "12-31",
    individual: h.individual !== false,
    isDefault: !business?.hstFiling,
  };
}

/**
 * CRA due dates for one reporting period ending on `end`:
 *  - annual: 3 months after the fiscal year end (filing and payment), except
 *    sole proprietors (individuals) with a Dec 31 year end: payment April 30,
 *    filing June 15;
 *  - quarterly / monthly: one month after the end of the period.
 */
function hstDueDates(settings, end) {
  const [y, m, d] = parts(end);
  if (settings.frequency === "annual") {
    if (settings.individual && m === 12 && d === 31) return { paymentDue: iso(y + 1, 4, 30), filingDue: iso(y + 1, 6, 15) };
    const due = shiftMonths(end, 3);
    return { paymentDue: due, filingDue: due };
  }
  const due = shiftMonths(end, 1);
  return { paymentDue: due, filingDue: due };
}

/** Reporting periods (start, end, due dates) whose year end falls in fromYear..toYear. */
function hstPeriods(settings, fromYear, toYear) {
  const step = settings.frequency === "monthly" ? 1 : settings.frequency === "quarterly" ? 3 : 12;
  const [fm, fd] = settings.fiscalYearEnd.split("-").map(Number);
  const out = [];
  for (let y = fromYear; y <= toYear; y++) {
    const fye = iso(y, fm, Math.min(fd, daysInMonth(y, fm)));
    for (let j = 12 / step - 1; j >= 0; j--) {
      const end = shiftMonths(fye, -j * step);
      const start = addDays(shiftMonths(end, -step), 1);
      out.push({ start, end, ...hstDueDates(settings, end) });
    }
  }
  return out;
}

/**
 * Next HST payment and filing dates on or after `today`:
 * { settings, nextPayment: {date, start, end, daysLeft}, nextFiling: {...} }.
 */
function hstSchedule(business, today) {
  const settings = hstSettings(business);
  const y = Number(today.slice(0, 4));
  const periods = hstPeriods(settings, y - 2, y + 2);
  const next = (key) => {
    const p = periods.filter((x) => x[key] >= today).sort((a, b) => a[key].localeCompare(b[key]))[0];
    return p ? { date: p[key], start: p.start, end: p.end, daysLeft: daysBetween(today, p[key]) } : null;
  };
  return { settings, nextPayment: next("paymentDue"), nextFiling: next("filingDue") };
}

/**
 * HST reminders due today: one per stage (30 and 7 days before each date). A
 * stage is due from its day until the next stage, so a missed day is caught up
 * the next morning; the key (without today's date) lets the caller send each
 * stage once. Businesses with the same HST number file one return together, so
 * they get one reminder.
 * businesses: [{ id, name, hstNumber, hstFiling, active }]
 * -> [{ key, text }]
 */
function hstReminders(businesses, today, days = [30, 7]) {
  const groups = {};
  for (const b of businesses.filter((x) => x.active !== false)) {
    const k = String(b.hstNumber || "").replace(/\s/g, "") || b.id;
    (groups[k] ||= []).push(b);
  }
  const out = [];
  for (const [k, list] of Object.entries(groups)) {
    const s = hstSchedule(list[0], today);
    const names = list.map((b) => b.name).join(" + ");
    for (const [kind, ev] of [["payment", s.nextPayment], ["filing", s.nextFiling]]) {
      // The most urgent stage reached (e.g. 20 days left -> the 30-day stage).
      const stage = ev ? [...days].sort((a, b) => a - b).find((d) => ev.daysLeft <= d) : undefined;
      if (stage === undefined) continue;
      const what = kind === "payment" ? "HST payment" : "HST return (filing)";
      out.push({
        key: `hst_${k}_${kind}_${ev.date}_${stage}`,
        text: `${what} due ${longDate(ev.date)} (${ev.daysLeft} days) for ${ev.start} to ${ev.end}: ${names}. HST summary: Admin > Export.`,
      });
    }
  }
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDate = (date) => {
  const [y, m, d] = parts(date);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};

// ---------------------------------------------------------------- recurring expenses

/**
 * Periods of a recurring expense due on or before `today`:
 * monthly on the start date's day (last day in shorter months), or yearly on
 * the start date. -> [{ period: "2026-03" | "2026", date }]
 */
function recurringDue(r, today) {
  if (!r || r.active === false || !r.startDate || r.startDate > today) return [];
  const yearly = r.frequency === "yearly";
  const [sy, sm, sd] = parts(r.startDate);
  const out = [];
  for (let k = 0; k < 600; k++) {
    const idx = sy * 12 + (sm - 1) + k * (yearly ? 12 : 1);
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    // The start date's day; the last day of shorter months (a 31st becomes Feb 28).
    const date = iso(y, m, Math.min(sd, daysInMonth(y, m)));
    if (date > today || (r.endDate && date > r.endDate)) break;
    out.push({ period: yearly ? String(y) : `${y}-${pad(m)}`, date });
  }
  return out;
}

/** Firestore id of the draft for one period: re-running never creates it twice. */
const recurringDraftId = (r, period) => `rec_${r.id}_${period}`;

/** Draft expense for one period (not counted anywhere until confirmed). */
function recurringDraft(r, p) {
  return {
    bizId: r.bizId,
    date: p.date,
    vendor: r.vendorName || "",
    vendorId: r.vendorId || null,
    vendorHstNumber: r.vendorHstNumber || "",
    subtotal: Number(r.subtotal) || 0,
    hst: Number(r.hst) || 0,
    total: Math.round(((Number(r.subtotal) || 0) + (Number(r.hst) || 0)) * 100) / 100,
    category: r.category || "",
    categoryCode: r.categoryCode || "",
    paymentMethod: r.paymentMethod || "",
    businessPct: r.businessPct === undefined || r.businessPct === "" ? 100 : Number(r.businessPct),
    jobId: null,
    jobNumber: "",
    subcontractorId: null,
    subcontractorName: "",
    note: `Recurring (${r.frequency === "yearly" ? "yearly" : "monthly"}): ${p.period}`,
    draft: true,
    needsReceipt: true,
    recurringId: r.id,
    recurringPeriod: p.period,
    voided: false,
  };
}

// ---------------------------------------------------------------- overdue balances

/**
 * Invoices past their due date (issue date if none) with a balance owing.
 * Void invoices and old ones with untracked payments are left out.
 */
function overdueInvoices(docs, today) {
  return docs
    .filter((d) => d.type === "INVOICE" && !["void", "unknown", "paid"].includes(d.status) && Number(d.balance) > 0.004)
    .map((d) => {
      const dueOn = d.dueDate || d.issueDate;
      return { ...d, dueOn, daysOverdue: daysBetween(dueOn, today) };
    })
    .filter((d) => d.daysOverdue > 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue);
}

const money = (n) => `$${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "Jane Smith" -> "Jane S." (keeps texts short). */
const shortName = (name) => {
  const w = String(name || "").trim().split(/\s+/).filter(Boolean);
  return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : w[0] || "?";
};

/** One short weekly text to the owner (never to customers). rows: overdueInvoices() + clientName. */
function overdueText(rows, max = 4) {
  if (!rows.length) return "";
  const total = rows.reduce((s, r) => s + (Number(r.balance) || 0), 0);
  const items = rows.slice(0, max).map((r) => `${r.number} ${shortName(r.clientName)} ${money(r.balance)}, ${r.daysOverdue}d${r.balanceNote ? ` (${r.balanceNote})` : ""}`);
  const more = rows.length > max ? ` +${rows.length - max} more` : "";
  return `Overdue: ${rows.length} invoice${rows.length > 1 ? "s" : ""}, ${money(total)}. ${items.join("; ")}${more}. Admin > Overview.`;
}

module.exports = { daysBetween, shiftMonths, HST_FREQUENCIES, hstSettings, hstDueDates, hstPeriods, hstSchedule, hstReminders, longDate, recurringDue, recurringDraftId, recurringDraft, overdueInvoices, shortName, overdueText };
