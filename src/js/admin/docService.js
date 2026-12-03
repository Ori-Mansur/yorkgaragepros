// src/js/admin/docService.js
// Invoices, quotes, sales receipts, credit notes and payments (Firestore).
//
// Audit-safe by design (enforced again in firestore.rules):
//   - numbers come from counters/{bizId}_{TYPE} inside a transaction, so they
//     are sequential, never reused and never change;
//   - documents and payments are never deleted, only voided with a reason;
//   - amounts/line items are fixed once issued (credit note or revised invoice
//     for changes); every write is stamped and copied to auditLog by a
//     Cloud Function (functions/admin.js).
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { getBlob, ref as storageRef, uploadBytes } from "firebase/storage";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db, storage } from "../firebase.js";
import { currentUser, getAccess } from "../adminAuth.js";
import { computeTotals, invoiceStatus, normalizeDoc, round2 } from "./money.js";
import { customerLinker } from "./customers.js";

// ---------------------------------------------------------------- helpers

function stamp(extra = {}) {
  const u = currentUser();
  if (!u) throw new Error("Not signed in.");
  return { ...extra, updatedAt: serverTimestamp(), updatedBy: u.uid, updatedByEmail: u.email };
}

function created(extra = {}) {
  const u = currentUser();
  return stamp({ ...extra, createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email });
}

export const counterId = (bizId, type) => `${bizId}_${type}`;

/**
 * Number format comes from the business's numbering settings, e.g.
 * prefix "INV" + 1012 -> "INV-1012"; no prefix + 46 with pad 7 -> "0000046".
 */
export function formatNumber(prefix, n, pad = 0) {
  const digits = String(n).padStart(Number(pad) || 0, "0");
  return prefix ? `${prefix}-${digits}` : digits;
}

const POSTAL_RE = /\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/i;
export function extractPostalCode(address) {
  const m = String(address || "").match(POSTAL_RE);
  return m ? `${m[1]} ${m[2]}`.toUpperCase() : "";
}

function cleanItems(lines) {
  return lines.map((l) => ({
    desc: String(l.desc || "").trim(),
    qty: Number(l.qty) || 0,
    price: round2(l.price),
    taxable: l.taxable !== false,
    ...(l.presetId ? { presetId: l.presetId } : {}),
  }));
}

// Customer details for a document, kept in documents/{id}/private/billTo
// (apart from amounts) under the original field names.
function billToData(b) {
  return {
    clientName: String(b?.clientName || "").trim(),
    address: String(b?.address || "").trim(),
    postalCode: (b?.postalCode || extractPostalCode(b?.address)).toUpperCase(),
    email: String(b?.email || "").trim(),
    phone: String(b?.phone || "").trim(),
  };
}

/** Legacy records keep the customer inline; new ones in documents/{id}/private/billTo. */
function legacyBillTo(raw) {
  return {
    clientName: raw.clientName || "",
    address: raw.address || "",
    postalCode: extractPostalCode(raw.address),
    email: raw.email || "",
    phone: raw.phone || "",
  };
}

// ---------------------------------------------------------------- numbering

const DOC_TYPES_ALL = ["INVOICE", "QUOTE", "RECEIPT", "CREDIT_NOTE"];
const seesAll = () => {
  const a = getAccess();
  return a.owner || a.all;
};

/** The number sequences of one business (read by id: counters/{bizId}_{TYPE}). */
export async function loadCounters(bizId) {
  const snaps = await Promise.all(DOC_TYPES_ALL.map((t) => getDoc(doc(db, "counters", counterId(bizId, t)))));
  const out = {};
  snaps.forEach((d) => d.exists() && (out[d.id] = { id: d.id, ...d.data() }));
  return out;
}

/** Create a sequence once. Fails if it already exists (rules allow only +1 updates). */
export async function initCounter(bizId, type, prefix, next, pad = 0) {
  const id = counterId(bizId, type);
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "counters", id);
    const snap = await tx.get(ref);
    if (snap.exists()) throw new Error(`${type} numbering is already set up.`);
    tx.set(ref, created({ bizId, type, prefix: prefix || "", pad: Number(pad) || 0, next: Number(next) }));
  });
}

