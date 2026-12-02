// src/middleware.ts
// Keeps private routes out of search engines and shared caches.
//   /admin...  admin panel
//   /d/...     customer invoice/receipt links (phase 6)
// Authentication is NOT done here: admin data is protected by Firebase Auth +
// firestore.rules / storage.rules (and optionally Cloudflare Access on /admin*).
import { defineMiddleware } from "astro:middleware";

const PRIVATE_PREFIXES = ["/admin", "/d/"];

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  const path = context.url.pathname;

  if (PRIVATE_PREFIXES.some((p) => path === p || path.startsWith(p))) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    response.headers.set("Cache-Control", "private, no-store");
    // Origin only, never the path (keeps /d/<token> private). Must NOT be
    // "no-referrer": the Firebase API key is referrer-restricted, so requests
    // with an empty referrer are rejected (breaks sign-in and Firestore).
    response.headers.set("Referrer-Policy", "strict-origin");
  }
  return response;
});
