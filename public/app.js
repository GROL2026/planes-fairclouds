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
const trails = new Map();     // hex -> { pts: [[lat, lon], ...], seen: ms }
const acInfo = new Map();     // hex -> { status, data }   (adsbdb aircraft lookup)
const routeInfo = new Map();  // callsign -> { status, data } (adsbdb route lookup)
let live = [];                // interesting aircraft currently drawn
let dots = [];                // gray dots currently drawn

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
  const altFt = typeof a.alt_geom === "number" ? a.alt_geom : (typeof a.alt_baro === "number" ? a.alt_baro : 0);
  const vr = typeof a.baro_rate === "number" ? a.baro_rate : (typeof a.geom_rate === "number" ? a.geom_rate : null);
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
    t0: Date.now() - (Number(a.seen_pos) || 0) * 1000, // when this position was true
    altFt,
    altM: altFt * FT_TO_M,
    gs: Number(a.gs) || 0,
    track: Number(a.track) || 0,
    vr,
    squawk: a.squawk || "",
    emergency: a.emergency && a.emergency !== "none" ? String(a.emergency) : "",
    country: countryFromHex(a.hex)
  };
}

// Point reached by travelling distM metres from (lat, lon) on a bearing.
function destPoint(lat, lon, brg, distM) {
  const R = 6371000, d = distM / R, b = brg * Math.PI / 180;
  const p1 = lat * Math.PI / 180, l1 = lon * Math.PI / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 * 180 / Math.PI, ((l2 * 180 / Math.PI + 540) % 360) - 180];
}

