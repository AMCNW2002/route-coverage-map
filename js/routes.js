// Routes: sidebar list, add/edit form, drawing routes on the map, JSON backup.
// Leaflet (L) and Turf (turf) are globals from CDN <script> tags.

import {
  watchRoutes, createRoute, updateRoute, deleteRoute, importRoutes,
  saveTerritories, saveManualTerritory, resetTerritory
} from "./db.js";
import { searchPlaces } from "./geocode.js";
import { canEdit, friendlyError } from "./auth.js";
import { getSriLankaBoundary, fitSriLanka, whenBoundaryReady } from "./map.js";
import {
  initTerritories, renderTerritories, highlightTerritory, collectPoints, territoryUpdates,
  clipManualTerritory, stringifyTerritory, isManual, parseTerritory,
  startTerritoryEdit, finishTerritoryEdit, cancelTerritoryEdit, isEditingTerritory,
  needsUpdate, territoryLabel, TERRITORY_CONFIG
} from "./territory.js";

// 20 solid, clearly different colors (no grays/white: gray = "not covered").
export const PALETTE = [
  "#e6194b", "#3cb44b", "#4363d8", "#f58231", "#911eb4",
  "#42d4f4", "#f032e6", "#bfef45", "#469990", "#9a6324",
  "#800000", "#808000", "#000075", "#ffe119", "#dcbeff",
  "#aaffc3", "#fabed4", "#ffd8b1", "#b8860b", "#2e8b57"
];

// OSRM public demo server (road paths). Fair use: max 1 request/second.
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving/";
const OSRM_MAX_POINTS = 100;
const ROAD_PREF_KEY = "rcm_road_paths";     // localStorage: "on" / "off"
const ROAD_CACHE_KEY = "rcm_road_cache";    // sessionStorage: cached road paths

// Rough Sri Lanka box, used to validate imported coordinates.
const SL_BOX = { minLat: 5.5, maxLat: 10.5, minLng: 79.0, maxLng: 82.5 };

let map = null;
let me = null;
let routes = [];          // all routes, sorted by name
let selectedId = null;    // selected route id, null = "view all"
let editing = null;       // draft { id|null, name, color, locations } while the form is open
let pinMode = false;
const layers = new Map(); // routeId -> { group, line, markers, key }
let draftGroup = null;
let territoryEditId = null; // route whose territory is being edited
let firstSnapshot = true;
const roadCache = loadRoadCache();
const roadTried = new Set(); // paths requested this session (pending or failed)

const $ = (id) => document.getElementById(id);
let el = {}; // DOM elements, filled in initRoutes()

// ====================================================================
// Start
// ====================================================================

export function initRoutes(mapInstance, profile) {
  map = mapInstance;
  me = profile;
  el = {
    listView: $("list-view"), list: $("route-list"), routesMsg: $("routes-msg"),
    addBtn: $("add-route-btn"), roadToggle: $("road-paths-toggle"),
    exportBtn: $("export-btn"), importBtn: $("import-btn"), importFile: $("import-file"),
    form: $("route-form"), formTitle: $("form-title"), formMsg: $("form-msg"),
    name: $("route-name"), palette: $("color-palette"), colorInput: $("route-color"),
    colorNote: $("color-note"), locList: $("loc-list"), search: $("loc-search"),
    results: $("search-results"), searchStatus: $("search-status"),
    pinBtn: $("pin-btn"), pinBanner: $("pin-banner"), pinText: $("pin-text"),
    pinCancel: $("pin-cancel"), saveBtn: $("save-btn"), cancelBtn: $("cancel-btn"),
    territoryWarn: $("territory-warn"), territoryStatus: $("territory-status"), regenBtn: $("regen-btn")
  };

  initTerritories(map, {
    boundaryReady: whenBoundaryReady(),
    select: (id) => selectRoute(id, { fit: false })
  });
  el.regenBtn.addEventListener("click", regenerate);

  // List view
  el.addBtn.addEventListener("click", () => openForm(null));
  el.exportBtn.addEventListener("click", exportRoutes);
  el.importBtn.addEventListener("click", () => el.importFile.click());
  el.importFile.addEventListener("change", handleImportFile);
  el.roadToggle.checked = localStorage.getItem(ROAD_PREF_KEY) !== "off";
  el.roadToggle.addEventListener("change", () => {
    localStorage.setItem(ROAD_PREF_KEY, el.roadToggle.checked ? "on" : "off");
    redrawMap();
  });

  // Form
  el.form.addEventListener("submit", saveForm);
  el.cancelBtn.addEventListener("click", closeForm);
  el.name.addEventListener("input", () => { editing.name = el.name.value; });
  el.colorInput.addEventListener("input", () => setDraftColor(el.colorInput.value));
  el.search.addEventListener("input", onSearchInput);
  el.search.addEventListener("keydown", onSearchKey);
  el.pinBtn.addEventListener("click", () => (pinMode ? exitPinMode() : enterPinMode()));
  el.pinCancel.addEventListener("click", exitPinMode);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pinMode) exitPinMode(); });

  // Live data from Firestore
  watchRoutes(
    (list) => {
      routes = list.map(normalizeRoute).sort(byName);
      if (selectedId && !routes.some((r) => r.id === selectedId)) selectedId = null;
      if (editing?.id && !routes.some((r) => r.id === editing.id)) {
        showMsg(el.formMsg, "This route was deleted by another user. Cancel to go back.");
      }
      if (territoryEditId && !routes.some((r) => r.id === territoryEditId)) {
        cancelTerritoryEdit();
        territoryEditId = null;
      }
      renderList();
      redrawMap();
      renderTerritories(routes, editing ? null : selectedId);
      renderConflicts();

      if (firstSnapshot) {
        // Start zoomed to the routes (not the whole island) when there are any.
        const all = routes.flatMap((r) => r.locations);
        if (all.length) fitLocations(all);
        // Fill in missing territories, or replace ones made with an older
        // method (e.g. the old whole-island Voronoi areas).
        if (canEdit(me.role) && routes.some(needsUpdate)) regenerate();
      }
      firstSnapshot = false;
    },
    (err) => showMsg(el.routesMsg, friendlyError(err))
  );
}

