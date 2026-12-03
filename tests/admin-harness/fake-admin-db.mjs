// Local tests only: a tiny in-memory stand-in for the firebase-admin Firestore
// API used by functions/docLinks.js (collection/doc/where/get/set/update/add,
// runTransaction, FieldValue.serverTimestamp/increment, dotted update paths).
const TS = Symbol("ts");
const INC = Symbol("inc");

export const FieldValue = {
  serverTimestamp: () => ({ [TS]: true }),
  increment: (n) => ({ [INC]: n }),
};

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function apply(target, key, value) {
  const parts = key.split(".");
  let o = target;
  for (const p of parts.slice(0, -1)) o = o[p] && typeof o[p] === "object" ? o[p] : (o[p] = {});
  const last = parts[parts.length - 1];
  if (value && value[TS]) o[last] = { _ts: new Date().toISOString() };
  else if (value && value[INC] !== undefined) o[last] = (Number(o[last]) || 0) + value[INC];
  else o[last] = clone(value);
}

export function createDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  let auto = 1;
  const parentOf = (p) => p.split("/").slice(0, -1).join("/");

  const snap = (path) => ({
    id: path.split("/").pop(),
    ref: docRef(path),
    exists: store.has(path),
    data: () => clone(store.get(path)),
  });

  function docRef(path) {
    return {
      id: path.split("/").pop(),
      path,
      get: async () => snap(path),
      set: async (data, opts) => writeSet(path, data, opts),
      create: async (data) => {
        if (store.has(path)) throw Object.assign(new Error("exists"), { code: 6 });
        writeSet(path, data);
      },
      update: async (data) => writeUpdate(path, data),
      collection: (name) => collRef(`${path}/${name}`),
    };
  }
  function writeSet(path, data, opts) {
    const base = opts && opts.merge && store.has(path) ? store.get(path) : {};
    const out = clone(base) || {};
    for (const [k, v] of Object.entries(data)) apply(out, k, v);
    store.set(path, out);
  }
  function writeUpdate(path, data) {
    if (!store.has(path)) throw new Error(`update of missing ${path}`);
    const out = clone(store.get(path));
    for (const [k, v] of Object.entries(data)) apply(out, k, v);
    store.set(path, out);
  }
  const countOf = (pred) => ({ get: async () => ({ data: () => ({ count: [...store.keys()].filter(pred).length }) }) });
  function query(path, filters) {
    return {
      count: () => countOf((p) => parentOf(p) === path),
      where: (f, op, v) => query(path, [...filters, { f, op, v }]),
      get: async () => {
        const docs = [];
        for (const [p, data] of store) {
          if (parentOf(p) !== path) continue;
          if (filters.every(({ f, op, v }) => (op === "==" ? data[f] === v : true))) docs.push(snap(p));
        }
        return { docs, empty: !docs.length, size: docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }
  function collRef(path) {
    return {
      ...query(path, []),
      id: path.split("/").pop(),
      doc: (id) => docRef(`${path}/${id || `auto${auto++}`}`),
      add: async (data) => {
        const r = docRef(`${path}/auto${auto++}`);
        writeSet(r.path, data);
        return r;
      },
    };
  }

  const db = {
    store,
    collection: (name) => collRef(name),
    listCollections: async () => [...new Set([...store.keys()].map((p) => p.split("/")[0]))].sort().map((id) => collRef(id)),
    collectionGroup: (name) => ({ count: () => countOf((p) => p.split("/").length > 2 && p.split("/").slice(-2)[0] === name) }),
    doc: (path) => docRef(path),
    runTransaction: async (fn) => {
      const tx = {
        get: async (ref) => ref.get(),
        set: (ref, data, opts) => writeSet(ref.path, data, opts),
        update: (ref, data) => writeUpdate(ref.path, data),
        create: (ref, data) => writeSet(ref.path, data),
      };
      return fn(tx);
    },
    /** All docs under a collection path, as [id, data]. */
    list: (path) => [...store].filter(([p]) => parentOf(p) === path).map(([p, d]) => [p.split("/").pop(), d]),
  };
  return db;
}
