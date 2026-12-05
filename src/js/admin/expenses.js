// src/js/admin/expenses.js
// Expenses (with receipt files), mileage logbook, subcontractors, partner
// payouts and per-job details (warranty, partner split). Per business (bizId);
// never deleted, only voided with a reason. Receipts are private files under
// docs/{bizId}/receipts/ (admins of that business only, storage.rules).
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { getBlob, ref as storageRef, uploadBytes } from "firebase/storage";
import { db, storage } from "../firebase.js";
import { currentUser } from "../adminAuth.js";
import { round2 } from "./money.js";
import { cleanHstNumber, validHstNumber } from "./bookkeeping.js";

function stamp(extra = {}) {
  const u = currentUser();
  if (!u) throw new Error("Not signed in.");
  return { ...extra, updatedAt: serverTimestamp(), updatedBy: u.uid, updatedByEmail: u.email };
}
function created(extra = {}) {
  const u = currentUser();
  return stamp({ ...extra, createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email, voided: false });
}
const byBiz = (coll, bizId, ...more) => getDocs(query(collection(db, coll), where("bizId", "==", bizId), ...more));
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
const money = (v) => (v === "" || v === null || v === undefined ? 0 : round2(v));
const sortByDate = (list) => list.sort((a, b) => String(b.date).localeCompare(String(a.date)));

async function voidRecord(coll, id, reason) {
  if (!String(reason || "").trim()) throw new Error("A reason is required.");
  await updateDoc(doc(db, coll, id), stamp({ voided: true, voidReason: reason.trim(), voidedAtISO: new Date().toISOString() }));
}

// ---------------------------------------------------------------- expenses

function cleanExpense(e, bizId) {
  const subtotal = money(e.subtotal);
  const hst = money(e.hst);
  const total = e.total === "" || e.total == null ? round2(subtotal + hst) : money(e.total);
  if (!e.date) throw new Error("Date is required.");
  if (!String(e.vendor || "").trim()) throw new Error("Vendor is required.");
  if (!(total > 0)) throw new Error("Enter the amounts.");
  if (Math.abs(round2(subtotal + hst) - total) > 0.05) throw new Error("Subtotal + HST does not match the total.");
  const pct = e.businessPct === "" || e.businessPct == null ? 100 : Number(e.businessPct);
  if (!(pct >= 0 && pct <= 100)) throw new Error("Business use must be 0 to 100%.");
  const hstNo = cleanHstNumber(e.vendorHstNumber);
  if (hstNo && !validHstNumber(hstNo)) throw new Error("Supplier GST/HST number must be 9 digits (e.g. 781004817) or 9 digits + RT + 4 digits (e.g. 123456789 RT0001).");
  return {
    bizId,
    date: e.date,
    vendor: String(e.vendor).trim(),
    subtotal,
    hst,
    total,
    category: e.category || "",
    categoryCode: e.categoryCode || "",
    paymentMethod: e.paymentMethod || "",
    jobId: e.jobId || null,
    jobNumber: e.jobNumber || "",
    subcontractorId: e.subcontractorId || null,
    subcontractorName: e.subcontractorName || "",
    businessPct: pct,
    note: String(e.note || "").trim(),
    // Vendor link (vendors.js) and the supplier's GST/HST number for the input tax credit.
    vendorId: e.vendorId || null,
    vendorHstNumber: hstNo,
  };
}

export const loadExpenses = async (bizId) => sortByDate(rows(await byBiz("expenses", bizId)));
export const loadJobExpenses = async (bizId, jobId) => sortByDate(rows(await byBiz("expenses", bizId, where("jobId", "==", jobId))));

