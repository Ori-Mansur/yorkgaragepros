// src/js/admin/pdf.js
// PDF renderer for invoices, quotes, sales receipts, credit notes and payment
// receipts. Same design as the original InvoiceCreator (dark header band,
// accent colour, Montserrat), now per business and CRA-complete: business
// name, HST number, date, customer name + address, descriptions, subtotal,
// HST and total on every document.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import "../../utils/Montserrat-Bold.js";
import "../../utils/Montserrat.js";
import { methodLabel, money, round2 } from "./money.js";

const TITLES = {
  INVOICE: "INVOICE",
  QUOTE: "QUOTE",
  ESTIMATE: "ESTIMATE",
  RECEIPT: "RECEIPT",
  CREDIT_NOTE: "CREDIT NOTE",
  PAYMENT: "RECEIPT",
};

const hexToRgb = (hex, fallback) => {
  const m = String(hex || "").match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : fallback;
};

const logoCache = new Map();
function loadLogo(url) {
  if (!url) return Promise.resolve(null);
  if (logoCache.has(url)) return logoCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d").drawImage(img, 0, 0);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  logoCache.set(url, p);
  return p;
}

const bold = (pdf) => pdf.setFont("Montserrat-Bold", "bold");
const normal = (pdf) => pdf.setFont("Montserrat", "normal");

function ensureSpace(pdf, y, needed) {
  const h = pdf.internal.pageSize.height;
  if (y + needed > h - 40) {
    pdf.addPage();
    return 50;
  }
  return y;
}

function header(pdf, business, title, colors, logoData) {
  const { accent, dark } = colors;
  pdf.setFillColor(...dark);
  pdf.rect(0, 0, 600, 120, "F");
  pdf.setFillColor(...accent);
  pdf.rect(0, 120, 600, 5, "F");

  if (logoData) {
    pdf.setFillColor(220, 220, 220);
    pdf.roundedRect(38, 23, 64, 64, 8, 8, "F");
    pdf.addImage(logoData, "PNG", 40, 25, 60, 60);
  }
  const x = logoData ? 115 : 40;
  bold(pdf).setFontSize(20).setTextColor(...accent);
  pdf.text(String(business.name || "").toUpperCase(), x, 50);

  normal(pdf).setFontSize(8).setTextColor(200, 200, 200);
  const line1 = [business.website, business.email].filter(Boolean).join(" | ");
  const line2 = [business.phone, business.address].filter(Boolean).join(" | ");
  if (line1) pdf.text(line1, x, 63);
  if (line2) pdf.text(line2, x, 73);
  pdf.text(`HST # ${business.hstNumber || ""}`, x, 83);
  if (business.legalName && business.legalName !== business.name) pdf.text(business.legalName, x, 93);

  bold(pdf).setFontSize(22).setTextColor(255, 255, 255);
  pdf.text(title, 550, 75, { align: "right" });
}

function clientBlock(pdf, label, billTo, y) {
  bold(pdf).setFontSize(10).setTextColor(30, 41, 59);
  pdf.text(label, 40, y);
  bold(pdf).setFontSize(11).setTextColor(0);
  pdf.text(billTo?.clientName || "Customer", 40, y + 15);
  normal(pdf).setFontSize(9).setTextColor(80);
  const lines = [billTo?.address, billTo?.phone, billTo?.email].filter(Boolean);
  const wrapped = lines.flatMap((l) => pdf.splitTextToSize(String(l), 300));
  if (wrapped.length) pdf.text(wrapped, 40, y + 30);
}

function infoBlock(pdf, rows, y) {
  const x = 380;
  bold(pdf).setFontSize(10).setTextColor(30, 41, 59);
  pdf.text("DOCUMENT INFO:", x, y);
  let yy = y + 15;
  for (const [text, style] of rows) {
    if (style === "good") bold(pdf).setFontSize(9).setTextColor(22, 163, 74);
    else if (style === "bad") bold(pdf).setFontSize(9).setTextColor(185, 28, 28);
    else normal(pdf).setFontSize(9).setTextColor(80);
    pdf.text(text, x, yy);
    yy += 14;
  }
  return yy;
}

