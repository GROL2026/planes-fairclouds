// planes.fairclouds.com - interesting aircraft overhead
// Data: adsb.lol, read through a small Cloudflare Worker that adds CORS.

const API = "https://planes-api.wayne-a-harris.workers.dev/point";
const FETCH_RADIUS_NM = 50; // about 92 km, covers the 80 km slider maximum
const REFRESH_MS = 180000;
const REALERT_MS = 30 * 60 * 1000;
const FT_TO_M = 0.3048;

let map, userMarker, aircraftLayer, nearbyLayer;
let userLat = null, userLon = null;
let homeCode = "US";
let refreshTimer = null;
let loading = false;
let lastUpdateTs = null;
let lastError = null;
let refreshDueAt = null;
let lastAircraft = [];
const lastAlerted = new Map();

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Major ICAO 24-bit address blocks -> country (lets us flag foreign aircraft).
const HEX_BLOCKS = [
  [0x0D0000, 0x0D7FFF, "MX"], [0x100000, 0x1FFFFF, "RU"], [0x300000, 0x33FFFF, "IT"],
  [0x340000, 0x37FFFF, "ES"], [0x380000, 0x3BFFFF, "FR"], [0x3C0000, 0x3FFFFF, "DE"],
  [0x400000, 0x43FFFF, "GB"], [0x440000, 0x447FFF, "AT"], [0x448000, 0x44FFFF, "BE"],
  [0x458000, 0x45FFFF, "DK"], [0x460000, 0x467FFF, "FI"], [0x468000, 0x46FFFF, "GR"],
  [0x478000, 0x47FFFF, "NO"], [0x480000, 0x487FFF, "NL"], [0x488000, 0x48FFFF, "PL"],
  [0x490000, 0x497FFF, "PT"], [0x4A0000, 0x4A7FFF, "SE"], [0x4B0000, 0x4B7FFF, "CH"],
  [0x4B8000, 0x4BFFFF, "TR"], [0x4CA000, 0x4CAFFF, "IE"], [0x710000, 0x717FFF, "SA"],
  [0x718000, 0x71FFFF, "KR"], [0x738000, 0x73FFFF, "IL"], [0x768000, 0x76FFFF, "SG"],
  [0x780000, 0x7BFFFF, "CN"], [0x7C0000, 0x7FFFFF, "AU"], [0x800000, 0x83FFFF, "IN"],
  [0x840000, 0x87FFFF, "JP"], [0x896000, 0x896FFF, "AE"], [0xA00000, 0xAFFFFF, "US"],
  [0xC00000, 0xC3FFFF, "CA"], [0xC80000, 0xC87FFF, "NZ"], [0xE00000, 0xE3FFFF, "AR"],
  [0xE40000, 0xE7FFFF, "BR"]
];
const COUNTRY_NAMES = {
  US: "United States", CA: "Canada", MX: "Mexico", GB: "United Kingdom", DE: "Germany", FR: "France",
  IT: "Italy", ES: "Spain", NL: "Netherlands", BE: "Belgium", AT: "Austria", CH: "Switzerland",
  SE: "Sweden", NO: "Norway", DK: "Denmark", FI: "Finland", IE: "Ireland", PT: "Portugal",
  PL: "Poland", GR: "Greece", TR: "Turkey", RU: "Russia", CN: "China", JP: "Japan", KR: "South Korea",
  IN: "India", AU: "Australia", NZ: "New Zealand", BR: "Brazil", AR: "Argentina", IL: "Israel",
  SA: "Saudi Arabia", AE: "UAE", SG: "Singapore"
};

function countryFromHex(hex) {
  const n = parseInt(hex, 16);
  if (!Number.isFinite(n)) return null;
  const b = HEX_BLOCKS.find(([lo, hi]) => n >= lo && n <= hi);
  return b ? b[2] : null;
}

// Big jets that adsb.lol may list as category A3 but that people mean by "large".
const BIG_TYPES = new Set([
  "A388", "A380", "B741", "B742", "B743", "B744", "B748", "B772", "B77L", "B77W", "B773",
  "B788", "B789", "B78X", "A332", "A333", "A338", "A339", "A342", "A343", "A345", "A346",
  "A358", "A359", "A35K", "A310", "B762", "B763", "B764", "MD11", "IL96", "A124", "A225",
  "C5M", "C5", "C17", "B52", "B1", "B2", "K35R", "KC10", "KC46", "E3CF", "E6", "B703", "C135"
]);

const MIL_CALLSIGN = /^(RCH|REACH|CNV|PAT|SAM|EXEC|DUKE|NAVY|ARMY|HKY|TOPCAT|VIPER|IRON|BOLT|MOOSE)\d/;
const GOV_CALLSIGN = /^(SAM|EXEC|PAT|NASA|CBP|CGNR)\d/;

