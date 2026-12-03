// Read-only: every Firestore document (all collections and subcollections) to
// migration-data/snapshots/<time>/firestore.json, plus the Storage file list.
// Types are kept: Timestamp -> {"__ts":[seconds,nanos]}, reference -> {"__ref":path},
// GeoPoint -> {"__geo":[lat,lng]}, bytes -> {"__bytes":base64}.
//   node scripts/migration/snapshot.cjs [label]
const fs = require("node:fs");
const path = require("node:path");
const { Timestamp, GeoPoint, DocumentReference } = require("@google-cloud/firestore");
const { db, bucket } = require("./lib/live.cjs");

const ROOT = path.resolve(__dirname, "../..");

function enc(v) {
  if (v === null || v === undefined) return v ?? null;
  if (v instanceof Timestamp) return { __ts: [v.seconds, v.nanoseconds] };
  if (v instanceof GeoPoint) return { __geo: [v.latitude, v.longitude] };
  if (v instanceof DocumentReference) return { __ref: v.path };
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { __bytes: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(enc);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
}

async function walk(colRef, out) {
  const snap = await colRef.get();
  for (const d of snap.docs) {
    out[d.ref.path] = enc(d.data());
    for (const sub of await d.ref.listCollections()) await walk(sub, out);
  }
  // Documents that only exist as parents of subcollections
  for (const ref of await colRef.listDocuments()) {
    if (out[ref.path] !== undefined) continue;
    const subs = await ref.listCollections();
    if (subs.length) for (const sub of subs) await walk(sub, out);
  }
}

(async () => {
  const label = process.argv[2] || new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(ROOT, "migration-data/snapshots", label);
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  for (const c of await db().listCollections()) await walk(c, out);
  fs.writeFileSync(path.join(dir, "firestore.json"), JSON.stringify(out));
  const [files] = await bucket().getFiles();
  const list = files.map((f) => ({ name: f.name, size: Number(f.metadata.size) || 0, md5: f.metadata.md5Hash || "", contentType: f.metadata.contentType || "", updated: f.metadata.updated, timeCreated: f.metadata.timeCreated, tokens: !!(f.metadata.metadata && f.metadata.metadata.firebaseStorageDownloadTokens) }));
  fs.writeFileSync(path.join(dir, "storage.json"), JSON.stringify(list, null, 1));
  const byTop = {};
  for (const p of Object.keys(out)) {
    const segs = p.split("/");
    const key = segs.length > 2 ? `${segs[0]}/*/${segs[segs.length - 2]}` : segs[0];
    byTop[key] = (byTop[key] || 0) + 1;
  }
  console.log(`snapshot ${label}: ${Object.keys(out).length} documents, ${list.length} files`);
  for (const [k, n] of Object.entries(byTop).sort()) console.log(`  ${k.padEnd(34)} ${n}`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