/**
 * Look at existing (pre-phase-2) records to find where each sequence should
 * continue. Numbers far above the rest are flagged: the old code fell back to
 * a random number when it could not read the last one.
 */
export async function scanExistingNumbers(prefixes) {
  // Pre-phase-2 records (no business yet) are only readable by the owner /
  // all-business admins; others have nothing to scan.
  if (!seesAll()) return {};
  const snap = await getDocs(collection(db, "documents"));
  const found = {};
  for (const p of Object.values(prefixes)) if (p) found[p] = []; // no-prefix sequences are entered by hand
  snap.forEach((d) => {
    const num = String(d.data().number || "");
    const m = num.match(/^(.*)-(\d+)$/);
    if (m && found[m[1]]) found[m[1]].push(Number(m[2]));
  });
  const result = {};
  for (const [prefix, nums] of Object.entries(found)) {
    nums.sort((a, b) => a - b);
    const median = nums.length ? nums[Math.floor(nums.length / 2)] : 0;
    const outliers = nums.filter((n) => n > median + 200);
    const normal = nums.filter((n) => n <= median + 200);
    result[prefix] = {
      count: nums.length,
      highest: nums.length ? nums[nums.length - 1] : null,
      highestNormal: normal.length ? normal[normal.length - 1] : null,
      outliers,
      suggestedNext: normal.length ? normal[normal.length - 1] + 1 : 1000,
    };
  }
  return result;
}

async function takeNumber(tx, bizId, type) {
  const ref = doc(db, "counters", counterId(bizId, type));
  const snap = await tx.get(ref);
  if (!snap.exists()) {
    throw new Error(`Numbering for ${type} is not set up yet. Open Admin > Settings > Numbering.`);
  }
  const c = snap.data();
  return {
    ref,
    seq: c.next,
    number: formatNumber(c.prefix, c.next, c.pad),
    commit: () => tx.update(ref, stamp({ next: c.next + 1 })),
  };
}

// ---------------------------------------------------------------- create

/**
 * Issue a new INVOICE, QUOTE, RECEIPT (paid-in-full sales receipt) or
 * CREDIT_NOTE. Returns { id, number }.
 *
 * input: { bizId, type, issueDate, dueDate, validUntil, quoteKind, depositPct,
 *          items, discountType, discountValue, promoLabel, hstEnabled, notes,
 *          billTo, paymentMethod (RECEIPT), revisesDocId (CREDIT_NOTE),
 *          replacesDocId + replaceReason (revised invoice) }
 */
