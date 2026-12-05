// src/js/admin/googleMaps.js
// One place that loads the Google Maps JavaScript API for the admin, with the
// existing key (PUBLIC_GOOGLE_MAPS_API_KEY and its restrictions). Nothing loads
// until an address field is first used, and only on admin screens that have
// one. No map is ever drawn (no map-load charges).
import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import { metresToKm } from "./addressParse.js";

let configured = false;
function configure() {
  if (configured) return;
  const key = import.meta.env.PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!key) throw new Error("Address lookup is not set up (no Google key).");
  setOptions({ key, v: "weekly", region: "CA", language: "en" });
  configured = true;
}

let placesP = null;
/** The Places library (loaded once; a failure is retried on the next call). */
export function loadPlaces() {
  configure();
  placesP ||= importLibrary("places").catch((e) => {
    placesP = null;
    throw e;
  });
  return placesP;
}

/**
 * Driving distance in km between two points ({ lat, lng }), from the Routes
 * API (Route.computeRoutes). One request per tap, never automatic. Needs the
 * Routes API allowed for the key; otherwise a clear error is thrown.
 */
export async function routeKm(from, to) {
  configure();
  const routes = await importLibrary("routes");
  if (!routes.Route?.computeRoutes) throw new Error("Route distance is not available.");
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("Route distance timed out.")), 15000));
  try {
    const r = await Promise.race([
      routes.Route.computeRoutes({
        origin: { lat: from.lat, lng: from.lng },
        destination: { lat: to.lat, lng: to.lng },
        travelMode: "DRIVING",
        fields: ["distanceMeters"],
      }),
      timeout,
    ]);
    const m = r?.routes?.[0]?.distanceMeters;
    if (!m) throw new Error("No driving route found.");
    return metresToKm(m);
  } catch (e) {
    if (/PERMISSION_DENIED|not activated|ApiNotActivated/i.test(String(e?.message || e))) {
      throw new Error("Route distance needs the Routes API turned on for the Google key.");
    }
    throw e;
  }
}
