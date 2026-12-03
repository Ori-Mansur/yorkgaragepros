/**
 * Admin checks for callable functions, shared by admin.js and docLinks.js.
 */
const { HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");

const OWNER_EMAIL = "orimansur@gmail.com";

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

module.exports = { OWNER_EMAIL, adminAccess, assertOwner, assertBizAccess };