export async function createDocument(input) {
  const { bizId, type } = input;
  const totals = computeTotals(input.items, input);
  if (!totals.lines.length || totals.lines.every((l) => !l.desc)) throw new Error("Add at least one line item.");
  if (type === "CREDIT_NOTE" && !input.revisesDocId) throw new Error("A credit note must reference an invoice.");

  // Payments to move when revising an invoice (read outside the transaction,
  // re-read inside it).
  let movePaymentIds = [];
  if (input.replacesDocId) {
    movePaymentIds = (await paymentsFor(input.replacesDocId, bizId)).filter((p) => !p.voided).map((p) => p.id);
  }

  const docRef = doc(collection(db, "documents"));
  const payRef = type === "RECEIPT" ? doc(collection(db, "payments")) : null;
  const result = await runTransaction(db, async (tx) => {
    // ---- reads
    const num = await takeNumber(tx, bizId, type);
    const linkedRef = input.revisesDocId || input.replacesDocId ? doc(db, "documents", input.revisesDocId || input.replacesDocId) : null;
    const linkedSnap = linkedRef ? await tx.get(linkedRef) : null;
    if (linkedRef && !linkedSnap.exists()) throw new Error("Linked invoice not found.");
    const linked = linkedSnap ? normalizeDoc(linkedSnap.data()) : null;
    if (linked && linked.status === "void") throw new Error(`${linked.number} is void.`);
    const moveSnaps = [];
    for (const id of movePaymentIds) moveSnaps.push(await tx.get(doc(db, "payments", id)));
    const saleNum = num; // a sales receipt's number is also its payment's receipt number
    // Customer of this document (shared customer record, per-business link).
    const linker = input.customerId && type !== "CREDIT_NOTE" ? customerLinker(tx, input.customerId, bizId) : null;
    if (linker) await linker.reads();

    // ---- document
    const moved = moveSnaps.filter((s) => s.exists() && !s.data().voided);
    const movedPaid = round2(moved.reduce((s, p) => s + (Number(p.data().amount) || 0), 0));
    const amountPaid = type === "RECEIPT" ? totals.total : type === "INVOICE" ? movedPaid : 0;
    const st = invoiceStatus({ total: totals.total, amountPaid });
    const status =
      type === "QUOTE" ? "open" : type === "CREDIT_NOTE" ? "issued" : type === "RECEIPT" ? "paid" : st.status;

    const data = created({
      bizId,
      type,
      number: num.number,
      seq: num.seq,
      status,
      issueDate: input.issueDate,
      dueDate: type === "INVOICE" ? input.dueDate || "" : "",
      validUntil: type === "QUOTE" ? input.validUntil || "" : "",
      quoteKind: type === "QUOTE" ? input.quoteKind || "firm" : null,
      depositPct: type === "QUOTE" || type === "INVOICE" ? Number(input.depositPct) || 0 : 0,
      items: cleanItems(totals.lines),
      // Presets used on this document (lets Settings show where a preset was used).
      presetIds: [...new Set(totals.lines.map((l) => l.presetId).filter(Boolean))],
      // discountValue = discount in dollars (same meaning as the original
      // invoice creator); discountType + discountInput = what was typed.
      discountType: input.discountType || "fixed",
      discountInput: Number(input.discountValue) || 0,
      discountValue: totals.discount,
      promoLabel: input.promoLabel || "",
      subtotal: totals.subtotal,
      taxableSubtotal: totals.taxableSubtotal,
      hstRate: totals.hstRate,
      hst: totals.hst,
      total: totals.total,
      amountPaid,
      creditTotal: 0,
      balance: type === "INVOICE" || type === "RECEIPT" ? st.balance : 0,
      notes: input.notes || "",
      paymentMethod: type === "RECEIPT" ? input.paymentMethod || "Cash" : null,
      // Vehicle details (businesses with the "vehicle fields" feature).
      vehicle:
        input.vehicle && Object.values(input.vehicle).some((v) => String(v || "").trim())
          ? {
              description: String(input.vehicle.description || "").trim(),
              vin: String(input.vehicle.vin || "").trim().toUpperCase(),
              odometer: String(input.vehicle.odometer || "").trim(),
            }
          : null,
      customerId: input.customerId || null,
      jobId: input.jobId || null,
      revisesDocId: input.revisesDocId || null,
      revisesNumber: input.revisesDocId ? linked.number : null,
      replacesDocId: input.replacesDocId || null,
      replacesNumber: input.replacesDocId ? linked.number : null,
      creditReason: type === "CREDIT_NOTE" ? input.creditReason || "" : null,
      salePaymentId: payRef ? payRef.id : null,
      pdfVersion: 0,
      storagePath: null,
    });

    // ---- writes
    tx.set(docRef, data);
    tx.set(doc(db, "documents", docRef.id, "private", "billTo"), stamp({ ...billToData(input.billTo), bizId }));
    // Internal costing (supplier costs, lead + job costs, profit). Admin-only,
    // never printed; kept apart from the document like the bill-to details.
    if (input.costing && type !== "CREDIT_NOTE") {
      tx.set(doc(db, "documents", docRef.id, "private", "costing"), stamp({ ...cleanCosting(input.costing), bizId }));
    }
    num.commit();
    if (linker) {
      linker.writes({
        docId: docRef.id,
        type,
        issueDate: input.issueDate,
        leadSource: input.costing?.leadSource,
        leadPlatformId: input.costing?.leadPlatformId,
        leadUrl: input.costing?.leadUrl,
        leadCost: input.costing?.leadCost,
      });
    }

    if (type === "RECEIPT") {
      // A sales receipt is paid in full on the spot: record that payment too,
      // so income reports only ever need to read "payments".
      tx.set(
        payRef,
        created({
          kind: "sale",
          docId: docRef.id,
          invoiceId: docRef.id,
          quoteId: null,
          bizId,
          docNumber: saleNum.number,
          receiptNumber: saleNum.number,
          date: input.issueDate,
          amount: totals.total,
          tip: 0,
          method: input.paymentMethod || "Cash",
          note: "",
          voided: false,
          paidToDate: totals.total,
          balanceAfter: 0,
        })
      );
    }

    if (type === "CREDIT_NOTE") {
      const creditTotal = round2((linked.creditTotal || 0) + totals.total);
      const s = invoiceStatus({ total: linked.total, amountPaid: linked.amountPaid || 0, creditTotal });
      tx.update(linkedRef, stamp({ creditTotal, balance: s.balance, status: s.status }));
    }

    if (input.replacesDocId) {
      const reason = input.replaceReason || "Revised";
      tx.update(
        linkedRef,
        stamp({
          status: "void",
          voidReason: `Replaced by ${num.number}: ${reason}`,
          voidedAt: serverTimestamp(),
          replacedBy: docRef.id,
          replacedByNumber: num.number,
        })
      );
      for (const s of moved) tx.update(s.ref, stamp({ invoiceId: docRef.id, movedFrom: input.replacesDocId }));
    }

    return { id: docRef.id, number: num.number };
  });
  return result;
}

