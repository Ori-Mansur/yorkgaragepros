/**
 * Minimal Cloudflare R2 client (S3-compatible API) for the off-site backup copy.
 * Requests are signed with aws4fetch (AWS Signature V4).
 *
 * Secret R2_KEYS (one line, set with `firebase functions:secrets:set R2_KEYS`):
 *     ACCOUNT_ID:ACCESS_KEY_ID:SECRET_ACCESS_KEY
 * from Cloudflare > R2 > Manage API tokens (Object Read & Write, this bucket only).
 */
const { AwsClient } = require("aws4fetch");

/** "account:key:secret" -> { accountId, accessKeyId, secretAccessKey } or null. */
function parseR2Keys(value) {
  const parts = String(value || "").trim().split(":");
  if (parts.length !== 3 || parts.some((p) => !p.trim())) return null;
  const [accountId, accessKeyId, secretAccessKey] = parts.map((p) => p.trim());
  return { accountId, accessKeyId, secretAccessKey };
}

const encodeKey = (key) => String(key).split("/").map(encodeURIComponent).join("/");
const xmlText = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/**
 * { accountId, accessKeyId, secretAccessKey, bucket, endpoint? } -> client
 * (endpoint only for tests; defaults to the account's R2 endpoint).
 */
function makeR2({ accountId, accessKeyId, secretAccessKey, bucket, endpoint, fetchImpl }) {
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
  const base = `${(endpoint || `https://${accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, "")}/${bucket}`;
  const send = (url, init) => (fetchImpl ? aws.sign(url, init).then((req) => fetchImpl(req)) : aws.fetch(url, init));

  async function check(res, what) {
    if (res.ok) return res;
    const body = await res.text().catch(() => "");
    throw new Error(`R2 ${what}: HTTP ${res.status} ${body.replace(/\s+/g, " ").slice(0, 200)}`);
  }

  return {
    bucket,
    async put(key, body, contentType = "application/octet-stream") {
      await check(await send(`${base}/${encodeKey(key)}`, { method: "PUT", body, headers: { "Content-Type": contentType } }), `put ${key}`);
    },
    async get(key) {
      const res = await check(await send(`${base}/${encodeKey(key)}`, { method: "GET" }), `get ${key}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async del(key) {
      const res = await send(`${base}/${encodeKey(key)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) await check(res, `delete ${key}`);
    },
    /** Every object under a prefix: [{ key, size }]. */
    async list(prefix) {
      const out = [];
      let token = "";
      for (let page = 0; page < 10000; page++) {
        const q = new URLSearchParams({ "list-type": "2", prefix, "max-keys": "1000" });
        if (token) q.set("continuation-token", token);
        const res = await check(await send(`${base}?${q}`, { method: "GET" }), `list ${prefix}`);
        const xml = await res.text();
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = m[1].match(/<Key>([\s\S]*?)<\/Key>/);
          const size = m[1].match(/<Size>(\d+)<\/Size>/);
          if (key) out.push({ key: xmlText(key[1]), size: size ? Number(size[1]) : 0 });
        }
        const next = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
        if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || !next) break;
        token = xmlText(next[1]);
      }
      return out;
    },
  };
}

module.exports = { makeR2, parseR2Keys };
