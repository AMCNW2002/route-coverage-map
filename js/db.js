// All Firestore reads/writes for the app live in this file.
// Other modules must import functions from here, never use Firestore directly.

import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { app } from "./firebase-config.js";

const db = getFirestore(app);

// ---------- Users ----------

// Read users/{uid}. Returns { uid, ...data } or null if the doc does not exist.
export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? { uid, ...snap.data() } : null;
}

// All user profiles, sorted by name. (Manager only, enforced by rules.)
export async function listUsers() {
  const snap = await getDocs(collection(db, "users"));
  return snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
}

// Create users/{uid} for a newly registered account.
export async function createUserProfile(uid, { name, email, role, createdBy }) {
  await setDoc(doc(db, "users", uid), {
    name,
    email,
    role,
    active: true,
    createdAt: serverTimestamp(),
    createdBy
  });
}

export async function updateUserRole(uid, role, updatedBy) {
  await updateDoc(doc(db, "users", uid), { role, updatedAt: serverTimestamp(), updatedBy });
}

export async function setUserActive(uid, active, updatedBy) {
  await updateDoc(doc(db, "users", uid), { active, updatedAt: serverTimestamp(), updatedBy });
}

// ---------- Routes ----------
// routes/{id} = { name, color, locations: [{name, lat, lng}],
//                 territory: null | JSON string, territoryEdited, updatedAt, updatedBy }

// Live list of all routes. onChange(routes) runs now and on every change.
// Returns an unsubscribe function.
export function watchRoutes(onChange, onError) {
  return onSnapshot(
    collection(db, "routes"),
    (snap) => onChange(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onError
  );
}

export async function createRoute({ name, color, locations }, uid) {
  const ref = await addDoc(collection(db, "routes"), {
    name,
    color,
    locations,
    territory: null,
    territoryEdited: false,
    updatedAt: serverTimestamp(),
    updatedBy: uid
  });
  return ref.id;
}

// Updates name/color/locations only; territory fields are left as they are.
export async function updateRoute(id, { name, color, locations }, uid) {
  await updateDoc(doc(db, "routes", id), {
    name,
    color,
    locations,
    updatedAt: serverTimestamp(),
    updatedBy: uid
  });
}

export async function deleteRoute(id) {
  await deleteDoc(doc(db, "routes", id));
}

// Import (backup restore): routes with an id overwrite that doc, others get a new id.
export async function importRoutes(routes, uid) {
  for (let i = 0; i < routes.length; i += 400) { // Firestore batch limit is 500
    const batch = writeBatch(db);
    for (const r of routes.slice(i, i + 400)) {
      const ref = r.id ? doc(db, "routes", r.id) : doc(collection(db, "routes"));
      batch.set(ref, {
        name: r.name,
        color: r.color,
        locations: r.locations,
        territory: r.territory ?? null,
        territoryEdited: r.territoryEdited === true,
        updatedAt: serverTimestamp(),
        updatedBy: uid
      });
    }
    await batch.commit();
  }
}

// ---------- Territories ----------
// territory is a JSON string (Firestore cannot store nested arrays).

// Save automatically generated territories: [{ id, territory }]
export async function saveTerritories(updates) {
  for (let i = 0; i < updates.length; i += 400) {
    const batch = writeBatch(db);
    for (const u of updates.slice(i, i + 400)) {
      batch.update(doc(db, "routes", u.id), { territory: u.territory });
    }
    await batch.commit();
  }
}

export async function saveManualTerritory(id, territory, uid) {
  await updateDoc(doc(db, "routes", id), {
    territory,
    territoryEdited: true,
    updatedAt: serverTimestamp(),
    updatedBy: uid
  });
}

// "Reset to automatic": the next regeneration fills it again.
export async function resetTerritory(id, uid) {
  await updateDoc(doc(db, "routes", id), {
    territory: null,
    territoryEdited: false,
    updatedAt: serverTimestamp(),
    updatedBy: uid
  });
}
