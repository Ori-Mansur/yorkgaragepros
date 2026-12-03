// Undo one phase 8 batch (migrations/{batchId}): documents it created are removed,
// documents it changed get their exact previous content back, uploaded files are
// removed. Without --yes it only prints what it would do.
//   node scripts/migration/rollback.cjs <batchId> [--yes]
const { db, bucket } = require("./lib/live.cjs");
const { dec } = require("./lib/apply.cjs");

(async () => {
  const id = process.argv[2];
  const yes = process.argv.includes("--yes");
  if (!id) throw new Error("Usage: rollback.cjs <batchId> [--yes]");
  const mRef = db().collection("migrations").doc(id);
  const m = (await mRef.get()).data();
  if (!m) throw new Error(`No batch ${id}.`);
  if (m.status === "rolled back") throw new Error("Already rolled back.");
  const before = (await mRef.collection("before").get()).docs.map((d) => d.data());
  console.log(`${id} (${m.step}, ${m.status}): remove ${m.created.length} documents and ${m.files.length} files, restore ${before.length} documents.`);
  if (!yes) return console.log("Dry run only. Add --yes to roll back.");

  // Only documents still tagged with this batch are touched.
  const wb = db().batch();
  for (const p of m.created) {
    const s = await db().doc(p).get();
    if (s.exists && s.data().migrationBatchId !== id) throw new Error(`${p} was changed by something else since; stopping.`);
    if (s.exists) wb.delete(db().doc(p));
  }
  for (const b of before) wb.set(db().doc(b.path), dec(JSON.parse(b.json)));
  await wb.commit();
  for (const f of m.files) await bucket().file(f).delete({ ignoreNotFound: true });
  await mRef.update({ status: "rolled back", rolledBackAtISO: new Date().toISOString() });
  console.log("Rolled back.");
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
