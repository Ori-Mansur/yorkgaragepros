// Address autocomplete: parsing Google Places (New) results into the address
// line and its parts (src/js/admin/addressParse.js). Made-up addresses.
//   node tests/admin-harness/address.test.mjs
import assert from "node:assert/strict";
import { COUNTRY_CODES, ONTARIO_BOUNDS, fullPostal, metresToKm, parsePlace } from "../../src/js/admin/addressParse.js";
// Same pattern as docService.js extractPostalCode (that module needs Firebase);
// the check below fails if the two ever differ.
import fs from "node:fs";
const POSTAL_RE = /\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/i;
const extractPostalCode = (a) => { const m = String(a || "").match(POSTAL_RE); return m ? `${m[1]} ${m[2]}`.toUpperCase() : ""; };
assert.ok(fs.readFileSync(new URL("../../src/js/admin/docService.js", import.meta.url), "utf8").includes(`const POSTAL_RE = ${POSTAL_RE.toString()};`));

const eq = assert.equal;
let n = 0;
const ok = (name) => console.log(`ok ${++n} - ${name}`);
const comp = (longText, shortText, ...types) => ({ longText, shortText, types });

{
  const place = {
    id: "abc",
    formattedAddress: "12 Example St, Newmarket, ON L3Y 1A1, Canada",
    addressComponents: [
      comp("12", "12", "street_number"),
      comp("Example Street", "Example St", "route"),
      comp("Newmarket", "Newmarket", "locality", "political"),
      comp("Ontario", "ON", "administrative_area_level_1", "political"),
      comp("Canada", "CA", "country", "political"),
      comp("L3Y 1A1", "L3Y 1A1", "postal_code"),
    ],
    location: { lat: () => 44.05, lng: () => -79.46 },
  };
  const p = parsePlace(place);
  eq(p.address, "12 Example St, Newmarket, ON L3Y 1A1");
  eq(p.street, "12 Example Street");
  eq(p.city, "Newmarket");
  eq(p.province, "ON");
  eq(p.postalCode, "L3Y 1A1");
  eq(p.country, "CA");
  eq(p.lat, 44.05);
  eq(p.lng, -79.46);
  // The documents and customers read the postal code back from the address line.
  eq(extractPostalCode(p.address), "L3Y 1A1");
  ok("full address: line without ', Canada', separate parts, postal code readable by the customer link");
}

{
  // Google's formatted address sometimes lacks the postal code: it is added.
  const p = parsePlace({
    formattedAddress: "5-40 Sample Rd, Aurora, ON, Canada",
    addressComponents: [comp("40", "40", "street_number"), comp("Sample Road", "Sample Rd", "route"), comp("5", "5", "subpremise"), comp("Aurora", "Aurora", "locality"), comp("Ontario", "ON", "administrative_area_level_1"), comp("l4g3n5", "l4g3n5", "postal_code")],
    location: { lat: 44, lng: -79.4 },
  });
  eq(p.address, "5-40 Sample Rd, Aurora, ON L4G 3N5");
  eq(p.street, "5-40 Sample Road");
  eq(p.postalCode, "L4G 3N5");
  eq(extractPostalCode(p.address), "L4G 3N5");
  // Only the first half of a postal code (FSA): not treated as a postal code.
  const q = parsePlace({ formattedAddress: "Main St, Newmarket, ON L3Y, Canada", addressComponents: [comp("L3Y", "L3Y", "postal_code"), comp("Newmarket", "Newmarket", "locality")] });
  eq(q.postalCode, "");
  eq(q.address, "Main St, Newmarket, ON L3Y");
  ok("postal code added when missing from the line; a partial postal code is not used");
}

{
  eq(fullPostal("l3y1a1"), "L3Y 1A1");
  eq(fullPostal("L3Y 1A1"), "L3Y 1A1");
  eq(fullPostal("D3Y 1A1"), ""); // D is never a first letter
  eq(fullPostal("L3Y"), "");
  eq(metresToKm(23456), 23.5);
  eq(metresToKm(0), 0);
  assert.deepEqual(COUNTRY_CODES, ["ca"]);
  assert.ok(ONTARIO_BOUNDS.south < 43.7 && ONTARIO_BOUNDS.north > 50 && ONTARIO_BOUNDS.west < -90 && ONTARIO_BOUNDS.east > -75);
  ok("postal code format, route km rounding, Canada-only with an Ontario bias");
}

console.log(`\nall ${n} address checks passed`);