// ---------------------------------------------------------------- payments

export async function paymentsFor(docId, bizId) {
  // Always filtered by business: the security rules only allow per-business reads.
  const [a, b] = await Promise.all([
    getDocs(query(collection(db, "payments"), where("bizId", "==", bizId), where("invoiceId", "==", docId))),
    getDocs(query(collection(db, "payments"), where("bizId", "==", bizId), where("docId", "==", docId))),
  ]);
  const map = new Map();
  [...a.docs, ...b.docs].forEach((d) => map.set(d.id, { id: d.id, ...d.data() }));
  return [...map.values()].sort((x, y) => (x.date || "").localeCompare(y.date || "") || (x.receiptNumber || "").localeCompare(y.receiptNumber || "", undefined, { numeric: true }));
}

/**
 * Record a payment (or a deposit on a quote). Each payment gets its own
 * receipt number from the RECEIPT sequence. Returns { id, receiptNumber }.
 * p: { date, amount, tip, method, note }
 */
export async function recordPayment(targetId, p) {
  const amount = round2(p.amount);
  const tip = round2(p.tip || 0);
  if (!(amount > 0) && !(tip > 0)) throw new Error("Enter an amount.");

  const payRef = doc(collection(db, "payments"));
  return runTransaction(db, async (tx) => {
    const targetRef = doc(db, "documents", targetId);
    const snap = await tx.get(targetRef);
    if (!snap.exists()) throw new Error("Document not found.");
    const target = normalizeDoc(snap.data());
    if (target.legacy) throw new Error("Old records are read-only until the data cleanup phase.");
    if (!["INVOICE", "QUOTE"].includes(target.type)) throw new Error("Payments go on invoices or quotes.");
    if (["void", "converted", "declined"].includes(target.status)) throw new Error(`${target.number} is ${target.status}.`);
    const num = await takeNumber(tx, target.bizId, "RECEIPT");

    const amountPaid = round2((target.amountPaid || 0) + amount);
    const isQuote = target.type === "QUOTE";
    const s = isQuote
      ? { balance: round2(target.total - amountPaid), status: target.status }
      : invoiceStatus({ total: target.total, amountPaid, creditTotal: target.creditTotal || 0 });

    tx.set(
      payRef,
      created({
        kind: isQuote ? "deposit" : "payment",
        docId: targetId,
        invoiceId: isQuote ? null : targetId,
        quoteId: isQuote ? targetId : null,
        bizId: target.bizId,
        docNumber: target.number,
        receiptNumber: num.number,
        date: p.date,
        amount,
        tip,
        method: p.method,
        note: p.note || "",
        voided: false,
        paidToDate: amountPaid,
        balanceAfter: s.balance,
        pdfVersion: 0,
        storagePath: null,
      })
    );
    num.commit();
    tx.update(targetRef, stamp({ amountPaid, balance: isQuote ? 0 : s.balance, status: s.status }));
    return { id: payRef.id, receiptNumber: num.number };
  });
}

