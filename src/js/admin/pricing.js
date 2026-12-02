// src/js/admin/pricing.js
// Pricing rules, internal job costs, lead costs and the profit check.
// Everything here is data in Firestore (settings/pricing_{bizId} and presets),
// editable from Admin > Pricing. The starting values (supplier costs, markup,
// job and lead costs) live server-side in functions/pricingStarter.js so they
// are never in the public website JavaScript; Admin > Pricing loads them once.
// Costs and profit are admin-only: they are kept in documents/{id}/private/costing
// and never printed on customer documents.
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { app, db } from "../firebase.js";
import { currentUser } from "../adminAuth.js";
import { round2 } from "./money.js";

export const LEAD_SOURCES = ["Google", "HomeStars", "Referral", "Website", "Flyer promo", "Other"];

// Neutral settings used until a business saves its own (no costs or margins here).
export const EMPTY_PRICING = {
  supplier: "",
  doorMarkup: 0,
  roundTo: 50,
  maxDoorWidthFt: 0,
  profitFloorPerDoor: 0,
  doorLineTemplate: "{size} garage door, installed",
  includedLines: [],
  delivery: { desc: "", price: 0 },
  jobCosts: [],
  leadCosts: Object.fromEntries(LEAD_SOURCES.map((src) => [src, 0])),
};

const settingsId = (bizId) => `pricing_${bizId}`;

/** Pricing settings for a business (starting values if never saved). */
export async function loadPricing(bizId) {
  const snap = await getDoc(doc(db, "settings", settingsId(bizId)));
  const start = structuredClone(EMPTY_PRICING);
  const saved = snap.exists() ? snap.data() : {};
  return { ...start, ...saved, delivery: { ...start.delivery, ...(saved.delivery || {}) }, leadCosts: { ...start.leadCosts, ...(saved.leadCosts || {}) }, saved: snap.exists() };
}

export async function savePricing(bizId, data) {
  const u = currentUser();
  const { saved, ...rest } = data;
  await setDoc(doc(db, "settings", settingsId(bizId)), {
    ...rest,
    bizId,
    updatedAt: serverTimestamp(),
    updatedAtISO: new Date().toISOString(),
    updatedBy: u.uid,
    updatedByEmail: u.email,
  });
}

// ------------------------------------------------------------ rules

export const roundUp = (n, step) => (step > 0 ? Math.ceil((Number(n) - 1e-9) / step) * step : round2(n));

/**
 * Door selling price (the "door, installed" line) from the supplier cost:
 * package total = cost + markup, rounded up; door line = total - delivery.
 * e.g. cost 1000 + markup 500 = 1500 total (already a multiple of 50) -> door line 1500 minus delivery.
 */
export function doorPriceFromCost(cost, pricing) {
  if (cost == null || cost === "" || !(Number(cost) >= 0)) return null;
  const total = roundUp(Number(cost) + Number(pricing.doorMarkup || 0), Number(pricing.roundTo || 1));
  return round2(total - Number(pricing.delivery?.price || 0));
}

/** Options keep their current markup over cost when the cost changes. */
export function optionPriceFromCost(newCost, preset) {
  if (newCost == null || preset.price == null || preset.cost == null) return null;
  return round2(Number(newCost) + (Number(preset.price) - Number(preset.cost)));
}

/** Suggested new selling price for a preset after a cost change (null = no rule). */
export function suggestedPrice(preset, newCost, pricing) {
  if (preset.kind === "door") return doorPriceFromCost(newCost, pricing);
  return optionPriceFromCost(newCost, preset);
}

/** 8 ft 0 in x 6 ft 9 in -> 8x6'9" ; 10'6" x 7 -> 10'6"x7 */
export function sizeLabel(wFt, wIn, hFt, hIn) {
  const part = (ft, inch) => `${Number(ft) || 0}${Number(inch) ? `'${Number(inch)}"` : ""}`;
  return `${part(wFt, wIn)}x${part(hFt, hIn)}`;
}

/**
 * Invoice lines for a door (standard preset or custom size). Labour is never
 * shown separately: one "door, installed" line, the included items at $0,
 * then delivery/removal. Lines carry internal cost/kind (never printed).
 */
export function doorPackageLines({ size, price, cost, presetId = null }, pricing) {
  const lines = [
    {
      desc: String(pricing.doorLineTemplate || "{size} garage door, installed").replace("{size}", size),
      qty: 1,
      price: price == null ? 0 : round2(price),
      priceMissing: price == null,
      taxable: true,
      kind: "door",
      size,
      cost: cost == null || cost === "" ? null : round2(cost),
      ...(presetId ? { presetId } : {}),
    },
    ...(pricing.includedLines || []).filter(Boolean).map((desc) => ({ desc, qty: 1, price: 0, taxable: true, kind: "included", cost: 0 })),
  ];
  if (pricing.delivery?.desc) {
    lines.push({ desc: pricing.delivery.desc, qty: 1, price: round2(pricing.delivery.price || 0), taxable: true, kind: "delivery", cost: 0 });
  }
  return lines;
}

// ------------------------------------------------------------ profit (admin only)

/**
 * lines: [{ qty, price, cost, kind, desc }] ; discount: dollars (pre-HST)
 * jobCosts: [{ label, amount, per: "door" | "job" }]
 */
export function computeProfit({ lines = [], discount = 0, leadCost = 0, jobCosts = [], floor = 0 }) {
  const subtotal = round2(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0));
  const revenue = round2(subtotal - (Number(discount) || 0));
  const doors = lines.filter((l) => l.kind === "door").reduce((s, l) => s + (Number(l.qty) || 0), 0);
  const goodsCost = round2(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0));
  const missingCost = lines
    .filter((l) => (l.cost == null || l.cost === "") && Number(l.price) > 0 && !["delivery", "included"].includes(l.kind))
    .map((l) => l.desc);
  const jobCostTotal = round2(
    jobCosts.reduce((s, j) => s + (Number(j.amount) || 0) * (j.per === "door" ? Math.max(doors, 1) : 1), 0)
  );
  const lead = round2(leadCost || 0);
  const profit = round2(revenue - goodsCost - jobCostTotal - lead);
  const perDoor = doors > 0 ? round2(profit / doors) : null;
  return {
    subtotal,
    revenue,
    goodsCost,
    jobCostTotal,
    leadCost: lead,
    profit,
    doors,
    perDoor,
    floor: Number(floor) || 0,
    belowFloor: doors > 0 && perDoor < (Number(floor) || 0),
    missingCost,
  };
}

// ------------------------------------------------------------ starter price list (server-side)

const starterFn = () => httpsCallable(getFunctions(app, "northamerica-northeast2"), "loadStarterPriceList");

/** Count what the starting price list would add: { total, toAdd, settingsMissing }. */
export async function checkStarterPriceList(bizId) {
  return (await starterFn()({ bizId, dryRun: true })).data;
}

/** Add starting presets/settings that do not exist yet (never overwrites). */
export async function loadStarterPriceList(bizId) {
  return (await starterFn()({ bizId, dryRun: false })).data;
}