function initMap() {
  map = L.map("map").setView([39.8, -98.5], 4);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 18
  }).addTo(map);
  nearbyLayer = L.layerGroup().addTo(map);
  aircraftLayer = L.layerGroup().addTo(map);
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Angle above the horizon. Earth curvature drops distant aircraft below the
// straight line, so the drop is subtracted (standard 4/3 earth radius for refraction).
function elevationAngle(altMeters, distKm) {
  if (distKm < 0.1) return 90;
  const d = distKm * 1000;
  const drop = (d * d) / (2 * 6371000 * (4 / 3));
  return Math.atan2(altMeters - drop, d) * 180 / Math.PI;
}

function categoryName(cat) {
  const names = {
    A1: "Light", A2: "Small", A3: "Large", A4: "High-vortex large", A5: "Heavy",
    A6: "High performance", A7: "Rotorcraft", B1: "Glider", B2: "Balloon", B4: "Ultralight", B6: "Drone"
  };
  return names[cat] || "Unknown";
}

function normalize(a) {
  const ft = typeof a.alt_geom === "number" ? a.alt_geom : (typeof a.alt_baro === "number" ? a.alt_baro : 0);
  return {
    hex: (a.hex || "").toLowerCase(),
    callsign: (a.flight || "").trim().toUpperCase(),
    reg: a.r || "",
    type: (a.t || "").toUpperCase(),
    op: a.ownOp || "",
    cat: a.category || "",
    flags: Number(a.dbFlags) || 0,
    lat: a.lat,
    lon: a.lon,
    altM: ft * FT_TO_M,
    track: Number(a.track) || 0,
    country: countryFromHex(a.hex)
  };
}

function isInteresting(ac, f) {
  const reasons = [];
  if (f.military && ((ac.flags & 1) || MIL_CALLSIGN.test(ac.callsign))) reasons.push("military");
  if (f.government && (GOV_CALLSIGN.test(ac.callsign) || (ac.flags & 2))) reasons.push("government");
  if (f.foreign && ac.country && ac.country !== homeCode) reasons.push("foreign");
  if (f.large && (ac.cat === "A4" || ac.cat === "A5" || BIG_TYPES.has(ac.type))) reasons.push("large");
  return reasons.length ? reasons : null;
}

