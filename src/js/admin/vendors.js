// src/js/admin/vendors.js
// Vendors per business (vendors/{id}, bizId): default T2125 category, whether
// they charge HST, default payment method and their GST/HST number, which is
// copied onto each expense. Never deleted: a vendor with expenses can only be
// deactivated, and merged vendors are kept, marked mergedInto. No card or
// bank numbers are stored here.
// Recurring expenses (recurringExpenses/{id}) create draft expenses that count
// only once confirmed (bookkeeping.js countsExpense).
import { addDoc, collection, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { db } from "../firebase.js";
import { currentUser } from "../adminAuth.js";
import { round2 } from "./money.js";
import { STARTER_VENDORS, cleanVendor, vendorKey } from "./vendorLogic.js";
import { recurringDraft, recurringDraftId, recurringDue } from "./reminders.js";

function stamp(extra = {}) {
  const u = currentUser();
  if (!u) throw new Error("Not signed in.");
  return { ...extra, updatedAt: serverTimestamp(), updatedBy: u.uid, updatedByEmail: u.email };
}
function created(extra = {}) {
  const u = currentUser();
  return stamp({ ...extra, createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email });
}
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

export * from "./vendorLogic.js";

// ---------------------------------------------------------------- read

export const loadVendors = async (bizId) =>
  rows(await getDocs(query(collection(db, "vendors"), where("bizId", "==", bizId)))).sort((a, b) => String(a.name).localeCompare(String(b.name)));

export async function loadVendor(id) {
  const s = await getDoc(doc(db, "vendors", id));
  return s.exists() ? { id, ...s.data() } : null;
}

/** Expenses of one vendor (by link). */
export const loadVendorExpenses = async (bizId, vendorId) =>
  rows(await getDocs(query(collection(db, "expenses"), where("bizId", "==", bizId), where("vendorId", "==", vendorId)))).sort((a, b) => String(b.date).localeCompare(String(a.date)));

// ---------------------------------------------------------------- write

export async function saveVendor(bizId, v, categories, existing = []) {
  const data = cleanVendor(v, bizId, categories);
  const clash = existing.find((x) => x.id !== v.id && !x.mergedInto && x.nameKey === data.nameKey);
  if (clash) throw new Error(`There is already a vendor called ${clash.name}.`);
  if (v.id) {
    await updateDoc(doc(db, "vendors", v.id), stamp(data));
    return v.id;
  }
  return (await addDoc(collection(db, "vendors"), created({ ...data, mergedInto: null }))).id;
}

/** Add the starter vendors this business does not have yet. Returns how many were added. */
export async function addStarterVendors(bizId, categories, existing) {
  const have = new Set(existing.map((v) => v.nameKey || vendorKey(v.name)));
  let n = 0;
  for (const s of STARTER_VENDORS) {
    if (have.has(vendorKey(s.name))) continue;
    await addDoc(collection(db, "vendors"), created({ ...cleanVendor(s, bizId, categories), mergedInto: null, starter: true }));
    n += 1;
  }
  return n;
}

/**
 * Link expenses to vendors (approved proposals). The vendor's GST/HST number is
 * copied onto an expense that has none. links: [{ expenseId, vendor }]
 */
export async function linkExpensesToVendors(links) {
  for (let i = 0; i < links.length; i += 400) {
    const b = writeBatch(db);
    for (const l of links.slice(i, i + 400)) {
      b.update(doc(db, "expenses", l.expenseId), stamp({ vendorId: l.vendor.id, ...(l.vendor.hstNumber && !l.hadNumber ? { vendorHstNumber: l.vendor.hstNumber } : {}) }));
    }
    await b.commit();
  }
}

/**
 * Merge `fromId` into `intoId`: its expenses and recurring expenses move to the
 * other vendor; it is kept, inactive and marked mergedInto. Nothing is deleted.
 */
export async function mergeVendors(bizId, fromId, intoId) {
  if (fromId === intoId) throw new Error("Pick two different vendors.");
  const [from, into] = await Promise.all([loadVendor(fromId), loadVendor(intoId)]);
  if (!from || !into || from.bizId !== bizId || into.bizId !== bizId) throw new Error("Vendor not found.");
  const [exp, rec] = await Promise.all([
    getDocs(query(collection(db, "expenses"), where("bizId", "==", bizId), where("vendorId", "==", fromId))),
    getDocs(query(collection(db, "recurringExpenses"), where("bizId", "==", bizId), where("vendorId", "==", fromId))),
  ]);
  const refs = [...exp.docs.map((d) => ({ ref: d.ref, rec: false })), ...rec.docs.map((d) => ({ ref: d.ref, rec: true }))];
  for (let i = 0; i < refs.length; i += 400) {
    const b = writeBatch(db);
    for (const r of refs.slice(i, i + 400)) b.update(r.ref, stamp(r.rec ? { vendorId: intoId, vendorName: into.name, vendorHstNumber: into.hstNumber || "" } : { vendorId: intoId, mergedFromVendorId: fromId }));
    await b.commit();
  }
  // Keep the other vendor's aliases so its name still matches.
  const aliases = [...new Set([...(into.aliases || []), from.name, ...(from.aliases || [])])].filter((a) => vendorKey(a) !== into.nameKey);
  await updateDoc(doc(db, "vendors", intoId), stamp({ aliases, hstNumber: into.hstNumber || from.hstNumber || "" }));
  await updateDoc(doc(db, "vendors", fromId), stamp({ active: false, mergedInto: intoId, mergedAtISO: new Date().toISOString() }));
  return { moved: exp.size, recurring: rec.size };
}

/** Deactivate / reactivate (vendors are never deleted). */
export const setVendorActive = (id, active) => updateDoc(doc(db, "vendors", id), stamp({ active: !!active }));

// ---------------------------------------------------------------- recurring expenses

export const loadRecurring = async (bizId) =>
  rows(await getDocs(query(collection(db, "recurringExpenses"), where("bizId", "==", bizId)))).sort((a, b) => String(a.vendorName).localeCompare(String(b.vendorName)));

export async function saveRecurring(bizId, r, vendors, categories) {
  const v = vendors.find((x) => x.id === r.vendorId);
  if (!v) throw new Error("Choose the vendor.");
  const subtotal = round2(r.subtotal);
  const hst = round2(r.hst || 0);
  if (!(subtotal > 0)) throw new Error("Enter the amount before HST.");
  if (!r.startDate) throw new Error("Start date is required.");
  if (r.endDate && r.endDate < r.startDate) throw new Error("End date is before the start date.");
  const pct = r.businessPct === "" || r.businessPct == null ? 100 : Number(r.businessPct);
  if (!(pct >= 0 && pct <= 100)) throw new Error("Business use must be 0 to 100%.");
  const cat = categories.find((c) => c.name === r.category) || categories.find((c) => c.code === v.categoryCode);
  const data = {
    bizId,
    vendorId: v.id,
    vendorName: v.name,
    vendorHstNumber: v.hstNumber || "",
    subtotal,
    hst,
    total: round2(subtotal + hst),
    category: cat?.name || v.category || "",
    categoryCode: cat?.code || v.categoryCode || "",
    paymentMethod: r.paymentMethod || v.paymentMethod || "",
    businessPct: pct,
    frequency: r.frequency === "yearly" ? "yearly" : "monthly",
    startDate: r.startDate,
    endDate: r.endDate || "",
    active: r.active !== false,
    note: String(r.note || "").trim(),
  };
  if (r.id) {
    await updateDoc(doc(db, "recurringExpenses", r.id), stamp(data));
    return r.id;
  }
  return (await addDoc(collection(db, "recurringExpenses"), created({ ...data, voided: false }))).id;
}

/**
 * Create the draft expenses due so far (same ids as the daily function, so a
 * period is never created twice). Returns how many were created.
 */
export async function createDueDrafts(list, today) {
  let n = 0;
  for (const r of list) {
    for (const p of recurringDue(r, today)) {
      const ref = doc(db, "expenses", recurringDraftId(r, p.period));
      const made = await runTransaction(db, async (tx) => {
        if ((await tx.get(ref)).exists()) return false;
        tx.set(ref, created(recurringDraft(r, p)));
        return true;
      });
      if (made) n += 1;
    }
  }
  return n;
}
