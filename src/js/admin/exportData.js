// src/js/admin/exportData.js
// Loads everything the accountant export needs (owner only: the security rules
// allow reading every business only for the owner / all-business admins).
import { collection, collectionGroup, getDocs } from "firebase/firestore";
import { getBlob, ref as storageRef } from "firebase/storage";
import { db, storage } from "../firebase.js";
import { normalizeDoc } from "./money.js";

const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

export async function loadExportData(businesses) {
  const legacyOwner = Object.values(businesses).find((b) => b.ownsLegacyRecords)?.id || null;
  const names = ["documents", "payments", "expenses", "mileage", "vehicles", "vehicleYears", "subcontractors", "partnerPayouts"];
  const [docsSnap, privSnap, ...rest] = await Promise.all([
    getDocs(collection(db, "documents")),
    getDocs(collectionGroup(db, "private")),
    ...names.slice(1).map((n) => getDocs(collection(db, n))),
  ]);
  const priv = {};
  privSnap.forEach((d) => {
    const parent = d.ref.parent.parent?.id;
    if (parent) (priv[parent] ||= {})[d.id] = d.data();
  });
  const docs = docsSnap.docs
    .map((d) => {
      const raw = d.data();
      const n = normalizeDoc(raw, legacyOwner);
      const billTo = n.legacy
        ? { clientName: raw.clientName || "", address: raw.address || "", email: raw.email || "", phone: raw.phone || "" }
        : priv[d.id]?.billTo || {};
      return { id: d.id, ...n, billTo, costing: priv[d.id]?.costing || null };
    })
    .filter((d) => d.bizId);
  const [payments, expenses, trips, vehicles, vehicleYears, subcontractors, payouts] = rest.map(rows);
  return { businesses, docs, payments, expenses, trips, vehicles, vehicleYears, subcontractors, payouts };
}

/**
 * Download every receipt file named in receiptNames ({ expenseId: fileName })
 * from private Storage. onProgress(done, total). Returns { files, failed }.
 */
export async function fetchReceipts(expenses, receiptNames, onProgress = () => {}) {
  const list = expenses.filter((e) => receiptNames[e.id] && e.receiptPath);
  const files = {};
  const failed = [];
  let done = 0;
  // A few at a time, so a phone does not open dozens of downloads at once.
  for (let i = 0; i < list.length; i += 4) {
    await Promise.all(
      list.slice(i, i + 4).map(async (e) => {
        try {
          const blob = await getBlob(storageRef(storage, e.receiptPath));
          files[receiptNames[e.id]] = new Uint8Array(await blob.arrayBuffer());
        } catch (err) {
          failed.push(`${receiptNames[e.id]}: ${err.message}`);
        }
        onProgress(++done, list.length);
      })
    );
  }
  return { files, failed };
}
