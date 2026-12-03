/**
 * Connects to the live Firebase project with the owner's own Firebase CLI
 * login (`firebase login`), so no service-account key file is needed.
 * The refresh token is read from the CLI's config, kept in memory only and
 * never printed or written anywhere.
 *
 * Read-only by convention: only the apply step (run with --apply after the
 * owner approves the dry-run report) may write.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Firestore } = require("@google-cloud/firestore");
const { Storage } = require("@google-cloud/storage");
const { UserRefreshClient } = require("google-auth-library");

const PROJECT_ID = "york-garage-pros";
const BUCKET = "york-garage-pros.firebasestorage.app";
const OWNER_EMAIL = "orimansur@gmail.com";

/** The OAuth client id/secret the Firebase CLI itself uses (public values, shipped in firebase-tools). */
function cliClient() {
  const cache = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData/Local"), "npm-cache/_npx");
  const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).map((d) => path.join(cache, d, "node_modules/firebase-tools")) : [];
  const found = dirs.filter((d) => fs.existsSync(path.join(d, "lib/api.js")));
  if (!found.length) throw new Error("firebase-tools not found; run `npx -y firebase-tools@15.37.0 login` once.");
  const api = require(path.join(found[0], "lib/api.js"));
  return { clientId: api.clientId(), clientSecret: api.clientSecret() };
}

let creds = null;
function credentials() {
  if (creds) return creds;
  const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/configstore/firebase-tools.json"), "utf8"));
  const email = cfg.user && cfg.user.email;
  if (email !== OWNER_EMAIL) throw new Error(`The Firebase CLI is logged in as ${email || "nobody"}, not the owner.`);
  const refresh = cfg.tokens && cfg.tokens.refresh_token;
  if (!refresh) throw new Error("No Firebase CLI login; run `npx -y firebase-tools@15.37.0 login`.");
  const { clientId, clientSecret } = cliClient();
  creds = { type: "authorized_user", client_id: clientId, client_secret: clientSecret, refresh_token: refresh, quota_project_id: PROJECT_ID };
  return creds;
}

let _db = null;
let _storage = null;
let _auth = null;
const db = (databaseId) => {
  if (databaseId) return new Firestore({ projectId: PROJECT_ID, databaseId, credentials: credentials() });
  return (_db ||= new Firestore({ projectId: PROJECT_ID, credentials: credentials() }));
};
const storage = () => (_storage ||= new Storage({ projectId: PROJECT_ID, credentials: credentials() }));
const bucket = (name = BUCKET) => storage().bucket(name);
/** A short-lived access token for Google REST APIs (never print it). */
async function accessToken() {
  const c = credentials();
  _auth ||= new UserRefreshClient(c.client_id, c.client_secret, c.refresh_token);
  return (await _auth.getAccessToken()).token;
}

module.exports = { db, bucket, storage, accessToken, PROJECT_ID, BUCKET, OWNER_EMAIL };
