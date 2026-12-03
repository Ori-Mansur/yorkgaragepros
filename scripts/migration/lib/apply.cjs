// Phase 8 write helper: one reversible batch per step.
//  - every document written carries migratedAt (server time) + migrationBatchId;
//  - migrations/{batchId} lists what was created, and migrations/{batchId}/before/*
//    keeps the full previous content of every document that was changed;
//  - a local copy of the manifest goes to migration-data/batches/{batchId}.json;
//  - new documents must not exist yet, Storage uploads must not overwrite.
// Roll back with scripts/migration/rollback.cjs <batchId> --yes.
const fs = require("node:fs");
const path = require("node:path");
const { FieldValue, Timestamp, GeoPoint, DocumentReference } = require("@google-cloud/firestore");
const { db, bucket, OWNER_EMAIL } = require("./live.cjs");

const ROOT = path.resolve(__dirname, "../../..");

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
function dec(v) {
  if (v === null || v === undefined) return v ?? null;
  if (Array.isArray(v)) return v.map(dec);
  if (typeof v === "object") {
    if (v.__ts) return new Timestamp(v.__ts[0], v.__ts[1]);
    if (v.__geo) return new GeoPoint(v.__geo[0], v.__geo[1]);
    if (v.__ref) return db().doc(v.__ref);
    if (v.__bytes) return Buffer.from(v.__bytes, "base64");
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
  }
  return v;
}

/** Noon Toronto time on an ISO date, as a Firestore Timestamp. */
const dayTs = (iso) => Timestamp.fromDate(new Date(`${iso}T12:00:00-05:00`));

class Batch {
  constructor(step, ownerUid) {
    this.step = step;
    this.id = `phase8-${step}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "")}`;
    this.ownerUid = ownerUid;
    this.creates = []; // { path, data }
    this.updates = []; // { path, data } (merge)
    this.files = []; // { local, dest }
  }
  /** Created/updated stamps like the app's, by the owner, plus the batch tags. */
  tags(extra = {}) {
    return { ...extra, migratedAt: FieldValue.serverTimestamp(), migrationBatchId: this.id };
  }
  stamped(data, createdAt) {
    return this.tags({
      ...data,
      createdAt: createdAt || FieldValue.serverTimestamp(),
      createdBy: this.ownerUid,
      createdByEmail: OWNER_EMAIL,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: this.ownerUid,
      updatedByEmail: OWNER_EMAIL,
    });
  }
  create(p, data, createdAt) {
    this.creates.push({ path: p, data: this.stamped(data, createdAt) });
  }
  update(p, data) {
    this.updates.push({ path: p, data: this.tags({ ...data, updatedAt: FieldValue.serverTimestamp(), updatedBy: this.ownerUid, updatedByEmail: OWNER_EMAIL }) });
  }
  upload(local, dest) {
    if (!fs.existsSync(local)) throw new Error(`Missing file ${local}`);
    this.files.push({ local, dest });
  }

  summary() {
    const by = {};
    for (const c of this.creates) {
      const segs = c.path.split("/");
      const k = segs.length > 2 ? `${segs[0]}/*/${segs[segs.length - 2]}` : segs[0];
      by[`create ${k}`] = (by[`create ${k}`] || 0) + 1;
    }
    for (const u of this.updates) by[`update ${u.path.split("/")[0]}`] = (by[`update ${u.path.split("/")[0]}`] || 0) + 1;
    by["upload files"] = this.files.length;
    return by;
  }

