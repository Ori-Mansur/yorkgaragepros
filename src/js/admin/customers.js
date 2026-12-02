// src/js/admin/customers.js
// Customers are shared across businesses: contact details are stored once in
// customers/{id} (same field names as documents: clientName, address, email,
// phone). Everything per business lives in customers/{id}/byBusiness/{bizId}:
// the documents, last purchase, lead source, review status, email consent and
// SMS opt-in. Merges never delete anything: the merged customer is kept and
// marked mergedInto.
import {
  addDoc,
  arrayUnion,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "../firebase.js";
import { currentUser, getAccess } from "../adminAuth.js";
import { extractPostalCode, listDocuments } from "./docService.js";
import { normalizeDoc } from "./money.js";

export const REVIEW_PLATFORMS = ["Google", "HomeStars", "Yelp", "Other"];
export const REVIEW_CHANNELS = ["Text", "Email", "In person", "Other"];
export const CONSENT_TYPES = [
  { value: "none", label: "None" },
  { value: "implied", label: "Implied (existing customer)" },
  { value: "express", label: "Express" },
  { value: "unsubscribed", label: "Unsubscribed" },
];

const seesAll = () => {
  const a = getAccess();
  return a.owner || a.all;
};

function stamp(extra = {}) {
  const u = currentUser();
  if (!u) throw new Error("Not signed in.");
  return { ...extra, updatedAt: serverTimestamp(), updatedBy: u.uid, updatedByEmail: u.email };
}

// ---------------------------------------------------------------- matching keys

export const phoneKey = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
export const emailKey = (e) => String(e || "").trim().toLowerCase();
/** Street part of an address (before the first comma), normalized. */
export const addressKey = (a) => {
  const street = String(a || "").split(",")[0].toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return street.length >= 6 ? street : "";
};
const nameKey = (n) => String(n || "").toLowerCase().replace(/[^a-z]/g, "");

/** Contact fields as stored on a customer (+ search keys). */
export function contactData(c) {
  const address = String(c.address || "").trim();
  return {
    clientName: String(c.clientName || "").trim(),
    address,
    postalCode: (c.postalCode || extractPostalCode(address) || "").toUpperCase(),
    email: String(c.email || "").trim(),
    phone: String(c.phone || "").trim(),
    phoneKey: phoneKey(c.phone),
    emailKey: emailKey(c.email),
    addressKey: addressKey(address),
  };
}

/** Which of phone / email / address two contacts share. */
export function matchReasons(a, b) {
  const r = [];
  const pa = a.phoneKey ?? phoneKey(a.phone);
  const ea = a.emailKey ?? emailKey(a.email);
  const aa = a.addressKey ?? addressKey(a.address);
  if (pa && pa === (b.phoneKey ?? phoneKey(b.phone))) r.push("phone");
  if (ea && ea === (b.emailKey ?? emailKey(b.email))) r.push("email");
  if (aa && aa === (b.addressKey ?? addressKey(b.address))) r.push("address");
  return r;
}

export function findMatches(list, contact, selfId = null) {
  return list.filter((c) => c.id !== selfId && !c.mergedInto).map((c) => ({ customer: c, reasons: matchReasons(contact, c) })).filter((m) => m.reasons.length);
}

// ---------------------------------------------------------------- consent (CASL)

const addYears = (iso, n) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setFullYear(d.getFullYear() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Marketing email consent for one business. Implied consent comes from a
 * purchase and lasts 2 years from the last purchase. Transactional email
 * (invoices, receipts) never needs consent.
 */
export function effectiveConsent(link, today = new Date().toISOString().slice(0, 10)) {
  const c = link?.consent || {};
  if (c.type === "unsubscribed") return { status: "unsubscribed", label: `Unsubscribed ${c.unsubscribedAt || ""}`.trim(), valid: false };
  if (c.type === "express") return { status: "express", label: `Express (${c.expressAt || "date?"}${c.expressHow ? `, ${c.expressHow}` : ""})`, valid: true };
  const last = link?.lastPurchaseDate;
  if (last) {
    const expires = addYears(last, 2);
    return expires >= today
      ? { status: "implied", label: `Implied until ${expires}`, valid: true, expires }
      : { status: "expired", label: `Implied, expired ${expires}`, valid: false, expires };
  }
  return { status: "none", label: "None", valid: false };
}

// ---------------------------------------------------------------- read

/**
 * Customers of one business: their byBusiness links (one query, per-business
 * rules) and the shared contact records. Merged customers are left out.
 */
export async function loadBusinessCustomers(bizId) {
  const links = await getDocs(query(collectionGroup(db, "byBusiness"), where("bizId", "==", bizId)));
  const rows = await Promise.all(
    links.docs.map(async (l) => {
      const cid = l.ref.parent.parent.id;
      const c = await getDoc(doc(db, "customers", cid)).catch(() => null);
      return c?.exists() ? { id: cid, ...c.data(), link: l.data() } : null;
    })
  );
  return rows.filter((r) => r && !r.mergedInto).sort((a, b) => String(a.clientName).localeCompare(String(b.clientName)));
}

/** Every customer (owner / all-business admins only), for matching across businesses. */
export async function loadAllCustomers() {
  if (!seesAll()) return [];
  const snap = await getDocs(collection(db, "customers"));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/**
 * One customer with their history, grouped by business (only businesses this
 * admin can open). businesses: map of loaded business records.
 */
export async function getCustomerFull(id, businesses) {
  const snap = await getDoc(doc(db, "customers", id));
  if (!snap.exists()) return null;
  const c = { id, ...snap.data(), groups: [] };
  for (const bizId of c.bizIds || []) {
    const b = businesses[bizId];
    if (!b) continue; // no access (or unknown): not shown
    const l = await getDoc(doc(db, "customers", id, "byBusiness", bizId)).catch(() => null);
    const link = l?.exists() ? l.data() : { bizId, docIds: [] };
    const docs = (
      await Promise.all(
        (link.docIds || []).map(async (docId) => {
          const d = await getDoc(doc(db, "documents", docId)).catch(() => null);
          return d?.exists() ? { id: docId, ...normalizeDoc(d.data(), b.ownsLegacyRecords ? b.id : null) } : null;
        })
      )
    ).filter(Boolean);
    docs.sort((a, b2) => String(b2.issueDate).localeCompare(String(a.issueDate)));
    const owing = docs.filter((d) => d.type === "INVOICE" && !["void", "unknown"].includes(d.status) && d.balance > 0).reduce((s, d) => s + d.balance, 0);
    c.groups.push({ business: b, link, docs, owing: Math.round(owing * 100) / 100 });
  }
  return c;
}

// ---------------------------------------------------------------- write

export async function saveCustomerContact(id, contact, notes) {
  await setDoc(doc(db, "customers", id), stamp({ ...contactData(contact), notes: String(notes || "") }), { merge: true });
}

/** Per-business fields: lead source, review, consent, SMS opt-in. */
export async function saveCustomerLink(id, bizId, data) {
  const { docIds, lastPurchaseDate, ...rest } = data; // managed by documents, not edited here
  await setDoc(doc(db, "customers", id, "byBusiness", bizId), stamp({ ...rest, bizId, customerId: id }), { merge: true });
}

export async function createCustomer(contact, bizId, extra = {}) {
  const u = currentUser();
  const ref = await addDoc(
    collection(db, "customers"),
    stamp({ ...contactData(contact), notes: "", bizIds: [bizId], mergedInto: null, createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email })
  );
  await setDoc(doc(db, "customers", ref.id, "byBusiness", bizId), stamp({ bizId, customerId: ref.id, docIds: [], ...extra }));
  return ref.id;
}

/**
 * Inside a document transaction: link the new document to its customer.
 * Call linkReads() before any write, then linkWrites().
 */
export function customerLinker(tx, customerId, bizId) {
  const cRef = doc(db, "customers", customerId);
  const lRef = doc(db, "customers", customerId, "byBusiness", bizId);
  let link = null;
  return {
    async reads() {
      const [c, l] = await Promise.all([tx.get(cRef), tx.get(lRef)]);
      if (!c.exists()) throw new Error("Customer not found.");
      link = l.exists() ? l.data() : null;
    },
    writes({ docId, type, issueDate, leadSource, leadPlatformId, leadUrl, leadCost }) {
      tx.set(cRef, stamp({ bizIds: arrayUnion(bizId) }), { merge: true });
      const purchase = ["INVOICE", "RECEIPT"].includes(type) && issueDate && (!link?.lastPurchaseDate || issueDate > link.lastPurchaseDate);
      tx.set(
        lRef,
        stamp({
          bizId,
          customerId,
          docIds: arrayUnion(docId),
          ...(purchase ? { lastPurchaseDate: issueDate } : {}),
          // First lead source seen for this customer in this business.
          ...(!link?.leadSource && leadSource ? { leadSource, leadPlatformId: leadPlatformId || "", leadUrl: leadUrl || "", leadCost: Number(leadCost) || 0 } : {}),
        }),
        { merge: true }
      );
    },
  };
}

// ---------------------------------------------------------------- import (dry run, then apply)

/**
 * Proposed customers from this business's documents. Documents with the same
 * name and the same phone (or email, or address) are one customer. Anything
 * that only partly matches is a merge SUGGESTION, never applied without approval.
 * Documents already linked to a customer are skipped. Nothing is written.
 */
export async function buildImportProposal(business) {
  const [docs, existingAll, linked] = await Promise.all([
    listDocuments(business),
    seesAll() ? loadAllCustomers() : loadBusinessCustomers(business.id),
    loadBusinessCustomers(business.id),
  ]);
  const existing = existingAll.filter((c) => !c.mergedInto).map((c) => ({ ...c, ...contactData(c) }));
  const already = new Set(linked.flatMap((c) => c.link?.docIds || []));

  const groups = new Map();
  for (const d of docs) {
    if (already.has(d.id) || !d.billTo?.clientName) continue;
    const contact = contactData(d.billTo);
    const strong = contact.phoneKey || contact.emailKey || contact.addressKey || d.id;
    const key = `${nameKey(contact.clientName)}|${strong}`;
    if (!groups.has(key)) groups.set(key, { key, contact, docs: [] });
    const g = groups.get(key);
    g.docs.push({ id: d.id, number: d.number, type: d.type, issueDate: d.issueDate, status: d.status, total: d.total });
    // Keep the most recent contact details.
    if (String(d.issueDate) >= String(g.latest || "")) {
      g.latest = d.issueDate;
      g.contact = contact;
    }
  }
  const proposed = [...groups.values()].map((g, i) => ({
    ...g,
    pid: `p${i + 1}`,
    lastPurchaseDate: g.docs.filter((d) => ["INVOICE", "RECEIPT"].includes(d.type) && d.status !== "void").map((d) => d.issueDate).sort().pop() || null,
  }));

  // Suggestions: proposed vs existing customers, and proposed vs proposed.
  const suggestions = [];
  for (const p of proposed) {
    for (const m of findMatches(existing, p.contact)) {
      suggestions.push({ id: `${p.pid}~${m.customer.id}`, kind: "existing", a: p.pid, b: m.customer.id, bName: m.customer.clientName, reasons: m.reasons, approved: false });
    }
  }
  for (let i = 0; i < proposed.length; i++) {
    for (let j = i + 1; j < proposed.length; j++) {
      const reasons = matchReasons(proposed[i].contact, proposed[j].contact);
      if (reasons.length) suggestions.push({ id: `${proposed[i].pid}~${proposed[j].pid}`, kind: "proposed", a: proposed[i].pid, b: proposed[j].pid, reasons, approved: false });
    }
  }
  return { business: { id: business.id, name: business.name }, proposed, suggestions, existingCount: existing.length, skipped: already.size };
}

/**
 * Write the approved import: one customer per group (merged groups and
 * approved links to existing customers combined), byBusiness links with the
 * document ids. Documents themselves are not changed. Logged in migrations.
 */
export async function applyImport(proposal) {
  const u = currentUser();
  const bizId = proposal.business.id;
  // Union approved merges between proposed customers.
  const parent = Object.fromEntries(proposal.proposed.map((p) => [p.pid, p.pid]));
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const s of proposal.suggestions) if (s.approved && s.kind === "proposed") parent[find(s.a)] = find(s.b);
  const toExisting = {};
  for (const s of proposal.suggestions) if (s.approved && s.kind === "existing") toExisting[find(s.a)] = s.b;

  const clusters = {};
  for (const p of proposal.proposed) (clusters[find(p.pid)] ||= []).push(p);

  const created = [];
  const linkedExisting = [];
  let batch = writeBatch(db);
  let ops = 0;
  const flush = async () => {
    if (ops) await batch.commit();
    batch = writeBatch(db);
    ops = 0;
  };
  for (const [root, members] of Object.entries(clusters)) {
    const latest = members.reduce((a, b) => (String(b.latest) > String(a.latest) ? b : a));
    const docIds = members.flatMap((m) => m.docs.map((d) => d.id));
    const lastPurchaseDate = members.map((m) => m.lastPurchaseDate).filter(Boolean).sort().pop() || null;
    const existingId = members.map((m) => toExisting[find(m.pid)] || null).find(Boolean) || toExisting[root];
    const cRef = existingId ? doc(db, "customers", existingId) : doc(collection(db, "customers"));
    if (existingId) {
      batch.set(cRef, stamp({ bizIds: arrayUnion(bizId) }), { merge: true });
      linkedExisting.push(existingId);
    } else {
      batch.set(cRef, stamp({ ...latest.contact, notes: "", bizIds: [bizId], mergedInto: null, importedAt: serverTimestamp(), createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email }));
      created.push(cRef.id);
    }
    batch.set(
      doc(db, "customers", cRef.id, "byBusiness", bizId),
      stamp({ bizId, customerId: cRef.id, docIds: arrayUnion(...docIds), ...(lastPurchaseDate ? { lastPurchaseDate } : {}) }),
      { merge: true }
    );
    ops += 2;
    if (ops >= 400) await flush();
  }
  await flush();
  await addDoc(collection(db, "migrations"), {
    kind: "customers-import-v1",
    bizId,
    created,
    linkedExisting,
    approvedSuggestions: proposal.suggestions.filter((s) => s.approved).map((s) => s.id),
    documentsLinked: proposal.proposed.reduce((n, p) => n + p.docs.length, 0),
    at: serverTimestamp(),
    atISO: new Date().toISOString(),
    by: u.email,
  });
  return { created: created.length, linkedExisting: linkedExisting.length };
}

// ---------------------------------------------------------------- merge (approved one at a time)

/**
 * Merge `secondaryId` into `primaryId`: the primary gets the secondary's
 * documents per business; the secondary is kept, marked mergedInto. Nothing
 * is deleted. Contact details of the primary are kept.
 */
export async function mergeCustomers(primaryId, secondaryId) {
  if (primaryId === secondaryId) throw new Error("Pick two different customers.");
  const [p, s] = await Promise.all([getDoc(doc(db, "customers", primaryId)), getDoc(doc(db, "customers", secondaryId))]);
  if (!p.exists() || !s.exists()) throw new Error("Customer not found.");
  const sec = s.data();
  const batch = writeBatch(db);
  for (const bizId of sec.bizIds || []) {
    const l = await getDoc(doc(db, "customers", secondaryId, "byBusiness", bizId)).catch(() => null);
    if (!l?.exists()) continue;
    const link = l.data();
    const pl = await getDoc(doc(db, "customers", primaryId, "byBusiness", bizId)).catch(() => null);
    const plData = pl?.exists() ? pl.data() : {};
    const last = [plData.lastPurchaseDate, link.lastPurchaseDate].filter(Boolean).sort().pop();
    batch.set(
      doc(db, "customers", primaryId, "byBusiness", bizId),
      stamp({
        bizId,
        customerId: primaryId,
        docIds: arrayUnion(...(link.docIds || [])),
        ...(last ? { lastPurchaseDate: last } : {}),
        ...(!plData.leadSource && link.leadSource ? { leadSource: link.leadSource, leadPlatformId: link.leadPlatformId || "", leadUrl: link.leadUrl || "", leadCost: link.leadCost || 0 } : {}),
      }),
      { merge: true }
    );
  }
  batch.set(doc(db, "customers", primaryId), stamp({ bizIds: arrayUnion(...(sec.bizIds || [])), mergedFrom: arrayUnion(secondaryId) }), { merge: true });
  batch.set(doc(db, "customers", secondaryId), stamp({ mergedInto: primaryId, mergedAtISO: new Date().toISOString() }), { merge: true });
  await batch.commit();
}