// ====================================================================
// Helpers
// ====================================================================

function normalizeRoute(r) {
  const locations = Array.isArray(r.locations)
    ? r.locations.filter((l) => l && Number.isFinite(l.lat) && Number.isFinite(l.lng))
    : [];
  return { ...r, name: String(r.name || "(unnamed)"), color: safeColor(r.color), locations };
}

function byName(a, b) {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

function safeColor(c) {
  return /^#[0-9a-f]{6}$/i.test(c || "") ? c.toLowerCase() : PALETTE[2];
}

// Black or white number text, whichever is readable on the color.
function textColorFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111827" : "#ffffff";
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Darker shade of a color, so route lines stand out on their own territory.
function darken(hex, amount = 0.35) {
  const [r, g, b] = [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount)));
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

// True while a form or territory edit is open (other actions are blocked).
function busy() {
  return editing !== null || isEditingTerritory();
}

const round6 = (n) => Math.round(n * 1e6) / 1e6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// First palette color no other route uses.
function suggestColor(excludeId) {
  const used = new Set(routes.filter((r) => r.id !== excludeId).map((r) => r.color));
  return PALETTE.find((c) => !used.has(c)) || PALETTE[routes.length % PALETTE.length];
}

function isInSriLanka(lat, lng) {
  const boundary = getSriLankaBoundary();
  return boundary ? turf.booleanPointInPolygon(turf.point([lng, lat]), boundary) : true;
}

function showMsg(box, text, type = "error") {
  box.textContent = text;
  box.className = `alert alert-${type}`;
  box.hidden = false;
}

function smallButton(text, title, onClick, extraClass = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `icon-btn ${extraClass}`.trim();
  b.textContent = text;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", onClick);
  return b;
}

// ====================================================================
// Sidebar list
// ====================================================================

function renderList() {
  const items = [makeViewAllItem(), ...routes.map(makeRouteItem)];
  if (routes.length === 0) {
    const li = document.createElement("li");
    li.className = "muted route-empty";
    li.textContent = canEdit(me.role) ? "No routes yet. Click “+ Add route”." : "No routes yet.";
    items.push(li);
  }
  el.list.replaceChildren(...items);
}

function makeViewAllItem() {
  const li = document.createElement("li");
  li.className = "route-item" + (selectedId === null ? " selected" : "");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "route-row";
  btn.innerHTML = '<span class="swatch swatch-all"></span><span class="route-name">View all routes</span>';
  const count = document.createElement("span");
  count.className = "route-count";
  count.textContent = String(routes.length);
  btn.append(count);
  btn.addEventListener("click", viewAll);
  li.append(btn);
  return li;
}

