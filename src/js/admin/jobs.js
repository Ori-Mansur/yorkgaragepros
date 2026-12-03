// src/js/admin/jobs.js
// Job profit for every job of a business (invoices and sales receipts):
// documents + their internal costing + the job's expenses -> jobProfit().
import { collectionGroup, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase.js";
import { listDocuments } from "./docService.js";
import { loadExpenses } from "./expenses.js";
import { jobProfit } from "./bookkeeping.js";

export async function loadJobProfits(business) {
  const [docs, priv, expenses] = await Promise.all([
    listDocuments(business),
    getDocs(query(collectionGroup(db, "private"), where("bizId", "==", business.id))),
    loadExpenses(business.id),
  ]);
  const costing = {};
  priv.forEach((d) => d.id === "costing" && d.ref.parent.parent && (costing[d.ref.parent.parent.id] = d.data()));
  const byJob = {};
  for (const e of expenses) if (e.jobId) (byJob[e.jobId] ||= []).push(e);
  return docs
    .filter((d) => ["INVOICE", "RECEIPT"].includes(d.type) && d.status !== "void")
    .map((d) => ({ doc: d, costing: costing[d.id] || null, expenses: byJob[d.id] || [], profit: jobProfit({ doc: d, costing: costing[d.id], expenses: byJob[d.id] || [], partner: costing[d.id]?.partner }) }));
}
