// src/js/adminAuth.js
// Admin-only Firebase Auth (Google sign-in). Imported only by admin components,
// so the public site never loads the Auth SDK.
//
// Who is an admin is decided by the Firestore/Storage security rules (owner
// account + anyone listed in admins/{uid}). This module only mirrors that check
// for the UI; the rules are what actually protect the data.
import { ref, readonly } from "vue";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as fbSignOut,
} from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { app, db } from "./firebase.js";

export const OWNER_EMAIL = "orimansur@gmail.com";

const auth = app ? getAuth(app) : null;

// "loading" | "signedOut" | "notAdmin" | "admin"
const state = ref("loading");
const user = ref(null);
const error = ref("");

async function checkAdmin(u) {
  if (u.email === OWNER_EMAIL && u.emailVerified) return true;
  try {
    // Readable by the user themselves (see firestore.rules: admins/{email}).
    const snap = await getDoc(doc(db, "admins", u.email));
    return snap.exists();
  } catch {
    return false;
  }
}

if (auth) {
  onAuthStateChanged(auth, async (u) => {
    user.value = u;
    if (!u) {
      state.value = "signedOut";
      return;
    }
    state.value = (await checkAdmin(u)) ? "admin" : "notAdmin";
  });
} else {
  state.value = "signedOut";
  error.value = "Firebase is not configured.";
}

export async function signIn() {
  error.value = "";
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e?.code !== "auth/popup-closed-by-user") {
      error.value = e?.message || "Sign-in failed.";
    }
  }
}

/** The signed-in Firebase user (or null). */
export function currentUser() {
  return auth?.currentUser || null;
}

export async function signOut() {
  if (auth) await fbSignOut(auth);
}

export function useAdminAuth() {
  return {
    state: readonly(state),
    user: readonly(user),
    error: readonly(error),
    signIn,
    signOut,
  };
}
