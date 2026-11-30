// Place search with Nominatim (OpenStreetMap), limited to Sri Lanka.
//
// Nominatim usage policy: https://operations.osmfoundation.org/policies/nominatim/
//  - max 1 request per second  -> requests go through a queue spaced >= 1.1 s apart
//  - identify your app         -> browsers do NOT allow JavaScript to set the
//    User-Agent header, so the browser's automatic Referer header identifies
//    the site, and the optional "email" parameter below gives a contact.
//  - no bulk geocoding         -> we only search when a user types, and saved
//    locations store their lat/lng so they are never geocoded again.

// TODO: put a company contact email here (e.g. it-team@yourcompany.lk).
// Leave empty to send no email parameter.
export const NOMINATIM_EMAIL = "";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const MIN_INTERVAL_MS = 1100;

let lastRequestAt = 0;
let queue = Promise.resolve();
let latestTicket = 0;
const cache = new Map(); // query -> results (this page session only)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Search places in Sri Lanka. Resolves with up to 5 results:
//   [{ name, label, lat, lng }]
// Resolves with null if a newer search replaced this one before it was sent.
export function searchPlaces(query) {
  const q = query.trim();
  if (q.length < 3) return Promise.resolve([]);
  if (cache.has(q)) return Promise.resolve(cache.get(q));

  const ticket = ++latestTicket;
  const task = queue.then(async () => {
    const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    if (ticket !== latestTicket) return null; // user kept typing: skip, no request

    lastRequestAt = Date.now();
    const params = new URLSearchParams({
      q,
      format: "jsonv2",
      countrycodes: "lk",
      limit: "5",
      "accept-language": "en"
    });
    if (NOMINATIM_EMAIL) params.set("email", NOMINATIM_EMAIL);

    const res = await fetch(`${NOMINATIM_URL}?${params}`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status}).`);
    const data = await res.json();

    const results = data.map((r) => ({
      name: r.name || r.display_name.split(",")[0],
      label: r.display_name,
      lat: Number(r.lat),
      lng: Number(r.lon)
    }));
    cache.set(q, results);
    return results;
  });

  queue = task.catch(() => {}); // a failed request must not block the queue
  return task;
}