// Where the aircraft is now: last reported position moved along its track at its
// ground speed. This is what makes planes glide between the 3-minute refreshes.
function projected(ac, now = Date.now()) {
  const dt = Math.min(Math.max((now - ac.t0) / 1000, 0), 600);
  if (ac.gs < 30 || dt < 1) return [ac.lat, ac.lon];
  return destPoint(ac.lat, ac.lon, ac.track, ac.gs * 0.514444 * dt);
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

// ---- Trails: every real position fix we receive is kept, so a track builds up as planes move.
function recordTrails() {
  const now = Date.now();
  lastAircraft.forEach(ac => {
    let t = trails.get(ac.hex);
    if (!t) { t = { pts: [], seen: now }; trails.set(ac.hex, t); }
    const last = t.pts[t.pts.length - 1];
    if (!last || last[0] !== ac.lat || last[1] !== ac.lon) t.pts.push([ac.lat, ac.lon]);
    if (t.pts.length > 80) t.pts.shift();
    t.seen = now;
  });
  for (const [hex, t] of trails) if (now - t.seen > 15 * 60 * 1000) trails.delete(hex);
}
const trailPoints = hex => (trails.get(hex) || { pts: [] }).pts;

// ---- Lookups: exact model + route from adsbdb (free, allows browser access).
async function lookup(store, key, url, pick) {
  const cur = store.get(key);
  if (cur && (cur.status !== "error" || Date.now() < cur.retryAt)) return;
  store.set(key, { status: "pending" });
  try {
    const res = await fetch(url);
    if (res.status === 404) {
      store.set(key, { status: "none" });
    } else if (!res.ok) {
      throw new Error("status " + res.status);
    } else {
      const v = pick(await res.json());
      store.set(key, v ? { status: "ok", data: v } : { status: "none" });
    }
  } catch (e) {
    store.set(key, { status: "error", retryAt: Date.now() + 60000 });
  }
  tickLive();
}

function enrich(ac) {
  if (ac.hex) {
    lookup(acInfo, ac.hex, `https://api.adsbdb.com/v0/aircraft/${encodeURIComponent(ac.hex)}`,
      j => j && j.response && typeof j.response === "object" ? j.response.aircraft : null);
  }
  if (/^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(ac.callsign)) {
    lookup(routeInfo, ac.callsign, `https://api.adsbdb.com/v0/callsign/${encodeURIComponent(ac.callsign)}`,
      j => j && j.response && typeof j.response === "object" ? j.response.flightroute : null);
  }
}

// A callsign database can be stale or reused, so check the plane is roughly between the two airports.
function routePlausible(r, lat, lon) {
  const o = r.origin, d = r.destination;
  if (!o || !d || o.latitude == null || d.latitude == null) return true;
  const total = haversine(o.latitude, o.longitude, d.latitude, d.longitude);
  if (total < 50) return true;
  const via = haversine(o.latitude, o.longitude, lat, lon) + haversine(lat, lon, d.latitude, d.longitude);
  return via <= total * 1.25 + 50;
}

const num = n => Math.round(n).toLocaleString("en-US");

function modelText(ac) {
  const i = acInfo.get(ac.hex);
  if (i && i.status === "ok") {
    const d = i.data;
    const name = [d.manufacturer, d.type].filter(Boolean).join(" ");
    const code = d.icao_type || ac.type;
    return name ? `${name}${code ? " (" + code + ")" : ""}` : (code || "Model unknown");
  }
  if (!i || i.status === "pending") return ac.type ? `${ac.type} · looking up model…` : "Looking up model…";
  return ac.type ? `${ac.type} (full model name not in database)` : "Model unknown";
}

function ownerText(ac) {
  const i = acInfo.get(ac.hex);
  const d = i && i.status === "ok" ? i.data : null;
  const owner = (d && d.registered_owner) || ac.op;
  return owner || "";
}

function airportLabel(a) {
  if (!a) return "?";
  const code = a.iata_code || a.icao_code || "?";
  return a.municipality ? `${code} ${a.municipality}` : code;
}

function routeHtml(ac) {
  if (!/^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(ac.callsign)) return '<span class="dim">No scheduled route (private or special flight)</span>';
  const i = routeInfo.get(ac.callsign);
  if (!i || i.status === "pending") return '<span class="dim">Looking up route…</span>';
  if (i.status === "error") return '<span class="dim">Route lookup failed, will retry</span>';
  if (i.status === "none") return '<span class="dim">Route unknown</span>';
  const r = i.data;
  const text = `${esc(airportLabel(r.origin))} → ${esc(airportLabel(r.destination))}`;
  if (!routePlausible(r, ac.lat, ac.lon)) {
    return `<span class="warn">⚠ ${text}</span><br><span class="dim">Listed for this callsign, but this flight is not on that path. Route unconfirmed.</span>`;
  }
  return text;
}

function vertText(vr) {
  if (vr == null) return "";
  if (vr >= 300) return `climbing ${num(vr)} ft/min`;
  if (vr <= -300) return `descending ${num(-vr)} ft/min`;
  return "level";
}

// Contents of the popup and of the sidebar card.
function boxHtml(ac, dist, elev) {
  const label = ac.callsign || ac.reg || ac.hex;
  const where = ac.country ? (COUNTRY_NAMES[ac.country] || ac.country) : "Unknown origin";
  const owner = ownerText(ac);
  const speed = ac.gs ? `${num(ac.gs)} kt (${num(ac.gs * 1.852)} km/h)` : "speed n/a";
  const vt = vertText(ac.vr);
  return `
    <div class="title">${esc(label)}${ac.reg && ac.reg !== label ? ` <span class="type">${esc(ac.reg)}</span>` : ""}</div>
    <div class="model">${esc(modelText(ac))}</div>
    ${owner ? `<div class="owner">${esc(owner)}</div>` : ""}
    <div class="route">${routeHtml(ac)}</div>
    <div class="meta">${esc(where)} · ${num(ac.altFt)} ft (${num(ac.altM)} m) · ${speed}</div>
    <div class="meta">Heading ${Math.round(ac.track)}°${vt ? " · " + vt : ""}${ac.squawk ? " · squawk " + esc(ac.squawk) : ""}${ac.emergency ? ' · <span class="warn">EMERGENCY: ' + esc(ac.emergency) + "</span>" : ""}</div>
    <div class="meta">${(dist * 0.621371).toFixed(1)} mi (${dist.toFixed(1)} km) away · ${elev.toFixed(0)}° above horizon · ${esc(categoryName(ac.cat))}</div>
    <div class="why">${ac.reasons.map(r => `<span>${esc(r)}</span>`).join("")}</div>`;
}

// Re-filter the aircraft already downloaded (used by sliders and checkboxes).
function applyFilters() {
  if (userLat == null) return;
  const now = Date.now();
  const maxDist = parseFloat($("max-distance").value);
  const minElev = parseFloat($("min-elevation").value);
  const f = currentFilters();
  const all = lastAircraft.map(ac => {
    const pos = projected(ac, now);
    const dist = haversine(userLat, userLon, pos[0], pos[1]);
    const elev = elevationAngle(ac.altM, dist);
    return { ...ac, dist, elev, reasons: isInteresting(ac, f), inView: dist <= maxDist && elev >= minElev };
  });
  const interesting = all.filter(a => a.reasons && a.inView).sort((a, b) => a.dist - b.dist);
  const others = all.filter(a => !(a.reasons && a.inView));
  const inViewCount = all.filter(a => a.inView).length;
  const miss = all.filter(a => a.reasons && !a.inView).sort((a, b) => a.dist - b.dist)[0];

  renderAircraft(interesting, others);
  $("stats").textContent = `${all.length} aircraft in range · ${inViewCount} in view · ${interesting.length} interesting`;

  let note = "";
  if (!all.length) {
    note = "No aircraft reported in range. Coverage can be thin here.";
  } else if (!interesting.length && miss) {
    const why = miss.dist > maxDist && miss.elev < minElev ? "too far and too low"
      : miss.dist > maxDist ? "too far" : "too low";
    note = `Closest interesting, not visible: ${miss.callsign || miss.reg || miss.hex} · ${miss.dist.toFixed(0)} km · ${miss.elev.toFixed(0)}° (${why})`;
  } else if (!interesting.length) {
    note = "Nothing interesting in range right now.";
  }
  $("near-miss").textContent = note;
}

function renderAircraft(interesting, others = []) {
  aircraftLayer.clearLayers();
  nearbyLayer.clearLayers();
  live = [];
  dots = [];

  // Faint dots: every other aircraft the app can see (not interesting, or not visible).
  others.forEach(ac => {
    const name = ac.callsign || ac.reg || ac.hex;
    const dot = L.circleMarker(projected(ac), {
      radius: 3, color: "#94a3b8", weight: 1, opacity: 0.7, fillColor: "#94a3b8", fillOpacity: 0.45
    }).bindTooltip(`${esc(name)}${ac.type ? " · " + esc(ac.type) : ""} · ${num(ac.altFt)} ft`).addTo(nearbyLayer);
    dots.push({ ac, dot });
  });

  const container = $("alerts-container");
  container.innerHTML = "";
  if (!interesting.length) {
    container.innerHTML = '<p class="empty">No interesting aircraft in view right now.</p>';
    return;
  }

  const now = Date.now();
  interesting.forEach(ac => {
    enrich(ac);
    const pos = projected(ac, now);

    // Track across the map: every real fix so far, plus the plane's current position.
    const line = L.polyline(trailPoints(ac.hex).concat([pos]), { color: "#38bdf8", weight: 2.5, opacity: 0.85 }).addTo(aircraftLayer);

    const marker = L.marker(pos, {
      icon: L.divIcon({
        className: "plane-icon",
        html: `<div style="transform:rotate(${ac.track - 45}deg);font-size:20px;">✈︎</div>`,
        iconSize: [24, 24]
      })
    }).addTo(aircraftLayer);
    marker.bindPopup("", { maxWidth: 320 });

    const card = document.createElement("div");
    card.className = "alert-card";
    card.innerHTML = '<div class="box"></div>';
    card.onclick = () => {
      map.setView(marker.getLatLng(), 10);
      marker.openPopup();
    };
    container.appendChild(card);

    live.push({ ac, marker, line, card, html: "" });

    // Browser notification (only while this tab is open)
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const last = lastAlerted.get(ac.hex);
      if (!last || now - last > REALERT_MS) {
        const label = ac.callsign || ac.reg || ac.hex;
        new Notification(`✈ ${label} overhead`, {
          body: `${ac.reasons.join(", ")} · ${ac.dist.toFixed(1)} km · ${ac.elev.toFixed(0)}° elevation`
        });
        lastAlerted.set(ac.hex, now);
      }
    }
  });
  tickLive();
}