async function fetchAircraft(lat, lon) {
  const url = `${API}/${lat.toFixed(2)}/${lon.toFixed(2)}/${FETCH_RADIUS_NM}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Data source returned " + res.status);
  const data = await res.json();
  return (data.ac || [])
    .filter(a => typeof a.lat === "number" && typeof a.lon === "number" && a.alt_baro !== "ground")
    .map(normalize);
}

function currentFilters() {
  return {
    military: $("filter-military").checked,
    government: $("filter-government").checked,
    foreign: $("filter-foreign").checked,
    large: $("filter-large").checked
  };
}

// Re-filter the aircraft already downloaded (used by sliders and checkboxes).
function applyFilters() {
  if (userLat == null) return;
  const maxDist = parseFloat($("max-distance").value);
  const minElev = parseFloat($("min-elevation").value);
  const f = currentFilters();
  const all = lastAircraft.map(ac => {
    const dist = haversine(userLat, userLon, ac.lat, ac.lon);
    const elev = elevationAngle(ac.altM, dist);
    return { ...ac, dist, elev, reasons: isInteresting(ac, f), inView: dist <= maxDist && elev >= minElev };
  });
  const interesting = all.filter(a => a.reasons && a.inView).sort((a, b) => a.dist - b.dist);
  const others = all.filter(a => !(a.reasons && a.inView));
  const inViewCount = all.filter(a => a.inView).length;
  const miss = all.filter(a => a.reasons && !a.inView).sort((a, b) => a.dist - b.dist)[0];

  renderAircraft(interesting, others);
  $("stats").textContent = `${all.length} aircraft in range \u00b7 ${inViewCount} in view \u00b7 ${interesting.length} interesting`;

  let note = "";
  if (!all.length) {
    note = "No aircraft reported in range. Coverage can be thin here.";
  } else if (!interesting.length && miss) {
    const why = miss.dist > maxDist && miss.elev < minElev ? "too far and too low"
      : miss.dist > maxDist ? "too far" : "too low";
    note = `Closest interesting, not visible: ${miss.callsign || miss.reg || miss.hex} \u00b7 ${miss.dist.toFixed(0)} km \u00b7 ${miss.elev.toFixed(0)}\u00b0 (${why})`;
  } else if (!interesting.length) {
    note = "Nothing interesting in range right now.";
  }
  $("near-miss").textContent = note;
}

function renderAircraft(interesting, others = []) {
  aircraftLayer.clearLayers();
  nearbyLayer.clearLayers();

  // Faint dots: every other aircraft the app can see (not interesting, or not visible).
  others.forEach(ac => {
    const name = ac.callsign || ac.reg || ac.hex;
    L.circleMarker([ac.lat, ac.lon], {
      radius: 3, color: "#94a3b8", weight: 1, opacity: 0.7, fillColor: "#94a3b8", fillOpacity: 0.45
    }).bindTooltip(`${esc(name)}${ac.type ? " \u00b7 " + esc(ac.type) : ""} \u00b7 ${Math.round(ac.altM)} m`).addTo(nearbyLayer);
  });

  const container = $("alerts-container");
  container.innerHTML = "";

  if (!interesting.length) {
    container.innerHTML = '<p class="empty">No interesting aircraft in view right now.</p>';
    return;
  }

  const now = Date.now();
  interesting.forEach(ac => {
    const label = ac.callsign || ac.reg || ac.hex;
    const marker = L.marker([ac.lat, ac.lon], {
      icon: L.divIcon({
        className: "plane-icon",
        html: `<div style="transform:rotate(${ac.track - 45}deg);font-size:18px;">✈︎</div>`,
        iconSize: [24, 24]
      })
    }).addTo(aircraftLayer);

    const where = ac.country ? (COUNTRY_NAMES[ac.country] || ac.country) : "Unknown origin";
    marker.bindPopup(`
      <strong>${esc(label)}</strong>${ac.type ? " · " + esc(ac.type) : ""}<br>
      ${esc(where)}${ac.op ? " · " + esc(ac.op) : ""}<br>
      Alt: ${Math.round(ac.altM)} m · Dist: ${ac.dist.toFixed(1)} km<br>
      Elev: ${ac.elev.toFixed(0)}° · ${esc(categoryName(ac.cat))}<br>
      Why: ${esc(ac.reasons.join(", "))}`);

    const card = document.createElement("div");
    card.className = "alert-card";
    card.innerHTML = `
      <div class="title">${esc(label)}${ac.type ? " <span class='type'>" + esc(ac.type) + "</span>" : ""}</div>
      <div class="meta">${esc(where)} · ${Math.round(ac.altM)} m · ${ac.dist.toFixed(1)} km · ${ac.elev.toFixed(0)}°</div>
      <div class="why">${ac.reasons.map(r => `<span>${esc(r)}</span>`).join("")}</div>`;
    card.onclick = () => {
      map.setView([ac.lat, ac.lon], 10);
      marker.openPopup();
    };
    container.appendChild(card);

    // Browser notification (only while this tab is open)
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const last = lastAlerted.get(ac.hex);
      if (!last || now - last > REALERT_MS) {
        new Notification(`✈ ${label} overhead`, {
          body: `${ac.reasons.join(", ")} · ${ac.dist.toFixed(1)} km · ${ac.elev.toFixed(0)}° elevation`
        });
        lastAlerted.set(ac.hex, now);
      }
    }
  });
}

async function refresh() {
  if (userLat == null || loading) return;
  loading = true;
  updateAgeLabel();
  try {
    lastAircraft = await fetchAircraft(userLat, userLon);
    applyFilters();
    lastUpdateTs = Date.now();
    lastError = null;
    const el = $("last-update");
    el.classList.remove("pulse");
    void el.offsetWidth; // restart the flash animation
    el.classList.add("pulse");
  } catch (e) {
    console.error(e);
    lastError = e.message;
  } finally {
    loading = false;
    updateAgeLabel();
  }
}

function fmtAge(sec) {
  if (sec < 60) return `${sec} s`;
  return `${Math.floor(sec / 60)} min ${sec % 60} s`;
}

// Ticks every second so you can see the app is alive and when the next fetch is due.
function updateAgeLabel() {
  const el = $("last-update");
  if (loading) { el.textContent = "Updating\u2026"; return; }
  if (lastUpdateTs == null) {
    el.textContent = lastError ? "Update failed: " + lastError : (userLat == null ? "Never updated" : "Waiting for first update\u2026");
    el.classList.toggle("stale", !!lastError);
    return;
  }
  const age = Math.round((Date.now() - lastUpdateTs) / 1000);
  let t = `Updated ${fmtAge(age)} ago`;
  if ($("auto-refresh").checked && refreshDueAt) {
    t += ` \u00b7 next in ${fmtAge(Math.max(0, Math.round((refreshDueAt - Date.now()) / 1000)))}`;
  }
  if (lastError) t += ` \u00b7 last try failed: ${lastError}`;
  el.textContent = t;
  el.classList.toggle("stale", !!lastError || age > (REFRESH_MS / 1000) * 2);
}
setInterval(updateAgeLabel, 1000);

function parseCoords(raw) {
  const s = raw.trim().replace(/°/g, "");
  const m = s.match(/^\s*(-?\d+(?:\.\d+)?)\s*([ns])?\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*([ew])?\s*$/i);
  if (!m) return null;
  let lat = Number(m[1]);
  let lon = Number(m[3]);
  if (/s/i.test(m[2] || "")) lat = -Math.abs(lat);
  if (/n/i.test(m[2] || "")) lat = Math.abs(lat);
  if (/w/i.test(m[4] || "")) lon = -Math.abs(lon);
  if (/e/i.test(m[4] || "")) lon = Math.abs(lon);
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) { const t = lat; lat = lon; lon = t; }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

async function geocodePlace(query) {
  const url = "https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=" + encodeURIComponent(query);
  const res = await fetch(url);
  if (!res.ok) throw new Error("Place search failed");
  const data = await res.json();
  const hit = data.results && data.results[0];
  if (!hit) return null;
  const label = [hit.name, hit.admin1, hit.country].filter(Boolean).join(", ");
  return { lat: hit.latitude, lon: hit.longitude, label, code: hit.country_code };
}

function setPlaceNote(text) {
  const note = $("place-note");
  if (note) note.textContent = text;
}

function setLocation(lat, lon, label = "Current location") {
  userLat = lat;
  userLon = lon;
  if (userMarker) map.removeLayer(userMarker);
  userMarker = L.marker([lat, lon], { icon: L.divIcon({ className: "", html: "📍", iconSize: [24, 24] }) }).addTo(map);
  map.setView([lat, lon], 9);
  $("location-status").textContent = `${label}: ${lat.toFixed(3)}, ${lon.toFixed(3)}`;
  lastAircraft = [];
  lastUpdateTs = null;
  lastError = null;
  $("near-miss").textContent = "";
  refresh();
  scheduleRefresh();
}

$("place-form").onsubmit = async (event) => {
  event.preventDefault();
  const query = $("place-input").value.trim();
  if (!query) return;
  const coords = parseCoords(query);
  if (coords) {
    setPlaceNote("");
    setLocation(coords.lat, coords.lon, "Coordinates");
    return;
  }
  setPlaceNote("Looking up that place…");
  try {
    const hit = await geocodePlace(query);
    if (!hit) {
      setPlaceNote("No place by that name. Try a city, an airport name, or coordinates like 40.64, -73.78.");
      return;
    }
    if (hit.code) homeCode = hit.code.toUpperCase();
    setPlaceNote(hit.label);
    setLocation(hit.lat, hit.lon, hit.label);
  } catch (error) {
    setPlaceNote(error.message || "Could not look up that place.");
  }
};

function scheduleRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  refreshDueAt = null;
  if ($("auto-refresh").checked && userLat != null) {
    refreshDueAt = Date.now() + REFRESH_MS;
    refreshTimer = setInterval(() => { refreshDueAt = Date.now() + REFRESH_MS; refresh(); }, REFRESH_MS);
  }
  updateAgeLabel();
}

$("locate-btn").onclick = () => {
  if (!navigator.geolocation) {
    setPlaceNote("This browser has no location. Type a place or coordinates, or click the map.");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    pos => setLocation(pos.coords.latitude, pos.coords.longitude),
    () => setPlaceNote("Location was blocked. Type a place or coordinates, or click the map."),
    { enableHighAccuracy: false, timeout: 10000 }
  );
};

$("notify-btn").onclick = async () => {
  if (typeof Notification === "undefined") {
    $("notify-btn").textContent = "Alerts unsupported";
    return;
  }
  if (Notification.permission === "granted") { $("notify-btn").textContent = "Alerts on"; return; }
  const perm = await Notification.requestPermission();
  $("notify-btn").textContent = perm === "granted" ? "Alerts on" : "Alerts blocked";
};

// Sliders and checkboxes re-filter instantly; no new download needed.
$("max-distance").oninput = e => { $("dist-val").textContent = e.target.value; applyFilters(); };
$("min-elevation").oninput = e => { $("elev-val").textContent = e.target.value; applyFilters(); };
["filter-military", "filter-government", "filter-foreign", "filter-large"].forEach(id => {
  $(id).onchange = applyFilters;
});
$("auto-refresh").onchange = scheduleRefresh;

initMap();
if (typeof Notification !== "undefined" && Notification.permission === "granted") {
  $("notify-btn").textContent = "Alerts on";
}
map.on("click", (event) => {
  setPlaceNote("Map point");
  setLocation(event.latlng.lat, event.latlng.lng, "Map point");
});
