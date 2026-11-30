// Login, logout, session and role checks.

import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { app } from "./firebase-config.js";
import { getUserProfile } from "./db.js";

export const ROLES = ["manager", "admin", "viewer"];

const auth = getAuth(app);

// Keep the user signed in across browser restarts (until Logout).
const persistenceReady = setPersistence(auth, browserLocalPersistence)
  .catch((err) => console.warn("Could not set auth persistence:", err));

// Our own error codes use the "rcm/" prefix.
function appError(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

// Account problems that must end the session (as opposed to network errors).
function isAccountProblem(err) {
  return String(err?.code || "").startsWith("rcm/") || err?.code === "auth/user-disabled";
}

// Read users/{uid} and check it is a valid, active account.
async function loadActiveProfile(user) {
  const profile = await getUserProfile(user.uid);
  if (!profile) throw appError("rcm/no-profile");
  if (profile.active !== true) throw appError("rcm/inactive");
  if (!ROLES.includes(profile.role)) throw appError("rcm/bad-role");
  return {
    uid: user.uid,
    email: profile.email || user.email,
    name: profile.name || user.email,
    role: profile.role
  };
}

// Resolve once with the currently signed-in Firebase user (or null).
export function getSessionUser() {
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
  });
}

// Sign in with email/password, then load and validate the Firestore profile.
// Returns { uid, email, name, role }. Throws an error with a .code on failure.
export async function login(email, password) {
  await persistenceReady;
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  try {
    return await loadActiveProfile(cred.user);
  } catch (err) {
    await signOut(auth); // never leave a half-valid session behind
    throw err;
  }
}

// If the saved session belongs to this uid and is still valid, return the
// profile. Return null if the user must type their password.
export async function resumeSession(uid) {
  const user = await getSessionUser();
  if (!user || user.uid !== uid) return null;

  try {
    await user.getIdToken(true); // ask Firebase if the session is still valid
    return await loadActiveProfile(user);
  } catch (err) {
    if (err?.code === "auth/network-request-failed" || err?.code === "unavailable") throw err;
    await signOut(auth);
    if (isAccountProblem(err)) throw err; // show the reason (disabled, etc.)
    return null; // expired/revoked session: just ask for the password
  }
}

// Sign out. Redirects to the login page unless redirectTo is null.
export async function logout(redirectTo = "index.html") {
  await signOut(auth);
  if (redirectTo) window.location.replace(redirectTo);
}

// Calls callback(profile) whenever the signed-in user is ready,
// or callback(null, error) when nobody (valid) is signed in.
// Returns an unsubscribe function.
export function onUserReady(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback(null);
      return;
    }
    try {
      callback(await loadActiveProfile(user));
    } catch (err) {
      if (isAccountProblem(err)) await signOut(auth);
      callback(null, err);
    }
  });
}

// Page guard. Resolves with the profile if the user's role is allowed,
// otherwise redirects to index.html with a reason.
// Usage: const me = await requireRole(['manager', 'admin']);
export function requireRole(allowedRoles) {
  return new Promise((resolve) => {
    onUserReady((profile, err) => {
      if (!profile) {
        const reason = err?.code ? `?reason=${encodeURIComponent(err.code)}` : "";
        window.location.replace(`index.html${reason}`);
        return;
      }
      if (!allowedRoles.includes(profile.role)) {
        window.location.replace("index.html?reason=rcm%2Fforbidden");
        return;
      }
      resolve(profile);
    });
  });
}

// True for roles that may add/edit/delete routes.
export function canEdit(role) {
  return role === "manager" || role === "admin";
}

// Show/hide elements by role. Mark elements in HTML like:
//   <button data-requires-role="manager admin" hidden>Add route</button>
// Start them with `hidden` so viewers never see them flash.
// (UI only. Real protection is in the Firestore rules.)
export function applyRoleVisibility(role, root = document) {
  root.querySelectorAll("[data-requires-role]").forEach((el) => {
    el.hidden = !el.dataset.requiresRole.split(/\s+/).includes(role);
  });
}

// Turn any login error into a clear message for the user.
export function friendlyError(err) {
  const code = String(err?.code || "");
  switch (code) {
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Incorrect email or password.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/missing-password":
      return "Please enter your password.";
    case "auth/user-disabled":
      return "This account has been disabled. Please contact your manager.";
    case "auth/too-many-requests":
      return "Too many failed attempts. Please wait a few minutes and try again.";
    case "auth/network-request-failed":
    case "unavailable":
      return "Network error. Check your internet connection and try again.";
    case "permission-denied":
      return "Permission denied by the Firestore security rules. Check the rules (see README).";
    case "auth/email-already-in-use":
      return "An account with this email already exists.";
    case "auth/weak-password":
      return "Password is too weak. Use at least 6 characters.";
    case "rcm/no-profile":
      return "Your account is not set up in this system yet. Ask your manager to register you.";
    case "rcm/inactive":
      return "Your account has been disabled. Please contact your manager.";
    case "rcm/bad-role":
      return "Your account has an invalid role. Ask your manager to fix it.";
    case "rcm/forbidden":
      return "You do not have permission to open that page.";
  }
  if (code.includes("api-key")) {
    return "Firebase is not configured correctly. Check js/firebase-config.js.";
  }
  return "Something went wrong: " + (err?.message || "unknown error");
}
