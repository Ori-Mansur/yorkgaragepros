/**
 * Starting price list (server-side only, so supplier costs and margins are
 * never in the public website JavaScript).
 *
 *  loadStarterPriceList (callable, admins only)
 *      { bizId, dryRun }  -> adds the starting presets and pricing settings
 *      that do not exist yet. Fixed document ids, so it never duplicates and
 *      never overwrites anything already there. dryRun only counts.
 *
 * Every value here is a STARTING value; after loading, everything is edited in
 * Admin > Pricing / Presets and stored in Firestore.
 */
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const REGION = "northamerica-northeast2";

// Starting settings, by feature (a business gets the blocks for the features
// enabled on its record in Settings > Businesses).
const BASE_SETTINGS = {
  supplier: "",
  profitFloorPerDoor: 0,
  jobCosts: [],
  leadCosts: { Google: 0, HomeStars: 0, Referral: 0, Website: 0, "Flyer promo": 0, Other: 0 },
};
const DOOR_SETTINGS = {
  supplier: "Dornett",
  doorMarkup: 750, // package total = supplier cost + markup, rounded up
  roundTo: 50,
  maxDoorWidthFt: 19.5,
  profitFloorPerDoor: 500,
  doorLineTemplate: "{size} garage door, installed",
  includedLines: ['Flush panel insulated R18 (2" thick)', "Hardware kit (hardware box, tracks, springs, weather stripping)"],
  delivery: { desc: "Delivery and removal of old door", price: 150 },
  jobCosts: [
    { label: "Trailer / delivery", amount: 50, per: "job" },
    { label: "Disposal", amount: 10, per: "door" },
  ],
  leadCosts: { Google: 0, HomeStars: 50, Referral: 0, Website: 0, "Flyer promo": 0, Other: 0 },
};
// Blank (null) = not set yet; Admin > Pricing asks for it before it is used.
const AUTO_SETTINGS = {
  partsMarkup: { type: "percent", value: null },
  partsRoundTo: 1,
  labourRate: null,
  oil: { supplier: "Costco", oilCost: null, oilCostUpdatedAtISO: null, filterCost: 20, markup: null, roundTo: 1, ecoFee: null },
};

const hasAuto = (f) => !!(f.oilChange || f.labour || f.customParts);

function startingSettings(features = {}) {
  return {
    ...BASE_SETTINGS,
    ...(features.doorPackages ? DOOR_SETTINGS : {}),
    ...(hasAuto(features) ? AUTO_SETTINGS : {}),
  };
}

// [size, Dornett cost, door installed price]  (+ $150 delivery/removal = package total)
const DOORS = [
  ["8x6'9\"", 620, 1250],
  ["8x7", 550, 1150],
  ["9x6'9\"", 750, 1350],
  ["9x7", 750, 1350],
  ["9x8", 880, 1500],
  ["10x7", 850, 1450],
  ["10x8", 1050, 1650],
  ["12x7", 1050, 1650],
  ["12x8", 1200, 1800],
  ["14x7", 1150, 1750],
  ["16x7", 1050, 1650],
  ["16x8", 1420, 2050],
];

// [name, selling price, cost, category, kind]   null = blank, filled in later
const OPTIONS = [
  // Windows: one preset per size, any glass type, inserts included; price x quantity.
  // 14x40 cost is $90-95 depending on glass: the higher figure keeps the profit check safe.
  ["14x40 window", 100, 95, "option", "item", "14x40 window (any glass type, inserts included)"],
  ["07x41 window", 135, 120, "option", "item", "07x41 window (any glass type, inserts included)"],
  ["07x64 window", 175, 155, "option", "item", "07x64 window (any glass type, inserts included)"],
  ["Silent hardware upgrade, single door", 25, 20, "option"],
  ["Silent hardware upgrade, double door", 30, 25, "option"],
  ["Decorative hardware (A600 / carriage house)", 40, 30, "option"],
  ["Specialty finish, matte black", null, null, "option", "bySize"],
  ["Specialty finish, matte navy", null, null, "option", "bySize"],
  ["Specialty finish, wood grain", null, null, "option", "bySize"],
  ["Aluminum capping", null, null, "option", "bySize"],
  ["Low headroom", null, null, "option"],
  ["High lift", null, null, "option"],
  ["Vertical lift", null, null, "option"],
  // Was the invoice creator's built-in default line; now an editable preset.
  ["Spring replacement", 325, null, "repair"],
  ["LiftMaster 6580L opener, installed", 877, null, "opener"],
  ["Opener installation only (customer-supplied opener)", 280, null, "opener"],
  ["Skylink side mount opener, installed", null, null, "opener"],
  ["Keypad", 60, null, "opener"],
];