/** Create or update an expense; a new receipt file (photo/PDF) is uploaded privately. */
export async function saveExpense(bizId, e, file) {
  const data = cleanExpense(e, bizId);
  let id = e.id;
  if (id) await updateDoc(doc(db, "expenses", id), stamp(data));
  else id = (await addDoc(collection(db, "expenses"), created(data))).id;
  if (file) {
    if (file.size > 15 * 1024 * 1024) throw new Error("Receipt file is larger than 15 MB.");
    const safe = String(file.name || "receipt").replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
    const path = `docs/${bizId}/receipts/${id}/${Date.now()}_${safe}`;
    await uploadBytes(storageRef(storage, path), file, { contentType: file.type || "application/octet-stream" });
    await updateDoc(doc(db, "expenses", id), stamp({ receiptPath: path, receiptName: file.name || safe, receiptType: file.type || "" }));
  }
  return id;
}
export const voidExpense = (id, reason) => voidRecord("expenses", id, reason);

/** A recurring-expense draft counts only once confirmed here. */
export const confirmDraftExpense = (id) =>
  updateDoc(doc(db, "expenses", id), stamp({ draft: false, needsReceipt: false, confirmedAtISO: new Date().toISOString() }));

/** Open a private receipt (admins only) without any public link. */
export async function openReceipt(path) {
  const win = window.open("", "_blank");
  const url = URL.createObjectURL(await getBlob(storageRef(storage, path)));
  if (win) win.location.href = url;
  else window.location.href = url;
}

// ---------------------------------------------------------------- mileage

export const loadTrips = async (bizId) => sortByDate(rows(await byBiz("mileage", bizId)));
export const loadJobTrips = async (bizId, jobId) => sortByDate(rows(await byBiz("mileage", bizId, where("jobId", "==", jobId))));

export async function saveTrip(bizId, t) {
  const km = round2(t.km);
  if (!t.date) throw new Error("Date is required.");
  if (!(km > 0)) throw new Error("Enter the kilometres.");
  const data = {
    bizId,
    date: t.date,
    from: String(t.from || "").trim(),
    to: String(t.to || "").trim(),
    km,
    purpose: String(t.purpose || "").trim(),
    jobId: t.jobId || null,
    jobNumber: t.jobNumber || "",
    isBusiness: t.isBusiness !== false,
    // The vehicle driven (vehicles are shared by all businesses).
    vehicleId: t.vehicleId || null,
    vehicleName: t.vehicleName || "",
  };
  if (!data.vehicleId) throw new Error("Choose the vehicle.");
  if (t.id) await updateDoc(doc(db, "mileage", t.id), stamp(data));
  else await addDoc(collection(db, "mileage"), created(data));
}
export const voidTrip = (id, reason) => voidRecord("mileage", id, reason);

// ---------------------------------------------------------------- vehicles (global)

/** Vehicles shared by all businesses (Settings > Vehicles). Any admin can read. */
export async function loadVehicles() {
  const s = await getDocs(collection(db, "vehicles"));
  return rows(s).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/**
 * Owner only (rules). `name` is the nickname (e.g. "Golf"). A new vehicle with a
 * VIN is stored under vehicles/{VIN}, created in a transaction that fails if
 * that VIN already exists, so a VIN can only be added once. A VIN can be added
 * to an older vehicle that has none, but never changed once set.
 */
export async function saveVehicle(v, existing = []) {
  const name = String(v.name || "").trim();
  if (!name) throw new Error("Nickname is required (e.g. Golf).");
  const vin = String(v.vin || "").trim().toUpperCase();
  const data = {
    name,
    vin,
    plate: String(v.plate || "").trim().toUpperCase(),
    year: String(v.year || "").trim(),
    make: String(v.make || "").trim(),
    model: String(v.model || "").trim(),
    trim: String(v.trim || "").trim(),
    active: v.active !== false,
    ...(v.decodedAtISO ? { decodedAtISO: v.decodedAtISO } : {}),
  };
  const clash = vin && existing.find((x) => x.id !== v.id && String(x.vin || "").toUpperCase() === vin);
  if (clash) throw new Error(`VIN ${vin} is already in the list (${clash.name}).`);
  if (v.id) {
    const before = existing.find((x) => x.id === v.id);
    if (before?.vin && before.vin !== vin) throw new Error("A vehicle's VIN cannot be changed once set.");
    await updateDoc(doc(db, "vehicles", v.id), stamp(data));
    return v.id;
  }
  if (!vin) return (await addDoc(collection(db, "vehicles"), created(data))).id;
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "vehicles", vin);
    if ((await tx.get(ref)).exists()) throw new Error(`VIN ${vin} is already in the list.`);
    tx.set(ref, created(data));
  });
  return vin;
}