function makeRouteItem(r) {
  const li = document.createElement("li");
  li.className = "route-item" + (r.id === selectedId ? " selected" : "");

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "route-row";
  const swatch = document.createElement("span");
  swatch.className = "swatch";
  swatch.style.background = r.color;
  const name = document.createElement("span");
  name.className = "route-name";
  name.textContent = r.name;
  const count = document.createElement("span");
  count.className = "route-count";
  count.textContent = String(r.locations.length);
  count.title = `${r.locations.length} location(s)`;
  btn.append(swatch, name, count);
  btn.addEventListener("click", () => selectRoute(r.id));
  li.append(btn);

  // Details for the selected route
  if (r.id === selectedId) {
    const detail = document.createElement("div");
    detail.className = "route-detail";
    const ol = document.createElement("ol");
    ol.className = "route-stops";
    for (const loc of r.locations) {
      const item = document.createElement("li");
      item.textContent = loc.name;
      ol.append(item);
    }
    detail.append(ol);

    if (canEdit(me.role)) {
      const actions = document.createElement("div");
      actions.className = "button-row";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "btn btn-secondary btn-sm";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => openForm(r));
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn btn-danger btn-sm";
      del.textContent = "Delete";
      del.addEventListener("click", () => confirmDelete(r));
      actions.append(edit, del);
      edit.disabled = del.disabled = isEditingTerritory();
      detail.append(actions);
    }
    detail.append(makeTerritoryRow(r));
    li.append(detail);
  }
  return li;
}

// Returns true if the selection was accepted.
export function selectRoute(id, { fit = true } = {}) {
  if (busy()) return false; // ignore clicks while editing
  selectedId = id;
  renderList();
  applySelectionStyle();
  const r = routes.find((x) => x.id === id);
  if (fit && r) {
    map.closePopup();
    fitLocations(r.locations);
  }
  return true;
}

export function viewAll() {
  if (busy()) return;
  map.closePopup();
  selectedId = null;
  renderList();
  applySelectionStyle();
  fitLocations(routes.flatMap((r) => r.locations));
}

async function confirmDelete(r) {
  if (!confirm(`Delete route "${r.name}"?\n\nThis cannot be undone. (Use "Export JSON" first if you want a backup.)`)) return;
  try {
    await deleteRoute(r.id);
    selectedId = null;
    map.closePopup();
    regenerate(); // neighbours take over the freed area
  } catch (err) {
    showMsg(el.routesMsg, friendlyError(err));
  }
}

// ====================================================================
// Map drawing
// ====================================================================

function roadPathsOn() {
  return el.roadToggle.checked;
}