const slug = (s) =>
  s.toLowerCase().replace(/"/g, "in").replace(/'/g, "ft").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// [feature, id suffix, name, description, kind, category]
const AUTO_PRESETS = [
  ["oilChange", "service-oil-change", "Oil change", "Oil change (oil and filter)", "oilChange", "service"],
  ["oilChange", "fee-eco-fee", "Eco fee", "Eco fee", "item", "fee"],
  ["labour", "labour-labour", "Labour", "Labour", "labour", "labour"],
];

/** Starter presets for a business, from the features enabled on its record. */
function starterPresets(bizId, features = {}) {
  const out = [];
  if (features.doorPackages) out.push(...doorPresets(bizId));
  out.push(
    ...AUTO_PRESETS.filter(([feature]) => features[feature]).map(([, suffix, name, description, kind, category]) => ({
      id: `${bizId}-${suffix}`,
      bizId,
      kind,
      name,
      description,
      price: null,
      cost: null,
      supplier: "",
      costUpdatedAtISO: null,
      taxable: true,
      category,
      isEmergencyRate: false,
      active: true,
    }))
  );
  return out;
}

function doorPresets(bizId) {
  const now = new Date().toISOString();
  const doors = DOORS.map(([size, cost, price]) => ({
    id: `${bizId}-door-${slug(size)}`,
    bizId,
    kind: "door",
    size,
    name: `${size} garage door package`,
    description: "",
    price,
    cost,
    supplier: "Dornett",
    costUpdatedAtISO: now,
    taxable: true,
    category: "door",
    isEmergencyRate: false,
    active: true,
  }));
  const options = OPTIONS.map(([name, price, cost, category, kind = "item", description = ""]) => ({
    id: `${bizId}-${category}-${slug(name)}`,
    bizId,
    kind,
    name,
    description,
    price,
    cost,
    supplier: cost != null ? "Dornett" : "",
    costUpdatedAtISO: cost != null ? now : null,
    taxable: true,
    category,
    isEmergencyRate: false,
    active: true,
    ...(kind === "bySize" ? { priceBySize: Object.fromEntries(DOORS.map(([s]) => [s, null])) } : {}),
  }));
  return [...doors, ...options];
}

function makeLoadStarterPriceList(assertBizAccess) {
  return onCall({ region: REGION, maxInstances: 1 }, async (request) => {
    const bizId = String(request.data?.bizId || "");
    const email = await assertBizAccess(request.auth, bizId);
    const dryRun = request.data?.dryRun !== false;
    const db = getFirestore();
    const bizSnap = await db.collection("businesses").doc(bizId).get();
    if (!bizSnap.exists) throw new HttpsError("not-found", "Unknown business.");
    const features = bizSnap.data().features || {};
    const list = starterPresets(bizId, features);
    const settingsRef = db.collection("settings").doc(`pricing_${bizId}`);

    const existing = list.length ? await db.getAll(...list.map((p) => db.collection("presets").doc(p.id))) : [];
    const missing = list.filter((_, i) => !existing[i].exists);
    const settingsSnap = await settingsRef.get();
    const needSettings = !settingsSnap.exists;
    const result = { bizId, dryRun, total: list.length, toAdd: missing.length, settingsMissing: needSettings, added: 0 };
    if (dryRun) return result;

    const batch = db.batch();
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedByEmail: email, createdAt: FieldValue.serverTimestamp(), createdByEmail: email };
    for (const { id, ...p } of missing) batch.set(db.collection("presets").doc(id), { ...p, ...stamp });
    if (needSettings) batch.set(settingsRef, { ...startingSettings(features), bizId, updatedAtISO: new Date().toISOString(), ...stamp });
    await batch.commit();
    logger.info("loadStarterPriceList", { bizId, added: missing.length, settings: needSettings, by: email });
    return { ...result, added: missing.length };
  });
}

module.exports = { makeLoadStarterPriceList, starterPresets, startingSettings, DOORS };