export async function voidPayment(paymentId, reason) {
  if (!reason?.trim()) throw new Error("A reason is required.");
  await runTransaction(db, async (tx) => {
    const payRef = doc(db, "payments", paymentId);
    const ps = await tx.get(payRef);
    if (!ps.exists()) throw new Error("Payment not found.");
    const pay = ps.data();
    if (pay.voided) throw new Error("Already void.");
    if (pay.kind === "sale") throw new Error("Void the sales receipt itself instead.");
    const targetRef = doc(db, "documents", pay.invoiceId || pay.docId);
    const ts = await tx.get(targetRef);
    const target = normalizeDoc(ts.data());

    const amountPaid = round2((target.amountPaid || 0) - (pay.amount || 0));
    const s =
      target.type === "QUOTE"
        ? { balance: 0, status: target.status }
        : invoiceStatus({ total: target.total, amountPaid, creditTotal: target.creditTotal || 0 });
    tx.update(payRef, stamp({ voided: true, voidReason: reason.trim(), voidedAt: serverTimestamp() }));
    tx.update(targetRef, stamp({ amountPaid, balance: s.balance, status: s.status }));
  });
}

// ---------------------------------------------------------------- void / convert

export async function voidDocument(docId, reason) {
  if (!reason?.trim()) throw new Error("A reason is required.");
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "documents", docId);
    const snap = await tx.get(ref);
    const d = normalizeDoc(snap.data());
    if (d.legacy) throw new Error("Old records are read-only until the data cleanup phase.");
    if (d.status === "void") throw new Error("Already void.");
    if ((d.type === "INVOICE" || d.type === "QUOTE") && (d.amountPaid || 0) > 0) {
      throw new Error("This has payments. Void the payments first, or use Revise to move them to a new invoice.");
    }
    let invRef = null;
    let inv = null;
    if (d.type === "CREDIT_NOTE") {
      invRef = doc(db, "documents", d.revisesDocId);
      inv = normalizeDoc((await tx.get(invRef)).data());
    }

    tx.update(ref, stamp({ status: "void", voidReason: reason.trim(), voidedAt: serverTimestamp() }));
    if (d.type === "RECEIPT" && d.salePaymentId) {
      tx.update(doc(db, "payments", d.salePaymentId), stamp({ voided: true, voidReason: `Receipt voided: ${reason.trim()}`, voidedAt: serverTimestamp() }));
    }
    if (inv) {
      const creditTotal = round2((inv.creditTotal || 0) - d.total);
      const s = invoiceStatus({ total: inv.total, amountPaid: inv.amountPaid || 0, creditTotal });
      tx.update(invRef, stamp({ creditTotal, balance: s.balance, status: inv.status === "void" ? "void" : s.status }));
    }
  });
}

export async function setQuoteStatus(docId, status) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "documents", docId);
    const d = (await tx.get(ref)).data();
    if (d.type !== "QUOTE" || ["converted", "void"].includes(d.status)) throw new Error("This quote can no longer change.");
    tx.update(ref, stamp({ status }));
  });
}

