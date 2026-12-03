// src/js/admin/money.js
// Money maths for invoices, quotes, receipts and credit notes.
// All amounts are CAD, rounded to cents at each step that appears on paper.

export const HST_RATE = 0.13; // Ontario HST

// Values match what the original invoice creator saved in "paymentMethod"
// ("Cash", "E-Transfer", "Credit Card", "Debit"), plus Cheque and Financing.
export const PAYMENT_METHODS = [
  { value: "Cash", label: "Cash" },
  { value: "E-Transfer", label: "E-Transfer" },
  { value: "Credit Card", label: "Credit Card" },
  { value: "Debit", label: "Debit" },
  { value: "Cheque", label: "Cheque" },
  { value: "Financing", label: "Financing" },
];

export const DOC_TYPES = {
  INVOICE: "Invoice",
  QUOTE: "Quote",
  RECEIPT: "Sales receipt",
  CREDIT_NOTE: "Credit note",
};

// Overpayments up to this amount are treated as a small overpayment (credit),
// anything above asks for confirmation in the UI.
export const SMALL_OVERPAYMENT = 20;

export const round2 = (n) => {
  const v = Number(n) || 0;
  return (Math.sign(v) * Math.round((Math.abs(v) + Number.EPSILON) * 100)) / 100;
};

// -50 -> "-$50.00" (not "$-50.00").
export const money = (n) => {
  const v = round2(n);
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * HST for the books. Normally the HST on the document; a document can carry
 * an internal bookAdjustment (e.g. HST left off by mistake and absorbed:
 * the total is treated as HST-included). Never shown to the customer.
 */
export const bookHst = (d) => round2(d?.bookAdjustment?.hst ?? d?.hst ?? 0);

export const methodLabel = (value) =>
  PAYMENT_METHODS.find((m) => m.value === value)?.label || value || "";

/**
 * Totals for a set of line items.
 * items: [{ desc, qty, price, taxable }]   (taxable defaults to true)
 * The discount is spread across lines in proportion to their value, so only the
 * taxable share of the discount reduces the HST base.
 */
export function computeTotals(items, { discountType = "fixed", discountValue = 0, hstEnabled = true, hstRate = HST_RATE } = {}) {
  const lines = (items || []).map((i) => ({
    ...i,
    qty: Number(i.qty) || 0,
    price: Number(i.price) || 0,
    taxable: i.taxable !== false,
    lineTotal: round2((Number(i.qty) || 0) * (Number(i.price) || 0)),
  }));
  const subtotal = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
  const taxableSubtotal = round2(lines.filter((l) => l.taxable).reduce((s, l) => s + l.lineTotal, 0));

  let discount = discountType === "percent" ? subtotal * ((Number(discountValue) || 0) / 100) : Number(discountValue) || 0;
  discount = round2(Math.min(Math.max(discount, 0), subtotal));

  const taxableShare = subtotal > 0 ? taxableSubtotal / subtotal : 0;
  const hstBase = round2(taxableSubtotal - discount * taxableShare);
  const hst = hstEnabled ? round2(hstBase * hstRate) : 0;
  const total = round2(subtotal - discount + hst);

  return { lines, subtotal, taxableSubtotal, discount, hstBase, hst, hstRate: hstEnabled ? hstRate : 0, total };
}

/**
 * Balance and status after payments / credit notes.
 * Tips are recorded on payments separately and never reduce the balance.
 * A negative balance is an overpayment (credit owed to the customer).
 */
export function invoiceStatus({ total, amountPaid = 0, creditTotal = 0, voided = false }) {
  const balance = round2((Number(total) || 0) - (Number(creditTotal) || 0) - (Number(amountPaid) || 0));
  let status;
  if (voided) status = "void";
  else if (balance <= 0.004) status = "paid";
  else if (amountPaid > 0 || creditTotal > 0) status = "partially_paid";
  else status = "unpaid";
  return { balance, status, overpaid: balance < -0.004 ? round2(-balance) : 0 };
}

export const STATUS_LABELS = {
  unpaid: "Unpaid",
  partially_paid: "Partially paid",
  paid: "Paid in full",
  void: "Void",
  open: "Open",
  accepted: "Accepted",
  declined: "Declined",
  converted: "Converted to invoice",
  issued: "Issued",
  unknown: "Not tracked (old)",
};

/**
 * Read old (pre-phase-2) and new records the same way.
 * Field names are the original ones: "discountValue" is the discount in
 * dollars (old and new records), "storagePath" the PDF in Storage.
 * Old records saved only items + discountValue (no totals, no HST flag, no
 * payments), so their totals are recalculated assuming 13% HST and marked
 * totalsEstimated; their payment status is unknown until the data cleanup.
 */
export function normalizeDoc(raw, legacyBizId = null) {
  if (!raw) return null;
  const legacy = !raw.bizId;
  // Old records have no business yet: shown under the business set as their owner in Settings.
  const out = { ...raw, legacy, bizId: raw.bizId || legacyBizId, discount: round2(raw.discountValue ?? 0) };
  if (!legacy) return out;

  const savedTotal = raw.grandTotal ?? raw.total;
  const t = computeTotals(raw.items || [], { discountType: "fixed", discountValue: raw.discountValue || 0, hstEnabled: raw.taxEnabled !== false });
  out.subtotal = t.subtotal;
  out.discount = t.discount;
  out.hst = round2(raw.taxAmount ?? t.hst);
  out.hstRate = t.hstRate;
  out.total = round2(savedTotal ?? t.total);
  out.totalsEstimated = savedTotal == null;
  out.creditTotal = 0;
  if (raw.type === "RECEIPT") {
    out.amountPaid = out.total;
    out.balance = 0;
    out.status = "paid";
  } else if (raw.type === "QUOTE") {
    out.amountPaid = 0;
    out.balance = 0;
    out.status = "open";
  } else {
    out.amountPaid = round2(raw.deposit || 0);
    out.balance = round2(out.total - out.amountPaid);
    out.status = "unknown";
  }
  return out;
}

/** "2026-12-01" for <input type=date> and documents (local date, not UTC). */
export function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