function voidStamp(pdf) {
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.saveGraphicsState();
    pdf.setGState(new pdf.GState({ opacity: 0.15 }));
    bold(pdf).setFontSize(110).setTextColor(185, 28, 28);
    pdf.text("VOID", 300, 480, { align: "center", angle: 30 });
    pdf.restoreGraphicsState();
  }
}

function summaryRow(pdf, label, value, y, { strong = false, color = 80 } = {}) {
  (strong ? bold(pdf) : normal(pdf)).setFontSize(10).setTextColor(color);
  pdf.text(label, 365, y);
  pdf.text(value, 550, y, { align: "right" });
}

function totalBox(pdf, label, value, y, fill, text) {
  pdf.setFillColor(...fill);
  pdf.roundedRect(350, y, 210, 36, 8, 8, "F");
  bold(pdf).setFontSize(11).setTextColor(...text);
  pdf.text(label, 365, y + 23);
  pdf.text(value, 550, y + 23, { align: "right" });
}

function notesBlock(pdf, title, text, y) {
  if (!text) return y;
  const lines = pdf.splitTextToSize(String(text), 520);
  y = ensureSpace(pdf, y, 20 + lines.length * 11);
  bold(pdf).setFontSize(10).setTextColor(30, 41, 59);
  pdf.text(title, 40, y);
  normal(pdf).setFontSize(9).setTextColor(80);
  pdf.text(lines, 40, y + 15);
  return y + 15 + lines.length * 11;
}

/**
 * Invoice / quote / sales receipt / credit note.
 * d: normalized document (see money.normalizeDoc) with billTo;
 * payments: payments applied to it (shown as history on invoices/quotes).
 */
