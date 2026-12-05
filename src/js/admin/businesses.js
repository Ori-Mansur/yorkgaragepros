// src/js/admin/businesses.js
// Businesses managed by this admin. Everything business-specific lives in the
// business record (Firestore businesses/{bizId}): name, legal name, HST number,
// logo, colours, URL slug, numbering format, enabled features, defaults and
// review links. The code never refers to a particular business; adding a
// business is adding a record in Admin > Settings.
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase.js";
import { currentUser, getAccess } from "../adminAuth.js";

/** Features a business can switch on. Pages show or hide sections from these. */
export const FEATURES = [
  { key: "doorPackages", label: "Door packages, custom-size doors and door pricing rules" },
  { key: "perDoorProfitWarning", label: "Warn when profit per door is below the minimum" },
  { key: "vehicleFields", label: "Vehicle details on documents (year/make/model, VIN, odometer)" },
  { key: "customParts", label: "Custom part lines (vehicle, part number, supplier, cost + markup)" },
  { key: "oilChange", label: "Oil change lines (oil cost + filter + markup, eco fee)" },
  { key: "labour", label: "Labour lines (hours x rate), shown or folded into parts" },
];

export const DOC_TYPE_KEYS = ["INVOICE", "QUOTE", "RECEIPT", "CREDIT_NOTE"];

// Slugs that are admin pages themselves, so a business cannot use them.
export const RESERVED_SLUGS = ["settings", "overview", "dashboard", "documents", "presets", "pricing", "numbering", "api", "login"];

/** A blank business record (used by "Add business" in Settings). */
export function blankBusiness() {
  return {
    name: "",
    legalName: "",
    slug: "",
    hstNumber: "",
    // HST return: how often it is filed and the fiscal year end (MM-DD). A sole
    // proprietor (individual) with a Dec 31 year end pays by Apr 30, files by Jun 15.
    hstFiling: { frequency: "annual", fiscalYearEnd: "12-31", individual: true },
    phone: "",
    email: "",
    replyTo: "",
    website: "",
    address: "",
    logoUrl: "",
    colorPrimary: "#f59e0b",
    colorDark: "#1e293b",
    googleReviewUrl: "",
    homestarsUrl: "",
    // Email: invoices, receipts and review requests always send with these.
    emailFromAddress: "",
    emailFromName: "",
    receiptsInbox: "", // inbox / Gmail label to watch for supplier receipts (later)
    // Customer messages with the document link (empty = defaults in messages.js).
    messageTemplates: { smsText: "", emailSubject: "", emailText: "", reviewText: "" },
    leadSources: ["Google", "HomeStars", "Yelp", "Referral", "Website", "Flyer promo", "Other"],
    // Bookkeeping: expense categories (empty = CRA T2125 starting list),
    // warranty length for new jobs, partners on profit share.
    expenseCategories: [],
    warrantyMonths: 12,
    warrantyText: "1 year parts and labour",
    partners: [], // [{ name, defaultPct }]
    defaultNotes: "",
    defaultDepositPct: 0,
    prefixes: { INVOICE: "INV", QUOTE: "QTE", RECEIPT: "RCP", CREDIT_NOTE: "CN" },
    numberPad: { INVOICE: 0, QUOTE: 0, RECEIPT: 0, CREDIT_NOTE: 0 },
    features: Object.fromEntries(FEATURES.map((f) => [f.key, false])),
    ownsLegacyRecords: false,
    active: true,
    sort: 50,
  };
}

/** The URL slug of a business (falls back to its id). */
export const slugOf = (b) => b?.slug || b?.id || "";

let cache = null;

/**
 * Businesses this admin can open, keyed by bizId. Admins who see every
 * business read the whole collection; others read only their own businesses
 * (the security rules allow nothing else).
 */
export async function loadBusinesses({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  const a = getAccess();
  const out = {};
  if (a.owner || a.all) {
    const snap = await getDocs(collection(db, "businesses"));
    snap.forEach((d) => (out[d.id] = { id: d.id, ...d.data() }));
  } else {
    const snaps = await Promise.all(a.businesses.map((id) => getDoc(doc(db, "businesses", id)).catch(() => null)));
    snaps.forEach((d) => d?.exists() && (out[d.id] = { id: d.id, ...d.data() }));
  }
  cache = out;
  return out;
}

export function sortedBusinesses(map) {
  return Object.values(map || {}).sort((a, b) => (a.sort ?? 99) - (b.sort ?? 99) || String(a.name).localeCompare(String(b.name)));
}

export function businessBySlug(map, slug) {
  return Object.values(map || {}).find((b) => slugOf(b) === slug) || null;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

export function validateSlug(slug, map, selfId) {
  if (!SLUG_RE.test(slug || "")) return "URL name: 2-31 lowercase letters, digits or dashes.";
  if (RESERVED_SLUGS.includes(slug)) return `"${slug}" is reserved for an admin page.`;
  const other = Object.values(map || {}).find((b) => slugOf(b) === slug && b.id !== selfId);
  if (other) return `"${slug}" is already used by ${other.name}.`;
  return "";
}

/** Owner only (rules). */
export async function saveBusiness(id, data) {
  const { id: _ignore, ...rest } = data;
  await setDoc(doc(db, "businesses", id), { ...rest, updatedAt: serverTimestamp(), updatedBy: currentUser()?.uid || null }, { merge: true });
  cache = null;
}

/** Owner only (rules). The id is the slug at creation and never changes. */
export async function createBusiness(data, map) {
  const err = validateSlug(data.slug, map, null);
  if (err) throw new Error(err);
  if (!String(data.name || "").trim()) throw new Error("Name is required.");
  const ref = doc(db, "businesses", data.slug);
  if ((await getDoc(ref)).exists()) throw new Error(`A business with id "${data.slug}" already exists.`);
  await setDoc(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: currentUser()?.uid || null });
  cache = null;
  return data.slug;
}

/** Remember the last business used (per browser, convenience only). */
export function rememberBusiness(slug) {
  try {
    localStorage.setItem("adm-last-biz", slug);
  } catch {}
}
export function lastBusiness() {
  try {
    return localStorage.getItem("adm-last-biz") || "";
  } catch {
    return "";
  }
}
