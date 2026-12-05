// src/js/admin/vendorLogic.js
// Pure vendor helpers (no database code): name matching, link proposals,
// yearly totals and field cleaning. Database code is in vendors.js.
import { round2 } from "./money.js";
import { cleanHstNumber, validHstNumber } from "./bookkeeping.js";

/** Matching key for vendor names ("Lowe's #1234" -> "lowes 1234"). */
export const vendorKey = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Starting list (all editable). Category codes are CRA T2125 lines; aliases
 * help match receipts typed differently (e.g. the fuel station brands).
 */
export const STARTER_VENDORS = [
  { name: "Dornett", categoryCode: "8320", hstCharged: true, aliases: ["Dornett Corp"] },
  { name: "Home Depot", categoryCode: "8320", hstCharged: true, aliases: ["The Home Depot"] },
  { name: "Lowe's", categoryCode: "8320", hstCharged: true, aliases: ["Lowes"] },
  { name: "Rona", categoryCode: "8320", hstCharged: true, aliases: [] },
  { name: "Costco", categoryCode: "8320", hstCharged: true, aliases: ["Costco Wholesale"] },
  { name: "Canadian Tire", categoryCode: "8320", hstCharged: true, aliases: [] },
  { name: "HomeStars", categoryCode: "8521", hstCharged: true, aliases: ["Home Stars"] },
  { name: "U-Haul", categoryCode: "8910", hstCharged: true, aliases: ["Uhaul"] },
  { name: "Amazon", categoryCode: "8810", hstCharged: true, aliases: ["Amazon.ca", "Amazon ca"] },
  { name: "Fuel stations", categoryCode: "9281", hstCharged: true, aliases: ["Esso", "Petro-Canada", "Petro Canada", "Shell", "Ultramar", "Pioneer", "Husky", "Mobil", "Costco Gas"] },
  { name: "Koodo", categoryCode: "9220", hstCharged: true, aliases: ["Koodo Mobile"] },
];

/** Vendor whose name or alias matches the typed text exactly (after normalizing). */
export function findVendorByName(vendors, text) {
  const k = vendorKey(text);
  if (!k) return null;
  return vendors.find((v) => !v.mergedInto && [v.name, ...(v.aliases || [])].some((n) => vendorKey(n).replace(/ /g, "") === k.replace(/ /g, ""))) || null;
}

/**
 * Proposed links for expenses with no vendor: "exact" when the expense's vendor
 * text equals a vendor name/alias, "partial" when it starts with or contains one
 * (e.g. "Home Depot #7051"). Nothing is written. -> [{ expense, vendor, kind }]
 */
export function proposeVendorLinks(expenses, vendors) {
  const live = vendors.filter((v) => !v.mergedInto);
  const keys = live.flatMap((v) => [v.name, ...(v.aliases || [])].map((n) => ({ v, k: vendorKey(n) }))).filter((x) => x.k.length >= 3);
  const out = [];
  for (const e of expenses) {
    if (e.vendorId || e.voided) continue;
    const t = vendorKey(e.vendor);
    if (!t) continue;
    const flat = t.replace(/ /g, "");
    const exact = keys.find((x) => x.k === t || x.k.replace(/ /g, "") === flat);
    if (exact) {
      out.push({ expense: e, vendor: exact.v, kind: "exact" });
      continue;
    }
    // Longest name contained in the text wins ("canadian tire gas" -> Canadian Tire).
    const hit = keys.filter((x) => ` ${t} `.includes(` ${x.k} `)).sort((a, b) => b.k.length - a.k.length)[0];
    if (hit) out.push({ expense: e, vendor: hit.v, kind: "partial" });
  }
  return out.sort((a, b) => (a.kind === b.kind ? String(a.expense.vendor).localeCompare(String(b.expense.vendor)) : a.kind === "exact" ? -1 : 1));
}

/** Per-year totals of a vendor's expenses (business part, void and drafts skipped). */
export function vendorYearTotals(expenses, businessPart, counts) {
  const by = {};
  for (const e of expenses) {
    if (!counts(e)) continue;
    const y = String(e.date).slice(0, 4);
    const b = businessPart(e);
    const t = (by[y] ||= { year: y, count: 0, subtotal: 0, hst: 0, total: 0 });
    t.count += 1;
    t.subtotal = round2(t.subtotal + b.subtotal);
    t.hst = round2(t.hst + b.hst);
    t.total = round2(t.total + b.total);
  }
  return Object.values(by).sort((a, b) => b.year.localeCompare(a.year));
}

/** Only the fields we keep (no card or bank numbers). */
export function cleanVendor(v, bizId, categories = []) {
  const name = String(v.name || "").trim();
  if (!name) throw new Error("Vendor name is required.");
  const hstNumber = cleanHstNumber(v.hstNumber); // as printed by the supplier
  if (hstNumber && !validHstNumber(hstNumber)) throw new Error("GST/HST number must be 9 digits (e.g. 781004817) or 9 digits + RT + 4 digits (e.g. 123456789 RT0001).");
  const cat = categories.find((c) => c.code && c.code === v.categoryCode) || categories.find((c) => c.name === v.category);
  return {
    bizId,
    name,
    nameKey: vendorKey(name),
    aliases: (Array.isArray(v.aliases) ? v.aliases : String(v.aliases || "").split(","))
      .map((a) => String(a).trim())
      .filter(Boolean),
    categoryCode: cat?.code || v.categoryCode || "",
    category: cat?.name || v.category || "",
    hstCharged: v.hstCharged !== false,
    paymentMethod: v.paymentMethod || "",
    hstNumber,
    legalName: String(v.legalName || "").trim(),
    address: String(v.address || "").trim(),
    website: String(v.website || "").trim(),
    phone: String(v.phone || "").trim(),
    notes: String(v.notes || "").trim(),
    active: v.active !== false,
  };
}
