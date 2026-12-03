// src/js/admin/messages.js
/**
 * Customer message templates (text + email) for documents and receipts.
 *
 * KEEP IN STEP with functions/messages.js (same code, CommonJS for the Cloud
 * Functions). tests/admin-harness/doclinks.test.mjs checks both give the same text.
 *
 * Templates live per business in businesses/{bizId}.messageTemplates
 * (Settings > Businesses > Messages); empty fields use the defaults below.
 * Placeholders: {greeting} {firstName} {business} {docType} {number} {total}
 * {balance} {balanceLine} {link} {review} {googleReviewUrl} {homestarsUrl}
 * {contactLine}. {review} is filled only on invoice and receipt messages
 * (never quotes or credit notes) and only when the business has a Google
 * review link; there are no separate review messages.
 */
const DEFAULT_TEMPLATES = {
  smsText: "{greeting} here is your {docType} {number} from {business}: {link}\n{review}",
  emailSubject: "{business} - {docType} {number}",
  emailText:
    "{greeting}\n\nYour {docType} {number} from {business} is ready. You can view it, download the PDF and see payments here:\n{link}\n\n{balanceLine}\n\n{review}\n\nThank you for your business!\n\n{business}\n{contactLine}",
  reviewText: "Happy with the work? A quick Google review helps us a lot: {googleReviewUrl}",
};
const TEMPLATE_FIELDS = Object.keys(DEFAULT_TEMPLATES);

const round2 = (n) => {
  const v = Number(n) || 0;
  return (Math.sign(v) * Math.round((Math.abs(v) + Number.EPSILON) * 100)) / 100;
};
const money = (n) => {
  const v = round2(n);
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** The business's templates, with defaults for empty fields. */
function templatesOf(business) {
  const t = (business && business.messageTemplates) || {};
  return Object.fromEntries(TEMPLATE_FIELDS.map((k) => [k, String(t[k] || "").trim() ? String(t[k]) : DEFAULT_TEMPLATES[k]]));
}

/** "{name}" -> value; unknown placeholders are left as typed. */
function fill(tpl, vars) {
  return String(tpl || "").replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] ?? "") : m));
}

/** Trailing spaces off, at most one blank line in a row, no blank ends. */
function tidy(s) {
  return String(s)
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function docTypeLabel(doc, payment) {
  if (payment) return "receipt";
  if (doc.type === "QUOTE") return doc.quoteKind === "estimate" ? "estimate" : "quote";
  return { INVOICE: "invoice", RECEIPT: "receipt", CREDIT_NOTE: "credit note" }[doc.type] || "document";
}

/** Review requests only ride along on invoices and receipts. */
const reviewAllowed = (doc, payment) => !!payment || doc.type === "INVOICE" || doc.type === "RECEIPT";

function balanceLine(doc, payment) {
  if (payment) {
    if (payment.kind === "deposit") return `We received your deposit of ${money(payment.amount)}.`;
    return `We received your payment of ${money(payment.amount)}. ${
      payment.balanceAfter > 0.004 ? `Remaining balance: ${money(payment.balanceAfter)}.` : "Your invoice is paid in full."
    }`;
  }
  if (doc.type === "INVOICE" && doc.balance > 0.004) return `Balance due: ${money(doc.balance)}${doc.dueDate ? ` by ${doc.dueDate}` : ""}.`;
  if (doc.type === "QUOTE" && doc.depositPct > 0) {
    return `A ${doc.depositPct}% deposit (${money(round2((doc.total * doc.depositPct) / 100))}) confirms the job.`;
  }
  return "";
}

/**
 * Text + email for one document (or one payment receipt on it).
 * { business, doc, payment?, link, customerName } -> { sms, subject, emailText, review }
 */
function renderMessages({ business, doc, payment = null, link = "", customerName = "" }) {
  const t = templatesOf(business);
  const first = String(customerName || "").trim().split(/\s+/)[0] || "";
  const base = {
    greeting: first ? `Hi ${first},` : "Hi,",
    firstName: first,
    business: business.name || "",
    docType: docTypeLabel(doc, payment),
    number: payment ? payment.receiptNumber : doc.number,
    total: money(payment ? payment.amount : doc.total),
    balance: money(payment ? payment.balanceAfter : doc.balance),
    balanceLine: balanceLine(doc, payment),
    link,
    googleReviewUrl: business.googleReviewUrl || "",
    homestarsUrl: business.homestarsUrl || "",
    contactLine: [business.phone, business.website].filter(Boolean).join(" | "),
  };
  const review = reviewAllowed(doc, payment) && business.googleReviewUrl ? tidy(fill(t.reviewText, base)) : "";
  const vars = { ...base, review };
  return {
    sms: tidy(fill(t.smsText, vars)),
    subject: tidy(fill(t.emailSubject, vars)).replace(/\s*\n\s*/g, " "),
    emailText: tidy(fill(t.emailText, vars)),
    review,
  };
}

export { DEFAULT_TEMPLATES, TEMPLATE_FIELDS, templatesOf, renderMessages, money, round2 };
