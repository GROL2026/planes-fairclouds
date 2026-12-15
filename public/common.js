// Shared helpers used by the map page and the settings page.
const FT_TO_M = 0.3048;
const API = "https://planes-api.wayne-a-harris.workers.dev/point";
const FETCH_RADIUS_NM = 50; // about 92 km, covers the 80 km slider maximum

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

if (typeof module !== "undefined") module.exports = { API, FETCH_RADIUS_NM, FT_TO_M, HEX_BLOCKS, COUNTRY_NAMES, countryFromHex, haversine, elevationAngle, categoryName, normalize };