/** Accepted quote -> new invoice (same items), deposits carried over. */
export async function convertQuoteToInvoice(quoteId, { issueDate, dueDate, bizId } = {}) {
  const deposits = (await paymentsFor(quoteId, bizId)).filter((p) => !p.voided).map((p) => p.id);
  const invRef = doc(collection(db, "documents"));
  return runTransaction(db, async (tx) => {
    const qRef = doc(db, "documents", quoteId);
    const qSnap = await tx.get(qRef);
    const q = normalizeDoc(qSnap.data());
    if (q.type !== "QUOTE" || ["converted", "void", "declined"].includes(q.status)) throw new Error("This quote cannot be converted.");
    const billSnap = await tx.get(doc(db, "documents", quoteId, "private", "billTo"));
    const costSnap = await tx.get(doc(db, "documents", quoteId, "private", "costing"));
    const num = await takeNumber(tx, q.bizId, "INVOICE");
    const linker = q.customerId ? customerLinker(tx, q.customerId, q.bizId) : null;
    if (linker) await linker.reads();
    const depSnaps = [];
    for (const id of deposits) depSnaps.push(await tx.get(doc(db, "payments", id)));
    const live = depSnaps.filter((s) => s.exists() && !s.data().voided);
    const amountPaid = round2(live.reduce((s, p) => s + (Number(p.data().amount) || 0), 0));
    const st = invoiceStatus({ total: q.total, amountPaid });

    const { createdAt, createdBy, createdByEmail, updatedAt, updatedBy, updatedByEmail, storagePath, pdfVersion, legacy, discount, ...rest } = q;
    tx.set(
      invRef,
      created({
        ...rest,
        type: "INVOICE",
        number: num.number,
        seq: num.seq,
        status: st.status,
        issueDate: issueDate || q.issueDate,
        dueDate: dueDate || "",
        validUntil: "",
        quoteKind: null,
        amountPaid,
        creditTotal: 0,
        balance: st.balance,
        convertedFrom: quoteId,
        convertedFromNumber: q.number,
        pdfVersion: 0,
        storagePath: null,
      })
    );
    tx.set(doc(db, "documents", invRef.id, "private", "billTo"), stamp({ ...(billSnap.exists() ? billToData(billSnap.data()) : {}), bizId: q.bizId }));
    if (costSnap.exists()) tx.set(doc(db, "documents", invRef.id, "private", "costing"), stamp({ ...cleanCosting(costSnap.data()), bizId: q.bizId }));
    num.commit();
    tx.update(qRef, stamp({ status: "converted", convertedTo: invRef.id, convertedToNumber: num.number }));
    if (linker) linker.writes({ docId: invRef.id, type: "INVOICE", issueDate: issueDate || q.issueDate });
    for (const s of live) tx.update(s.ref, stamp({ invoiceId: invRef.id }));
    return { id: invRef.id, number: num.number };
  });
}

// ---------------------------------------------------------------- read

/**
 * Documents of one business (newest first). Records from before phase 2 have
 * no business yet; they are shown under the business marked "owns old records"
 * in Settings (owner / all-business admins only) until the data cleanup.
 */
export async function listDocuments(business) {
  const bizId = business.id;
  const all = seesAll();
  const withLegacy = all && business.ownsLegacyRecords === true;
  const [docsSnap, privSnap] = await Promise.all([
    withLegacy ? getDocs(collection(db, "documents")) : getDocs(query(collection(db, "documents"), where("bizId", "==", bizId))),
    getDocs(query(collectionGroup(db, "private"), where("bizId", "==", bizId))),
  ]);
  const bills = {};
  privSnap.forEach((d) => {
    if (d.id === "billTo" && d.ref.parent.parent) bills[d.ref.parent.parent.id] = d.data();
  });
  const rows = docsSnap.docs
    .filter((d) => d.data().bizId === bizId || (withLegacy && !d.data().bizId))
    .map((d) => {
      const raw = d.data();
      const n = normalizeDoc(raw, bizId);
      return { id: d.id, ...n, billTo: n.legacy ? legacyBillTo(raw) : bills[d.id] || null };
    });
  // Customer details saved before they carried a bizId: read them one by one.
  await Promise.all(
    rows
      .filter((r) => r.billTo === null)
      .map(async (r) => {
        const s = await getDoc(doc(db, "documents", r.id, "private", "billTo")).catch(() => null);
        r.billTo = s?.exists() ? s.data() : {};
      })
  );
  const t = (r) => (r.createdAt?.toMillis ? r.createdAt.toMillis() : 0);
  return rows.sort((a, b) => t(b) - t(a));
}

