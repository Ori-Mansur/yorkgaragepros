// Local test harness only (never built or deployed): an in-memory stand-in for
// the Firebase SDK so every admin screen can be rendered with sample data,
// e.g. to check phone layouts at 390px. Used by astro.harness.config.mjs.
import { SAMPLE } from "./sample-data.js";

// Deep copy that keeps functions (sample timestamps have toMillis()).
const copy = (v) =>
  Array.isArray(v) ? v.map(copy) : v && typeof v === "object" && v.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v;
const store = new Map(Object.entries(copy(SAMPLE))); // path -> data
let auto = 1;
const parentOf = (path) => path.split("/").slice(0, -1).join("/");

// ---- firebase/app
export const initializeApp = () => ({ name: "harness" });

// ---- firebase/auth
const USER = { uid: "owner-uid", email: "orimansur@gmail.com", emailVerified: true };
export const getAuth = () => ({ currentUser: USER });
export const onAuthStateChanged = (_a, cb) => (setTimeout(() => cb(USER), 0), () => {});
export class GoogleAuthProvider { setCustomParameters() {} }
export const signInWithPopup = async () => ({ user: USER });
export const signOut = async () => {};

// ---- firebase/firestore
export const getFirestore = () => ({});
export const setLogLevel = () => {};
export const serverTimestamp = () => ({ toMillis: () => Date.now(), toDate: () => new Date() });
export const arrayUnion = (...v) => ({ __union: v });
export const collection = (_db, ...p) => ({ kind: "coll", path: p.join("/") });
export const collectionGroup = (_db, name) => ({ kind: "group", name });
export const doc = (a, ...p) => {
  const path = a && a.kind === "coll" ? `${a.path}/${p[0] || `auto${auto++}`}` : p.length % 2 ? `${p.join("/")}/auto${auto++}` : p.join("/");
  return { kind: "doc", path, id: path.split("/").pop() };
};
export const where = (field, op, value) => ({ field, op, value });
export const orderBy = () => null;
export const limit = () => null;
export const query = (base, ...filters) => ({ ...base, filters: filters.filter(Boolean) });

const snap = (path) => ({ id: path.split("/").pop(), ref: refOf(path), exists: () => store.has(path), data: () => copy(store.get(path)) });
const refOf = (path) => ({ path, id: path.split("/").pop(), parent: { id: parentOf(path).split("/").pop(), parent: parentOf(parentOf(path)) ? { id: parentOf(parentOf(path)).split("/").pop() } : null } });
const match = (data, f) => (f.op === "==" ? data[f.field] === f.value : f.op === "array-contains" ? (data[f.field] || []).includes(f.value) : true);
function list(q) {
  const out = [];
  for (const [path, data] of store) {
    const segs = path.split("/");
    const ok = q.kind === "group" ? segs[segs.length - 2] === q.name : parentOf(path) === q.path;
    if (ok && (q.filters || []).every((f) => match(data, f))) out.push(snap(path));
  }
  return out;
}
export const getDoc = async (r) => snap(r.path);
export const getDocs = async (q) => {
  const docs = list(q);
  return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
};
export const getCountFromServer = async (q) => ({ data: () => ({ count: list(q).length }) });
const apply = (path, data, merge) => {
  const prev = merge ? store.get(path) || {} : {};
  const next = { ...prev };
  for (const [k, v] of Object.entries(data)) next[k] = v && v.__union ? [...new Set([...(prev[k] || []), ...v.__union])] : v;
  store.set(path, next);
};
export const setDoc = async (r, data, opt) => apply(r.path, data, opt?.merge);
export const updateDoc = async (r, data) => apply(r.path, data, true);
export const addDoc = async (c, data) => {
  const r = doc(c);
  apply(r.path, data, false);
  return r;
};
export const deleteDoc = async (r) => store.delete(r.path);
export const writeBatch = () => {
  const ops = [];
  return { set: (r, d, o) => ops.push(() => apply(r.path, d, o?.merge)), update: (r, d) => ops.push(() => apply(r.path, d, true)), commit: async () => ops.forEach((f) => f()) };
};
export const runTransaction = async (_db, fn) =>
  fn({ get: async (r) => snap(r.path), set: (r, d, o) => apply(r.path, d, o?.merge), update: (r, d) => apply(r.path, d, true) });

// ---- firebase/storage
export const getStorage = () => ({});
export const ref = (_s, path) => ({ fullPath: path });
export const uploadBytes = async (r) => ({ ref: r });
export const getBlob = async () => new Blob(["harness"], { type: "text/plain" });
export const getDownloadURL = async () => "about:blank";

// ---- firebase/functions
export const getFunctions = () => ({});
export const httpsCallable = (_f, name) => async (data = {}) => {
  // Customer links: the sample link for inv1, a made-up one otherwise; texts "send" at once.
  if (name === "docLinkAdmin" && data.action === "ensure") {
    const own = [...store].find(([p, x]) => p.startsWith("publicLinks/") && p.split("/").length === 2 && x.docId === data.docId);
    const token = own ? own[0].split("/")[1] : `Harness${String(data.docId).padEnd(25, "0").slice(0, 25)}`;
    return { data: { token, hasPostal: true } };
  }
  if (name === "backupAdmin" && data.action === "now") return { data: { id: "harness", status: "ok", totalBytes: 155612000, r2: { ok: true }, warnings: [] } };
  if (name === "backupAdmin" && data.action === "restoreTest") return { data: { ok: true, backupId: "2026-12-03T08-30-00Z", checks: [] } };
  if (name === "docLinkAdmin" && data.action === "sendText") return { data: { ok: true, status: "sent", to: data.to } };
  return { data: { total: 0, toAdd: 0, settingsMissing: false, added: 0 } };
};