// Runs every second: glides planes along their track, extends trails, refreshes the detail boxes.
function tickLive() {
  if (userLat == null) return;
  const now = Date.now();
  dots.forEach(({ ac, dot }) => dot.setLatLng(projected(ac, now)));
  live.forEach(e => {
    const pos = projected(e.ac, now);
    const dist = haversine(userLat, userLon, pos[0], pos[1]);
    const elev = elevationAngle(e.ac.altM, dist);
    e.marker.setLatLng(pos);
    e.line.setLatLngs(trailPoints(e.ac.hex).concat([pos]));
    const html = boxHtml(e.ac, dist, elev);
    if (html !== e.html) {
      e.html = html;
      e.card.firstChild.innerHTML = html;
      e.marker.setPopupContent(`<div class="popup-box">${html}</div>`);
    }
  });
}

async function refresh() {
  if (userLat == null || loading) return;
  loading = true;
  updateAgeLabel();
  try {
    lastAircraft = await fetchAircraft(userLat, userLon);
    recordTrails();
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
  if (loading) { el.textContent = "Updating…"; return; }
  if (lastUpdateTs == null) {
    el.textContent = lastError ? "Update failed: " + lastError : (userLat == null ? "Never updated" : "Waiting for first update…");
    el.classList.toggle("stale", !!lastError);
    return;
  }
  const age = Math.round((Date.now() - lastUpdateTs) / 1000);
  let t = `Updated ${fmtAge(age)} ago`;
  if ($("auto-refresh").checked && refreshDueAt) {
    t += ` · next in ${fmtAge(Math.max(0, Math.round((refreshDueAt - Date.now()) / 1000)))}`;
  }
  if (lastError) t += ` · last try failed: ${lastError}`;
  el.textContent = t;
  el.classList.toggle("stale", !!lastError || age > (REFRESH_MS / 1000) * 2);
}
setInterval(() => { updateAgeLabel(); tickLive(); }, 1000);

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
