// Backups (functions/backup.js + functions/r2.js) against in-memory fakes:
// Google buckets, the Firestore export/import service, and a local
// S3-compatible server standing in for Cloudflare R2.
//   node tests/admin-harness/backup.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import { createDb } from "./fake-admin-db.mjs";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { _backupTest: B } = require("./backup.js");
const { makeR2, parseR2Keys } = require("./r2.js");

let n = 0;
const ok = (name) => console.log(`ok ${++n} - ${name}`);
const DAY = 24 * 3600 * 1000;

// ------------------------------------------------------------------ fakes

const buckets = new Map();
class FakeFile {
  constructor(bucket, name) {
    this.bucket = bucket;
    this.name = name;
  }
  get rec() {
    return this.bucket.objects.get(this.name);
  }
  get metadata() {
    const r = this.rec;
    return r ? { size: String(r.buf.length), md5Hash: crypto.createHash("md5").update(r.buf).digest("base64"), contentType: r.contentType, updated: r.updated } : {};
  }
  async download() {
    if (!this.rec) throw new Error(`No such object: ${this.bucket.name}/${this.name}`);
    return [Buffer.from(this.rec.buf)];
  }
  async save(buf, opts = {}) {
    this.bucket.writes++;
    this.bucket.objects.set(this.name, { buf: Buffer.from(buf), contentType: opts.contentType || "", updated: new Date().toISOString() });
  }
  async copy(dest) {
    if (!this.rec) throw new Error(`No such object: ${this.name}`);
    dest.bucket.copies++;
    dest.bucket.objects.set(dest.name, { ...this.rec, buf: Buffer.from(this.rec.buf) });
  }
  async delete() {
    this.bucket.objects.delete(this.name);
  }
}
class FakeBucket {
  constructor(name, exists = true) {
    this.name = name;
    this.objects = new Map();
    this.created = exists;
    this.writes = 0;
    this.copies = 0;
    this.failList = false;
    buckets.set(name, this);
  }
  async exists() {
    return [this.created];
  }
  async create(meta) {
    this.created = true;
    this.createMeta = meta;
  }
  file(name) {
    return new FakeFile(this, name);
  }
  async getFiles({ prefix = "" } = {}) {
    if (this.failList) throw new Error("storage unavailable");
    return [[...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort().map((k) => this.file(k))];
  }
  async deleteFiles({ prefix }) {
    for (const k of [...this.objects.keys()]) if (k.startsWith(prefix)) this.objects.delete(k);
  }
}
const gs = (uri) => {
  const m = uri.match(/^gs:\/\/([^/]+)\/(.*)$/);
  return { bucket: buckets.get(m[1]), prefix: m[2] };
};
const op = (fn) => [{ promise: async () => [await fn()] }];

const live = createDb({
  "businesses/b1": { name: "Biz One" },
  "documents/d1": { bizId: "b1", number: "INV-1", total: 100 },
  "documents/d1/private/billTo": { bizId: "b1", clientName: "Ann" },
  "documents/d2": { bizId: "b1", number: "INV-2", total: 200 },
  "payments/p1": { bizId: "b1", amount: 50 },
});
const databases = new Map([["(default)", live]]);
const admin = {
  failExport: false,
  imports: [],
  exportDocuments: async ({ name, outputUriPrefix }) =>
    op(async () => {
      if (admin.failExport) throw new Error("PERMISSION_DENIED: export not allowed");
      assert.equal(name.endsWith("/databases/(default)"), true, "exports the live database");
      const { bucket, prefix } = gs(outputUriPrefix);
      const dump = JSON.stringify([...databases.get("(default)").store]);
      await bucket.file(`${prefix}/all_namespaces/all_kinds/output-0`).save(dump);
      await bucket.file(`${prefix}/${prefix.split("/")[1]}.overall_export_metadata`).save("meta");
    }),
  importDocuments: async ({ name, inputUriPrefix }) =>
    op(async () => {
      const id = name.split("/").pop();
      assert.notEqual(id, "(default)", "never imports into the live database");
      admin.imports.push(id);
      const { bucket, prefix } = gs(inputUriPrefix);
      const [buf] = await bucket.file(`${prefix}/all_namespaces/all_kinds/output-0`).download();
      const target = databases.get(id);
      for (const [k, v] of JSON.parse(buf.toString())) target.store.set(k, v);
    }),
  createDatabase: async ({ databaseId }) => op(async () => databases.set(databaseId, createDb({}))),
  // hangDelete: the database is gone but Google's "done" signal has not come yet (live: ~6 min).
  // stillDeleting: Google accepted the delete but the database still shows when the wait ends.
  // failDelete: Google refuses the delete.
  hangDelete: false,
  stillDeleting: false,
  failDelete: false,
  deleteDatabase: async ({ name }) => {
    if (admin.failDelete) throw Object.assign(new Error("7 PERMISSION_DENIED: delete not allowed"), { code: 7 });
    if (!admin.stillDeleting) databases.delete(name.split("/").pop());
    return admin.hangDelete || admin.stillDeleting ? [{ promise: () => new Promise(() => {}) }] : op(async () => {});
  },
  getDatabase: async ({ name }) => {
    const id = name.split("/").pop();
    if (!databases.has(id)) throw Object.assign(new Error(`5 NOT_FOUND: database ${id}`), { code: 5 });
    return [{ name }];
  },
};

// Local S3-compatible server (R2 stand-in): PUT / GET / DELETE / ListObjectsV2 (2 keys per page).
const r2Objects = new Map();
const r2Log = [];
let r2Down = false;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const [, bucket, ...rest] = url.pathname.split("/");
  const key = rest.map(decodeURIComponent).join("/");
  const auth = req.headers.authorization || "";
  if (!auth.startsWith("AWS4-HMAC-SHA256 Credential=AKTEST/") || !req.headers["x-amz-content-sha256"] || bucket !== "backups-test") {
    res.writeHead(403).end("<Error>bad auth</Error>");
    return;
  }
  if (r2Down) return res.writeHead(503).end("<Error>SlowDown</Error>");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    r2Log.push(`${req.method} ${key || url.search}`);
    if (req.method === "PUT") {
      r2Objects.set(key, Buffer.concat(chunks));
      return res.writeHead(200).end();
    }
    if (req.method === "DELETE") {
      r2Objects.delete(key);
      return res.writeHead(204).end();
    }
    if (req.method === "GET" && key) {
      if (!r2Objects.has(key)) return res.writeHead(404).end("<Error>NoSuchKey</Error>");
      return res.writeHead(200).end(r2Objects.get(key));
    }
    const prefix = url.searchParams.get("prefix") || "";
    const all = [...r2Objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = Number(url.searchParams.get("continuation-token") || 0);
    const page = all.slice(start, start + 2);
    const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const more = start + 2 < all.length;
    res.writeHead(200, { "Content-Type": "application/xml" }).end(
      `<ListBucketResult><IsTruncated>${more}</IsTruncated>${page.map((k) => `<Contents><Key>${esc(k)}</Key><Size>${r2Objects.get(k).length}</Size></Contents>`).join("")}${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ""}</ListBucketResult>`
    );
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const endpoint = `http://127.0.0.1:${server.address().port}`;

// ------------------------------------------------------------------ R2 client

assert.deepEqual(parseR2Keys(" acc:AKTEST:secret "), { accountId: "acc", accessKeyId: "AKTEST", secretAccessKey: "secret" });
assert.equal(parseR2Keys("only:two"), null);
assert.equal(parseR2Keys(""), null);
const r2 = makeR2({ accountId: "acc", accessKeyId: "AKTEST", secretAccessKey: "s3cr3t", bucket: "backups-test", endpoint });
await r2.put("t/a b&c.pdf", Buffer.from("one"), "application/pdf");
await r2.put("t/2", Buffer.from("two"));
await r2.put("t/3", Buffer.from("three"));
assert.deepEqual((await r2.list("t/")).map((o) => `${o.key}:${o.size}`), ["t/2:3", "t/3:5", "t/a b&c.pdf:3"], "pages followed, names decoded");
assert.equal((await r2.get("t/a b&c.pdf")).toString(), "one");
await r2.del("t/2");
await r2.del("t/missing");
assert.deepEqual((await r2.list("t/")).map((o) => o.key), ["t/3", "t/a b&c.pdf"]);
await assert.rejects(makeR2({ accountId: "a", accessKeyId: "WRONG", secretAccessKey: "x", bucket: "backups-test", endpoint }).put("x", Buffer.from("x")), /HTTP 403/);
for (const k of ["t/3", "t/a b&c.pdf"]) await r2.del(k);
ok("R2 client: signed requests, put/get/delete, paged listing, odd file names, errors");

// ------------------------------------------------------------------ retention plan

{
  const list = [];
  const start = Date.parse("2024-01-01T08:30:00Z");
  for (let d = 0; d < 800; d++) {
    const t = start + d * DAY;
    list.push({ id: B.backupIdOf(t), date: B.localDate(t), status: "ok", startedAtISO: new Date(t).toISOString() });
  }
  const nowMs = start + 799 * DAY + 3600e3;
  list.push({ id: "x-failed-new", date: "2026-03-10", status: "failed", startedAtISO: new Date(nowMs - 2 * DAY).toISOString() });
  list.push({ id: "x-failed-old", date: "2026-02-01", status: "failed", startedAtISO: new Date(nowMs - 20 * DAY).toISOString() });
  list.push({ id: "x-running", date: "2026-03-10", status: "running", startedAtISO: new Date(nowMs).toISOString() });
  const plan = B.planRetention(list, nowMs);
  const keptDates = Object.keys(plan.keep).map((id) => list.find((b) => b.id === id).date);
  const days = [...new Set(list.filter((b) => b.status === "ok").map((b) => b.date))].sort().reverse();
  assert.ok(days.slice(0, 30).every((d) => keptDates.includes(d)), "last 30 days kept");
  assert.ok(!keptDates.includes(days[30]) || keptDates.filter((d) => d === days[30]).length === 1);
  const monthly = Object.entries(plan.keep).filter(([, w]) => w.includes("monthly")).map(([id]) => list.find((b) => b.id === id).date);
  assert.equal(monthly.length, 12);
  assert.ok(monthly.every((d) => d.endsWith("-01")), "first backup of each month");
  const yearly = Object.entries(plan.keep).filter(([, w]) => w.includes("yearly")).map(([id]) => list.find((b) => b.id === id).date).sort();
  assert.deepEqual(yearly, ["2024-01-01", "2025-01-01", "2026-01-01"], "first backup of every year, kept forever");
  assert.ok(plan.remove.includes("x-failed-old") && !plan.remove.includes("x-failed-new") && !plan.remove.includes("x-running"));
  const total = Object.keys(plan.keep).length;
  assert.ok(total >= 30 && total <= 30 + 12 + 3, `kept ${total}`);
  assert.equal(total + plan.remove.length + 2, list.length, "everything else is removed");
}
ok("retention: 30 daily, 12 monthly, all yearly; failed kept 7 days; running never touched");

// ------------------------------------------------------------------ backups

const src = new FakeBucket("live-bucket");
const bak = new FakeBucket("backup-bucket", false);
const put = (name, text, type = "application/pdf") => src.file(name).save(Buffer.from(text), { contentType: type });
await put("docs/b1/INVOICE/INV-1/v1.pdf", "pdf one");
await put("docs/b1/receipts/e1/r.jpg", "jpeg bytes", "image/jpeg");
await put("booking_photos/x/1.jpg", "jpeg bytes", "image/jpeg"); // same content: stored once
let clock = Date.parse("2026-12-04T08:30:00Z");
const alerts = [];
const deps = {
  db: live,
  openDb: (id) => databases.get(id),
  admin,
  projectId: "proj",
  location: "northamerica-northeast2",
  srcBucket: src,
  backupBucket: bak,
  r2,
  alert: async (t) => alerts.push(t),
  now: () => clock,
  wait: { export: 3000, create: 3000, import: 3000, deleteConfirm: 50, deleteCheck: 30 },
  sleep: async () => {},
};
const bk = B.makeBackups(deps);
const liveBefore = JSON.stringify([...live.store].filter(([k]) => !k.startsWith("backups/")));

let r = await bk.runBackup({ trigger: "manual", by: "owner@example.com" });
assert.equal(r.status, "ok");
assert.equal(bak.created, true, "backup bucket created on first run");
assert.equal(bak.createMeta.location, "northamerica-northeast2");
assert.equal(bak.createMeta.iamConfiguration.publicAccessPrevention, "enforced");
const id1 = r.id;
assert.equal(id1, "2026-12-04T08-30-00Z");
let doc = live.store.get(`backups/${id1}`);
assert.equal(doc.status, "ok");
assert.equal(doc.date, "2026-12-04");
assert.deepEqual([doc.files.count, doc.files.newCount], [3, 2], "3 files, 2 distinct contents copied");
assert.equal(doc.files.bytes, 7 + 10 + 10);
assert.equal(doc.countsBefore.documents, 2);
assert.equal(doc.countsBefore["*/private"], 1);
assert.ok(doc.firestore.bytes > 0 && doc.totalBytes === doc.firestore.bytes + doc.files.bytes);
assert.deepEqual(doc.keepAs, ["daily", "monthly", "yearly"]);
assert.ok(bak.objects.has(`backups/${id1}/COMPLETE`) && bak.objects.has(`backups/${id1}/storage-manifest.json`));
assert.equal([...bak.objects.keys()].filter((k) => k.startsWith("blobs/")).length, 2);
const r2Keys = [...r2Objects.keys()];
assert.ok(r2Keys.includes(`backups/${id1}/COMPLETE`) && r2Keys.filter((k) => k.startsWith("blobs/")).length === 2, "same layout in R2");
const puts = r2Log.filter((l) => l.startsWith("PUT backups/"));
assert.equal(puts.at(-1), `PUT backups/${id1}/COMPLETE`, "COMPLETE written last");
assert.equal(alerts.length, 0);
assert.equal(live.store.get("backups/_state").backup, null, "lock released");
ok("backup: database export + every Storage file, to Google and R2, sizes and counts recorded");

// ---- next day: only the new file is copied
clock += DAY;
await put("docs/b1/INVOICE/INV-2/v1.pdf", "pdf two");
const copiesBefore = bak.copies;
const r2PutsBefore = r2Log.filter((l) => l.startsWith("PUT blobs/")).length;
r = await bk.runBackup({ trigger: "schedule" });
doc = live.store.get(`backups/${r.id}`);
assert.deepEqual([doc.status, doc.files.count, doc.files.newCount], ["ok", 4, 1]);
assert.equal(bak.copies - copiesBefore, 1, "unchanged files are not copied again");
assert.equal(r2Log.filter((l) => l.startsWith("PUT blobs/")).length - r2PutsBefore, 1);
ok("daily backups copy only new files (each file stored once)");

// ---- the live data is never written (only the backups records)
assert.equal(JSON.stringify([...live.store].filter(([k]) => !k.startsWith("backups/"))), liveBefore);
assert.equal(src.writes, 4, "live Storage only has the files this test put there");
ok("backups never change live data or live files");

// ---- one at a time; a run that died is marked failed
live.store.set("backups/_state", { backup: { id: "x", sinceMs: clock - 60000 } });
await assert.rejects(bk.runBackup(), /already running/);
live.store.set("backups/stuck", { id: "stuck", status: "running", startedAtISO: new Date(clock - 3600e3).toISOString(), date: "2026-12-05" });
live.store.set("backups/_state", { backup: { id: "stuck", sinceMs: clock - 3600e3 } });
clock += 3600e3;
r = await bk.runBackup();
assert.equal(r.status, "ok");
assert.equal(live.store.get("backups/stuck").status, "failed");
assert.match(alerts.pop(), /stuck stopped before finishing/);
ok("one backup at a time; a backup that hit the time limit is marked failed and texted");

// ---- R2 down: partial + text
r2Down = true;
clock += DAY;
r = await bk.runBackup();
r2Down = false;
assert.equal(r.status, "partial");
assert.match(alerts.pop(), /Google copy OK, but the off-site R2 copy FAILED/);
ok("R2 copy fails: backup marked partial and the owner is texted");

// ---- export fails: failed + text
admin.failExport = true;
clock += DAY;
r = await bk.runBackup();
admin.failExport = false;
assert.equal(r.status, "failed");
assert.equal(live.store.get(`backups/${r.id}`).status, "failed");
assert.match(alerts.pop(), /FAILED: PERMISSION_DENIED/);
assert.equal(live.store.get("backups/_state").backup, null);
ok("export fails: backup marked failed and the owner is texted");

// ---- restore test into a separate database
let t = await bk.restoreTest({ by: "owner@example.com" });
assert.equal(t.ok, true, JSON.stringify(t.checks));
assert.equal(admin.imports.length, 1);
assert.match(admin.imports[0], /^restore-test-/);
assert.equal(databases.has(admin.imports[0]), false, "temporary database deleted");
assert.equal(t.tempDatabaseDeleted, true);
assert.deepEqual(t.checks.map((c) => c.name), ["Database restored", "Files in the Google copy", "Files in the R2 copy", "Database export in the R2 copy", "Sample files restored and checked", "Sample file read back from R2"]);
assert.equal(live.store.get("backups/_state").lastRestoreTest.status, "ok");
assert.equal([...bak.objects.keys()].filter((k) => k.startsWith("restore-test/")).length, 0, "test files cleaned up");
assert.equal(JSON.stringify([...live.store].filter(([k]) => !k.startsWith("backups/"))), liveBefore, "live data untouched");
ok("restore test: imported into a temporary database, counts match, files checked in both copies, cleaned up");

// ---- a missing off-site file fails the test and texts
const someBlob = [...r2Objects.keys()].find((k) => k.startsWith("blobs/"));
const saved = r2Objects.get(someBlob);
r2Objects.delete(someBlob);
t = await bk.restoreTest({});
assert.equal(t.ok, false);
assert.match(t.checks.find((c) => !c.ok).detail, /1 missing/);
assert.match(alerts.pop(), /restore test FAILED/);
r2Objects.set(someBlob, saved);
ok("restore test catches a missing file and texts");

// ---- Google is slow to confirm the delete (live: ~6 min): the wait is capped, the test finishes and saves its result
admin.hangDelete = true;
const importsBefore = admin.imports.length;
t = await bk.restoreTest({});
admin.hangDelete = false;
assert.equal(t.ok, true, JSON.stringify(t.checks));
assert.equal(t.tempDatabaseDeleted, true, "deletion confirmed by checking the database is gone");
assert.equal(databases.has(admin.imports[importsBefore]), false);
let st = live.store.get("backups/_state");
assert.equal(st.restoreTest, null, "lock released");
assert.equal(st.lastRestoreTest.status, "ok");
assert.equal(live.store.get(`backups/${t.backupId}`).restoreTest.status, "ok");
ok("slow delete confirmation: the wait is capped, the database is checked gone, result saved");

// ---- Google accepted the delete but is still finishing it: the restore still passes, with a note
admin.stillDeleting = true;
t = await bk.restoreTest({});
admin.stillDeleting = false;
assert.equal(t.ok, true, JSON.stringify(t.checks));
assert.equal(t.tempDatabaseDeleted, "requested");
assert.match(t.note, /deletion requested/);
for (const k of [...databases.keys()]) if (k.startsWith("restore-test-")) databases.delete(k); // Google finishes later
ok("delete still in progress at Google is not a failed restore (noted)");

// ---- Google refuses the delete: that is a failed check, texted
admin.failDelete = true;
t = await bk.restoreTest({});
admin.failDelete = false;
assert.equal(t.ok, false);
assert.match(t.checks.find((c) => !c.ok).detail, /PERMISSION_DENIED/);
assert.match(alerts.pop(), /restore test FAILED/);
for (const k of [...databases.keys()]) if (k.startsWith("restore-test-")) databases.delete(k);
ok("a refused delete fails the test and texts");

// ---- a restore test that died half-way (old code: no backupId in the lock) is recorded as failed,
//      then the new run goes ahead and saves its own result
{
  const deadStart = clock - 50 * 60 * 1000;
  const deadIso = new Date(deadStart).toISOString();
  const target = t.backupId;
  live.store.set(`backups/${target}`, { ...live.store.get(`backups/${target}`), restoreTest: { status: "running", startedAtISO: deadIso } });
  // a recent lock still blocks
  live.store.set("backups/_state", { ...live.store.get("backups/_state"), restoreTest: { id: "busy-run", sinceMs: clock - 60000 } });
  await assert.rejects(bk.restoreTest({}), /already running/);
  // a lock older than 45 minutes is a run that died
  live.store.set("backups/_state", { ...live.store.get("backups/_state"), restoreTest: { id: "dead-run", sinceMs: deadStart, stage: "Deleting the temporary database" } });
  const history = [];
  const realSet = live.store.set.bind(live.store);
  live.store.set = (k, v) => {
    if (k === "backups/_state" || k === `backups/${target}`) history.push([k, JSON.parse(JSON.stringify(v))]);
    return realSet(k, v);
  };
  t = await bk.restoreTest({});
  live.store.set = realSet;
  const deadState = history.find(([k, v]) => k === "backups/_state" && v.lastRestoreTest?.runId === "dead-run");
  assert.ok(deadState, "the dead run is recorded");
  assert.equal(deadState[1].lastRestoreTest.status, "failed");
  assert.match(deadState[1].lastRestoreTest.checks[0].detail, /Stopped before finishing \(at: Deleting the temporary database\)/);
  assert.equal(deadState[1].lastRestoreTest.backupId, target, "found its backup by start time");
  assert.ok(history.some(([k, v]) => k === `backups/${target}` && v.restoreTest?.runId === "dead-run" && v.restoreTest.status === "failed"), "and marked on that backup");
  assert.ok(history.some(([k, v]) => k === "backups/_state" && v.restoreTest?.stage === "Importing the backup into it"), "stages are recorded while running");
  assert.equal(t.ok, true);
  st = live.store.get("backups/_state");
  assert.equal(st.lastRestoreTest.runId, t.runId, "the new result is the last one");
  assert.equal(st.restoreTest, null);
  assert.equal(live.store.get(`backups/${target}`).restoreTest.status, "ok");
}
ok("a restore test that died is recorded as failed (with its stage) and no longer blocks the button");

// ---- a step that never answers is cut off, the test fails cleanly and the temporary database is removed
{
  const realImport = admin.importDocuments;
  admin.importDocuments = async () => [{ promise: () => new Promise(() => {}) }];
  t = await bk.restoreTest({});
  admin.importDocuments = realImport;
  assert.equal(t.ok, false);
  assert.match(t.checks.find((c) => !c.ok).detail, /Importing the backup: no answer from Google/);
  assert.equal(t.tempDatabaseDeleted, true);
  assert.equal([...databases.keys()].filter((k) => k.startsWith("restore-test-")).length, 0);
  assert.equal(live.store.get("backups/_state").restoreTest, null);
  assert.match(alerts.pop(), /restore test FAILED/);
}
ok("a Google step that never answers is cut off; failure saved and texted; temporary database removed");

// ---- simulated year+ of daily backups: retention and file clean-up in both copies
await put("booking_photos/temp/only-day-3.jpg", "short-lived photo", "image/jpeg");
for (let d = 0; d < 430; d++) {
  clock += DAY;
  if (d === 2) await src.deleteFiles({ prefix: "booking_photos/temp/" });
  const x = await bk.runBackup();
  assert.equal(x.status, "ok");
}
const all = [...live.store].filter(([k]) => k.startsWith("backups/") && k !== "backups/_state").map(([, v]) => v);
const kept = all.filter((b) => !b.deletedAtISO && b.status !== "failed");
assert.ok(kept.length <= 30 + 12 + 2 && kept.length >= 30, `kept ${kept.length}`);
const prefixes = new Set([...bak.objects.keys()].filter((k) => k.startsWith("backups/")).map((k) => k.split("/")[1]));
assert.deepEqual([...prefixes].sort(), kept.map((b) => b.id).sort(), "only kept backups remain in Google");
const r2Prefixes = new Set([...r2Objects.keys()].filter((k) => k.startsWith("backups/")).map((k) => k.split("/")[1]));
assert.deepEqual([...r2Prefixes].sort(), kept.map((b) => b.id).sort(), "and in R2");
const tempMd5 = crypto.createHash("md5").update("short-lived photo").digest("hex");
assert.equal(bak.objects.has(`blobs/${tempMd5}`), false, "a file no kept backup lists is removed");
assert.equal(r2Objects.has(`blobs/${tempMd5}`), false);
assert.ok([...src.objects.values()].every((o) => bak.objects.has(`blobs/${crypto.createHash("md5").update(o.buf).digest("hex")}`)), "every live file still backed up");
assert.ok(kept.some((b) => b.keepAs.includes("yearly") && b.date.startsWith("2026-12")), "first backup of the year kept");
t = await bk.restoreTest({});
assert.equal(t.ok, true, JSON.stringify(t.checks));
ok(`a year of daily backups: ${kept.length} kept, old ones and unneeded files removed from both copies; restore still OK`);

server.close();
console.log(`\nall ${n} backup checks passed`);
