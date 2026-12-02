// src/js/admin/businesses.js
// Businesses managed by this admin (York Garage Pros, The Car Matcher, and
// later others). Stored in Firestore businesses/{bizId}; editable in Settings.
import { collection, doc, getDocs, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";

// Same sole proprietorship -> same business number / HST account.
const HST_NUMBER = "72148 0762 RT0001";

export const DEFAULT_BUSINESSES = {
  ygp: {
    name: "York Garage Pros",
    legalName: "York Garage Pros",
    hstNumber: HST_NUMBER,
    phone: "(905) 960-9947",
    email: "info@yorkgaragepros.com",
    replyTo: "yorkgaragepros@gmail.com",
    website: "yorkgaragepros.com",
    address: "Newmarket, ON L3X 2B1",
    logoUrl: "/logoonly-removebg-preview.png",
    colorPrimary: "#f59e0b",
    colorDark: "#1e293b",
    googleReviewUrl: "",
    homestarsUrl: "",
    defaultNotes: "1-year warranty on parts and labour",
    defaultDepositPct: 40,
    prefixes: { INVOICE: "INV", QUOTE: "QTE", RECEIPT: "RCP", CREDIT_NOTE: "CN" },
    numberPad: { INVOICE: 0, QUOTE: 0, RECEIPT: 0, CREDIT_NOTE: 0 },
    active: true,
    sort: 1,
  },
  carmatcher: {
    name: "The Car Matcher",
    legalName: "The Car Matcher",
    hstNumber: HST_NUMBER,
    phone: "",
    email: "",
    replyTo: "yorkgaragepros@gmail.com",
    website: "",
    address: "",
    logoUrl: "",
    colorPrimary: "#2563eb",
    colorDark: "#0f172a",
    googleReviewUrl: "",
    homestarsUrl: "",
    defaultNotes: "",
    defaultDepositPct: 0,
    // Continues the Wix numbering: no prefix, 7 digits (e.g. 0000046).
    // Editable per type in Settings until that sequence is set up.
    prefixes: { INVOICE: "", QUOTE: "", RECEIPT: "", CREDIT_NOTE: "" },
    numberPad: { INVOICE: 7, QUOTE: 7, RECEIPT: 7, CREDIT_NOTE: 7 },
    active: true,
    sort: 2,
  },
};

let cache = null;

/** Load all businesses, creating the two defaults the first time. */
export async function loadBusinesses({ fresh = false, uid } = {}) {
  if (cache && !fresh) return cache;
  const snap = await getDocs(collection(db, "businesses"));
  const out = {};
  snap.forEach((d) => (out[d.id] = { id: d.id, ...d.data() }));

  for (const [id, defaults] of Object.entries(DEFAULT_BUSINESSES)) {
    if (!out[id]) {
      const data = { ...defaults, createdAt: serverTimestamp(), updatedBy: uid || null };
      await setDoc(doc(db, "businesses", id), data);
      out[id] = { id, ...defaults };
    }
  }
  cache = out;
  return out;
}

export function sortedBusinesses(map) {
  return Object.values(map || {}).sort((a, b) => (a.sort || 99) - (b.sort || 99));
}

export async function saveBusiness(id, data, uid) {
  const { id: _ignore, ...rest } = data;
  await setDoc(doc(db, "businesses", id), { ...rest, updatedAt: serverTimestamp(), updatedBy: uid }, { merge: true });
  cache = null;
}
