// Read-only: why did a backup fail? Prints the latest backup records' status/error
// and the permission-denied entries in the project's Admin Activity audit log.
//   node scripts/migration/backup-diagnose.cjs
const { db, accessToken, PROJECT_ID } = require("./lib/live.cjs");

(async () => {
  const snap = await db().collection("backups").orderBy("startedAtISO", "desc").limit(5).get();
  console.log("Latest backup records:");
  for (const d of snap.docs) {
    const b = d.data();
    console.log(`  ${d.id}  ${b.status}  ${b.error || ""}`);
  }

  const token = await accessToken();
  const since = new Date(Date.now() - 6 * 3600e3).toISOString();
  const filter = [
    `logName="projects/${PROJECT_ID}/logs/cloudaudit.googleapis.com%2Factivity"`,
    `protoPayload.status.code=7`,
    `timestamp>="${since}"`,
  ].join(" AND ");
  const res = await fetch("https://logging.googleapis.com/v2/entries:list", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ resourceNames: [`projects/${PROJECT_ID}`], filter, orderBy: "timestamp desc", pageSize: 20 }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Logging API ${res.status}: ${JSON.stringify(j.error?.message || j)}`);
  console.log("\nPermission denied (last 6 hours):");
  for (const e of j.entries || []) {
    const p = e.protoPayload || {};
    const perms = (p.authorizationInfo || []).filter((a) => !a.granted).map((a) => `${a.permission} on ${a.resource}`);
    console.log(`  ${e.timestamp}  ${p.serviceName}  ${p.methodName}`);
    console.log(`    caller: ${p.authenticationInfo?.principalEmail}`);
    console.log(`    missing: ${perms.join("; ") || p.status?.message}`);
  }
  if (!(j.entries || []).length) console.log("  none found");
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
