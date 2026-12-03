// Run the daily backup now (Cloud Scheduler "run now" on backupDaily) and wait
// for its result. Prints the backup record's status, size and both copies.
//   node scripts/migration/run-backup.cjs
const { db, accessToken, PROJECT_ID } = require("./lib/live.cjs");

const REGION = "northamerica-northeast2";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const token = await accessToken();
  const base = `https://cloudscheduler.googleapis.com/v1/projects/${PROJECT_ID}/locations/${REGION}/jobs`;
  const jobs = await (await fetch(base, { headers: { Authorization: `Bearer ${token}` } })).json();
  const job = (jobs.jobs || []).find((j) => /backupDaily/i.test(j.name));
  if (!job) throw new Error(`No backupDaily scheduler job found (${JSON.stringify(jobs.error?.message || "")}).`);
  const startedAfter = new Date().toISOString();
  const r = await fetch(`https://cloudscheduler.googleapis.com/v1/${job.name}:run`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
  if (!r.ok) throw new Error(`Scheduler run: HTTP ${r.status} ${JSON.stringify((await r.json()).error?.message)}`);
  console.log(`Started ${job.name.split("/").pop()} at ${startedAfter}`);

  for (let i = 0; i < 90; i++) {
    await sleep(10000);
    const snap = await db().collection("backups").where("startedAtISO", ">=", startedAfter).get();
    const b = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, c) => c.id.localeCompare(a.id))[0];
    if (!b) continue;
    if (b.status === "running") continue;
    console.log(JSON.stringify({ id: b.id, status: b.status, totalBytes: b.totalBytes, files: b.files?.count, google: b.gcs?.ok === true, r2: b.r2?.ok === true, error: b.error || b.r2?.error || null }));
    process.exit(b.status === "ok" ? 0 : 2);
  }
  throw new Error("No finished backup after 15 minutes.");
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
