// src/js/admin/vin.js
// VIN checks and decoding (NHTSA vPIC, free, no key; called from the browser,
// the API allows it). Only the VIN is sent.

/** Upper-case, no spaces or dashes. */
export const normalizeVin = (v) => String(v || "").toUpperCase().replace(/[\s-]/g, "");

const TRANSLIT = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

/** North American check digit (9th character). Other markets may not use it. */
export function checkDigitOk(vin) {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const ch = vin[i];
    const val = /[0-9]/.test(ch) ? Number(ch) : TRANSLIT[ch];
    if (val === undefined) return false;
    sum += val * WEIGHTS[i];
  }
  const r = sum % 11;
  return vin[8] === (r === 10 ? "X" : String(r));
}

/**
 * { vin, error, warning }: error = not a VIN (blocks saving);
 * warning = check digit does not add up (allowed after confirming; vehicles
 * built outside North America often do not use it).
 */
export function validateVin(raw) {
  const vin = normalizeVin(raw);
  if (vin.length !== 17) return { vin, error: `A VIN has 17 characters (this has ${vin.length}).`, warning: "" };
  if (/[IOQ]/.test(vin)) return { vin, error: "A VIN never contains the letters I, O or Q (check for 1 and 0).", warning: "" };
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return { vin, error: "A VIN only has letters and digits.", warning: "" };
  if (!checkDigitOk(vin)) {
    return { vin, error: "", warning: "The check digit (9th character) does not add up. Double-check the VIN; vehicles built outside North America often do not use it." };
  }
  return { vin, error: "", warning: "" };
}

const titleCase = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bBmw\b/, "BMW")
    .replace(/\bGmc\b/, "GMC");

/** Decode with NHTSA vPIC: { year, make, model, trim, note }. Throws if unreachable. */
export async function decodeVin(vin) {
  const res = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${encodeURIComponent(vin)}?format=json`);
  if (!res.ok) throw new Error(`VIN lookup failed (HTTP ${res.status}).`);
  const r = (await res.json())?.Results?.[0] || {};
  const out = {
    year: r.ModelYear || "",
    make: titleCase(r.Make),
    model: r.Model || "",
    trim: r.Trim || r.Series || "",
    note: r.ErrorCode && r.ErrorCode !== "0" ? String(r.ErrorText || "").replace(/^[\d, ]+-\s*/, "") : "",
  };
  if (!out.make && !out.model) throw new Error("NHTSA could not decode this VIN. Enter the details by hand.");
  return out;
}
