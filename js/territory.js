// Territory polygons: automatic generation (Voronoi), display, manual editing.
// Uses the globals turf (Turf.js), L (Leaflet) and L.PM (Leaflet-Geoman).
// No Firestore here: callers save results through db.js.

export const TERRITORY_CONFIG = {
  // "shop-buffer": a circle of bufferKm around every shop, merged per route.
  //                Fast, works for any number of shops and any shop order.
  // "road-buffer": strip around the route's OSRM road path (max 100 stops,
  //                stops must be in driving order, heavy for long routes).
  // "voronoi":     split the whole island between routes (old Phase 5 behaviour;
  //                this is what produced the very large colored regions).
  method: "shop-buffer",
  bufferKm: 3,               // radius around each shop (shop-buffer) or each side of the road (road-buffer)
  circleSteps: 24,           // shop-buffer: corners per circle (fewer = faster, still round enough)
  shapeSimplifyTolerance: 0.0003, // shop-buffer: ~30 m, keeps the stored shape small
  lineSimplifyTolerance: 0.0001, // ~11 m: smooths the OSRM line before buffering (faster, same area)

  fillOpacity: 0.5,          // stronger colour, still see-through so road names stay readable
  dimmedOpacity: 0.3,        // other territories when one route is selected (relative)
  showUncovered: false,      // true = paint island areas without a route gray (voronoi style)
  uncoveredColor: "#d4d4d4",
  precision: 5,              // stored coordinate decimals (~1 m)
  editSimplifyTolerance: 0.002 // ~200 m: fewer handles to drag while editing
};

// Tag stored inside each generated territory, so territories made with an
// older method or width are detected and regenerated automatically.
export const METHOD_TAG = TERRITORY_CONFIG.method === "voronoi"
  ? "voronoi"
  : `${TERRITORY_CONFIG.method}-${TERRITORY_CONFIG.bufferKm}km`;

// ====================================================================
// Storage format: Firestore cannot hold nested arrays, so territory
// geometry is stored as a JSON string.
// ====================================================================

export function parseTerritory(str) {
  if (typeof str !== "string" || !str) return null;
  try {
    const geom = JSON.parse(str);
    return geom && /^(Multi)?Polygon$/.test(geom.type) && Array.isArray(geom.coordinates) ? geom : null;
  } catch {
    return null;
  }
}

// `method` is stored as an extra member of the geometry (allowed by GeoJSON).
export function stringifyTerritory(geom, method = null) {
  if (!geom) return null;
  const out = { type: geom.type, coordinates: geom.coordinates };
  if (method) out.method = method;
  return JSON.stringify(out);
}

export function isManual(route) {
  return route.territoryEdited === true && parseTerritory(route.territory) !== null;
}

// True if an automatic route has no territory yet, or one made with another method.
export function needsUpdate(route) {
  if (isManual(route) || route.locations.length === 0) return false;
  return parseTerritory(route.territory)?.method !== METHOD_TAG;
}

// Short description for popups and the sidebar.
export function territoryLabel(route) {
  if (isManual(route)) return "manually edited";
  const geom = parseTerritory(route.territory);
  if (!geom) return "none yet";
  if (geom.method === "voronoi" || !geom.method) return "automatic (whole-area split)";
  return geom.method.startsWith("shop-buffer")
    ? `${TERRITORY_CONFIG.bufferKm} km around each shop`
    : `road coverage ±${TERRITORY_CONFIG.bufferKm} km`;
}

// ====================================================================
// Automatic generation
// ====================================================================

const fc = (features) => turf.featureCollection(features);
const round = (f) => turf.truncate(f, { precision: TERRITORY_CONFIG.precision, coordinates: 2, mutate: true });

function unionAll(features) {
  if (features.length === 0) return null;
  return features.length === 1 ? features[0] : turf.union(fc(features));
}