/**
 * One document with everything around it. legacyBizId: the business that
 * owns pre-phase-2 records (from Settings), used when the record has none.
 */
export async function getDocumentFull(id, { legacyBizId } = {}) {
  const snap = await getDoc(doc(db, "documents", id));
  if (!snap.exists()) return null;
  const raw = snap.data();
  const d = { id, ...normalizeDoc(raw, legacyBizId) };
  // Per-business admins must filter every query by business (security rules).
  const scoped = (q, ...filters) =>
    query(collection(db, q), ...filters, ...(seesAll() || d.legacy ? [] : [where("bizId", "==", d.bizId)]));
  const [billSnap, costSnap, payments, audit, sends, credits] = await Promise.all([
    d.legacy ? null : getDoc(doc(db, "documents", id, "private", "billTo")),
    d.legacy ? null : getDoc(doc(db, "documents", id, "private", "costing")),
    d.legacy ? [] : paymentsFor(id, d.bizId),
    getDocs(scoped("auditLog", where("relatedDocId", "==", id))),
    getDocs(scoped("sendLog", where("docId", "==", id))),
    d.legacy ? { docs: [] } : getDocs(query(collection(db, "documents"), where("bizId", "==", d.bizId), where("revisesDocId", "==", id))),
  ]);
  d.billTo = d.legacy ? legacyBillTo(raw) : billSnap?.exists() ? billSnap.data() : {};
  d.costing = costSnap?.exists() ? costSnap.data() : null;
  d.payments = payments;
  d.history = audit.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => (a.eventTime || "").localeCompare(b.eventTime || ""));
  d.sends = sends.docs.map((x) => ({ id: x.id, ...x.data() })).sort((a, b) => (b.sentAtISO || "").localeCompare(a.sentAtISO || ""));
  d.creditNotes = credits.docs.map((x) => ({ id: x.id, ...normalizeDoc(x.data()) }));
  return d;
}

// ---------------------------------------------------------------- internal costing

/** Only the fields we keep; lines are aligned with the document's items. */
function cleanCosting(c) {
  const num = (v) => (v === null || v === undefined || v === "" ? null : round2(v));
  return {
    leadSource: c.leadSource || "",
    leadPlatformId: String(c.leadPlatformId || "").trim(),
    leadUrl: String(c.leadUrl || "").trim(),
    leadCost: num(c.leadCost) ?? 0,
    jobCosts: (c.jobCosts || []).map((j) => ({
      label: String(j.label || ""),
      amount: num(j.amount) ?? 0,
      per: j.per === "job" ? "job" : "door",
      // Expense category that replaces this estimate on the job (Pricing).
      ...(j.categoryCode !== undefined ? { categoryCode: String(j.categoryCode || "") } : {}),
    })),
    lines: (c.lines || []).map((l) => ({
      cost: num(l.cost),
      kind: l.kind || "",
      size: l.size || "",
      supplier: l.supplier || "",
      partNumber: l.partNumber || "",
      labourIncluded: num(l.labourIncluded),
    })),
    labourShown: c.labourShown !== false,
    // Partner profit split for this job (Partners screen shows owed vs paid).
    partner: c.partner?.name ? { name: String(c.partner.name), pct: Math.min(100, Math.max(0, Number(c.partner.pct) || 0)) } : null,
    profitFloorPerDoor: num(c.profitFloorPerDoor) ?? 0,
    summary: c.summary || null,
  };
}

/** Update the lead source/cost etc. after issue (e.g. the real HomeStars charge). */
export async function saveCosting(docId, costing, bizId) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "documents", docId, "private", "costing");
    await tx.get(ref);
    tx.set(ref, stamp({ ...cleanCosting(costing), bizId }));
  });
}

// ---------------------------------------------------------------- PDFs in Storage (private)

/**
 * What a document's PDF shows that can change after issue (payments, credits,
 * void). Stored with each PDF so the customer link only attaches a stored PDF
 * that is still current. Same function in functions/docLinks.js.
 */
