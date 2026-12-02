/**
 * Admin back-end functions (shared by every business in the admin).
 *
 *  auditDocuments / auditPayments / auditDocPrivate
 *      Edit history: every create/update/delete of an invoice/quote/receipt,
 *      its private bill-to data, or a payment is written to auditLog with
 *      who (uid + email), when, and field-by-field old -> new values.
 *      auditLog is read-only for admins (only this code writes it).
 *
 *  revokePublicLinks (callable, admins only)
 *      Removes Firebase Storage download tokens, which turns every old public
 *      "?alt=media&token=..." link into a dead link. Files are NOT deleted.
 *      Run with { dryRun: true } first to get a count.
 */
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");

const REGION = "northamerica-northeast2";
const OWNER_EMAIL = "orimansur@gmail.com";

// Fields that change on every write and are not interesting in the history.
const IGNORED_FIELDS = new Set(["updatedAt", "updatedBy", "updatedByEmail"]);

/** Stable JSON for comparing values (Timestamps -> ISO strings). */
function normalize(value) {
  if (value === undefined) return null;
  if (value && typeof value.toDate === "function") return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value).sort()) out[k] = normalize(value[k]);
    return out;
  }
  return value;
}

function diff(before, after) {
  const changes = {};
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    if (IGNORED_FIELDS.has(key)) continue;
    const a = normalize(before?.[key]);
    const b = normalize(after?.[key]);
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key] = { from: a, to: b };
  }
  return changes;
}

async function writeAudit(event, collection) {
  const before = event.data?.before?.exists ? event.data.before.data() : null;
  const after = event.data?.after?.exists ? event.data.after.data() : null;
  const action = !before ? "create" : !after ? "delete" : "update";
  const changes = diff(before, after);
  if (action === "update" && Object.keys(changes).length === 0) return;

  const source = after || before || {};
  // Business of the record (private sub-documents fall back to their parent),
  // so per-business admins only see history for businesses they can access.
  let bizId = source.bizId || null;
  if (!bizId && event.params.docId && collection !== "documents") {
    const parent = await getFirestore().collection("documents").doc(event.params.docId).get();
    bizId = parent.exists ? parent.data().bizId || null : null;
  }
  // Event id makes the log entry idempotent on retries.
  await getFirestore()
    .collection("auditLog")
    .doc(event.id)
    .set({
      collection,
      path: event.document,
      docId: event.params.docId || event.params.paymentId,
      // The invoice/quote this entry belongs to (payments point at theirs), so
      // the document screen can show one combined history.
      bizId,
      relatedDocId:
        collection === "payments"
          ? source.invoiceId || source.docId || null
          : event.params.docId,
      action,
      by: source.updatedBy || source.createdBy || null,
      byEmail: source.updatedByEmail || source.createdByEmail || null,
      at: FieldValue.serverTimestamp(),
      eventTime: event.time,
      changes,
    });
}

const auditOpts = (document) => ({ document, region: REGION, retry: true, maxInstances: 5 });

exports.auditDocuments = onDocumentWritten(auditOpts("documents/{docId}"), (e) =>
  writeAudit(e, "documents")
);
exports.auditDocPrivate = onDocumentWritten(auditOpts("documents/{docId}/private/{part}"), (e) =>
  writeAudit(e, "documents.private")
);
exports.auditPayments = onDocumentWritten(auditOpts("payments/{paymentId}"), (e) =>
  writeAudit(e, "payments")
);

/** Same admin test as firestore.rules: owner account or admins/{email}. */
/**
 * Same access model as firestore.rules: the owner can do everything; other
 * admins (admins/{email}) only for the businesses listed on their record
 * (or all businesses when allBusinesses is true).
 */
async function adminAccess(auth) {
  const email = auth?.token?.email;
  if (!auth || !email || auth.token.email_verified !== true) {
    throw new HttpsError("permission-denied", "Admins only.");
  }
  if (email === OWNER_EMAIL) return { email, owner: true, all: true, businesses: [] };
  const snap = await getFirestore().collection("admins").doc(email).get();
  if (!snap.exists) throw new HttpsError("permission-denied", "Admins only.");
  const d = snap.data();
  return { email, owner: false, all: d.allBusinesses === true, businesses: Array.isArray(d.businesses) ? d.businesses : [] };
}

async function assertOwner(auth) {
  const a = await adminAccess(auth);
  if (!a.owner) throw new HttpsError("permission-denied", "Owner only.");
  return a.email;
}

async function assertBizAccess(auth, bizId) {
  const a = await adminAccess(auth);
  if (!bizId || !(a.owner || a.all || a.businesses.includes(bizId))) {
    throw new HttpsError("permission-denied", "No access to this business.");
  }
  return a.email;
}

exports.revokePublicLinks = onCall(
  { region: REGION, timeoutSeconds: 300, maxInstances: 1 },
  async (request) => {
    // Covers every business's files: owner only.
    const email = await assertOwner(request.auth);
    const dryRun = request.data?.dryRun !== false;
    const [files] = await getStorage().bucket().getFiles();

    const byFolder = {};
    let withToken = 0;
    let revoked = 0;
    for (const file of files) {
      const token = file.metadata?.metadata?.firebaseStorageDownloadTokens;
      if (!token) continue;
      withToken += 1;
      const folder = file.name.split("/")[0] || "(root)";
      byFolder[folder] = (byFolder[folder] || 0) + 1;
      if (!dryRun) {
        // null removes the custom metadata key -> old links return 403.
        await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
        revoked += 1;
      }
    }

    const result = { dryRun, totalFiles: files.length, withToken, revoked, byFolder };
    logger.info("revokePublicLinks", { ...result, by: email });
    if (!dryRun) {
      await getFirestore().collection("auditLog").add({
        collection: "storage",
        action: "revokePublicLinks",
        byEmail: email,
        at: FieldValue.serverTimestamp(),
        changes: { revoked: { from: withToken, to: 0 }, byFolder: { from: byFolder, to: null } },
      });
    }
    return result;
  }
);

// Starting price list (supplier costs stay server-side).
exports.loadStarterPriceList = require("./pricingStarter.js").makeLoadStarterPriceList(assertBizAccess);
