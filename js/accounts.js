// Saved account cards for the login page, stored in this browser's localStorage.
// Only non-secret info is stored: uid, name, email, role.

const STORAGE_KEY = "rcm_accounts";

// =====================================================================
// TODO (saved passwords) — DISABLED ON PURPOSE.
// To store the password with the card and auto-submit the login form:
//   1. Set SAVE_PASSWORDS = true below.
//   2. index.html already passes the password to saveAccount() and, when a
//      card with a saved password is clicked, fills it in and submits the
//      form (search for "TODO (saved passwords)" in index.html).
// WARNING: localStorage is plain text. Anyone using this browser (or any
// script on the page) can read it. The browser's own password manager
// (which already works with this form) is the safer option.
// =====================================================================
export const SAVE_PASSWORDS = false;

// Return all saved accounts, most recently used first.
export function getAccounts() {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(list)) return [];
    return list
      .filter((a) => a && a.uid && a.email)
      .sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0));
  } catch {
    return []; // corrupted value: start fresh
  }
}

// Add or update an account card (matched by uid).
export function saveAccount({ uid, name, email, role, password = null }) {
  const others = getAccounts().filter((a) => a.uid !== uid);
  const account = {
    uid,
    name: name || email,
    email,
    role,
    password: SAVE_PASSWORDS ? password : null, // kept null unless enabled
    lastUsed: Date.now()
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify([account, ...others]));
  return account;
}

// Remove an account card.
export function removeAccount(uid) {
  const list = getAccounts().filter((a) => a.uid !== uid);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

// "Nimal Perera" -> "NP", "admin@x.com" -> "AD"
export function getInitials(nameOrEmail) {
  const words = String(nameOrEmail || "?").split("@")[0].trim().split(/\s+/);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
  return letters.toUpperCase();
}
