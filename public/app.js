// planes.fairclouds.com — Interesting aircraft overhead
// Uses OpenSky Network (non-commercial) + adsb.lol

const OPEN_SKY = "https://opensky-network.org/api/states/all";
const ADSB_LOL_POINT = "https://api.adsb.lol/v2/point";
const ADSB_LOL_MIL = "https://api.adsb.lol/v2/mil";

let map, userMarker, aircraftLayer;
let userLat = null, userLon = null;
let userCountry = "United States"; // default; can be improved
let refreshTimer = null;
let lastAlerted = new Set();
let milHexes = new Set();

const $ = id => document.getElementById(id);

function initMap() {
  map = L.map("map").setView([40.0, -98.0], 4);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; OpenStreetMap',
    maxZoom: 18
  }).addTo(map);
  aircraftLayer = L.layerGroup().addTo(map);
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function elevationAngle(altMeters, distKm) {
  if (distKm < 0.1) return 90;
  const distM = distKm * 1000;
  // Simple geometric + rough curvature adjustment
  const earthR = 6371000;
  const adjustedAlt = altMeters + (distM * distM) / (2 * earthR);
  return Math.atan2(adjustedAlt, distM) * 180 / Math.PI;
}

function categoryName(cat) {
  const map = {
    0: "Unknown", 1: "No info", 2: "Light", 3: "Small",
    4: "Large", 5: "High-Vortex Large", 6: "Heavy",
    7: "High Performance", 8: "Rotorcraft"
  };
  return map[cat] || "Unknown";
}

function isInteresting(ac, filters) {
  const reasons = [];
  const hex = (ac.icao24 || ac.hex || "").toLowerCase();
  const country = ac.origin_country || ac.country || "";
  const cat = ac.category;
  const callsign = (ac.callsign || "").trim().toUpperCase();

  if (filters.military && (milHexes.has(hex) || ac.mil || /^(RCH|CNV|DUKE|REACH|SAM|EXEC|GOLD|NAVY|ARMY|AIRFORCE|AF)/.test(callsign))) {
    reasons.push("military");
  }
  if (filters.government && (/^(SAM|EXEC|GVT|GOV|USAF|USN|ARMY)/.test(callsign) || country.includes("Government"))) {
    reasons.push("government");
  }
  if (filters.foreign && country && country !== userCountry && country !== "Unknown") {
    reasons.push("foreign");
  }
  if (filters.large && (cat >= 4 && cat <= 6)) {
    reasons.push("large");
  }
  // Extra large type heuristics via callsign or known patterns
  if (filters.large && /^(AAL|UAL|DAL|SWA|JBU|BAW|AFR|DLH|QFA|SIA|CPA|JAL|ANA|KAL|CCA|CES|THY|EZY|RYR)/.test(callsign) && cat >= 4) {
    if (!reasons.includes("large")) reasons.push("large");
  }

  return reasons.length ? reasons : null;
}

async function fetchMilSet() {
  try {
    const res = await fetch(ADSB_LOL_MIL);
    if (!res.ok) return;
    const data = await res.json();
    milHexes = new Set((data.ac || []).map(a => (a.hex || "").toLowerCase()));
  } catch (e) {
    console.warn("mil fetch failed", e);
  }
}