export async function buildDocumentPdf({ business, d, payments = [], creditNotes = [] }) {
  const colors = { accent: hexToRgb(business.colorPrimary, [245, 158, 11]), dark: hexToRgb(business.colorDark, [30, 41, 59]) };
  const pdf = new jsPDF({ unit: "pt", format: "a4" });
  const logo = await loadLogo(business.logoUrl);
  const isEstimate = d.type === "QUOTE" && d.quoteKind === "estimate";
  header(pdf, business, TITLES[isEstimate ? "ESTIMATE" : d.type] || d.type, colors, logo);

  const label = d.type === "RECEIPT" ? "CUSTOMER DETAILS:" : d.type === "QUOTE" ? "PROPOSAL FOR:" : "BILL TO:";
  clientBlock(pdf, label, d.billTo, 160);

  const info = [[`${TITLES[d.type] === "RECEIPT" ? "Receipt" : d.type === "CREDIT_NOTE" ? "Credit note" : d.type === "QUOTE" ? "Quote" : "Invoice"} #: ${d.number}`], [`Date: ${d.issueDate || ""}`]];
  if (d.type === "INVOICE" && d.dueDate) info.push([`Due: ${d.dueDate}`]);
  if (d.type === "QUOTE" && d.validUntil) info.push([`Valid until: ${d.validUntil}`]);
  if (d.convertedFromNumber) info.push([`From quote ${d.convertedFromNumber}`]);
  if (d.replacesNumber) info.push([`Replaces ${d.replacesNumber}`]);
  if (d.revisesNumber) info.push([`Credit for invoice ${d.revisesNumber}`]);
  if (d.vehicle?.description) info.push([`Vehicle: ${d.vehicle.description}`]);
  if (d.vehicle?.vin) info.push([`VIN: ${d.vehicle.vin}`]);
  if (d.vehicle?.odometer) info.push([`Odometer: ${d.vehicle.odometer} km`]);
  if (d.type === "RECEIPT") info.push([`PAID VIA: ${methodLabel(d.paymentMethod).toUpperCase()}`, "good"]);
  if (d.status === "void") info.push(["VOID", "bad"]);
  const infoEnd = infoBlock(pdf, info, 160);

  const anyExempt = (d.items || []).some((i) => i.taxable === false);
  autoTable(pdf, {
    startY: Math.max(260, infoEnd + 10),
    head: [["DESCRIPTION", "QTY", "PRICE", "TOTAL"]],
    body: (d.items || []).map((i) => [
      `${i.desc}${i.taxable === false ? " *" : ""}`,
      i.qty,
      money(i.price),
      money((Number(i.qty) || 0) * (Number(i.price) || 0)),
    ]),
    theme: "striped",
    headStyles: { fillColor: colors.dark, font: "Montserrat-Bold", fontStyle: "bold" },
    styles: { font: "Montserrat", fontSize: 9 },
    columnStyles: { 1: { halign: "center" }, 2: { halign: "right" }, 3: { halign: "right" } },
  });

  let y = pdf.lastAutoTable.finalY + 25;
  if (anyExempt) {
    normal(pdf).setFontSize(7).setTextColor(130);
    pdf.text("* not subject to HST", 40, y - 10);
  }
  y = ensureSpace(pdf, y, 120);
  summaryRow(pdf, "Subtotal:", money(d.subtotal), y);
  if (d.discount > 0) {
    y += 15;
    summaryRow(pdf, `Discount${d.promoLabel ? ` (${d.promoLabel})` : ""}:`, `-${money(d.discount)}`, y);
  }
  y += 15;
  summaryRow(pdf, `HST (${round2((d.hstRate ?? 0.13) * 100)}%):`, money(d.hst), y);
  normal(pdf).setFontSize(7).setTextColor(150);
  pdf.text(`HST # ${business.hstNumber || ""}`, 365, y + 9);
  y += 20;

  const totalLabel =
    d.type === "RECEIPT" ? "TOTAL PAID" : d.type === "QUOTE" ? (isEstimate ? "ESTIMATED TOTAL" : "QUOTED TOTAL") : d.type === "CREDIT_NOTE" ? "TOTAL CREDIT" : "INVOICE TOTAL";
  totalBox(pdf, totalLabel, money(d.total), y, colors.accent, colors.dark);
  y += 50;

  // Deposit requested on quotes (and invoices issued for a deposit-then-balance job).
  if ((d.type === "QUOTE" || d.type === "INVOICE") && d.depositPct > 0 && d.status !== "void") {
    summaryRow(pdf, `Deposit requested (${d.depositPct}%):`, money(round2((d.total * d.depositPct) / 100)), y);
    y += 15;
  }

  // Payment history + balance (invoices) / deposits received (quotes).
  const live = payments.filter((p) => !p.voided);
  if ((d.type === "INVOICE" || d.type === "QUOTE") && (live.length || creditNotes.some((c) => c.status !== "void"))) {
    y = ensureSpace(pdf, y + 5, 60 + live.length * 18);
    autoTable(pdf, {
      startY: y,
      margin: { left: 300 },
      head: [[d.type === "QUOTE" ? "DEPOSITS RECEIVED" : "PAYMENTS", "RECEIPT", "AMOUNT"]],
      body: [
        ...live.map((p) => [`${p.date}  ${methodLabel(p.method)}`, p.receiptNumber, money(p.amount)]),
        ...creditNotes.filter((c) => c.status !== "void").map((c) => [`${c.issueDate}  Credit note`, c.number, money(c.total)]),
      ],
      theme: "plain",
      headStyles: { font: "Montserrat-Bold", fontStyle: "bold", fontSize: 8, textColor: [30, 41, 59] },
      styles: { font: "Montserrat", fontSize: 8, textColor: [80, 80, 80] },
      columnStyles: { 2: { halign: "right" } },
    });
    y = pdf.lastAutoTable.finalY + 15;
  }

  if (d.type === "INVOICE" && d.status !== "void") {
    y = ensureSpace(pdf, y, 60);
    if ((d.amountPaid || 0) > 0) {
      summaryRow(pdf, "Paid to date:", `-${money(d.amountPaid)}`, y);
      y += 10;
    }
    if (d.balance < -0.004) {
      totalBox(pdf, "CREDIT OWING", money(-d.balance), y, colors.dark, colors.accent);
    } else {
      totalBox(pdf, d.balance <= 0.004 ? "PAID IN FULL" : "BALANCE DUE", money(Math.max(0, d.balance)), y, colors.dark, colors.accent);
    }
    y += 50;
  }

  if (isEstimate) {
    y = notesBlock(pdf, "ESTIMATE:", "This is an estimate. The final price may change once sizes and site conditions are confirmed.", y + 10);
  }
  if (d.type === "CREDIT_NOTE" && d.creditReason) y = notesBlock(pdf, "REASON FOR CREDIT:", d.creditReason, y + 10);
  if (d.status === "void" && d.voidReason) y = notesBlock(pdf, "VOID:", d.voidReason, y + 10);
  notesBlock(pdf, "NOTES & REMARKS:", d.notes, y + 10);

  if (d.status === "void") voidStamp(pdf);
  return pdf;
}