export const pdfFingerprint = (d) => [d.status, round2(d.amountPaid), round2(d.creditTotal), round2(d.balance)].join("|");

/** Upload a new PDF version for a document or payment; returns { path, version }. */
export async function storePdf({ collectionName, id, bizId, type, number, currentVersion = 0, blob, fingerprint = null }) {
  const version = (Number(currentVersion) || 0) + 1;
  // Type in the path: unprefixed sequences (e.g. 0000046) can repeat across types.
  const path = `docs/${bizId}/${type}/${number}/v${version}.pdf`;
  await uploadBytes(storageRef(storage, path), blob, { contentType: "application/pdf" });
  await runTransaction(db, async (tx) => {
    const ref = doc(db, collectionName, id);
    await tx.get(ref);
    // "storagePath" = same field the original invoice creator used for the PDF.
    tx.update(ref, stamp({ storagePath: path, pdfVersion: version, ...(fingerprint ? { pdfFingerprint: fingerprint } : {}) }));
  });
  return { path, version };
}

/** Open a private PDF (admins only) in a new tab, without any public link. */
export async function openStoredPdf(path) {
  const win = window.open("", "_blank");
  const blob = await getBlob(storageRef(storage, path));
  const url = URL.createObjectURL(blob);
  if (win) win.location.href = url;
  else window.location.href = url;
}

// ---------------------------------------------------------------- customer links (/d/{token})

const linkFn = () => httpsCallable(getFunctions(app, "northamerica-northeast2"), "docLinkAdmin", { timeout: 60000 });

/** Base of the customer links: the site from astro.config (falls back to this origin). */
export const linkUrl = (token) => `${String(import.meta.env.SITE || window.location.origin).replace(/\/+$/, "")}/d/${token}`;

/** The customer link of a document (created by the server if missing): { token, hasPostal, url }. */
export async function ensureDocLink(docId) {
  const r = await linkFn()({ action: "ensure", docId });
  return { ...r.data, url: linkUrl(r.data.token) };
}

/** Text a document or a payment receipt on it (SMSGate, logged in sendLog by the server). */
export async function sendDocText({ docId, paymentId = null, to, text, pdfVersion = 0 }) {
  const r = await linkFn()({ action: "sendText", docId, paymentId, to, text, pdfVersion });
  return r.data;
}

/**
 * The document's link and what the customer did with it. Old links of the
 * invoice this one replaces also lead here, so their activity counts too.
 * Returns { link: { token, url, hasPostal, openCount, ... } | null, events: [...] }.
 */
export async function loadDocLink(d) {
  const ids = [d.id, d.replacesDocId].filter(Boolean);
  const snaps = await Promise.all(ids.map((id) => getDocs(query(collection(db, "publicLinks"), where("bizId", "==", d.bizId), where("docId", "==", id)))));
  const all = snaps.flatMap((s) => s.docs.map((x) => ({ token: x.id, ...x.data() })));
  const own = all.find((l) => l.docId === d.id) || null;
  const evSnaps = await Promise.all(all.map((l) => getDocs(query(collection(db, "publicLinks", l.token, "events"), where("bizId", "==", d.bizId)))));
  const events = evSnaps
    .flatMap((s) => s.docs.map((x) => ({ id: x.id, ...x.data() })))
    .filter((e) => e.docId === d.id)
    .sort((a, b) => (b.atISO || "").localeCompare(a.atISO || ""));
  // Opens through the replaced invoice's old link count too.
  const opens = all.reduce((n, l) => n + (l.docId === d.id ? l.openCount || 0 : 0), 0) + events.filter((e) => e.type === "open" && e.linkDocId !== d.id).length;
  return { link: own ? { ...own, url: linkUrl(own.token), openCount: opens } : null, events };
}

/** Postal code the customer types to unlock their link (kept with the bill-to details). */
export async function savePostalCode(docId, postalCode) {
  const code = String(postalCode || "").trim().toUpperCase();
  await updateDoc(doc(db, "documents", docId, "private", "billTo"), stamp({ postalCode: code }));
}