// Points of all automatic routes, in list order. If the same coordinate is in
// several routes, the route listed first keeps it; the others are reported.
export function collectPoints(routes) {
  const owner = new Map(); // "lat,lng" -> { routeId, name, routeName }
  const points = [];
  const conflicts = new Map(); // key -> { name, keptBy, others: Set }

  for (const r of routes) {
    if (isManual(r)) continue;
    for (const l of r.locations) {
      const key = `${l.lat.toFixed(6)},${l.lng.toFixed(6)}`;
      const first = owner.get(key);
      if (!first) {
        owner.set(key, { routeId: r.id, routeName: r.name, name: l.name });
        points.push({ routeId: r.id, lat: l.lat, lng: l.lng });
      } else if (first.routeId !== r.id) {
        if (!conflicts.has(key)) conflicts.set(key, { name: first.name, keptBy: first.routeName, others: new Set() });
        conflicts.get(key).others.add(r.name);
      } // same coordinate twice in one route: ignore
    }
  }
  return {
    points,
    conflicts: [...conflicts.values()].map((c) => ({ ...c, others: [...c.others] }))
  };
}

// Returns Map(routeId -> geometry | null) for every AUTOMATIC route.
// Manual territories are kept as they are; automatic ones fill the rest.
export function computeTerritories(routes, boundary) {
  const result = new Map(routes.filter((r) => !isManual(r)).map((r) => [r.id, null]));
  const { points } = collectPoints(routes);
  if (points.length === 0) return result;

  // 1. Voronoi cells around every location (bbox = Sri Lanka + 1 degree margin)
  const [minX, minY, maxX, maxY] = turf.bbox(boundary);
  const cells = turf.voronoi(
    fc(points.map((p) => turf.point([p.lng, p.lat], { routeId: p.routeId }))),
    { bbox: [minX - 1, minY - 1, maxX + 1, maxY + 1] }
  );

  // 2. Group cells by route
  const byRoute = new Map();
  cells.features.forEach((cell, i) => {
    if (!cell) return;
    const id = cell.properties?.routeId ?? points[i].routeId;
    if (!byRoute.has(id)) byRoute.set(id, []);
    byRoute.get(id).push(cell);
  });

  // Area already taken by manually edited territories
  const manualUnion = unionAll(routes.filter(isManual).map((r) => turf.feature(parseTerritory(r.territory))));

  // 3. Union per route, 4. clip to the island, 5. remove manual areas
  for (const [id, routeCells] of byRoute) {
    let shape = unionAll(routeCells);
    shape = shape && turf.intersect(fc([shape, boundary]));
    if (shape && manualUnion) shape = turf.difference(fc([shape, manualUnion]));
    result.set(id, shape ? round(shape).geometry : null);
  }
  return result;
}

// Road-buffer method: a narrow strip around each route's actual road path.
// roadPaths: Map(routeId -> [[lng, lat], ...]) for routes whose path is known.
// Routes missing from roadPaths are left out of the result (not updated).
// Overlaps: the route listed first keeps the shared area; manual territories win.
export function computeBufferTerritories(routes, boundary, roadPaths) {
  const result = new Map();
  const manualUnion = unionAll(routes.filter(isManual).map((r) => turf.feature(parseTerritory(r.territory))));
  let taken = manualUnion; // area already given to a route

  for (const r of routes) {
    if (isManual(r)) continue;
    if (r.locations.length === 0) { result.set(r.id, null); continue; }

    let shape;
    if (r.locations.length === 1) {
      // One location: a circle around it
      const l = r.locations[0];
      shape = turf.buffer(turf.point([l.lng, l.lat]), TERRITORY_CONFIG.bufferKm, { units: "kilometers" });
    } else {
      const coords = roadPaths.get(r.id);
      if (!coords || coords.length < 2) continue; // road path unknown: keep old territory
      const line = turf.simplify(turf.lineString(coords), {
        tolerance: TERRITORY_CONFIG.lineSimplifyTolerance,
        highQuality: true
      });
      shape = turf.buffer(line, TERRITORY_CONFIG.bufferKm, { units: "kilometers" });
    }

    shape = shape && turf.intersect(fc([shape, boundary])); // no coverage over the sea
    if (shape && taken) shape = turf.difference(fc([shape, taken]));
    if (shape && turf.area(shape) < 1000) shape = null; // < 0.001 km²: nothing left
    if (shape) taken = taken ? turf.union(fc([taken, shape])) : shape;
    result.set(r.id, shape ? round(shape).geometry : null);
  }
  return result;
}

// Let the browser draw and react between heavy steps (avoids "Page Unresponsive").
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

