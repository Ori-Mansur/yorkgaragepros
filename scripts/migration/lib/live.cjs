/**
 * Connects to the live Firebase project with the owner's own Firebase CLI
 * login (`firebase login`), so no service-account key file is needed.
 * The refresh token is read from the CLI's config and never printed.
 *
 * Every script opens the project READ-ONLY unless it is the apply step and
 * is started with --apply (see guard()).
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const admin = require("firebase-admin");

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

let app = null;
function connect() {
  if (app) return app;
  const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/configstore/firebase-tools.json"), "utf8"));
  const email = cfg.user && cfg.user.email;
  if (email !== OWNER_EMAIL) throw new Error(`The Firebase CLI is logged in as ${email || "nobody"}, not the owner.`);
  const refresh = cfg.tokens && cfg.tokens.refresh_token;
  if (!refresh) throw new Error("No Firebase CLI login; run `npx -y firebase-tools@15.37.0 login`.");
  const { clientId, clientSecret } = cliClient();
  const credential = admin.credential.refreshToken({ type: "authorized_user", client_id: clientId, client_secret: clientSecret, refresh_token: refresh });
  process.env.GOOGLE_CLOUD_QUOTA_PROJECT = PROJECT_ID;
  app = admin.initializeApp({ credential, projectId: PROJECT_ID, storageBucket: BUCKET });
  return app;
}

const db = () => connect().firestore();
const bucket = () => connect().storage().bucket();

module.exports = { connect, db, bucket, admin, PROJECT_ID, BUCKET, OWNER_EMAIL };