function numberIcon(n, color) {
  return L.divIcon({
    className: "stop-marker",
    html: `<span style="background:${color};color:${textColorFor(color)}">${n}</span>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11]
  });
}

// Start / finish marker: dark, larger, labelled "S", "F" or "S/F" (loop).
function endIcon(label) {
  const width = label.length > 1 ? 34 : 26;
  return L.divIcon({
    className: "stop-marker stop-marker-end",
    html: `<span>${label}</span>`,
    iconSize: [width, 26],
    iconAnchor: [width / 2, 13]
  });
}

// Saved routes show only the Start/Finish marker. Set true to also show
// numbered markers for the stops in between (they always show while editing).
const SHOW_STOP_NUMBERS = false;

const samePoint = (a, b) => a.lat.toFixed(6) === b.lat.toFixed(6) && a.lng.toFixed(6) === b.lng.toFixed(6);

// Draw one route (markers + line) into a new layer group.
function drawRoute(r, { draft = false } = {}) {
  const group = L.layerGroup().addTo(map);
  const key = coordKey(r.locations);
  const straight = r.locations.map((l) => [l.lat, l.lng]);
  let line = null;

  if (straight.length >= 2) {
    const road = !draft && roadPathsOn() ? roadCache.get(key) : null;
    line = L.polyline(road || straight, {
      color: darken(r.color),
      weight: 4,
      opacity: 0.9,
      dashArray: draft ? "6 6" : null // dashed = unsaved draft
    }).addTo(group);
    if (!draft) line.on("click", () => selectRoute(r.id, { fit: false }));
  }

  // First stop = Start, last stop = Finish. If they are the same place
  // (a delivery loop) one "S/F" marker is shown instead of two on top of each other.
  const locs = r.locations;
  const last = locs.length - 1;
  const isLoop = locs.length > 2 && samePoint(locs[0], locs[last]);
  const markers = [];
  locs.forEach((loc, i) => {
    if (isLoop && i === last) return; // drawn together with the start
    let icon = null;
    let role = "";
    if (i === 0) {
      icon = endIcon(locs.length === 1 ? "S" : isLoop ? "S/F" : "S");
      role = isLoop ? "Start / Finish: " : "Start: ";
    } else if (i === last) {
      icon = endIcon("F");
      role = "Finish: ";
    } else if (draft || SHOW_STOP_NUMBERS) {
      icon = numberIcon(i + 1, r.color); // numbered stops only while editing
    }
    if (!icon) return;
    const m = L.marker([loc.lat, loc.lng], { icon, keyboard: false, zIndexOffset: role ? 200 : 0 });
    m.bindTooltip(`<strong>${role}${i + 1}. ${escapeHtml(loc.name)}</strong><br>${escapeHtml(r.name || "New route")}`);
    if (!draft) m.on("click", () => selectRoute(r.id, { fit: false }));
    markers.push(m.addTo(group));
  });

  return { group, line, markers, key };
}

// Redraw every saved route (the route being edited is shown as a draft instead).
function redrawMap() {
  for (const l of layers.values()) l.group.remove();
  layers.clear();
  for (const r of routes) {
    if (editing && editing.id === r.id) continue;
    layers.set(r.id, drawRoute(r));
  }
  applySelectionStyle();
  if (roadPathsOn()) requestRoadPaths();
}

// Dim everything except the selected route (or everything while editing).
function applySelectionStyle() {
  for (const [id, l] of layers) {
    const dim = editing ? true : selectedId !== null && id !== selectedId;
    l.line?.setStyle({ opacity: dim ? 0.25 : 0.9 });
    l.markers.forEach((m) => {
      m.setOpacity(dim ? 0.35 : 1);
      m.setZIndexOffset(dim ? 0 : 500);
    });
    if (!dim && selectedId === id) l.line?.bringToFront();
  }
  highlightTerritory(editing ? null : selectedId);
}

function fitLocations(locs) {
  if (locs.length === 0) return fitSriLanka(map);
  if (locs.length === 1) return map.setView([locs[0].lat, locs[0].lng], 13);
  map.fitBounds(L.latLngBounds(locs.map((l) => [l.lat, l.lng])), { padding: [40, 40], maxZoom: 14 });
}

// ---------- OSRM road paths (optional; straight line is the fallback) ----------

function coordKey(locs) {
  return locs.map((l) => `${l.lng.toFixed(5)},${l.lat.toFixed(5)}`).join(";");
}

function loadRoadCache() {
  try {
    return new Map(JSON.parse(sessionStorage.getItem(ROAD_CACHE_KEY) || "[]"));
  } catch {
    return new Map();
  }
}

function saveRoadCache() {
  try {
    sessionStorage.setItem(ROAD_CACHE_KEY, JSON.stringify([...roadCache]));
  } catch {
    /* storage full: keep it in memory only */
  }
}

let osrmQueue = Promise.resolve();
let osrmLastAt = 0;

// Fetch the road path for the locations (queued, 1 request/second).
function fetchRoadPath(locs) {
  const key = coordKey(locs);
  const task = osrmQueue.then(async () => {
    if (roadCache.has(key)) return roadCache.get(key);
    const wait = osrmLastAt + 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    osrmLastAt = Date.now();

    const res = await fetch(`${OSRM_URL}${key}?overview=full&geometries=geojson`);
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    if (data.code !== "Ok" || !data.routes?.length) throw new Error(data.message || "no road route");

    const latlngs = data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    roadCache.set(key, latlngs);
    saveRoadCache();
    return latlngs;
  });
  osrmQueue = task.catch(() => {});
  return task;
}

function requestRoadPaths() {
  for (const r of routes) {
    const key = coordKey(r.locations);
    const n = r.locations.length;
    if (n < 2 || n > OSRM_MAX_POINTS || roadCache.has(key) || roadTried.has(key)) continue;
    roadTried.add(key); // don't queue twice; failed paths stay here = no retry
    fetchRoadPath(r.locations)
      .then((latlngs) => {
        roadTried.delete(key);
        const l = layers.get(r.id);
        if (l && l.key === key && l.line && roadPathsOn()) l.line.setLatLngs(latlngs);
      })
      .catch((err) => console.warn(`Road path failed for "${r.name}", using straight line:`, err.message));
  }
}

// ====================================================================
// Add / edit form
// ====================================================================

function openForm(route) {
  if (busy()) return;
  map.closePopup();
  editing = route
    ? { id: route.id, name: route.name, color: route.color, locations: route.locations.map((l) => ({ name: l.name, lat: l.lat, lng: l.lng })) }
    : { id: null, name: "", color: suggestColor(null), locations: [] };

  el.formTitle.textContent = route ? "Edit route" : "Add route";
  el.name.value = editing.name;
  el.formMsg.hidden = true;
  el.search.value = "";
  el.results.hidden = true;
  el.searchStatus.textContent = "";
  el.listView.hidden = true;
  el.form.hidden = false;

  renderPalette();
  renderLocList();
  redrawMap();   // hides the saved copy of this route, dims the others
  drawDraft();
  if (route) fitLocations(route.locations);
  el.name.focus();
}

function closeForm() {
  exitPinMode();
  editing = null;
  draftGroup?.remove();
  draftGroup = null;
  el.form.hidden = true;
  el.listView.hidden = false;
  renderList();
  redrawMap();
}

function drawDraft() {
  draftGroup?.remove();
  draftGroup = drawRoute(editing, { draft: true }).group;
}

// ---------- Color ----------

function renderPalette() {
  const buttons = PALETTE.map((c) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "palette-swatch" + (c === editing.color ? " selected" : "");
    b.style.background = c;
    b.title = c;
    b.setAttribute("aria-label", `Color ${c}`);
    b.addEventListener("click", () => setDraftColor(c));
    return b;
  });
  el.palette.replaceChildren(...buttons);
  el.colorInput.value = editing.color;

  const sameColor = routes.filter((r) => r.id !== editing.id && r.color === editing.color);
  el.colorNote.textContent = sameColor.length
    ? `Also used by: ${sameColor.map((r) => r.name).join(", ")}`
    : "";
}

function setDraftColor(color) {
  editing.color = safeColor(color);
  renderPalette();
  renderLocList();
  drawDraft();
}

// ---------- Location list ----------

function renderLocList() {
  const locs = editing.locations;
  if (locs.length === 0) {
    const li = document.createElement("li");
    li.className = "muted loc-empty";
    li.textContent = "No locations yet. Search below or pin on the map.";
    el.locList.replaceChildren(li);
    return;
  }

  el.locList.replaceChildren(...locs.map((loc, i) => {
    const li = document.createElement("li");
    li.className = "loc-item";

    const num = document.createElement("span");
    num.className = "loc-num";
    num.style.background = editing.color;
    num.style.color = textColorFor(editing.color);
    num.textContent = String(i + 1);

    const info = document.createElement("div");
    info.className = "loc-info";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "loc-name";
    input.value = loc.name;
    input.maxLength = 100;
    input.setAttribute("aria-label", `Name of location ${i + 1}`);
    input.addEventListener("input", () => { loc.name = input.value; });
    input.addEventListener("change", drawDraft); // refresh tooltips
    const coords = document.createElement("span");
    coords.className = "loc-coords";
    coords.textContent = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
    info.append(input, coords);

    const up = smallButton("▲", "Move up", () => moveLocation(i, -1));
    up.disabled = i === 0;
    const down = smallButton("▼", "Move down", () => moveLocation(i, 1));
    down.disabled = i === locs.length - 1;
    const remove = smallButton("×", "Remove location", () => removeLocation(i), "icon-btn-danger");

    li.append(num, info, up, down, remove);
    return li;
  }));
}

function addLocation(loc) {
  editing.locations.push({ name: loc.name, lat: round6(loc.lat), lng: round6(loc.lng) });
  renderLocList();
  drawDraft();
  el.search.value = "";
  el.results.hidden = true;
  el.searchStatus.textContent = `Added “${loc.name}”.`;
  const ll = L.latLng(loc.lat, loc.lng);
  if (!map.getBounds().contains(ll)) map.panTo(ll);
}

function moveLocation(i, delta) {
  const locs = editing.locations;
  [locs[i], locs[i + delta]] = [locs[i + delta], locs[i]];
  renderLocList();
  drawDraft();
}

function removeLocation(i) {
  editing.locations.splice(i, 1);
  renderLocList();
  drawDraft();
}

// ---------- Place search (Nominatim) ----------

let searchTimer = null;

function onSearchInput() {
  clearTimeout(searchTimer);
  el.results.hidden = true;
  const q = el.search.value.trim();
  if (q.length < 3) {
    el.searchStatus.textContent = q ? "Type at least 3 letters." : "";
    return;
  }
  el.searchStatus.textContent = "Searching…";
  searchTimer = setTimeout(() => runSearch(q), 600); // debounce
}

async function runSearch(q) {
  try {
    const results = await searchPlaces(q);
    if (results === null || el.search.value.trim() !== q) return; // outdated
    renderResults(results, q);
  } catch (err) {
    console.warn(err);
    el.searchStatus.textContent = "Search failed (check your internet). You can still use “Pin on map”.";
  }
}

function renderResults(results, q) {
  if (results.length === 0) {
    el.searchStatus.textContent = `No places found for “${q}”. Use “Pin on map” to place it yourself.`;
    return;
  }
  el.searchStatus.textContent = "Pick a result:";
  el.results.replaceChildren(...results.map((r) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    const strong = document.createElement("strong");
    strong.textContent = r.name;
    const small = document.createElement("span");
    small.textContent = r.label;
    b.append(strong, small);
    b.addEventListener("click", () => addLocation(r));
    li.append(b);
    return li;
  }));
  el.results.hidden = false;
}

function onSearchKey(e) {
  if (e.key === "Enter") {
    e.preventDefault(); // don't submit the route form
    if (!el.results.hidden) el.results.querySelector("button")?.click();
  } else if (e.key === "Escape") {
    el.results.hidden = true;
  }
}

// ---------- Pin on map ----------

function enterPinMode() {
  pinMode = true;
  const name = el.search.value.trim();
  el.pinText.textContent = `Click on the map to place “${name || "new location"}”.`;
  el.pinBanner.hidden = false;
  el.pinBtn.textContent = "Cancel pin";
  map.getContainer().classList.add("pin-mode");
  map.on("click", onPinClick);
}

function exitPinMode() {
  if (!pinMode) return;
  pinMode = false;
  el.pinBanner.hidden = true;
  el.pinBtn.textContent = "Pin on map";
  map.getContainer().classList.remove("pin-mode");
  map.off("click", onPinClick);
}

function onPinClick(e) {
  const { lat, lng } = e.latlng;
  if (!isInSriLanka(lat, lng)) {
    el.pinText.textContent = "That point is outside Sri Lanka. Click on the island.";
    return;
  }
  const name = el.search.value.trim() || `Location ${editing.locations.length + 1}`;
  addLocation({ name, lat, lng });
  exitPinMode();
}

// ---------- Save ----------

async function saveForm(event) {
  event.preventDefault();
  el.formMsg.hidden = true;

  const name = el.name.value.trim();
  const locations = editing.locations.map((l) => ({ name: l.name.trim(), lat: l.lat, lng: l.lng }));
  const duplicate = routes.some((r) => r.id !== editing.id && r.name.toLowerCase() === name.toLowerCase());

  if (!name) return showMsg(el.formMsg, "Please enter a route name.");
  if (duplicate) return showMsg(el.formMsg, `A route named “${name}” already exists.`);
  if (locations.length === 0) return showMsg(el.formMsg, "Add at least one location.");
  if (locations.some((l) => !l.name)) return showMsg(el.formMsg, "Every location needs a name.");

  const data = { name, color: editing.color, locations };
  el.saveBtn.disabled = true;
  el.saveBtn.textContent = "Saving…";
  try {
    let id = editing.id;
    if (id) await updateRoute(id, data, me.uid);
    else id = await createRoute(data, me.uid);
    closeForm();
    selectRoute(id, { fit: false });
    fitLocations(locations);
    regenerate(); // territories follow the new locations
  } catch (err) {
    showMsg(el.formMsg, friendlyError(err));
  } finally {
    el.saveBtn.disabled = false;
    el.saveBtn.textContent = "Save route";
  }
}

// ====================================================================
// Territories
// ====================================================================

let regenRunning = false;
let regenAgain = false;

// Recompute automatic territories and save the changed ones.
// Called after every route save/delete/import (and from the button).
async function regenerate() {
  if (!canEdit(me.role)) return;
  if (regenRunning) { regenAgain = true; return; } // run once more afterwards
  regenRunning = true;
  el.territoryStatus.textContent = "Updating territories…";
  try {
    const boundary = await whenBoundaryReady();
    const failed = TERRITORY_CONFIG.method === "road-buffer" ? await loadRoadPathsForCoverage() : [];

    // Use the CURRENT routes (they may have changed while waiting for OSRM).
    const paths = new Map();
    for (const r of routes) {
      const latlngs = roadCache.get(coordKey(r.locations));
      if (latlngs) paths.set(r.id, latlngs.map(([lat, lng]) => [lng, lat]));
    }
    const updates = await territoryUpdates(routes, boundary, paths);
    if (updates.length) await saveTerritories(updates);

    let status = updates.length
      ? `Updated ${updates.length} territor${updates.length === 1 ? "y" : "ies"}.`
      : "Territories are up to date.";
    if (failed.length) {
      status += ` Road path not available for: ${failed.join(", ")} (territory not changed, try Regenerate later).`;
    }
    el.territoryStatus.textContent = status;
  } catch (err) {
    console.error(err);
    el.territoryStatus.textContent = "";
    showMsg(el.routesMsg, `Territories could not be updated: ${friendlyError(err)}`);
  } finally {
    regenRunning = false;
    if (regenAgain) {
      regenAgain = false;
      regenerate();
    }
  }
}

// Fetch (or take from cache) the OSRM road path of every automatic route that
// needs one. Returns the names of routes whose road path could not be loaded.
async function loadRoadPathsForCoverage() {
  const failed = [];
  for (const r of routes) {
    if (isManual(r) || r.locations.length < 2) continue;
    if (r.locations.length > OSRM_MAX_POINTS) { failed.push(`${r.name} (over ${OSRM_MAX_POINTS} stops)`); continue; }
    try {
      await fetchRoadPath(r.locations); // cached by coordinates; 1 request/second
    } catch (err) {
      console.warn(`Road path failed for "${r.name}":`, err.message);
      failed.push(r.name);
    }
  }
  return failed;
}

// Warn about coordinates that appear in more than one route.
// (Only matters for the Voronoi method; the buffer methods handle overlaps themselves.)
function renderConflicts() {
  if (TERRITORY_CONFIG.method !== "voronoi") {
    el.territoryWarn.hidden = true;
    return;
  }
  const { conflicts } = collectPoints(routes);
  if (conflicts.length === 0) {
    el.territoryWarn.hidden = true;
    return;
  }
  const title = document.createElement("strong");
  title.textContent = "Same location in several routes";
  const note = document.createElement("div");
  note.textContent = "The route listed first keeps it for its territory:";
  const ul = document.createElement("ul");
  for (const c of conflicts) {
    const li = document.createElement("li");
    li.textContent = `${c.name}: kept by ${c.keptBy}, also in ${c.others.join(", ")}`;
    ul.append(li);
  }
  el.territoryWarn.replaceChildren(title, note, ul);
  el.territoryWarn.hidden = false;
}

// Territory info + buttons inside the selected route's details.
function makeTerritoryRow(r) {
  const box = document.createElement("div");
  box.className = "territory-row";

  const label = document.createElement("div");
  label.className = "small muted";
  label.textContent = "Territory: " + territoryLabel(r);
  box.append(label);
  if (!canEdit(me.role)) return box;

  const row = document.createElement("div");
  row.className = "button-row";
  const button = (text, cls, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn btn-sm ${cls}`;
    b.textContent = text;
    b.addEventListener("click", onClick);
    row.append(b);
    return b;
  };

  if (territoryEditId === r.id) {
    const hint = document.createElement("p");
    hint.className = "small muted territory-hint";
    hint.textContent = "Drag the points to reshape. Drag a middle point to add a corner; right-click a point to remove it. The shape is trimmed to the coastline when saved.";
    box.append(hint);
    button("Save territory", "btn-primary", () => saveTerritoryEdit(r));
    button("Cancel", "btn-secondary", stopTerritoryEdit);
  } else {
    const edit = button("Edit territory", "btn-secondary", () => beginTerritoryEdit(r));
    edit.disabled = !parseTerritory(r.territory) || isEditingTerritory();
    if (r.territoryEdited) {
      const reset = button("Reset to automatic", "btn-secondary", () => resetToAutomatic(r));
      reset.disabled = isEditingTerritory();
    }
  }
  box.append(row);
  return box;
}

function beginTerritoryEdit(r) {
  map.closePopup();
  if (!startTerritoryEdit(r)) {
    showMsg(el.routesMsg, "This territory cannot be edited (no territory yet, or the editing tool did not load).");
    return;
  }
  territoryEditId = r.id;
  el.addBtn.disabled = true;
  renderList();
}

function stopTerritoryEdit() {
  cancelTerritoryEdit();
  territoryEditId = null;
  el.addBtn.disabled = false;
  renderList();
}

async function saveTerritoryEdit(r) {
  const edited = finishTerritoryEdit();
  territoryEditId = null;
  el.addBtn.disabled = false;
  renderList();

  let geom;
  try {
    geom = clipManualTerritory(edited, r.id, routes, await whenBoundaryReady());
  } catch (err) {
    console.error(err);
    return showMsg(el.routesMsg, "Could not save: the edited shape is invalid (edges crossing?). Please try again.");
  }
  if (!geom) return showMsg(el.routesMsg, "Could not save: the edited shape does not cover any land.");

  try {
    await saveManualTerritory(r.id, stringifyTerritory(geom), me.uid);
    showMsg(el.routesMsg, `Territory of “${r.name}” saved. Other territories adjust around it.`, "info");
    regenerate();
  } catch (err) {
    showMsg(el.routesMsg, friendlyError(err));
  }
}

async function resetToAutomatic(r) {
  if (!confirm(`Reset the territory of "${r.name}" to automatic? The manual edit will be lost.`)) return;
  try {
    await resetTerritory(r.id, me.uid);
    regenerate();
  } catch (err) {
    showMsg(el.routesMsg, friendlyError(err));
  }
}

// ====================================================================
// JSON backup
// ====================================================================

function exportRoutes() {
  const data = {
    app: "route-coverage-map",
    version: 1,
    exportedAt: new Date().toISOString(),
    routes: routes.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      locations: r.locations.map(({ name, lat, lng }) => ({ name, lat, lng })),
      territory: r.territory ?? null,
      territoryEdited: r.territoryEdited === true
    }))
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `routes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function handleImportFile() {
  const file = el.importFile.files[0];
  el.importFile.value = ""; // allow choosing the same file again
  if (!file) return;

  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    return showMsg(el.routesMsg, "Import failed: the file is not valid JSON.");
  }
  const list = Array.isArray(parsed) ? parsed : parsed?.routes;
  if (!Array.isArray(list) || list.length === 0) {
    return showMsg(el.routesMsg, "Import failed: no routes found in the file.");
  }

  const errors = [];
  const clean = list.map((r, i) => validateImported(r, i, errors));
  if (errors.length) {
    const shown = errors.slice(0, 5).join(" ");
    return showMsg(el.routesMsg, `Import cancelled, nothing was changed. ${shown}${errors.length > 5 ? " …" : ""}`);
  }

  const overwrites = clean.filter((r) => r.id && routes.some((x) => x.id === r.id)).length;
  const ok = confirm(`Import ${clean.length} route(s)?\n\n${overwrites} existing route(s) with the same ID will be overwritten. Other routes are not touched.`);
  if (!ok) return;

  try {
    await importRoutes(clean, me.uid);
    showMsg(el.routesMsg, `Imported ${clean.length} route(s).`, "info");
    regenerate();
  } catch (err) {
    showMsg(el.routesMsg, friendlyError(err));
  }
}

// Check one imported route. Pushes readable problems into `errors`.
function validateImported(r, i, errors) {
  const label = `Route #${i + 1}:`;
  if (!r || typeof r !== "object") {
    errors.push(`${label} not an object.`);
    return null;
  }
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name) errors.push(`${label} missing name.`);
  if (name.length > 80) errors.push(`${label} name longer than 80 characters.`);
  if (Array.isArray(r.locations) && r.locations.length > 500) errors.push(`${label} more than 500 locations.`);
  if (r.id !== undefined && !(typeof r.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(r.id))) {
    errors.push(`${label} invalid id.`);
  }

  const locations = [];
  if (!Array.isArray(r.locations) || r.locations.length === 0) {
    errors.push(`${label} needs a non-empty "locations" list.`);
  } else {
    r.locations.forEach((l, j) => {
      const ok = l && typeof l.name === "string" && l.name.trim()
        && Number.isFinite(l.lat) && Number.isFinite(l.lng)
        && l.lat >= SL_BOX.minLat && l.lat <= SL_BOX.maxLat
        && l.lng >= SL_BOX.minLng && l.lng <= SL_BOX.maxLng;
      if (ok) locations.push({ name: l.name.trim(), lat: l.lat, lng: l.lng });
      else errors.push(`${label} location #${j + 1} needs a name and lat/lng inside Sri Lanka.`);
    });
  }

  return {
    id: r.id,
    name,
    color: /^#[0-9a-f]{6}$/i.test(r.color || "") ? r.color.toLowerCase() : PALETTE[i % PALETTE.length],
    locations,
    territory: typeof r.territory === "string" ? r.territory : null,
    territoryEdited: r.territoryEdited === true
  };
}
