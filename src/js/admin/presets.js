// src/js/admin/presets.js
// Preset services/products per business (Firestore presets/{id}).
// Invoice lines copy the preset's text and price, so editing or deleting a
// preset never changes documents that were already issued.
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "../firebase.js";
import { currentUser } from "../adminAuth.js";
import { round2 } from "./money.js";

export const PRESET_CATEGORIES = [
  { value: "install", label: "Install" },
  { value: "repair", label: "Repair" },
  { value: "parts", label: "Parts" },
  { value: "service_call", label: "Service call" },
];

export const categoryLabel = (v) => PRESET_CATEGORIES.find((c) => c.value === v)?.label || v || "Other";

function stamp(extra = {}) {
  const u = currentUser();
  if (!u) throw new Error("Not signed in.");
  return { ...extra, updatedAt: serverTimestamp(), updatedBy: u.uid, updatedByEmail: u.email };
}

function clean(p) {
  const name = String(p.name || "").trim();
  if (!name) throw new Error("Name is required.");
  const price = round2(p.price);
  if (!(price >= 0)) throw new Error("Price must be 0 or more.");
  if (!PRESET_CATEGORIES.some((c) => c.value === p.category)) throw new Error("Choose a category.");
  return {
    bizId: p.bizId,
    name,
    description: String(p.description || "").trim(),
    price,
    taxable: p.taxable !== false,
    category: p.category,
    isEmergencyRate: !!p.isEmergencyRate,
    active: p.active !== false,
  };
}

/** All presets (optionally one business), sorted by category then name. */
export async function loadPresets(bizId) {
  const q = bizId ? query(collection(db, "presets"), where("bizId", "==", bizId)) : collection(db, "presets");
  const snap = await getDocs(q);
  const order = Object.fromEntries(PRESET_CATEGORIES.map((c, i) => [c.value, i]));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (order[a.category] ?? 9) - (order[b.category] ?? 9) || a.name.localeCompare(b.name));
}

export async function createPreset(p) {
  const u = currentUser();
  const ref = await addDoc(
    collection(db, "presets"),
    stamp({ ...clean(p), createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email })
  );
  return ref.id;
}

export async function updatePreset(id, p) {
  await updateDoc(doc(db, "presets", id), stamp(clean(p)));
}

export async function setPresetActive(id, active) {
  await updateDoc(doc(db, "presets", id), stamp({ active: !!active }));
}

/** How many issued documents used this preset (they keep their own copy). */
export async function presetUsage(id) {
  const snap = await getCountFromServer(query(collection(db, "documents"), where("presetIds", "array-contains", id)));
  return snap.data().count;
}

export async function deletePreset(id) {
  await deleteDoc(doc(db, "presets", id));
}

/** The invoice line a preset produces: the description if there is one, else the name. */
export function presetToLine(p) {
  return {
    desc: p.description || p.name,
    qty: 1,
    price: round2(p.price),
    taxable: p.taxable !== false,
    presetId: p.id,
  };
}
