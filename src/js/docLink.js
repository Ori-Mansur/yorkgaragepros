// src/js/docLink.js
// Customer document page (/d/{token}) -> Cloud Function "docLink".
// No Firebase SDK, no cookies, no third-party scripts: plain fetch calls, sent
// as text/plain so the browser needs no CORS preflight. The only thing kept in
// the browser is the signed "remembered unlock" (localStorage, per link).
const PROJECT = import.meta.env.PUBLIC_FIREBASE_PROJECT_ID;
export const DOCLINK_API = import.meta.env.PUBLIC_DOCLINK_API || `https://northamerica-northeast2-${PROJECT}.cloudfunctions.net/docLink`;

const unlockKey = (token) => `docLinkUnlock:${token}`;

/** Admin browsers (signed in to the admin here) and ?preview=1 are not counted as customer views. */
export function isAdminViewer() {
  try {
    return new URLSearchParams(window.location.search).has("preview") || localStorage.getItem("docLinkAdminDevice") === "1";
  } catch {
    return false;
  }
}

export function savedUnlock(token) {
  try {
    return localStorage.getItem(unlockKey(token)) || "";
  } catch {
    return "";
  }
}
export function rememberUnlock(token, value) {
  try {
    if (value) localStorage.setItem(unlockKey(token), value);
    else localStorage.removeItem(unlockKey(token));
  } catch {}
}

/** POST { action, token, ... } -> { status, ...body }. */
export async function callDocLink(action, token, extra = {}, { keepalive = false } = {}) {
  const res = await fetch(DOCLINK_API, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify({ action, token, admin: isAdminViewer(), ...extra }),
    keepalive,
  });
  let body = {};
  try {
    body = await res.json();
  } catch {}
  return { status: res.status, ...body };
}

/** Click tracking that survives leaving the page (review links). */
export function track(token, event) {
  callDocLink("track", token, { event }, { keepalive: true }).catch(() => {});
}