/** Odometer readings and estimate rate per vehicle and year: vehicleYears/{vehicleId}_{year}. */
export async function loadVehicleYear(vehicleId, year) {
  const s = await getDoc(doc(db, "vehicleYears", `${vehicleId}_${year}`));
  return s.exists() ? s.data() : { vehicleId, year: Number(year), startOdometer: "", endOdometer: "", estimateRate: "" };
}
export async function saveVehicleYear(vehicleId, year, y) {
  const n = (v) => (v === "" || v == null ? null : Number(v));
  await setDoc(
    doc(db, "vehicleYears", `${vehicleId}_${year}`),
    stamp({ vehicleId, year: Number(year), startOdometer: n(y.startOdometer), endOdometer: n(y.endOdometer), estimateRate: n(y.estimateRate) }),
    { merge: true }
  );
}

/** Every trip in one vehicle, all businesses (owner / all-business admins only). */
export async function loadVehicleTrips(vehicleId) {
  return sortByDate(rows(await getDocs(query(collection(db, "mileage"), where("vehicleId", "==", vehicleId)))));
}

// ---------------------------------------------------------------- subcontractors

export const loadSubcontractors = async (bizId) => rows(await byBiz("subcontractors", bizId)).sort((a, b) => a.name.localeCompare(b.name));

export async function saveSubcontractor(bizId, s) {
  const name = String(s.name || "").trim();
  if (!name) throw new Error("Name is required.");
  const data = {
    bizId,
    name,
    businessNumber: String(s.businessNumber || "").trim(),
    phone: String(s.phone || "").trim(),
    email: String(s.email || "").trim(),
    address: String(s.address || "").trim(),
    active: s.active !== false,
  };
  if (s.id) await updateDoc(doc(db, "subcontractors", s.id), stamp(data));
  else await addDoc(collection(db, "subcontractors"), created(data));
}

// ---------------------------------------------------------------- partner payouts

export const loadPayouts = async (bizId) => sortByDate(rows(await byBiz("partnerPayouts", bizId)));

export async function savePayout(bizId, p) {
  const amount = round2(p.amount);
  if (!String(p.partnerName || "").trim()) throw new Error("Choose the partner.");
  if (!p.date || !(amount > 0)) throw new Error("Enter the date and amount.");
  await addDoc(
    collection(db, "partnerPayouts"),
    created({ bizId, partnerName: p.partnerName.trim(), date: p.date, amount, method: p.method || "", jobId: p.jobId || null, jobNumber: p.jobNumber || "", note: String(p.note || "").trim() })
  );
}
export const voidPayout = (id, reason) => voidRecord("partnerPayouts", id, reason);

// ---------------------------------------------------------------- per job

/** Install date and warranty end on the job's document (non-financial fields). */
export async function saveJobDates(docId, { installDate, warrantyEndDate }) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "documents", docId);
    await tx.get(ref);
    tx.update(ref, stamp({ installDate: installDate || "", warrantyEndDate: warrantyEndDate || "" }));
  });
}

/** What an open balance is waiting for (internal note, e.g. "weather stripping"). */
export async function saveBalanceNote(docId, note) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "documents", docId);
    await tx.get(ref);
    tx.update(ref, stamp({ balanceNote: String(note || "").trim().slice(0, 120) }));
  });
}