// Shop-buffer method: a circle around every shop, merged per route.
// Overlaps: the route listed first keeps the shared area; manual territories win.
export async function computeShopTerritories(routes, boundary) {
  const result = new Map();
  // Areas already given out (manual territories first, then earlier routes)
  const given = routes.filter(isManual).map((r) => turf.feature(parseTerritory(r.territory)));

  for (const r of routes) {
    if (isManual(r)) continue;
    // Many shops share one town point: one circle per distinct place (~10 m)
    const places = [...new Map(r.locations.map((l) => [`${l.lat.toFixed(4)},${l.lng.toFixed(4)}`, l])).values()];
    if (places.length === 0) { result.set(r.id, null); continue; }

    const circles = places.map((l) => round(turf.circle([l.lng, l.lat], TERRITORY_CONFIG.bufferKm,
      { units: "kilometers", steps: TERRITORY_CONFIG.circleSteps })));
    // If Turf's merge fails (rare precision bug), keep the circles as one multi-shape.
    let shape = safe(() => unionAll(circles), () => turf.combine(fc(circles)).features[0]);
    await breathe();
    shape = shape && safe(() => turf.intersect(fc([shape, boundary])), () => shape); // no coverage over the sea
    // Remove areas of earlier routes, but only those that actually overlap.
    for (const other of given) {
      if (!shape) break;
      if (!bboxOverlap(shape, other)) continue;
      shape = safe(() => turf.difference(fc([shape, other])), () => shape);
    }
    if (shape && turf.area(shape) < 1000) shape = null; // < 0.001 km²: nothing left
    if (shape) {
      shape = round(turf.simplify(shape, { tolerance: TERRITORY_CONFIG.shapeSimplifyTolerance, highQuality: false }));
      given.push(shape);
    }
    result.set(r.id, shape ? shape.geometry : null);
    await breathe();
  }
  return result;
}

// Run a Turf operation; on an error use the fallback instead of failing everything.
function safe(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    console.warn("Turf operation failed, using fallback:", err.message);
    return fallback();
  }
}

function bboxOverlap(a, b) {
  const [ax1, ay1, ax2, ay2] = turf.bbox(a);
  const [bx1, by1, bx2, by2] = turf.bbox(b);
  return ax1 <= bx2 && bx1 <= ax2 && ay1 <= by2 && by1 <= ay2;
}

// Territory changes to save: [{ id, territory: string|null }] (only changed ones).
// roadPaths is needed for the road-buffer method (see computeBufferTerritories).
export async function territoryUpdates(routes, boundary, roadPaths = new Map()) {
  const method = TERRITORY_CONFIG.method;
  const computed = method === "shop-buffer" ? await computeShopTerritories(routes, boundary)
    : method === "road-buffer" ? computeBufferTerritories(routes, boundary, roadPaths)
    : computeTerritories(routes, boundary);
  const updates = [];
  for (const r of routes) {
    if (!computed.has(r.id)) continue; // manual, or road path unknown: keep
    const territory = stringifyTerritory(computed.get(r.id), METHOD_TAG);
    if (territory !== (r.territory ?? null)) updates.push({ id: r.id, territory });
  }
  return updates;
}

// Clean up a manually edited shape: clip to the island and remove areas of
// other manual territories (so they never overlap). Returns geometry or null.
export function clipManualTerritory(feature, routeId, routes, boundary) {
  let shape = turf.intersect(fc([feature, boundary]));
  const others = routes
    .filter((r) => r.id !== routeId && isManual(r))
    .map((r) => turf.feature(parseTerritory(r.territory)));
  const othersUnion = unionAll(others);
  if (shape && othersUnion) shape = turf.difference(fc([shape, othersUnion]));
  return shape ? round(shape).geometry : null;
}

// ====================================================================
// Display
// ====================================================================

let map = null;
let group = null;          // all territory polygons
let layers = new Map();    // routeId -> L.Polygon
let onSelect = () => false;
let editLayer = null;
let editRouteId = null;
let currentSelected = null;

// GeoJSON geometry -> Leaflet lat/lng arrays
function toLatLngs(geom) {
  return L.GeoJSON.coordsToLatLngs(geom.coordinates, geom.type === "Polygon" ? 1 : 2);
}