async function fetchAircraft(lat, lon, radiusKm = 80) {
  // Bounding box approx
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.cos(lat * Math.PI / 180));
  const params = new URLSearchParams({
    lamin: lat - dLat,
    lamax: lat + dLat,
    lomin: lon - dLon,
    lomax: lon + dLon
  });
  // Request extended for category
  const url = `${OPEN_SKY}?${params}&extended=1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("OpenSky " + res.status);
  const data = await res.json();
  return (data.states || []).map(s => ({
    icao24: s[0],
    callsign: s[1],
    origin_country: s[2],
    lon: s[5],
    lat: s[6],
    baro_altitude: s[7],
    on_ground: s[8],
    velocity: s[9],
    true_track: s[10],
    geo_altitude: s[13],
    squawk: s[14],
    category: s[17]
  })).filter(a => a.lat && a.lon && !a.on_ground);
}

function renderAircraft(interesting) {
  aircraftLayer.clearLayers();
  const container = $("alerts-container");
  container.innerHTML = "";

  if (!interesting.length) {
    container.innerHTML = `<p class="empty">No interesting aircraft in view right now.</p>`;
    return;
  }

  interesting.forEach(ac => {
    const alt = ac.geo_altitude || ac.baro_altitude || 0;
    const dist = haversine(userLat, userLon, ac.lat, ac.lon);
    const elev = elevationAngle(alt, dist);

    const marker = L.marker([ac.lat, ac.lon], {
      icon: L.divIcon({
        className: "plane-icon",
        html: `<div style="transform:rotate(${ac.true_track||0}deg);font-size:18px;">✈</div>`,
        iconSize: [24, 24]
      })
    }).addTo(aircraftLayer);

    const popup = `
      <strong>${ac.callsign || "No callsign"}</strong><br>
      ${ac.origin_country}<br>
      Alt: ${Math.round(alt)} m · Dist: ${dist.toFixed(1)} km<br>
      Elev: ${elev.toFixed(0)}° · Cat: ${categoryName(ac.category)}<br>
      Why: ${ac.reasons.join(", ")}
    `;
    marker.bindPopup(popup);

    const card = document.createElement("div");
    card.className = "alert-card";
    card.innerHTML = `
      <div class="title">${ac.callsign || ac.icao24}</div>
      <div class="meta">${ac.origin_country} · ${Math.round(alt)} m · ${dist.toFixed(1)} km · ${elev.toFixed(0)}°</div>
      <div class="why">${ac.reasons.map(r => `<span>${r}</span>`).join("")}</div>
    `;
    card.onclick = () => {
      map.setView([ac.lat, ac.lon], 10);
      marker.openPopup();
    };
    container.appendChild(card);

    // Notification
    const key = ac.icao24;
    if (!lastAlerted.has(key) && Notification.permission === "granted") {
      new Notification(`✈ ${ac.callsign || "Aircraft"} overhead`, {
        body: `${ac.reasons.join(", ")} · ${dist.toFixed(1)} km · ${elev.toFixed(0)}° elevation`,
        icon: "/favicon.ico"
      });
      lastAlerted.add(key);
    }
  });
}

async function refresh() {
  if (userLat == null) return;
  $("last-update").textContent = "Updating…";
  try {
    await fetchMilSet();
    const aircraft = await fetchAircraft(userLat, userLon, 100);
    const maxDist = parseFloat($("max-distance").value);
    const minElev = parseFloat($("min-elevation").value);
    const filters = {
      military: $("filter-military").checked,
      government: $("filter-government").checked,
      foreign: $("filter-foreign").checked,
      large: $("filter-large").checked
    };

    const interesting = aircraft
      .map(ac => {
        const reasons = isInteresting(ac, filters);
        if (!reasons) return null;
        const alt = ac.geo_altitude || ac.baro_altitude || 0;
        const dist = haversine(userLat, userLon, ac.lat, ac.lon);
        const elev = elevationAngle(alt, dist);
        if (dist > maxDist || elev < minElev) return null;
        return { ...ac, reasons, dist, elev };
      })
      .filter(Boolean)
      .sort((a, b) => a.dist - b.dist);

    renderAircraft(interesting);
    $("last-update").textContent = `Updated ${new Date().toLocaleTimeString()}`;
    $("stats").textContent = `${aircraft.length} nearby · ${interesting.length} interesting in view`;
  } catch (e) {
    console.error(e);
    $("last-update").textContent = "Update failed: " + e.message;
  }
}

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
  if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) {
    const swap = lat;
    lat = lon;
    lon = swap;
  }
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
  return { lat: hit.latitude, lon: hit.longitude, label };
}

function setPlaceNote(text) {
  const note = $("place-note");
  if (note) note.textContent = text;
}
function setLocation(lat, lon, label = "Current location") {
  userLat = lat;
  userLon = lon;
  if (userMarker) map.removeLayer(userMarker);
  userMarker = L.marker([lat, lon], { icon: L.divIcon({ className: "", html: "📍", iconSize: [24,24] }) }).addTo(map);
  map.setView([lat, lon], 9);
  $("location-status").textContent = `${label}: ${lat.toFixed(3)}, ${lon.toFixed(3)}`;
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
      setPlaceNote("No place by that name. Try a city, an airport, or coordinates like 40.64, -73.78.");
      return;
    }
    setPlaceNote(hit.label);
    setLocation(hit.lat, hit.lon, hit.label);
  } catch (error) {
    setPlaceNote(error.message || "Could not look up that place.");
  }
};

function scheduleRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  if ($("auto-refresh").checked) {
    refreshTimer = setInterval(refresh, 180000); // 3 min
  }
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
  if (Notification.permission === "granted") return;
  const perm = await Notification.requestPermission();
  $("notify-btn").textContent = perm === "granted" ? "Alerts on" : "Alerts blocked";
};

$("max-distance").oninput = e => $("dist-val").textContent = e.target.value;
$("min-elevation").oninput = e => $("elev-val").textContent = e.target.value;
["filter-military","filter-government","filter-foreign","filter-large","auto-refresh"].forEach(id => {
  $(id).onchange = () => { if (userLat) refresh(); scheduleRefresh(); };
});

initMap();
map.on("click", (event) => {
  setPlaceNote("Map point");
  setLocation(event.latlng.lat, event.latlng.lng, "Map point");
});
// Default view over continental US
setTimeout(() => {
  if (!userLat) map.setView([39.8, -98.5], 4);
}, 100);
