/**
 * Backups: daily, plus "Back up now" in Settings (owner only).
 *
 * Each backup (id = UTC time, e.g. 2026-12-04T08-30-00Z) holds:
 *   - a full Firestore export (managed export, all collections and
 *     subcollections)                    -> backups/{id}/firestore/...
 *   - a list of every Storage file (receipts, PDFs, photos) with its checksum
 *                                         -> backups/{id}/storage-manifest.json
 *   - the files themselves, stored once by checksum (a file that never changes
 *     is copied once, not every day)      -> blobs/{md5}
 *   - a COMPLETE marker, written last.
 * Two copies: the Google Cloud Storage bucket BACKUP_BUCKET (same region as
 * the database) and Cloudflare R2 (off-site), same layout in both.
 *
 * Kept: every backup of the 30 most recent backup days, the first backup of
 * each of the 12 most recent months, the first backup of every year (forever).
 * Older ones are deleted from both copies, then files no kept backup needs.
 * Failed backups are kept 7 days for diagnosis.
 *
 * Status per backup in Firestore backups/{id} (owner read only); a failed or
 * half-done backup texts the owner through SMSGate. A restore test (Settings
 * button, and automatically on the 1st of each month) imports a backup into a
 * temporary separate database, compares document counts, checks the files in
 * both copies, then deletes the temporary database. Nothing here ever writes
 * to the live database or the live Storage bucket.
 * Restore guide: docs/backups-restore-guide.md
 *
 * Config (functions/.env.<project>): BACKUP_BUCKET, BACKUP_LOCATION, R2_BUCKET
 * Secrets: R2_KEYS (see r2.js), SMSGATE_USERNAME, SMSGATE_PASSWORD, OWNER_PHONE
 */
const crypto = require("node:crypto");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { SMSGATE_USERNAME, SMSGATE_PASSWORD, OWNER_PHONE, normalizePhone, sendSms } = require("./sms.js");
const { assertOwner } = require("./access.js");
const { makeR2, parseR2Keys } = require("./r2.js");

const REGION = "northamerica-northeast2";
const TIME_ZONE = "America/Toronto";
const R2_KEYS = defineSecret("R2_KEYS");
const BACKUP_BUCKET = defineString("BACKUP_BUCKET");
const BACKUP_LOCATION = defineString("BACKUP_LOCATION");
const R2_BUCKET = defineString("R2_BUCKET");

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const KEEP = { days: 30, months: 12, failedDays: 7 };
const STALE_AFTER = 45 * MIN; // a "running" backup older than this died (timeout)
// Longest waits for Google operations; together under the 30-minute function limit
// (live: create ~1 s, import ~6 s, delete confirmed after ~6 min).
const WAIT = { export: 20 * MIN, create: 3 * MIN, import: 12 * MIN, deleteConfirm: 8 * MIN, deleteCheck: MIN };
// Subcollections counted for the restore check (the export itself has everything).
const GROUPS = ["private", "events", "byBusiness"];

// ------------------------------------------------------------------ helpers

