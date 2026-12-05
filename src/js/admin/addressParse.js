// src/js/admin/addressParse.js
// Pure helpers for Google Places results (no Google code here, so they can be
// tested in Node). Used by AddressInput.vue.

/** Suggestions: Canada only, biased to Ontario (its bounding box). */
export const ONTARIO_BOUNDS = { north: 56.86, south: 41.68, east: -74.32, west: -95.16 };
export const COUNTRY_CODES = ["ca"];

const FULL_POSTAL = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] ?\d[ABCEGHJ-NPRSTV-Z]\d$/i;
/** "l3y1a1" -> "L3Y 1A1"; "" when it is not a full Canadian postal code. */
export function fullPostal(s) {
  const t = String(s || "").trim().toUpperCase();
  if (!FULL_POSTAL.test(t)) return "";
  const n = t.replace(/\s/g, "");
  return `${n.slice(0, 3)} ${n.slice(3)}`;
}

/**
 * A Place (Places API New: formattedAddress, addressComponents with
 * longText/shortText/types, location) -> the separate parts and one address
 * line for the screens that keep a single address field.
 * The address line always ends with the full postal code when Google has one
 * (the customer link unlocks with it), and drops the trailing ", Canada".
 */
export function parsePlace(place) {
  const comps = place?.addressComponents || [];
  const get = (type, short = false) => {
    const c = comps.find((x) => (x.types || []).includes(type));
    return c ? String((short ? c.shortText ?? c.short_name : c.longText ?? c.long_name) || "") : "";
  };
  const number = get("street_number");
  const route = get("route");
  const unit = get("subpremise");
  const city = get("locality") || get("postal_town") || get("sublocality") || get("administrative_area_level_3");
  const province = get("administrative_area_level_1", true);
  const postalCode = fullPostal(get("postal_code"));
  const country = get("country", true);
  const street = [unit ? `${unit}-${number}` : number, route].filter(Boolean).join(" ");

  let address = String(place?.formattedAddress || "").trim().replace(/,\s*Canada$/i, "");
  if (!address) address = [street, city, [province, postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  if (postalCode && !address.toUpperCase().replace(/\s/g, "").includes(postalCode.replace(/\s/g, ""))) address = `${address} ${postalCode}`.trim();

  const loc = place?.location;
  const lat = typeof loc?.lat === "function" ? loc.lat() : loc?.lat ?? null;
  const lng = typeof loc?.lng === "function" ? loc.lng() : loc?.lng ?? null;
  return { address, street, unit, city, province, postalCode, country, lat, lng, placeId: place?.id || "" };
}

/** Route distance in km, rounded to 0.1 (what the mileage log stores). */
export const metresToKm = (m) => Math.round((Number(m) || 0) / 100) / 10;
