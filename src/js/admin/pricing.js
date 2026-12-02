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

// Default lead source list; each business can edit its own (Settings > Businesses).
export const LEAD_SOURCES = ["Google", "HomeStars", "Yelp", "Referral", "Website", "Flyer promo", "Other"];
export const leadSourcesOf = (business) => (business?.leadSources?.length ? business.leadSources : LEAD_SOURCES);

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
  // auto profile
  partsMarkup: { type: "percent", value: null },
  partsRoundTo: 1,
  labourRate: null,
  oil: { supplier: "", oilCost: null, oilCostUpdatedAtISO: null, filterCost: 20, markup: null, roundTo: 1, ecoFee: null },
};

const settingsId = (bizId) => `pricing_${bizId}`;

/** Pricing settings for a business (starting values if never saved). */
export async function loadPricing(bizId) {
  const snap = await getDoc(doc(db, "settings", settingsId(bizId)));
  const start = structuredClone(EMPTY_PRICING);
  const saved = snap.exists() ? snap.data() : {};
  const out = {
    ...start,
    ...saved,
    delivery: { ...start.delivery, ...(saved.delivery || {}) },
    leadCosts: { ...start.leadCosts, ...(saved.leadCosts || {}) },
    partsMarkup: { ...start.partsMarkup, ...(saved.partsMarkup || {}) },
    oil: { ...start.oil, ...(saved.oil || {}) },
    saved: snap.exists(),
  };
  return out;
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

/** Parts: cost + default parts markup (% or $), rounded up. */
export function partPriceFromCost(cost, pricing) {
  const m = pricing?.partsMarkup;
  if (cost == null || cost === "" || !(Number(cost) >= 0) || m?.value == null || m.value === "") return null;
  const raw = m.type === "fixed" ? Number(cost) + Number(m.value) : Number(cost) * (1 + Number(m.value) / 100);
  return round2(roundUp(round2(raw), Number(pricing.partsRoundTo) || 0.01));
}

/** Suggested new selling price for a preset after a cost change (null = no rule). */
export function suggestedPrice(preset, newCost, pricing) {
  if (preset.kind === "door") return doorPriceFromCost(newCost, pricing);
  if (preset.category === "parts" && pricing?.partsMarkup?.value != null && pricing.partsMarkup.value !== "") {
    return partPriceFromCost(newCost, pricing);
  }
  return optionPriceFromCost(newCost, preset);
}

// ------------------------------------------------------------ parts, labour, oil changes (features)

/** Oil change price = oil cost + filter cost + markup, rounded up. Null until both are set. */
export function oilChangePrice(pricing, { oilCost, filterCost } = {}) {
  const o = pricing?.oil || {};
  const oil = oilCost ?? o.oilCost;
  const filter = filterCost ?? o.filterCost;
  if (oil == null || oil === "" || o.markup == null || o.markup === "") return null;
  return round2(roundUp(Number(oil) + Number(filter || 0) + Number(o.markup), Number(o.roundTo) || 0.01));
}

/** Oil change line (+ eco fee line). Costs are internal; the eco fee is passed through at cost. */
export function oilChangeLines(pricing, { oilCost, filterCost, price, ecoFee, presetId = null, desc } = {}) {
  const o = pricing?.oil || {};
  const oil = oilCost ?? o.oilCost;
  const filter = filterCost ?? o.filterCost ?? 0;
  const p = price ?? oilChangePrice(pricing, { oilCost: oil, filterCost: filter });
  const lines = [
    {
      desc: desc || "Oil change (oil and filter)",
      qty: 1,
      price: p == null ? 0 : round2(p),
      priceMissing: p == null,
      taxable: true,
      kind: "service",
      cost: oil == null || oil === "" ? null : round2(Number(oil) + Number(filter)),
      ...(presetId ? { presetId } : {}),
    },
  ];
  const fee = ecoFee ?? o.ecoFee;
  if (fee != null && fee !== "" && Number(fee) > 0) {
    // Eco fee: its own line; HST applies to it like the rest of the sale.
    lines.push({ desc: "Eco fee", qty: 1, price: round2(fee), taxable: true, kind: "fee", cost: round2(fee) });
  }
  return lines;
}

export function labourLine(pricing, { hours = 1, rate, desc = "Labour", presetId = null } = {}) {
  const r = rate ?? pricing?.labourRate;
  return {
    desc,
    qty: Number(hours) || 0,
    price: r == null || r === "" ? 0 : round2(r),
    priceMissing: r == null || r === "",
    taxable: true,
    kind: "labour",
    cost: 0,
    ...(presetId ? { presetId } : {}),
  };
}

/** One-off part: "Brake pads - 2014 Honda Civic (Part # 123)"; supplier and cost stay internal. */
export function partLine(pricing, { description, vehicle, partNumber, supplier, cost, qty = 1, price }) {
  const p = price ?? partPriceFromCost(cost, pricing);
  const desc = [String(description || "").trim(), String(vehicle || "").trim()].filter(Boolean).join(" - ") + (partNumber ? ` (Part # ${String(partNumber).trim()})` : "");
  return {
    desc,
    qty: Number(qty) || 1,
    price: p == null ? 0 : round2(p),
    priceMissing: p == null,
    taxable: true,
    kind: "part",
    cost: cost == null || cost === "" ? null : round2(cost),
    supplier: String(supplier || "").trim(),
    partNumber: String(partNumber || "").trim(),
  };
}

/**
 * Fold labour into the part prices (when the customer should not see labour
 * separately). The labour total is shared across part lines in proportion to
 * their value; each part becomes one line ("2 x Brake pads ...") so the
 * document total stays exactly the same. Returns { lines, error }.
 */
export function foldLabour(lines) {
  const labour = lines.filter((l) => l.kind === "labour");
  if (!labour.length) return { lines, error: "" };
  const labourTotal = round2(labour.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0));
  const parts = lines.filter((l) => l.kind === "part" || l.kind === "service");
  if (!parts.length) return { lines, error: "There is no part line to fold the labour into." };
  if (labour.some((l) => l.taxable === false) !== parts.some((l) => l.taxable === false)) {
    return { lines, error: "Labour and parts have different HST settings, so labour cannot be folded in." };
  }
  const totals = parts.map((l) => round2((Number(l.qty) || 0) * (Number(l.price) || 0)));
  const sum = totals.reduce((a, b) => a + b, 0);
  let given = 0;
  const shares = totals.map((t, i) => {
    if (i === totals.length - 1) return round2(labourTotal - given);
    const share = sum > 0 ? round2((labourTotal * t) / sum) : round2(labourTotal / totals.length);
    given = round2(given + share);
    return share;
  });
  const out = [];
  for (const l of lines) {
    if (l.kind === "labour") continue;
    const i = parts.indexOf(l);
    if (i < 0) {
      out.push(l);
      continue;
    }
    const qty = Number(l.qty) || 0;
    out.push({
      ...l,
      desc: qty === 1 ? l.desc : `${qty} x ${l.desc}`,
      qty: 1,
      price: round2(totals[i] + shares[i]),
      cost: l.cost == null ? null : round2(Number(l.cost) * qty),
      labourIncluded: shares[i],
    });
  }
  return { lines: out, error: "" };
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
  // Fees (e.g. eco fee) are passed through: without a cost they count at their price.
  const lineCost = (l) => (l.cost == null || l.cost === "" ? (l.kind === "fee" ? Number(l.price) || 0 : 0) : Number(l.cost));
  const goodsCost = round2(lines.reduce((s, l) => s + (Number(l.qty) || 0) * lineCost(l), 0));
  const missingCost = lines
    .filter((l) => (l.cost == null || l.cost === "") && Number(l.price) > 0 && !["delivery", "included", "labour", "fee"].includes(l.kind))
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