const backupIdOf = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace(/:/g, "-")}Z`;
const localDate = (ms) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/** Where a file's content is kept: by MD5 (or CRC32C + size when there is no MD5). */
function blobKeyOf(meta) {
  if (meta.md5Hash) return `blobs/${Buffer.from(meta.md5Hash, "base64").toString("hex")}`;
  const crc = Buffer.from(String(meta.crc32c || ""), "base64").toString("hex") || "none";
  return `blobs/crc-${crc}-${Number(meta.size) || 0}`;
}
const md5Hex = (buf) => crypto.createHash("md5").update(buf).digest("hex");
const sum = (list, f) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** Wait for a promise, but give up after ms (Google operations can hang). */
function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`${what}: no answer from Google after ${Math.round(ms / 60000)} min`), { code: "timeout" })), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Run fn over items, a few at a time. */
async function inBatches(items, size, fn) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/**
 * Which backups to keep and which to delete.
 * backups: [{ id, date, status, startedAtISO, deletedAtISO }]
 * -> { keep: { id: ["daily", "monthly", "yearly"] }, remove: [id] }
 */
function planRetention(backups, nowMs) {
  const live = backups.filter((b) => !b.deletedAtISO);
  const good = live.filter((b) => b.status === "ok" || b.status === "partial").sort((a, b) => a.id.localeCompare(b.id));
  const keep = {};
  const tag = (b, why) => b && (keep[b.id] = [...(keep[b.id] || []), why]);
  const days = [...new Set(good.map((b) => b.date))].sort().reverse().slice(0, KEEP.days);
  good.filter((b) => days.includes(b.date)).forEach((b) => tag(b, "daily"));
  const months = [...new Set(good.map((b) => b.date.slice(0, 7)))].sort().reverse().slice(0, KEEP.months);
  months.forEach((m) => tag(good.find((b) => b.date.startsWith(m)), "monthly"));
  const years = [...new Set(good.map((b) => b.date.slice(0, 4)))];
  years.forEach((y) => tag(good.find((b) => b.date.startsWith(y)), "yearly"));
  const remove = live
    .filter((b) => !keep[b.id])
    .filter((b) => b.status !== "running")
    .filter((b) => !(b.status === "failed" && nowMs - Date.parse(b.startedAtISO || 0) < KEEP.failedDays * DAY))
    .map((b) => b.id);
  return { keep, remove };
}

async function countDocs(fsdb) {
  const out = {};
  for (const c of await fsdb.listCollections()) out[c.id] = (await c.count().get()).data().count;
  for (const g of GROUPS) out[`*/${g}`] = (await fsdb.collectionGroup(g).count().get()).data().count;
  return out;
}

// ------------------------------------------------------------------ core

/**
 * deps: { db, openDb(databaseId), admin (Firestore admin client), projectId,
 *         location, srcBucket, backupBucket, r2 (or null), alert(text), now }
 */
function makeBackups(deps) {
  const { db, admin, projectId, location, srcBucket, backupBucket, r2 } = deps;
  const now = deps.now || (() => Date.now());
  const iso = (ms = now()) => new Date(ms).toISOString();
  const alert = deps.alert || (async () => {});
  const wait = { ...WAIT, ...(deps.wait || {}) };
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const backups = db.collection("backups");
  const stateRef = backups.doc("_state");
  const dbName = (id) => `projects/${projectId}/databases/${id}`;
  const gsPrefix = (id) => `gs://${backupBucket.name}/backups/${id}/firestore`;

  async function ensureBucket() {
    const [exists] = await backupBucket.exists();
    if (exists) return;
    await backupBucket.create({
      location,
      storageClass: "STANDARD",
      iamConfiguration: { uniformBucketLevelAccess: { enabled: true }, publicAccessPrevention: "enforced" },
    });
  }

  /** Take the lock; a lock older than STALE_AFTER belonged to a run that died. */
  async function lock(field, id, t) {
    let stale = null;
    await db.runTransaction(async (tx) => {
      const s = await tx.get(stateRef);
      const st = s.exists ? s.data() : {};
      const cur = st[field];
      if (cur && t - (cur.sinceMs || 0) < STALE_AFTER) {
        const err = new Error(`A ${field === "backup" ? "backup" : "restore test"} is already running (${cur.id}).`);
        err.code = "busy";
        throw err;
      }
      if (cur) stale = cur;
      tx.set(stateRef, { [field]: { id, sinceMs: t } }, { merge: true });
    });
    return stale;
  }
  const unlock = (field) => stateRef.set({ [field]: null }, { merge: true });

  // ---------------------------------------------------------------- backup

  async function runBackup({ trigger = "schedule", by = null } = {}) {
    const t0 = now();
    const id = backupIdOf(t0);
    const ref = backups.doc(id);
    const stale = await lock("backup", id, t0);
    if (stale) {
      await backups.doc(stale.id).set({ status: "failed", error: "Stopped before finishing (time limit).", finishedAtISO: iso() }, { merge: true });
      await alert(`Backup ${stale.id} stopped before finishing. A new backup is running now.`);
    }
    await ref.set({ id, date: localDate(t0), trigger, by, status: "running", startedAtISO: iso(t0), startedAt: FieldValue.serverTimestamp() });

    const out = { id, status: "running", warnings: [] };
    // ---- 1. Google Cloud copy (the backup fails if this fails)
    try {
      await ensureBucket();
      out.countsBefore = await countDocs(db);
      const [op] = await admin.exportDocuments({ name: dbName("(default)"), outputUriPrefix: gsPrefix(id), collectionIds: [] });
      await withTimeout(op.promise(), wait.export, "Database export");
      out.countsAfter = await countDocs(db);
      const [exportFiles] = await backupBucket.getFiles({ prefix: `backups/${id}/firestore/` });
      out.firestore = { files: exportFiles.length, bytes: sum(exportFiles, (f) => f.metadata.size) };

      const [liveFiles] = await srcBucket.getFiles();
      const manifest = liveFiles
        .filter((f) => !f.name.endsWith("/"))
        .map((f) => ({ path: f.name, blob: blobKeyOf(f.metadata), size: Number(f.metadata.size) || 0, contentType: f.metadata.contentType || "", updated: f.metadata.updated || "" }));
      const [have] = await backupBucket.getFiles({ prefix: "blobs/" });
      const haveSet = new Set(have.map((f) => f.name));
      const missing = [...new Map(manifest.filter((m) => !haveSet.has(m.blob)).map((m) => [m.blob, m])).values()];
      await inBatches(missing, 8, (m) => srcBucket.file(m.path).copy(backupBucket.file(m.blob)));
      await backupBucket
        .file(`backups/${id}/storage-manifest.json`)
        .save(JSON.stringify({ id, createdAtISO: iso(t0), sourceBucket: srcBucket.name, files: manifest }), { contentType: "application/json", resumable: false });
      out.files = { count: manifest.length, bytes: sum(manifest, (m) => m.size), newCount: missing.length, newBytes: sum(missing, (m) => m.size) };
      out.totalBytes = out.firestore.bytes + out.files.bytes;
      await backupBucket.file(`backups/${id}/COMPLETE`).save(JSON.stringify({ id, finishedAtISO: iso() }), { contentType: "application/json", resumable: false });
      out.gcs = { ok: true };
      out.manifest = manifest;
    } catch (e) {
      const error = String(e.message || e).slice(0, 500);
      await ref.set({ status: "failed", error, finishedAtISO: iso(), durationSec: Math.round((now() - t0) / 1000) }, { merge: true });
      await unlock("backup");
      await alert(`Backup ${id} FAILED: ${error.slice(0, 200)}`);
      return { id, status: "failed", error };
    }

    // ---- 2. Off-site copy in R2 (a failure here makes the backup "partial")
    try {
      if (!r2) throw new Error("R2 is not set up (secret R2_KEYS / R2_BUCKET).");
      const have = new Set((await r2.list("blobs/")).map((o) => o.key));
      const blobs = [...new Map(out.manifest.filter((m) => !have.has(m.blob)).map((m) => [m.blob, m])).values()];
      await inBatches(blobs, 4, async (m) => {
        const [buf] = await backupBucket.file(m.blob).download();
        await r2.put(m.blob, buf, m.contentType || "application/octet-stream");
      });
      const [files] = await backupBucket.getFiles({ prefix: `backups/${id}/` });
      const ordered = files.filter((f) => !f.name.endsWith("/COMPLETE")).concat(files.filter((f) => f.name.endsWith("/COMPLETE")));
      for (const f of ordered) {
        const [buf] = await f.download();
        await r2.put(f.name, buf, f.metadata.contentType || "application/octet-stream");
      }
      out.r2 = { ok: true, newCount: blobs.length, newBytes: sum(blobs, (m) => m.size) };
    } catch (e) {
      out.r2 = { ok: false, error: String(e.message || e).slice(0, 300) };
    }

    // ---- 3. Clean-up of old backups (never blocks a good backup). The status
    // is saved first so this backup counts as kept and its files are safe.
    out.status = out.r2.ok ? "ok" : "partial";
    await ref.set({ status: out.status }, { merge: true });
    try {
      out.retention = await applyRetention();
    } catch (e) {
      out.warnings.push(`Old backups were not cleaned up: ${String(e.message || e).slice(0, 200)}`);
    }

    out.status = out.r2.ok ? "ok" : "partial";
    const { manifest, ...save } = out;
    await ref.set({ ...save, finishedAtISO: iso(), durationSec: Math.round((now() - t0) / 1000) }, { merge: true });
    await unlock("backup");
    if (out.status !== "ok") await alert(`Backup ${id}: Google copy OK, but the off-site R2 copy FAILED: ${out.r2.error.slice(0, 160)}`);
    else if (out.warnings.length) await alert(`Backup ${id} OK, but: ${out.warnings[0]}`);
    return { id, status: out.status, totalBytes: out.totalBytes, r2: out.r2, warnings: out.warnings };
  }

  // ---------------------------------------------------------------- retention

  async function applyRetention() {
    const snap = await backups.get();
    const list = snap.docs.filter((d) => d.id !== "_state").map((d) => ({ id: d.id, ...d.data() }));
    const plan = planRetention(list, now());
    for (const id of plan.remove) {
      await backupBucket.deleteFiles({ prefix: `backups/${id}/` });
      if (r2) for (const o of await r2.list(`backups/${id}/`)) await r2.del(o.key);
      await backups.doc(id).set({ deletedAtISO: iso(), keepAs: [] }, { merge: true });
    }
    for (const [id, why] of Object.entries(plan.keep)) {
      const cur = list.find((b) => b.id === id);
      if (JSON.stringify(cur?.keepAs || []) !== JSON.stringify(why)) await backups.doc(id).set({ keepAs: why }, { merge: true });
    }

    // Files no kept backup lists any more. If any list can't be read, delete nothing.
    const needed = new Set();
    for (const id of Object.keys(plan.keep)) {
      const [buf] = await backupBucket.file(`backups/${id}/storage-manifest.json`).download();
      JSON.parse(buf.toString("utf8")).files.forEach((m) => needed.add(m.blob));
    }
    let blobsRemoved = 0;
    if (needed.size || Object.keys(plan.keep).length) {
      const [gcsBlobs] = await backupBucket.getFiles({ prefix: "blobs/" });
      for (const f of gcsBlobs) if (!needed.has(f.name)) (await f.delete(), blobsRemoved++);
      if (r2) for (const o of await r2.list("blobs/")) if (!needed.has(o.key)) await r2.del(o.key);
    }
    return { removed: plan.remove.length, blobsRemoved, kept: Object.keys(plan.keep).length };
  }

  // ---------------------------------------------------------------- restore test

  /** True once the database no longer exists (checked a few times over wait.deleteCheck). */
  async function databaseGone(databaseId) {
    const tries = 4;
    for (let i = 0; i < tries; i++) {
      try {
        await admin.getDatabase({ name: dbName(databaseId) });
      } catch (e) {
        if (e.code === 5 || /NOT_FOUND/.test(String(e.message))) return true;
        throw e;
      }
      if (i < tries - 1) await sleep(wait.deleteCheck / (tries - 1));
    }
    return false;
  }

  /** A restore test that died (function time limit) never saved a result: record it as failed. */
  async function recordStaleTest(stale) {
    const failed = {
      runId: stale.id,
      backupId: stale.backupId || null,
      startedAtISO: iso(stale.sinceMs || now()),
      finishedAtISO: iso(),
      status: "failed",
      ok: false,
      checks: [{ name: "Restore test ran", ok: false, detail: `Stopped before finishing${stale.stage ? ` (at: ${stale.stage})` : ""}; no result was saved.` }],
    };
    // Older runs did not store which backup they tested: find it by its start time.
    let backupId = stale.backupId || null;
    if (!backupId) {
      const snap = await backups.get();
      const hit = snap.docs.find((d) => d.id !== "_state" && d.data().restoreTest?.status === "running" && d.data().restoreTest?.startedAtISO === failed.startedAtISO);
      backupId = hit ? hit.id : null;
    }
    failed.backupId = backupId;
    if (backupId) await backups.doc(backupId).set({ restoreTest: failed }, { merge: true });
    await stateRef.set({ lastRestoreTest: failed }, { merge: true });
  }

  /**
   * Restore a backup into a NEW temporary database (never the live one),
   * compare it, check the files in both copies, delete the temporary database.
   */
  async function restoreTest({ backupId = null, by = null, trigger = "manual" } = {}) {
    const t0 = now();
    const runId = backupIdOf(t0);
    const stale = await lock("restoreTest", runId, t0);
    if (stale) await recordStaleTest(stale);
    const result = { runId, trigger, by, startedAtISO: iso(t0), checks: [] };
    const check = (name, ok, detail = "") => result.checks.push({ name, ok: !!ok, detail });
    // Shown in Settings while the test runs (and kept if it dies half-way).
    const stage = (text) => stateRef.set({ restoreTest: { id: runId, sinceMs: t0, backupId: result.backupId || null, stage: text } }, { merge: true });
    const tempId = `restore-test-${t0.toString(36)}`;
    let created = false;
    try {
      const snap = await backups.get();
      const list = snap.docs.filter((d) => d.id !== "_state").map((d) => ({ id: d.id, ...d.data() }));
      const b = backupId
        ? list.find((x) => x.id === backupId)
        : // newest fully complete backup; a "partial" one (no R2 copy) only if there is nothing else
          list
            .filter((x) => (x.status === "ok" || x.status === "partial") && !x.deletedAtISO)
            .sort((x, y) => (x.status === y.status ? y.id.localeCompare(x.id) : x.status === "ok" ? -1 : 1))[0];
      if (!b || b.deletedAtISO || !(b.status === "ok" || b.status === "partial")) throw new Error("No complete backup to test.");
      result.backupId = b.id;
      await backups.doc(b.id).set({ restoreTest: { status: "running", startedAtISO: iso(t0) } }, { merge: true });

      // ---- Firestore: import into a temporary database and compare counts
      await stage("Creating a temporary database");
      const [createOp] = await admin.createDatabase({ parent: `projects/${projectId}`, databaseId: tempId, database: { locationId: location, type: "FIRESTORE_NATIVE" } });
      created = true;
      await withTimeout(createOp.promise(), wait.create, "Creating the temporary database");
      await stage("Importing the backup into it");
      const [importOp] = await admin.importDocuments({ name: dbName(tempId), inputUriPrefix: gsPrefix(b.id) });
      await withTimeout(importOp.promise(), wait.import, "Importing the backup");
      await stage("Comparing document counts");
      const restored = await countDocs(deps.openDb(tempId));
      const before = b.countsBefore || {};
      const after = b.countsAfter || before;
      const names = [...new Set([...Object.keys(before), ...Object.keys(after), ...Object.keys(restored)])].sort();
      const diffs = names.filter((n) => {
        const lo = Math.min(before[n] ?? 0, after[n] ?? 0);
        const hi = Math.max(before[n] ?? 0, after[n] ?? 0);
        return !((restored[n] ?? 0) >= lo && (restored[n] ?? 0) <= hi);
      });
      const docs = sum(Object.entries(restored).filter(([n]) => !n.startsWith("*/")), ([, v]) => v);
      check("Database restored", diffs.length === 0, diffs.length ? `Different counts: ${diffs.map((n) => `${n} ${restored[n] ?? 0} vs ${before[n] ?? 0}`).join(", ")}` : `${docs} documents in ${names.filter((n) => !n.startsWith("*/")).length} collections match`);
      result.counts = restored;

      // ---- Files: every listed file present in both copies, a sample restored and checked
      await stage("Checking the files in both copies");
      const [mbuf] = await backupBucket.file(`backups/${b.id}/storage-manifest.json`).download();
      const manifest = JSON.parse(mbuf.toString("utf8")).files;
      const blobs = [...new Map(manifest.map((m) => [m.blob, m])).values()];
      const [gcsBlobs] = await backupBucket.getFiles({ prefix: "blobs/" });
      const gcsSizes = new Map(gcsBlobs.map((f) => [f.name, Number(f.metadata.size) || 0]));
      const gMissing = blobs.filter((m) => gcsSizes.get(m.blob) !== m.size);
      check("Files in the Google copy", gMissing.length === 0, gMissing.length ? `${gMissing.length} missing, e.g. ${gMissing[0].path}` : `${manifest.length} files (${mb(sum(blobs, (m) => m.size))})`);
      if (r2) {
        const rSizes = new Map((await r2.list("blobs/")).map((o) => [o.key, o.size]));
        const rMissing = blobs.filter((m) => rSizes.get(m.blob) !== m.size);
        check("Files in the R2 copy", rMissing.length === 0, rMissing.length ? `${rMissing.length} missing, e.g. ${rMissing[0].path}` : `${manifest.length} files`);
        const rKeys = new Set((await r2.list(`backups/${b.id}/`)).map((o) => o.key));
        check("Database export in the R2 copy", rKeys.has(`backups/${b.id}/COMPLETE`), rKeys.has(`backups/${b.id}/COMPLETE`) ? `${rKeys.size} files` : "COMPLETE marker missing");
      } else {
        check("Files in the R2 copy", false, "R2 is not set up");
      }
      // Sample: restore files into a test folder and verify their checksums.
      const sample = blobs.filter((m) => !m.blob.startsWith("blobs/crc-")).sort(() => Math.random() - 0.5).slice(0, 10);
      let good = 0;
      for (const m of sample) {
        const [buf] = await backupBucket.file(m.blob).download();
        const dest = backupBucket.file(`restore-test/${runId}/${m.path}`);
        await dest.save(buf, { contentType: m.contentType || "application/octet-stream", resumable: false });
        const [back] = await dest.download();
        if (md5Hex(back) === m.blob.slice("blobs/".length)) good++;
      }
      await backupBucket.deleteFiles({ prefix: `restore-test/${runId}/` });
      check("Sample files restored and checked", good === sample.length, `${good} of ${sample.length} identical`);
      if (r2 && sample.length) {
        const m = sample[0];
        const buf = await r2.get(m.blob);
        check("Sample file read back from R2", md5Hex(buf) === m.blob.slice("blobs/".length), m.path);
      }
    } catch (e) {
      check("Restore test ran", false, String(e.message || e).slice(0, 300));
    } finally {
      if (created) {
        await stage("Deleting the temporary database").catch(() => {});
        try {
          const [delOp] = await admin.deleteDatabase({ name: dbName(tempId) });
          // Google accepted the delete. Its "done" signal took about 6 minutes
          // live: wait for it, but only up to a limit, then look for the database.
          const confirmed = await withTimeout(delOp.promise(), wait.deleteConfirm, "Deleting the temporary database").then(
            () => true,
            (e) => {
              if (e.code === "timeout") return false;
              throw e;
            }
          );
          if (confirmed || (await databaseGone(tempId))) result.tempDatabaseDeleted = true;
          else {
            // Deletion accepted but still in progress at Google: not a failed restore.
            result.tempDatabaseDeleted = "requested";
            result.note = `Temporary database ${tempId}: deletion requested, Google was still finishing it.`;
          }
        } catch (e) {
          result.tempDatabaseDeleted = false;
          check("Temporary database deleted", false, `${tempId}: ${String(e.message || e).slice(0, 200)}`);
        }
      }
    }
    result.ok = result.checks.length > 0 && result.checks.every((c) => c.ok);
    result.finishedAtISO = iso();
    result.durationSec = Math.round((now() - t0) / 1000);
    if (result.backupId) await backups.doc(result.backupId).set({ restoreTest: { ...result, status: result.ok ? "ok" : "failed" } }, { merge: true });
    await stateRef.set({ lastRestoreTest: { ...result, status: result.ok ? "ok" : "failed" }, restoreTest: null }, { merge: true });
    if (!result.ok) await alert(`Backup restore test FAILED (${result.backupId || "no backup"}): ${result.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`).join("; ").slice(0, 200)}`);
    return result;
  }

  return { runBackup, restoreTest, applyRetention };
}

// ------------------------------------------------------------------ Firebase wiring

function liveDeps() {
  const { v1 } = require("@google-cloud/firestore");
  const keys = parseR2Keys(R2_KEYS.value());
  const projectId = process.env.GCLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId;
  return {
    db: getFirestore(),
    openDb: (id) => getFirestore(id),
    admin: new v1.FirestoreAdminClient(),
    projectId,
    location: BACKUP_LOCATION.value(),
    srcBucket: getStorage().bucket(),
    backupBucket: getStorage().bucket(BACKUP_BUCKET.value()),
    r2: keys && R2_BUCKET.value() ? makeR2({ ...keys, bucket: R2_BUCKET.value() }) : null,
    alert: async (text) => {
      const phone = normalizePhone(OWNER_PHONE.value());
      if (!phone) return logger.error("Backup alert not sent: OWNER_PHONE is not a valid number", { text });
      try {
        await sendSms(phone, text);
      } catch (e) {
        logger.error("Backup alert text failed", { text, error: e.message });
      }
    },
  };
}

const SECRETS = [R2_KEYS, SMSGATE_USERNAME, SMSGATE_PASSWORD, OWNER_PHONE];

exports.backupDaily = onSchedule(
  { schedule: "30 3 * * *", timeZone: TIME_ZONE, region: REGION, secrets: SECRETS, timeoutSeconds: 1800, memory: "1GiB", maxInstances: 1, retryCount: 0 },
  async () => {
    const b = makeBackups(liveDeps());
    const r = await b.runBackup({ trigger: "schedule" }).catch((e) => ({ status: "failed", error: e.message }));
    logger.info("Daily backup", r);
    // Restore test on the 1st of each month, after a good backup.
    if (localDate(Date.now()).endsWith("-01") && (r.status === "ok" || r.status === "partial")) {
      const t = await b.restoreTest({ trigger: "monthly" }).catch((e) => ({ ok: false, error: e.message }));
      logger.info("Monthly restore test", { ok: t.ok, backupId: t.backupId });
    }
  }
);

exports.backupAdmin = onCall(
  { region: REGION, secrets: SECRETS, timeoutSeconds: 1800, memory: "1GiB", maxInstances: 1 },
  async (request) => {
    const email = await assertOwner(request.auth);
    const b = makeBackups(liveDeps());
    try {
      if (request.data?.action === "now") return await b.runBackup({ trigger: "manual", by: email });
      if (request.data?.action === "restoreTest") return await b.restoreTest({ backupId: request.data.backupId || null, by: email });
    } catch (e) {
      if (e.code === "busy") throw new HttpsError("failed-precondition", e.message);
      throw new HttpsError("internal", e.message);
    }
    throw new HttpsError("invalid-argument", "Unknown action.");
  }
);

// For the tests (tests/admin-harness/backup.test.mjs).
exports._backupTest = { makeBackups, planRetention, blobKeyOf, backupIdOf, localDate };