  /** Check, then write everything. Firestore writes go in one atomic batch when they fit. */
  async apply() {
    const all = [...this.creates, ...this.updates];
    if (all.length > 490) throw new Error(`Batch too large for one atomic write (${all.length}).`);
    const paths = all.map((x) => x.path);
    if (new Set(paths).size !== paths.length) throw new Error("The same document is written twice in one batch.");

    // Checks: creates must not exist; updates must exist (their content is kept).
    const before = [];
    for (const c of this.creates) if ((await db().doc(c.path).get()).exists) throw new Error(`Already exists: ${c.path}`);
    for (const u of this.updates) {
      const s = await db().doc(u.path).get();
      if (!s.exists) throw new Error(`Missing (cannot update): ${u.path}`);
      before.push({ path: u.path, data: enc(s.data()) });
    }
    for (const f of this.files) if ((await bucket().file(f.dest).exists())[0]) throw new Error(`File already in Storage: ${f.dest}`);

    const manifest = {
      kind: "phase8",
      step: this.step,
      batchId: this.id,
      status: "applying",
      created: this.creates.map((c) => c.path),
      updated: this.updates.map((u) => u.path),
      files: this.files.map((f) => f.dest),
      atISO: new Date().toISOString(),
      by: OWNER_EMAIL,
    };
    fs.mkdirSync(path.join(ROOT, "migration-data/batches"), { recursive: true });
    fs.writeFileSync(path.join(ROOT, "migration-data/batches", `${this.id}.json`), JSON.stringify({ ...manifest, before }, null, 1));
    const mRef = db().collection("migrations").doc(this.id);
    await mRef.create(manifest);
    for (let i = 0; i < before.length; i++) await mRef.collection("before").doc(String(i).padStart(4, "0")).create({ path: before[i].path, json: JSON.stringify(before[i].data) });

    // Files first (nothing points at them until the documents are written).
    for (const f of this.files) {
      await bucket().upload(f.local, { destination: f.dest, preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: "application/pdf", metadata: { migrationBatchId: this.id } } });
    }
    const wb = db().batch();
    for (const c of this.creates) wb.create(db().doc(c.path), c.data);
    for (const u of this.updates) wb.set(db().doc(u.path), u.data, { merge: true });
    await wb.commit();
    await mRef.update({ status: "applied", appliedAtISO: new Date().toISOString() });
    return manifest;
  }
}

/** Owner's uid, from any record they created (snapshot). */
function ownerUidFrom(snap) {
  for (const d of Object.values(snap)) if (d && d.createdByEmail === OWNER_EMAIL && d.createdBy) return d.createdBy;
  throw new Error("Owner uid not found in the snapshot.");
}

const round2 = (n) => {
  const v = Number(n) || 0;
  return (Math.sign(v) * Math.round((Math.abs(v) + Number.EPSILON) * 100)) / 100;
};
// Same keys as src/js/admin/customers.js
const phoneKey = (p) => {
  const d = String(p || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};
const emailKey = (e) => String(e || "").trim().toLowerCase();
const addressKey = (a) => {
  const street = String(a || "").split(",")[0].toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return street.length >= 6 ? street : "";
};
const POSTAL_RE = /\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/i;
const postalOf = (a) => {
  const m = String(a || "").match(POSTAL_RE);
  return m ? `${m[1]} ${m[2]}`.toUpperCase() : "";
};
const contactData = (c) => {
  const address = String(c.address || "").trim();
  return {
    clientName: String(c.clientName || "").trim(),
    address,
    postalCode: postalOf(address),
    email: String(c.email || "").trim(),
    phone: String(c.phone || "").trim(),
    phoneKey: phoneKey(c.phone),
    emailKey: emailKey(c.email),
    addressKey: addressKey(address),
  };
};
// Same as src/js/admin/money.js invoiceStatus / docService pdfFingerprint
const invoiceStatus = ({ total, amountPaid = 0, creditTotal = 0 }) => {
  const balance = round2((Number(total) || 0) - (Number(creditTotal) || 0) - (Number(amountPaid) || 0));
  const status = balance <= 0.004 ? "paid" : amountPaid > 0 || creditTotal > 0 ? "partially_paid" : "unpaid";
  return { balance, status };
};
const pdfFingerprint = (d) => [d.status, round2(d.amountPaid), round2(d.creditTotal), round2(d.balance)].join("|");

module.exports = { Batch, enc, dec, dayTs, ownerUidFrom, round2, phoneKey, emailKey, contactData, postalOf, invoiceStatus, pdfFingerprint, ROOT };
