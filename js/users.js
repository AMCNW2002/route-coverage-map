// users.html: register users and manage roles / active flag (manager + admin).

import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  setPersistence,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./firebase-config.js";
import { requireRole, logout, applyRoleVisibility, friendlyError, ROLES } from "./auth.js";
import { listUsers, createUserProfile, updateUserRole, setUserActive } from "./db.js";

const $ = (id) => document.getElementById(id);

// ---------- Secondary Firebase app (keeps the manager logged in) ----------
// createUserWithEmailAndPassword() signs in as the NEW user. Doing that on a
// separate app instance leaves the manager's session in the main app untouched.

let secondaryAuth = null;

async function getSecondaryAuth() {
  if (!secondaryAuth) {
    const secondaryApp = getApps().find((a) => a.name === "secondary")
      || initializeApp(firebaseConfig, "secondary");
    secondaryAuth = getAuth(secondaryApp);
    await setPersistence(secondaryAuth, inMemoryPersistence); // never saved to the browser
  }
  return secondaryAuth;
}

// Create the Auth account + users/{uid} profile. Returns the new uid.
async function registerUser({ name, email, password, role }, createdBy) {
  const auth2 = await getSecondaryAuth();
  const cred = await createUserWithEmailAndPassword(auth2, email, password);
  try {
    // Written by the MANAGER (main app session), so the rules allow it.
    await createUserProfile(cred.user.uid, { name, email, role, createdBy });
  } catch (err) {
    // Profile failed: remove the new Auth account so the email can be reused.
    await deleteUser(cred.user).catch(() => {});
    throw err;
  } finally {
    await signOut(auth2).catch(() => {});
  }
  return cred.user.uid;
}

// ---------- Page ----------

const me = await requireRole(["manager", "admin"]);

$("user-name").textContent = me.name;
$("user-role").textContent = me.role;
$("user-role").classList.add(`role-${me.role}`);
$("logout-btn").addEventListener("click", () => logout());
applyRoleVisibility(me.role);
document.body.classList.remove("auth-pending");
$("loading").hidden = true;

function showMsg(box, text, type = "error") {
  box.textContent = text;
  box.className = `alert alert-${type}`;
  box.hidden = false;
}

// ---------- Register form ----------

const form = $("register-form");
const registerMsg = $("register-msg");
const registerBtn = $("register-btn");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  registerMsg.hidden = true;

  const data = {
    name: $("reg-name").value.trim(),
    email: $("reg-email").value.trim().toLowerCase(),
    password: $("reg-password").value,
    role: $("reg-role").value
  };
  if (!data.name) return showMsg(registerMsg, "Please enter a name.");
  if (!ROLES.includes(data.role)) return showMsg(registerMsg, "Please choose a role.");

  registerBtn.disabled = true;
  registerBtn.textContent = "Creating…";
  try {
    await registerUser(data, me.uid);
    showMsg(registerMsg, `User ${data.name} (${data.email}) created as ${data.role}. Give them the temporary password.`, "info");
    form.reset();
    await loadUsers();
  } catch (err) {
    showMsg(registerMsg, friendlyError(err));
  } finally {
    registerBtn.disabled = false;
    registerBtn.textContent = "Create user";
  }
});

// ---------- Users table ----------

const tbody = $("users-body");
const usersMsg = $("users-msg");

function formatDate(ts) {
  const d = ts?.toDate ? ts.toDate() : null;
  return d ? d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";
}

async function loadUsers() {
  try {
    const users = await listUsers();
    tbody.replaceChildren(...users.map(renderRow));
    if (users.length === 0) tbody.innerHTML = '<tr><td colspan="5" class="muted">No users yet.</td></tr>';
  } catch (err) {
    showMsg(usersMsg, friendlyError(err));
  }
}

function renderRow(user) {
  const isSelf = user.uid === me.uid;
  const tr = document.createElement("tr");
  if (user.active !== true) tr.classList.add("row-inactive");

  // Name (+ "you" tag)
  const nameTd = document.createElement("td");
  nameTd.textContent = user.name || "(no name)";
  if (isSelf) {
    const tag = document.createElement("span");
    tag.className = "you-tag";
    tag.textContent = "you";
    nameTd.append(" ", tag);
  }

  const emailTd = document.createElement("td");
  emailTd.textContent = user.email || "";

  // Role dropdown (disabled for yourself)
  const roleTd = document.createElement("td");
  const select = document.createElement("select");
  select.className = "role-select";
  select.setAttribute("aria-label", `Role for ${user.email}`);
  for (const role of ROLES) {
    const opt = document.createElement("option");
    opt.value = role;
    opt.textContent = role[0].toUpperCase() + role.slice(1);
    select.append(opt);
  }
  select.value = user.role;
  select.disabled = isSelf;
  if (isSelf) select.title = "You cannot change your own role.";
  select.addEventListener("change", async () => {
    const newRole = select.value;
    select.disabled = true;
    try {
      await updateUserRole(user.uid, newRole, me.uid);
      user.role = newRole;
      showMsg(usersMsg, `${user.name} is now ${newRole}.`, "info");
    } catch (err) {
      select.value = user.role; // revert
      showMsg(usersMsg, friendlyError(err));
    } finally {
      select.disabled = false;
    }
  });
  roleTd.append(select);

  // Active toggle (disabled for yourself)
  const activeTd = document.createElement("td");
  const label = document.createElement("label");
  label.className = "switch";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = user.active === true;
  box.disabled = isSelf;
  box.setAttribute("aria-label", `Active: ${user.email}`);
  const text = document.createElement("span");
  text.textContent = box.checked ? "Active" : "Disabled";
  label.append(box, text);
  if (isSelf) label.title = "You cannot disable yourself.";
  box.addEventListener("change", async () => {
    const active = box.checked;
    if (!active && !confirm(`Disable ${user.name}? They will not be able to log in.`)) {
      box.checked = true;
      return;
    }
    box.disabled = true;
    try {
      await setUserActive(user.uid, active, me.uid);
      user.active = active;
      text.textContent = active ? "Active" : "Disabled";
      tr.classList.toggle("row-inactive", !active);
      showMsg(usersMsg, `${user.name} ${active ? "enabled" : "disabled"}.`, "info");
    } catch (err) {
      box.checked = !active; // revert
      showMsg(usersMsg, friendlyError(err));
    } finally {
      box.disabled = false;
    }
  });
  activeTd.append(label);

  const createdTd = document.createElement("td");
  createdTd.textContent = formatDate(user.createdAt);

  tr.append(nameTd, emailTd, roleTd, activeTd, createdTd);
  return tr;
}

loadUsers();
