// Leaflet map: tiles, Sri Lanka boundary, outside mask and "Fit Sri Lanka" button.
// Leaflet (L) and Turf (turf) are loaded as globals from CDN <script> tags.

export const MAP_CONFIG = {
  center: [7.87, 80.70],   // middle of Sri Lanka
  minZoom: 7,              // whole island visible
  maxZoom: 18,             // street level
  boundaryUrl: "data/sri-lanka.geojson",
  maskColor: "#374151",    // solid gray used to dim areas outside Sri Lanka
  maskOpacity: 0.25,       // light dim
  maxBoundaryVertices: 20000 // simplify with Turf above this
};

// Real extent of Sri Lanka (lat/lng) incl. Jaffna peninsula and Dondra Head.
const SRI_LANKA_BOUNDS = L.latLngBounds([5.90, 79.50], [9.85, 81.90]);

let boundary = null;                 // GeoJSON Feature (Polygon/MultiPolygon)
let resolveBoundary, rejectBoundary;
const boundaryPromise = new Promise((res, rej) => { resolveBoundary = res; rejectBoundary = rej; });
boundaryPromise.catch(() => {}); // errors are shown by app.html
let islandBounds = SRI_LANKA_BOUNDS; // replaced by the real boundary bounds once loaded

// Create the map in the given element and return it.
export function createMap(elementId) {
  const map = L.map(elementId, {
    center: MAP_CONFIG.center,
    zoom: 8,
    minZoom: MAP_CONFIG.minZoom,
    maxZoom: MAP_CONFIG.maxZoom,
    maxBounds: SRI_LANKA_BOUNDS.pad(0.5), // cannot drag far away
    maxBoundsViscosity: 1.0
  });

  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);

  // Pane for the outside mask: above tiles, below territories/markers (overlayPane = 400).
  const maskPane = map.createPane("maskPane");
  maskPane.style.zIndex = 350;
  maskPane.style.pointerEvents = "none";

  new FitControl().addTo(map);
  fitSriLanka(map);
  return map;
}

// Fetch the boundary, simplify if very large, and draw the outside mask.
export async function loadSriLankaBoundary(map) {
  try {
    const feature = await fetchBoundary();
    boundary = feature;
    islandBounds = L.geoJSON(feature).getBounds();
    drawOutsideMask(map, feature);
    resolveBoundary(feature);
    return feature;
  } catch (err) {
    rejectBoundary(err);
    throw err;
  }
}

// Resolves with the boundary Feature once it has loaded.
export function whenBoundaryReady() {
  return boundaryPromise;
}

async function fetchBoundary() {
  const res = await fetch(MAP_CONFIG.boundaryUrl);
  if (!res.ok) throw new Error(`Could not load ${MAP_CONFIG.boundaryUrl} (HTTP ${res.status}).`);

  let feature = toSingleFeature(await res.json());
  if (turf.coordAll(feature).length > MAP_CONFIG.maxBoundaryVertices) {
    feature = turf.simplify(feature, { tolerance: 0.0005, highQuality: false });
  }
  return feature;
}

// The loaded boundary (used later for clipping territories). Null until loaded.
export function getSriLankaBoundary() {
  return boundary;
}

export function fitSriLanka(map) {
  map.fitBounds(islandBounds, { padding: [10, 10] });
}

// ---------- Helpers ----------

// Accept a FeatureCollection, Feature or bare geometry and return one Feature.
function toSingleFeature(geo) {
  if (geo.type === "FeatureCollection") {
    const polys = geo.features.filter((f) => /Polygon$/.test(f.geometry?.type));
    if (polys.length === 0) throw new Error("Boundary file has no polygons.");
    // Several features (e.g. provinces): merge them into one country shape.
    return polys.length === 1 ? polys[0] : turf.union(turf.featureCollection(polys));
  }
  if (geo.type === "Feature") return geo;
  return turf.feature(geo);
}

// A world-sized polygon with Sri Lanka cut out as holes, so only the outside is dimmed.
function drawOutsideMask(map, feature) {
  const world = [[-85, -180], [-85, 180], [85, 180], [85, -180]];
  const geom = feature.geometry;
  const polygons = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  // Outer ring of each island part, converted from [lng, lat] to Leaflet [lat, lng].
  const holes = polygons.map((poly) => poly[0].map(([lng, lat]) => [lat, lng]));

  L.polygon([world, ...holes], {
    pane: "maskPane",
    stroke: false,
    fillColor: MAP_CONFIG.maskColor,
    fillOpacity: MAP_CONFIG.maskOpacity,
    interactive: false
  }).addTo(map);
}

// "Fit Sri Lanka" button shown under the zoom buttons.
const FitControl = L.Control.extend({
  options: { position: "topleft" },
  onAdd(map) {
    const btn = L.DomUtil.create("button", "map-fit-btn leaflet-bar");
    btn.type = "button";
    btn.textContent = "Fit Sri Lanka";
    btn.title = "Zoom to the whole island";
    L.DomEvent.disableClickPropagation(btn);
    L.DomEvent.on(btn, "click", () => fitSriLanka(map));
    return btn;
  }
});
