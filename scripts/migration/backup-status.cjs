// Read-only: the backup records and the backups/_state document, as stored.
//   node scripts/migration/backup-status.cjs
const { db } = require("./lib/live.cjs");

const short = (v) => {
  const s = JSON.stringify(v);
  return s && s.length > 400 ? `${s.slice(0, 400)}…` : s;
};

(async () => {
  const snap = await db().collection("backups").get();
  console.log(`backups collection: ${snap.size} documents`);
  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const state = docs.find((d) => d.id === "_state");
  const list = docs.filter((d) => d.id !== "_state").sort((a, b) => b.id.localeCompare(a.id));
  for (const b of list) {
    console.log(`\n${b.id}`);
    for (const k of ["status", "trigger", "date", "startedAtISO", "finishedAtISO", "startedAt", "totalBytes", "error", "files", "firestore", "r2", "gcs", "keepAs", "deletedAtISO", "restoreTest"]) {
      if (b[k] !== undefined) console.log(`  ${k}: ${short(b[k])}`);
    }
    const other = Object.keys(b).filter((k) => !["id", "status", "trigger", "date", "startedAtISO", "finishedAtISO", "startedAt", "totalBytes", "error", "files", "firestore", "r2", "gcs", "keepAs", "deletedAtISO", "restoreTest", "countsBefore", "countsAfter", "warnings", "retention", "durationSec", "by"].includes(k));
    if (other.length) console.log(`  other fields: ${other.join(", ")}`);
  }
  console.log("\n_state:", short(state || null));
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
