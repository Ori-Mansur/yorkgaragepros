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
import { doorPackageLines, labourLine, oilChangeLines } from "./pricing.js";

export const PRESET_CATEGORIES = [
  { value: "door", label: "Doors (package)" },
  { value: "option", label: "Door options" },
  { value: "opener", label: "Openers" },
  { value: "install", label: "Install" },
  { value: "repair", label: "Repair" },
  { value: "parts", label: "Parts" },
  { value: "service_call", label: "Service call" },
  { value: "service", label: "Auto service" },
  { value: "labour", label: "Labour" },
  { value: "fee", label: "Fees" },
];

export const categoryLabel = (v) => PRESET_CATEGORIES.find((c) => c.value === v)?.label || v || "Other";

function stamp(extra = {}) {
  const u = currentUser();
  if (!u) throw new Error("Not signed in.");
  return { ...extra, updatedAt: serverTimestamp(), updatedBy: u.uid, updatedByEmail: u.email };
}

// Blank = "price not set yet" (stored as null); the invoice asks for it.
const optMoney = (v) => (v === null || v === undefined || v === "" ? null : round2(v));

function clean(p) {
  const name = String(p.name || "").trim();
  if (!name) throw new Error("Name is required.");
  const price = optMoney(p.price);
  if (price !== null && !(price >= 0)) throw new Error("Price must be 0 or more (or blank).");
  const cost = optMoney(p.cost);
  if (cost !== null && !(cost >= 0)) throw new Error("Cost must be 0 or more (or blank).");
  if (!PRESET_CATEGORIES.some((c) => c.value === p.category)) throw new Error("Choose a category.");
  const kind = ["item", "door", "bySize", "oilChange", "labour"].includes(p.kind) ? p.kind : "item";
  if (kind === "door" && !String(p.size || "").trim()) throw new Error("A door package needs a size, e.g. 8x7.");
  const out = {
    bizId: p.bizId,
    kind,
    name,
    description: String(p.description || "").trim(),
    price,
    cost,
    supplier: String(p.supplier || "").trim(),
    taxable: p.taxable !== false,
    category: p.category,
    isEmergencyRate: !!p.isEmergencyRate,
    active: p.active !== false,
  };
  if (kind === "door") out.size = String(p.size).trim();
  if (kind === "bySize") {
    out.priceBySize = Object.fromEntries(Object.entries(p.priceBySize || {}).map(([k, v]) => [k, optMoney(v)]));
  }
  return out;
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
  const data = clean(p);
  if (data.cost !== null) data.costUpdatedAtISO = new Date().toISOString();
  const ref = await addDoc(
    collection(db, "presets"),
    stamp({ ...data, createdAt: serverTimestamp(), createdBy: u.uid, createdByEmail: u.email })
  );
  return ref.id;
}

export async function updatePreset(id, p, before) {
  const data = clean(p);
  // Remember when the supplier cost last changed.
  if (!before || before.cost !== data.cost) data.costUpdatedAtISO = new Date().toISOString();
  await updateDoc(doc(db, "presets", id), stamp(data));
}

/** Supplier price list: change the cost, and optionally the selling price. */
export async function updatePresetCost(id, { cost, price }) {
  const data = { cost: optMoney(cost), costUpdatedAtISO: new Date().toISOString() };
  if (price !== undefined) data.price = optMoney(price);
  await updateDoc(doc(db, "presets", id), stamp(data));
}

export async function updatePresetPrice(id, price) {
  await updateDoc(doc(db, "presets", id), stamp({ price: optMoney(price) }));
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

/**
 * The invoice line(s) a preset produces. Lines carry internal fields
 * (cost, kind, priceMissing) that are never printed or saved on the document.
 *  - door: the full package (door installed + included items + delivery)
 *  - bySize: priced for the given door size
 *  - item: one line (description if set, else the name)
 */
export function presetToLines(p, pricing, { size } = {}) {
  if (p.kind === "door") return doorPackageLines({ size: p.size, price: p.price, cost: p.cost, presetId: p.id }, pricing);
  const text = p.description || p.name;
  // Oil change: price from the current oil cost + filter + markup (Admin > Pricing).
  if (p.kind === "oilChange") return oilChangeLines(pricing, { presetId: p.id, desc: text });
  if (p.kind === "labour") return [labourLine(pricing, { desc: text, presetId: p.id, rate: p.price ?? undefined })];
  if (p.kind === "bySize") {
    const price = size ? p.priceBySize?.[size] ?? null : null;
    return [{ desc: size ? `${text} (${size})` : text, qty: 1, price: price ?? 0, priceMissing: price == null, taxable: p.taxable !== false, presetId: p.id, kind: "option", cost: null }];
  }
  return [{
    desc: text,
    qty: 1,
    price: p.price == null ? 0 : round2(p.price),
    priceMissing: p.price == null,
    taxable: p.taxable !== false,
    presetId: p.id,
    kind: { door: "door", fee: "fee", parts: "part", labour: "labour", service: "service" }[p.category] || "option",
    cost: p.cost ?? null,
  }];
}
