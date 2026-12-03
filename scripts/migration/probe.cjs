// Read-only: top-level collections with document counts, and Storage size by folder.
//   node scripts/migration/probe.cjs
const { db, bucket } = require("./lib/live.cjs");

(async () => {
  const cols = await db().listCollections();
  for (const c of cols) {
    const n = (await c.count().get()).data().count;
    console.log(`${c.id.padEnd(24)} ${n}`);
  }
  const [files] = await bucket().getFiles();
  const by = {};
  for (const f of files) {
    const top = f.name.split("/")[0];
    by[top] = by[top] || { n: 0, bytes: 0 };
    by[top].n++;
    by[top].bytes += Number(f.metadata.size) || 0;
  }
  const total = Object.values(by).reduce((a, b) => a + b.bytes, 0);
  console.log("\nStorage:", files.length, "files,", (total / 1e6).toFixed(1), "MB");
  for (const [k, v] of Object.entries(by)) console.log(`  ${k}/  ${v.n} files  ${(v.bytes / 1e6).toFixed(1)} MB`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
