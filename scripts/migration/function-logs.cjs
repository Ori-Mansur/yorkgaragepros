// Read-only: Cloud Logging entries for one function (Cloud Run service) since a time.
//   node scripts/migration/function-logs.cjs backupadmin 2026-12-03T19:55:00Z
const { accessToken, PROJECT_ID } = require("./lib/live.cjs");

const [service = "backupadmin", since = new Date(Date.now() - 3600e3).toISOString()] = process.argv.slice(2);

(async () => {
  const token = await accessToken();
  const filter = `resource.type="cloud_run_revision" AND resource.labels.service_name="${service}" AND timestamp>="${since}"`;
  const res = await fetch("https://logging.googleapis.com/v2/entries:list", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ resourceNames: [`projects/${PROJECT_ID}`], filter, orderBy: "timestamp asc", pageSize: 200 }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Logging API ${res.status}: ${j.error?.message}`);
  for (const e of j.entries || []) {
    const h = e.httpRequest;
    const text = h
      ? `HTTP ${h.requestMethod} ${h.status} latency ${h.latency || "?"}`
      : e.textPayload || (e.jsonPayload && (e.jsonPayload.message || JSON.stringify(e.jsonPayload))) || "";
    if (!String(text).trim()) continue;
    console.log(`${e.timestamp} ${e.severity || ""} ${String(text).replace(/\s+/g, " ").slice(0, 400)}`);
  }
  if (!(j.entries || []).length) console.log("no entries");
})().catch((e) => {
  console.error("ERROR:", e.message);
  process.exit(1);
});
