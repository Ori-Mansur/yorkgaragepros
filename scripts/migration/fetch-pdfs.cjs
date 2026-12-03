// Read-only: download each old document's stored PDF (storagePath) into
// migration-data/ygp/pdfs/<docId>.pdf and its text into .txt, plus Storage metadata.
//   node scripts/migration/fetch-pdfs.cjs [snapshotLabel]
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { bucket } = require("./lib/live.cjs");

const ROOT = path.resolve(__dirname, "../..");
const PDFTOTEXT = process.env.PDFTOTEXT || "C:/Program Files/Git/mingw64/bin/pdftotext.exe";

(async () => {
  const label = process.argv[2] || "before-phase8";
  const snap = JSON.parse(fs.readFileSync(path.join(ROOT, "migration-data/snapshots", label, "firestore.json"), "utf8"));
  const dir = path.join(ROOT, "migration-data/ygp/pdfs");
  fs.mkdirSync(dir, { recursive: true });
  const meta = {};
  for (const [p, d] of Object.entries(snap)) {
    if (!/^documents\/[^/]+$/.test(p) || d.bizId || !d.storagePath) continue;
    const id = p.split("/")[1];
    const f = bucket().file(d.storagePath);
    const [exists] = await f.exists();
    if (!exists) {
      meta[id] = { storagePath: d.storagePath, missing: true };
      continue;
    }
    const [m] = await f.getMetadata();
    const [buf] = await f.download();
    fs.writeFileSync(path.join(dir, `${id}.pdf`), buf);
    const txt = execFileSync(PDFTOTEXT, ["-raw", "-enc", "UTF-8", path.join(dir, `${id}.pdf`), "-"], { encoding: "utf8" });
    fs.writeFileSync(path.join(dir, `${id}.txt`), txt);
    meta[id] = { storagePath: d.storagePath, size: Number(m.size), md5: m.md5Hash, timeCreated: m.timeCreated, updated: m.updated, generation: m.generation, metageneration: m.metageneration };
  }
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 1));
  console.log(`${Object.keys(meta).length} PDFs: ${Object.values(meta).filter((x) => x.missing).length} missing`);
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
