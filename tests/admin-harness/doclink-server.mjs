// Local test harness only: serves the real docLink logic (functions/docLinks.js)
// over HTTP, backed by the in-memory sample data, so the customer page
// /d/{token} can be tried end to end without Firebase.
//   node tests/admin-harness/doclink-server.mjs 4397
// The harness Astro config points the page at it (PUBLIC_DOCLINK_API).
// Prints the test tokens as JSON on the first line.
import http from "node:http";
import { createRequire } from "node:module";
import { createDb, FieldValue } from "./fake-admin-db.mjs";
import { SAMPLE } from "./sample-data.js";

const require = createRequire(new URL("../../functions/package.json", import.meta.url));
const { _docLinksTest: T } = require("./docLinks.js");

const port = Number(process.argv[2]) || 4397;
const salt = "harness-salt";
const seed = JSON.parse(JSON.stringify(SAMPLE));
const INV = "HarnessToken00000000000000000000";
seed["docSecrets/inv1"] = { token: INV, bizId: "ygp", postalHash: T.postalHash(salt, "L3X 1A1") };
// A voided receipt and a revised invoice, to see those pages too.
seed["documents/void1"] = { ...seed["documents/rcp1"], number: "RCP-1099", status: "void", voidReason: "Entered twice" };
seed["documents/void1/private/billTo"] = seed["documents/rcp1/private/billTo"];
seed["documents/old1"] = { ...seed["documents/inv1"], number: "INV-1040", status: "void", replacedBy: "inv1", replacedByNumber: "INV-1043" };
seed["documents/old1/private/billTo"] = seed["documents/inv1/private/billTo"];

const db = createDb(seed);
const sent = [];
const core = T.makeCore({
  db,
  FieldValue,
  bucket: null,
  sendSms: async (phone, text) => sent.push({ phone, text }),
  salt,
  siteUrl: `http://localhost:${port}`,
});

const tokens = { invoice: INV };
for (const [name, id] of [["receipt", "rcp1"], ["quote", "qte1"], ["carmatcher", "cm1"], ["voided", "void1"], ["revised", "old1"]]) {
  tokens[name] = (await core.ensureLink(id)).token;
}

http
  .createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (req.url === "/_sent") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ sent, mail: db.list("mail") }));
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {}
      const out = await core.handle(body, req.headers["user-agent"]).catch((e) => ({ status: 500, body: { error: e.message } }));
      res.writeHead(out.status || 200, { "Content-Type": "application/json" }).end(JSON.stringify(out.body));
    });
  })
  .listen(port, () => console.log(JSON.stringify(tokens)));
