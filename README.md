# Sri Lanka Route Coverage Mapping System

An internal web app that shows the company's delivery/sales routes on a map of Sri Lanka.
It is plain HTML/CSS/JavaScript with no build step, and it uses Firebase (Auth + Firestore) for login and data.

> Company route data is stored in Firestore only. It is never committed to this repo.

---

## Run locally

1. Install VS Code and the **Live Server** extension (by Ritwick Dey).
2. Open this folder in VS Code.
3. Right-click `index.html` and choose **Open with Live Server**.
4. The app opens at `http://127.0.0.1:5500/index.html`.

The JavaScript files are ES modules, so the app must be served over http(s). Double-clicking `index.html` (a `file://` URL) will **not** work.

---

## 1. Firebase setup (step by step)

### 1.1 Create the project
1. Go to <https://console.firebase.google.com> and sign in with a Google account.
2. Click **Create a project** (or **Add project**).
3. Enter a name, e.g. `route-coverage-map`, and click **Continue**.
4. Google Analytics is not needed. Turn it off and click **Create project**.
5. When it finishes, click **Continue**.

### 1.2 Enable Email/Password sign-in
1. In the left menu, open **Build > Authentication** and click **Get started**.
2. Open the **Sign-in method** tab.
3. Click **Email/Password**, switch on the first toggle (**Email/Password**), and leave "Email link" off.
4. Click **Save**.

