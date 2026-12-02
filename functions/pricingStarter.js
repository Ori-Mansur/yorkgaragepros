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

const STARTING_PRICING = {
  ygp: {
    supplier: "Dornett",
    doorMarkup: 750, // package total = supplier cost + markup, rounded up
    roundTo: 50,
    maxDoorWidthFt: 19.5,
    profitFloorPerDoor: 500,
    doorLineTemplate: "{size} garage door, installed",
    includedLines: ['Flush panel insulated R18 (2" thick)', "Hardware kit (hardware box, tracks, springs, weather stripping)"],
    delivery: { desc: "Delivery and removal of old door", price: 150 },
    jobCosts: [
      { label: "Trailer / delivery", amount: 50, per: "door" },
      { label: "Disposal", amount: 10, per: "door" },
    ],
    leadCosts: { Google: 0, HomeStars: 50, Referral: 0, Website: 0, "Flyer promo": 0, Other: 0 },
  },
};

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
  ["14x40 window, clear", 100, 90, "option"],
  ["14x40 window, frosted", 100, 90, "option"],
  ["14x40 window, tinted", 105, 95, "option"],
  ["07x41 window, frosted", 135, 120, "option"],
  ["07x41 window, tinted", 135, 120, "option"],
  ["07x64 window, frosted", 170, 155, "option"],
  ["07x64 window, tinted", 170, 155, "option"],
  ["Window inserts", 15, 10, "option"],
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
  ["LiftMaster 6580L opener, installed", 877, null, "opener"],
  ["Opener installation only (customer-supplied opener)", 280, null, "opener"],
  ["Skylink side mount opener, installed", null, null, "opener"],
  ["Keypad", 60, null, "opener"],
];

const slug = (s) =>
  s.toLowerCase().replace(/"/g, "in").replace(/'/g, "ft").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function starterPresets(bizId) {
  if (bizId !== "ygp") return [];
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
  const options = OPTIONS.map(([name, price, cost, category, kind = "item"]) => ({
    id: `${bizId}-${category}-${slug(name)}`,
    bizId,
    kind,
    name,
    description: "",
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

function makeLoadStarterPriceList(assertAdmin) {
  return onCall({ region: REGION, maxInstances: 1 }, async (request) => {
    const email = await assertAdmin(request.auth);
    const bizId = String(request.data?.bizId || "");
    const dryRun = request.data?.dryRun !== false;
    const db = getFirestore();
    const list = starterPresets(bizId);
    const settingsRef = db.collection("settings").doc(`pricing_${bizId}`);

    const existing = list.length ? await db.getAll(...list.map((p) => db.collection("presets").doc(p.id))) : [];
    const missing = list.filter((_, i) => !existing[i].exists);
    const settingsSnap = await settingsRef.get();
    const needSettings = !settingsSnap.exists && !!STARTING_PRICING[bizId];
    const result = { bizId, dryRun, total: list.length, toAdd: missing.length, settingsMissing: needSettings, added: 0 };
    if (dryRun) return result;

    const batch = db.batch();
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedByEmail: email, createdAt: FieldValue.serverTimestamp(), createdByEmail: email };
    for (const { id, ...p } of missing) batch.set(db.collection("presets").doc(id), { ...p, ...stamp });
    if (needSettings) batch.set(settingsRef, { ...STARTING_PRICING[bizId], bizId, updatedAtISO: new Date().toISOString(), ...stamp });
    await batch.commit();
    logger.info("loadStarterPriceList", { bizId, added: missing.length, settings: needSettings, by: email });
    return { ...result, added: missing.length };
  });
}

module.exports = { makeLoadStarterPriceList, starterPresets, STARTING_PRICING, DOORS };