/**
 * Receipt for one payment on an invoice (or a deposit on a quote). Uses the
 * totals stored on the payment when it was recorded, so a reprint always shows
 * what was true at that moment.
 */
export async function buildPaymentReceiptPdf({ business, d, payment, history = [] }) {
  const colors = { accent: hexToRgb(business.colorPrimary, [245, 158, 11]), dark: hexToRgb(business.colorDark, [30, 41, 59]) };
  const pdf = new jsPDF({ unit: "pt", format: "a4" });
  const logo = await loadLogo(business.logoUrl);
  header(pdf, business, "RECEIPT", colors, logo);
  clientBlock(pdf, "RECEIVED FROM:", d.billTo, 160);

  const isDeposit = payment.kind === "deposit";
  const info = [
    [`Receipt #: ${payment.receiptNumber}`],
    [`Date: ${payment.date}`],
    [isDeposit ? `Deposit on quote ${payment.docNumber}` : `For invoice ${payment.docNumber}`],
    [`PAID VIA: ${methodLabel(payment.method).toUpperCase()}`, "good"],
  ];
  if (payment.voided) info.push(["VOID", "bad"]);
  infoBlock(pdf, info, 160);

  let y = 270;
  totalBox(pdf, isDeposit ? "DEPOSIT RECEIVED" : "AMOUNT RECEIVED", money(payment.amount), y, colors.accent, colors.dark);
  y += 55;
  if (payment.tip > 0) {
    summaryRow(pdf, "Tip (thank you!):", money(payment.tip), y);
    y += 15;
  }
  summaryRow(pdf, isDeposit ? "Quote total:" : "Invoice total:", money(d.total), y);
  y += 15;
  summaryRow(pdf, isDeposit ? "Deposits to date:" : "Total paid to date:", money(payment.paidToDate), y);
  y += 15;
  if (!isDeposit) {
    const bal = Number(payment.balanceAfter) || 0;
    y += 5;
    totalBox(pdf, bal < -0.004 ? "CREDIT OWING" : bal <= 0.004 ? "PAID IN FULL" : "REMAINING BALANCE", money(Math.abs(bal) < 0.005 ? 0 : Math.abs(bal)), y, colors.dark, colors.accent);
    y += 50;
  }

  const prior = history.filter((p) => !p.voided);
  if (prior.length) {
    y = ensureSpace(pdf, y + 10, 60 + prior.length * 18);
    autoTable(pdf, {
      startY: y,
      head: [["PAYMENT HISTORY", "RECEIPT", "METHOD", "AMOUNT"]],
      body: prior.map((p) => [p.date, p.receiptNumber, methodLabel(p.method), money(p.amount)]),
      theme: "striped",
      headStyles: { fillColor: colors.dark, font: "Montserrat-Bold", fontStyle: "bold", fontSize: 8 },
      styles: { font: "Montserrat", fontSize: 8 },
      columnStyles: { 3: { halign: "right" } },
    });
    y = pdf.lastAutoTable.finalY + 15;
  }

  normal(pdf).setFontSize(8).setTextColor(130);
  pdf.text(`HST # ${business.hstNumber || ""}. HST is included in the invoice total above.`, 40, ensureSpace(pdf, y + 10, 20));
  if (payment.note) notesBlock(pdf, "NOTE:", payment.note, y + 35);
  if (payment.voided) voidStamp(pdf);
  return pdf;
}

export const pdfBlob = (pdf) => pdf.output("blob");

export function pdfBase64(pdf) {
  const uri = pdf.output("datauristring");
  return uri.slice(uri.indexOf(",") + 1);
}