### 1.3 Create the Firestore database
1. In the left menu, open **Build > Firestore Database** and click **Create database**.
2. If the console asks for an edition, choose **Standard**.
3. Location: pick one close to Sri Lanka, e.g. **asia-south1 (Mumbai)**. *You cannot change this later.*
4. Choose **Start in production mode** (everything is locked). Click **Create**.
5. Publish the security rules from [firestore.rules](firestore.rules). See [section 3](#3-security-rules-firestorerules) below.

### 1.4 Get the web config
1. Click the **gear icon** next to "Project Overview" and choose **Project settings**.
2. On the **General** tab, scroll down to **Your apps** and click the **Web** icon (`</>`).
3. Enter a nickname, e.g. `route-map-web`. Leave "Firebase Hosting" **unchecked**. Click **Register app**.
4. You will see a `firebaseConfig = { ... }` object. Copy its values into
   [js/firebase-config.js](js/firebase-config.js), replacing every `YOUR_...` placeholder.
   (You can find this again later under Project settings > Your apps > SDK setup and configuration > **Config**.)
5. Click **Continue to console**.

These config values are **not secret**. Every Firebase web app publishes them, so they are safe in a public GitHub repo. Your data is protected by Firebase Auth and the Firestore security rules.

---

## 2. Create the FIRST manager account (manual, one time)

The app has no public sign-up. After this first manager exists, they create all other users from inside the app (Phase 3).

**Step A: create the login (Authentication)**
1. Open **Build > Authentication > Users** and click **Add user**.
2. Enter the manager's email and a password (at least 6 characters). Click **Add user**.
3. Copy the new user's **User UID**, a long code such as `pR3x...9Kq2`. Hovering over the row shows a copy button.

**Step B: create the profile (Firestore)**
1. Open **Build > Firestore Database > Data** and click **Start collection**.
2. Collection ID: `users`. Click **Next**.
3. Document ID: **paste the User UID** from step A. *It must match exactly.*
4. Add these fields. Names are case-sensitive.

| Field       | Type      | Value                       |
|-------------|-----------|-----------------------------|
| `name`      | string    | e.g. `Nimal Perera`         |
| `email`     | string    | same email as in step A     |
| `role`      | string    | `manager`                   |
| `active`    | boolean   | `true`                      |
| `createdAt` | timestamp | now (pick today's date)     |

5. Click **Save**.

Now open the app and sign in with that email and password.

The `active` field must be the boolean **true**, not the text `"true"`. If it is missing or false, the app signs the user out.

---

## 3. Security rules ([firestore.rules](firestore.rules))

The rules are the **real protection**. Hidden buttons only tidy up the screen. Anyone can open the browser console and call Firestore directly, so every check that matters is enforced by these rules on Google's servers.

| Who | routes | own users doc | other users docs |
|---|---|---|---|
| viewer (active) | read | read | none |
| admin (active) | read, create, update, delete | read | none |
| manager (active) | read, create, update, delete | read, update (name and email only, **not own role or active**) | read, create, update, delete |
| disabled, or no profile | none | read (so the app can show "account disabled") | none |
| not signed in | none | none | none |

Everything else is denied. The rules also check that data is well formed: route names are 1–80 characters, colours must be `#rrggbb`, there are at most 500 locations, the role must be manager, admin or viewer, and no unknown fields are allowed.

### Publish the rules
1. Open **Firebase console > Firestore Database > Rules**.
2. Delete everything in the editor.
3. Open [firestore.rules](firestore.rules) in VS Code, copy **all** of it and paste it into the editor.
4. Click **Publish**. Changes take effect within about a minute.

Publish again whenever `firestore.rules` changes. The console keeps a history of earlier versions on the left of the Rules tab.

### Test them with the Rules Playground
The Playground runs a pretend request against your real data without changing anything.

1. On the **Rules** tab, click **Rules Playground** (top right of the editor).
2. Fill in:
   - **Simulation type:** `get`, `create`, `update` or `delete`.
   - **Location:** a document path, e.g. `routes/test1` or `users/<some UID>`.
   - **Authenticated:** switch **on**, choose provider `password`, and paste a **real user's UID** from Authentication > Users. The rules read that user's `users/{uid}` document, so the UID must exist.
   - For `create` and `update`, click **Build document** and add fields, e.g. `name` (string) `Test`, `color` (string) `#e6194b`, `locations` (array, empty), `territory` (null), `territoryEdited` (boolean) `false`.
3. Click **Run**. You will see **Simulated read/write allowed** (green) or **denied** (red), and the rule line that decided is highlighted.

Try at least these:

| Simulation | Location | User | Expected |
|---|---|---|---|
| get | `routes/test1` | viewer | allowed |
| create | `routes/test1` (valid document) | viewer | **denied** |
| create | `routes/test1` (valid document) | admin | allowed |
| create | `routes/test1` with `color` = `red` | admin | **denied** (invalid colour) |
| get | `users/<manager UID>` | viewer | **denied** |
| update | `users/<own UID>` with `role` = `manager` | admin | **denied** |
| update | `users/<own UID>` with `role` = `viewer` | manager | **denied** (own role) |
| update | `users/<another UID>` with `role` = `admin` | manager | allowed |
| get | `routes/test1` | a user with `active: false` | **denied** |
| get | `routes/test1` | Authenticated **off** | **denied** |

For `update`, the Playground merges your fields into the existing document, so the path must point to a document that really exists.

---

## 4. Authorized domains (Firebase Auth)

Firebase Auth only fully trusts web pages served from listed domains. Add both places this app runs:

1. Open **Firebase console > Authentication > Settings** tab **> Authorized domains**.
2. Click **Add domain** and enter `127.0.0.1` (for VS Code Live Server). `localhost` is already listed by default.
3. Click **Add domain** again and enter your GitHub Pages domain, `USERNAME.github.io`, where USERNAME is your GitHub user or organisation name. Enter the domain only: no `https://`, no repo name and no slash.

**Optional hardening: restrict the API key.** In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), select the same project, then open **APIs & Services > Credentials** and the **Browser key (auto created by Firebase)**. Under **Application restrictions**, choose **Websites** and add `https://USERNAME.github.io/*`, `http://127.0.0.1:5500/*` and `http://localhost:5500/*`, then save. Other websites can then no longer use your key. Test login straight afterwards; if it breaks, remove the restriction again.

---

## 5. Deploy to GitHub Pages

The repo is **public**, which is fine: it holds only code and the public country boundary. Company routes live in Firestore and are protected by the rules. `.gitignore` blocks exported backups (`routes-backup-*.json`) from being committed by accident.

1. On GitHub, create a new **public** repository, e.g. `route-coverage-map`, with no README.
2. In VS Code, open a terminal in this folder and run:
   ```
   git init
   git add .
   git commit -m "Route Coverage Map"
   git branch -M main
   git remote add origin https://github.com/USERNAME/route-coverage-map.git
   git push -u origin main
   ```
3. On GitHub, open the repo's **Settings > Pages**. Under **Build and deployment**, choose **Source: Deploy from a branch**, then **Branch: main**, **Folder: / (root)**, and click **Save**.
4. After 1–2 minutes the site is live at `https://USERNAME.github.io/route-coverage-map/`.
5. Make sure `USERNAME.github.io` is in the Firebase authorized domains (section 4).

To update the site later, run `git add .`, `git commit -m "..."` and `git push`. Pages redeploys automatically.
All links in the app are relative, so it works both at `127.0.0.1:5500/` and under `/route-coverage-map/`. The empty `.nojekyll` file tells GitHub Pages to serve the files as they are.

---

## 6. Final checklist

Use 3 test accounts: **manager**, **admin** and **viewer**. Run the checks on the GitHub Pages URL, and locally if you like.

**Login**
- [ ] Wrong password shows "Incorrect email or password".
- [ ] A user with `active: false` is refused with "account has been disabled".
- [ ] An Auth user without a `users` document is refused with "not set up in this system".
- [ ] With no internet, the app shows "Network error".
- [ ] After login, an account card appears. Clicking it while still signed in opens the map directly; after Logout it asks for the password with the email filled in.
- [ ] The browser offers to save the password, and autofills it next time.
- [ ] Opening `app.html` or `users.html` while logged out sends you back to the login page.

**Roles and users**
- [ ] Manager: sees the Users link, can register a user and stays logged in afterwards.
- [ ] Manager: can change another user's role and disable or enable them. Their own row is locked.
- [ ] Admin: sees the Users link and can register users and change roles. Can add, edit and delete routes.
- [ ] Viewer: sees the map, routes and territories only. No Add, Edit, Delete, Import, Regenerate or territory buttons. Export works.
- [ ] Changing a user's role takes effect at their next page load or login.

**Routes**
- [ ] Place search returns Sri Lankan results. **Pin on map** works and refuses the sea.
- [ ] Reordering, removing and renaming locations works, and the route saves.
- [ ] Each route shows numbered markers and a line, following roads when OSRM is on and straight otherwise.
- [ ] Deleting a route asks for confirmation.
- [ ] Export downloads a JSON file. Import of that file (manager only) restores the routes.
- [ ] A change made in one browser appears in another without reloading.

**Territories**
- [ ] The whole island is covered by route colours with no gaps, no overlaps and no border lines. Areas with no routes are light gray.
- [ ] Clicking a territory selects the route, shows a popup and dims the others. **View all routes** restores them.
- [ ] Saving or deleting a route regenerates the territories.
- [ ] A location shared by two routes shows the yellow warning, and the first route keeps it.
- [ ] **Edit territory**, then **Save territory**, keeps the edit when other routes change. **Reset to automatic** restores the automatic shape.

**Security: viewers cannot write, even from the browser console**

Log in as the **viewer**, open `app.html`, press **F12**, open the **Console** tab, paste this and press Enter. Chrome may first ask you to type `allow pasting`.

```js
// Rules test: run while logged in as a VIEWER. Every line should say "blocked".
const fs = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js");
const { getAuth } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");
const { app } = await import(new URL("js/firebase-config.js", location.href).href);
const db = fs.getFirestore(app);
const uid = getAuth(app).currentUser.uid;
const tryIt = async (label, fn) => {
  try { await fn(); console.log("❌ ALLOWED:", label, "- check your rules!"); }
  catch (e) { console.log("✅ blocked:", label, `(${e.code})`); }
};
await tryIt("create a route", () => fs.addDoc(fs.collection(db, "routes"),
  { name: "RULES TEST - delete me", color: "#ff0000", locations: [], territory: null, territoryEdited: false }));
const someRoute = (await fs.getDocs(fs.collection(db, "routes"))).docs[0];
if (someRoute) await tryIt("edit a route", () => fs.updateDoc(someRoute.ref, { name: someRoute.data().name }));
await tryIt("delete a route", () => fs.deleteDoc(fs.doc(db, "routes", "rules-test-does-not-exist")));
await tryIt("make myself manager", () => fs.updateDoc(fs.doc(db, "users", uid), { role: "manager" }));
await tryIt("read all users", () => fs.getDocs(fs.collection(db, "users")));
await tryIt("write another collection", () => fs.setDoc(fs.doc(db, "settings", "x"), { a: 1 }));
```

- [ ] All 6 lines say **✅ blocked (permission-denied)**. A blocked test route may flash in the list for a moment before Firestore rejects it; that is normal.
- [ ] As an **admin**, "make myself manager" and "write another collection" are blocked. The others are allowed because admins may edit routes and manage users; delete the "RULES TEST" route afterwards.

---

## Sri Lanka boundary data

`data/sri-lanka.geojson` is the **real national boundary** published by the Survey Department of Sri Lanka and distributed by OCHA. It is already in the repo. It is public reference data, not company data.

**Where it comes from**
- **Dataset:** *Sri Lanka – Subnational Administrative Boundaries* (OCHA COD-AB) on HDX:
  <https://data.humdata.org/dataset/cod-ab-lka>
- **Download:** `lka_admin_boundaries.geojson.zip` (about 130 MB zip)
- **File used:** `lka_admin0.geojson`. This is **admin level 0**, the country outline (11.8 MB, about 279,000 points).
- **Source:** Survey Department of Sri Lanka, valid on 2022-08-16.
- **License:** CC BY-IGO. Credit "OCHA / Survey Department of Sri Lanka".

**How it was reduced for the web**
- Simplified once with Douglas-Peucker at a tolerance of 0.0005° (about 55 m).
- Islets smaller than 0.05 km² were removed. The Jaffna islands, Mannar and other larger islands are kept.
- Coordinates were rounded to 5 decimals (about 1 m).
- Result: 74 polygons, about 6,000 points, 114 KB. The total area is 66,324 km², close to the official 66,040 km².

`js/map.js` also simplifies with Turf at load time if the file has more than 20,000 points. A different file still works, but avoid loading the raw 11.8 MB file, because it is slow.

**Alternative source:** geoBoundaries `gbOpen/LKA/ADM1` (provinces, from OpenStreetMap, ODbL): <https://www.geoboundaries.org/countryDownloads.html>. If you use a file with several features, the app merges them into one outline.
Avoid geoBoundaries `gbOpen/LKA/ADM0`. It is very coarse (629 points) and its source is unclear.

---

## How login works

- **Saved account cards.** After a successful login, the account's uid, name, email and role are saved in this browser's `localStorage` under the key `rcm_accounts`. Passwords are not saved.
- **Clicking a card.** If this browser still has a valid Firebase session for that user, the app opens directly. Otherwise the password form appears with the email already filled in.
- **Removing a card (×).** This removes the card from this device only. If that account is the one currently signed in here, it is also signed out.
- **Password managers.** The form uses `autocomplete="username"` and `autocomplete="current-password"`, so Chrome, Edge and Firefox can save and autofill the password.
- **Saving passwords with the cards.** This is prepared but disabled on purpose. To enable it, search for `TODO (saved passwords)` in [js/accounts.js](js/accounts.js) and [index.html](index.html), and read the warning there first.
- **Profile check on every login.** The app reads `users/{uid}`. If the document is missing, or `active` is not `true`, the user is signed out and sees an error.
- **Session persistence.** Sessions use `browserLocalPersistence`, so a user stays signed in until they click Logout.

---

## User management (users.html, manager + admin)

Open it from the **Users** link in the top bar. Only managers see this link, and anyone else who opens `users.html` is sent back to the login page.

- **Register user:** enter a name, email, temporary password (at least 6 characters) and role. Give the new user their email and temporary password yourself.
- **How the manager stays logged in:** creating an Auth account with the client SDK normally signs you in as the new user. The app avoids this by creating the account on a second, in-memory Firebase app instance and signing that instance out straight away. The manager's own session never changes.
- **Profile creation:** the manager's session then writes `users/{uid}` = `{ name, email, role, active: true, createdAt, createdBy }`. If that write fails, the new Auth account is deleted again so the email can be reused.
- **Changing roles:** use the dropdown in the table. The change applies the next time that user loads a page.
- **Disabling users:** use the Status checkbox. A disabled user is refused at the next login or page load. A manager cannot change their own role or disable themselves; the page blocks this and so do the rules.

### Why users are disabled, not deleted
The Firebase **client** SDK used by this website can only delete the account that is currently signed in. Deleting *other* users needs the Firebase **Admin SDK** on a server, such as Cloud Functions, and this project deliberately has no server. So the app sets `active: false` instead, and the user can no longer use the app.

To remove someone completely:
1. In the Firebase console, open **Authentication > Users**, click the row's **⋮** menu and choose **Delete account**. You can also choose **Disable account**, which blocks the login itself.
2. In **Firestore > users**, delete their document.

The email address stays "in use" until the Auth account is deleted. To give a disabled person access again, re-enable them in the table rather than registering them again.

---

## Routes (app.html sidebar)

Each route is stored as `routes/{id}` = `{ name, color, locations: [{name, lat, lng}], territory: null, territoryEdited: false, updatedAt, updatedBy }`.

- **List:** shows each route with its color, name and number of locations. Click a route to zoom to it; the other routes are dimmed, and its stops and Edit/Delete buttons appear. Click **View all routes** to show everything again. Clicking a marker or line on the map also selects that route.
- **Add/Edit (managers and admins):**
  - **Name:** must be unique.
  - **Color:** the first unused color from the 20-color palette is suggested, or you can pick a custom one. You are warned if another route already uses that color.
  - **Locations:** these are kept in visit order. Use ▲/▼ to reorder, × to remove, and click a name to rename it.
- **Adding a location:**
  - **Search:** type a place name and pick one of up to 5 results. Results come from Nominatim and are limited to Sri Lanka.
  - **Not found:** click **Pin on map** and then click the island. Points outside Sri Lanka are refused. The pin uses the name typed in the search box, or "Location N".
  - **Never geocoded twice:** each location is saved with its own lat/lng, so it is never looked up again.
- **Delete:** asks for confirmation first.
- **Live updates:** the list updates live when another user changes routes.
- **Road paths:** with **Show road paths (OSRM)** ticked, lines follow real roads using the public OSRM demo server. Requests are sent at most 1 per second and cached for the browser session. If OSRM fails, or a route has more than 100 stops, a straight line is drawn instead. Untick it to always use straight lines.
- **Backup:**
  - **Export JSON** (everyone) downloads all routes.
  - **Import JSON** (managers only) checks the whole file first and imports nothing if anything is invalid. It then asks for confirmation: routes with the same `id` are overwritten, routes without an `id` are added, and other routes are left alone.

---

## Territories ([js/territory.js](js/territory.js))

Each route's territory is a **coverage area around the route's shops**, in the route's colour. Everything outside the coverage is the normal map. There are no border lines, and the fill is see-through (`fillOpacity: 0.5`) so road names and town labels stay readable. All settings are in `TERRITORY_CONFIG` at the top of `territory.js`.

**Shop coverage (default, `method: "shop-buffer"`)**
1. Draw a circle of `bufferKm` (default **3 km**) around every shop. Shops at the same place share one circle.
2. Merge the circles of the route into one shape, and clip it to the coastline.
3. Where two routes overlap, the route listed first keeps the shared area. Manually edited territories always win.
4. The shape is smoothed by about 30 m (`shapeSimplifyTolerance`), so it stays small in Firestore.

This works for any number of shops and does not depend on the order of the stops, so routes with hundreds of shops (and imported lists in A–Z order) get coverage too. The work pauses between routes so the page never freezes. With 25 routes and about 2,400 shops it takes about 3 seconds.

**Road coverage (optional, `method: "road-buffer"`)**

Only useful when the stops are in driving order and a route has at most 100 stops (the OSRM limit). It is heavy for long routes and can make the page unresponsive.
1. Get the route's **actual road path** from OSRM, through all stops in order. A loop that ends where it starts comes back to the start. The path is cached for the browser session.
2. Smooth the line by about 11 m (`turf.simplify`). This makes the next step faster without changing the result.
3. **`turf.buffer`** the line by `bufferKm` (default **3 km on each side**).
4. Clip the strip to the coastline (`turf.intersect`), so there is no coverage over the sea.
5. Where two routes' strips overlap, the route listed first keeps the shared area. Manually edited territories always win.

A route with one location gets a circle with a radius of `bufferKm`. If OSRM can't be reached, that route's territory is **not changed**, the sidebar says so, and you can try **Regenerate territories** later. It never falls back to a large polygon.

Example: the Karapitiya delivery loop (about 147 km of road) gives about **537 km²** of coverage with the 3 km setting (about 202 km² with 1 km), which is 0.8 % of Sri Lanka.

**Why the map used to show huge coloured areas:** the earlier method (below) splits the *whole island* between routes, and a gray layer was drawn over every uncovered part of the island. That is now off. Each stored territory carries a `method` tag, so when a manager or admin opens the map, territories made with the old method, or with a different `bufferKm`, are regenerated automatically. Manually edited territories are kept; use **Reset to automatic** to switch them over.

**Whole-island split (optional, `method: "voronoi"`, the old behaviour)**

To use it, set `method: "voronoi"`, `fillOpacity: 0.8` and `showUncovered: true`.
1. All locations of all automatic routes are collected, in sidebar order (alphabetical).
2. `turf.voronoi` splits the area around Sri Lanka into one cell per location.
3. All cells of the same route are merged with `turf.union`.
4. Each route's shape is clipped to the coastline with `turf.intersect`.
5. Any area claimed by a manually edited territory is cut out with `turf.difference`.

The result has **no gaps and no overlaps**: wherever routes have locations, the whole island is covered. If the **same coordinate** is used in two routes, the route listed first keeps it, and a yellow warning in the sidebar lists the conflicts. This warning only appears with this method.

**Markers:** the first stop is shown as **S** (start) and the last as **F** (finish). When a route ends where it starts (a loop), a single **S/F** marker is shown. Stops in between have no marker on the map (only while editing a route); set `SHOW_STOP_NUMBERS = true` in `js/routes.js` to show them always.

Territories are regenerated automatically after every route save, delete or import. Only changed territories are written. Managers and admins also have a **Regenerate territories** button.

**Viewing**
- Click a territory to select its route. A popup shows its name, and all other territories are dimmed.
- **View all routes** shows everything again.

**Manual editing (managers and admins)**
1. Select a route and click **Edit territory**. An editable copy of its shape appears. It is simplified to about 200 m so there are not too many points to handle.
2. Drag points to reshape it. Drag a middle point to add a corner, and right-click a point to remove it.
3. Click **Save territory**. The shape is trimmed to the coastline and to other manual territories, and saved with `territoryEdited: true`. The automatic territories then adjust around it.
4. Manually edited territories are **kept** when territories are regenerated.
5. **Reset to automatic** removes the manual edit and the territory is regenerated.

**Storage:** Firestore cannot store nested arrays, so `territory` is saved as a JSON string (`JSON.stringify(geometry)`), rounded to 5 decimals (about 1 m). A territory is typically 5–80 KB, well below Firestore's 1 MB document limit.

### Nominatim usage policy
The free Nominatim service allows **at most 1 request per second** and asks every app to identify itself. Browsers do not allow JavaScript to set the `User-Agent` header, so this app relies on the browser's automatic `Referer` header. You can also add a contact email: set `NOMINATIM_EMAIL` in [js/geocode.js](js/geocode.js) to a company address such as an IT team mailbox. Searches wait 600 ms after typing stops, go through a 1.1-second queue, and searches you have typed past are skipped.

### Hiding buttons by role
Any element with a `data-requires-role` attribute is shown only to the listed roles, for example `data-requires-role="manager admin"`. `applyRoleVisibility()` in [js/auth.js](js/auth.js) handles this. Viewers never see add/edit/delete buttons. This is cosmetic only; the Firestore rules (Phase 6) do the real blocking.

---

### Security note
The Firebase web config is public, so anyone could technically create an Auth account through Firebase's API. Such an account has **no** `users/{uid}` document, so this app refuses it, and the Firestore rules (Phase 6) give it no access to data.

---

## Project status
- [x] Phase 1: Firebase setup and login
- [x] Phase 2: Sri Lanka map
- [x] Phase 3: User management
- [x] Phase 4: Route management
- [x] Phase 5: Territory polygons
- [x] Phase 6: Security rules and deploy