// boundaryReady: promise of the Sri Lanka feature.
// select(routeId): select the route; must return true if accepted.
export function initTerritories(mapInstance, { boundaryReady, select }) {
  map = mapInstance;
  onSelect = select;

  // One pane for all territories. Opacity is set on the PANE (not on each
  // polygon) so neighbouring polygons blend as one layer: no light seams.
  const pane = map.createPane("territoryPane");
  pane.style.zIndex = 380; // above the outside mask (350), below route lines (400)
  pane.style.opacity = TERRITORY_CONFIG.fillOpacity;
  // Voronoi territories touch each other: disable anti-aliasing there to avoid
  // light seams. Road-buffer strips keep smooth (anti-aliased) edges.
  if (TERRITORY_CONFIG.method === "voronoi") pane.classList.add("territory-crisp");

  group = L.layerGroup().addTo(map);

  // Optional light gray island underneath = "not covered by any route".
  // Off by default so the map outside the coverage stays unchanged.
  if (!TERRITORY_CONFIG.showUncovered) return;
  boundaryReady.then((boundary) => {
    L.polygon(toLatLngs(boundary.geometry), {
      pane: "territoryPane",
      stroke: false,
      fillColor: TERRITORY_CONFIG.uncoveredColor,
      fillOpacity: 1,
      interactive: false
    }).addTo(map).bringToBack();
  }).catch(() => {});
}

// Draw the stored territory of every route.
export function renderTerritories(routes, selectedId) {
  group.clearLayers();
  layers = new Map();
  for (const r of routes) {
    const geom = parseTerritory(r.territory);
    if (!geom) continue;
    const layer = L.polygon(toLatLngs(geom), {
      pane: "territoryPane",
      stroke: false,           // no border lines between territories
      fillColor: r.color,
      fillOpacity: 1
    });
    layer.on("click", (e) => {
      if (!onSelect(r.id)) return;
      L.popup({ autoPan: false }).setLatLng(e.latlng).setContent(popupContent(r)).openOn(map);
    });
    group.addLayer(layer);
    layers.set(r.id, layer);
  }
  highlightTerritory(selectedId);
}

function popupContent(r) {
  const div = document.createElement("div");
  const strong = document.createElement("strong");
  strong.textContent = r.name;
  const small = document.createElement("div");
  small.className = "popup-sub";
  small.textContent = `${r.locations.length} location(s) · ${territoryLabel(r)}`;
  div.append(strong, small);
  return div;
}

// Selected route at full color, others dimmed. null = show all.
export function highlightTerritory(selectedId) {
  currentSelected = selectedId;
  for (const [id, layer] of layers) {
    let opacity = selectedId === null || id === selectedId ? 1 : TERRITORY_CONFIG.dimmedOpacity;
    if (id === editRouteId) opacity = 0; // hidden while its editable copy is shown
    layer.setStyle({ fillOpacity: opacity });
  }
}

// ====================================================================
// Manual editing (Leaflet-Geoman)
// ====================================================================

export function isEditingTerritory() {
  return editRouteId !== null;
}

// Show an editable (simplified) copy of the route's territory.
export function startTerritoryEdit(route) {
  const geom = parseTerritory(route.territory);
  if (!geom || !L.PM) return false;

  const simple = turf.simplify(turf.feature(geom), {
    tolerance: TERRITORY_CONFIG.editSimplifyTolerance,
    highQuality: true
  });
  editRouteId = route.id;
  editLayer = L.polygon(toLatLngs(simple.geometry), {
    color: "#111827",       // outline only while editing
    weight: 2,
    fillColor: route.color,
    fillOpacity: 0.5
  }).addTo(map);
  editLayer.pm.enable({ allowSelfIntersection: true, snappable: false });
  highlightTerritory(currentSelected);
  map.fitBounds(editLayer.getBounds(), { padding: [30, 30] });
  return true;
}

// Stop editing and return the edited shape as a GeoJSON Feature.
export function finishTerritoryEdit() {
  const feature = editLayer ? editLayer.toGeoJSON() : null;
  cancelTerritoryEdit();
  return feature;
}

export function cancelTerritoryEdit() {
  if (editLayer) {
    editLayer.pm.disable();
    editLayer.remove();
  }
  editLayer = null;
  editRouteId = null;
  highlightTerritory(currentSelected);
}
