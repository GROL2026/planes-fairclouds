// Definition of "Interesting": defaults, validation, storage, and the matching engine.
// Used by both the map page and the settings page, so they always agree.

const PlanesRules = (() => {
  const KEY = "planes.settings.v1";
  const LOC_KEY = "planes.loc";

  const CATEGORY_LABELS = {
    A1: "Light (under 15,500 lb)", A2: "Small (to 75,000 lb)", A3: "Large (airliners, e.g. 737, A320)",
    A4: "High-vortex large (e.g. 757)", A5: "Heavy (over 300,000 lb)", A6: "High performance (fighters, jets)",
    A7: "Rotorcraft (helicopters)", B1: "Glider", B2: "Balloon / airship", B4: "Ultralight", B6: "Drone / UAV"
  };

  const BIG_TYPES = [
    "A388", "A380", "B741", "B742", "B743", "B744", "B748", "B772", "B77L", "B77W", "B773",
    "B788", "B789", "B78X", "A332", "A333", "A338", "A339", "A342", "A343", "A345", "A346",
    "A358", "A359", "A35K", "A310", "B762", "B763", "B764", "MD11", "IL96", "A124", "A225",
    "C5M", "C5", "C17", "B52", "B1", "B2", "K35R", "KC10", "KC46", "E3CF", "E6", "B703", "C135"
  ];
  const RARE_TYPES = ["A388", "A225", "A124", "C5M", "C5", "C17", "B52", "B1", "B2", "KC46", "K35R", "KC10", "E3CF", "E6", "B748", "A346"];
  const MIL_CALLSIGNS = ["RCH#*", "REACH#*", "CNV#*", "PAT#*", "SAM#*", "EXEC#*", "DUKE#*", "NAVY#*", "ARMY#*", "HKY#*", "TOPCAT#*", "VIPER#*", "IRON#*", "BOLT#*", "MOOSE#*"];
  const GOV_CALLSIGNS = ["SAM#*", "EXEC#*", "PAT#*", "NASA#*", "CBP#*", "CGNR#*"];

  const DEFAULTS = () => ({
    v: 1,
    view: { maxDistKm: 25, minElevDeg: 20 },
    alerts: { realertMin: 30 },
    rules: {
      military:  { on: true, useDb: true, callsigns: [...MIL_CALLSIGNS] },
      government:{ on: true, useDb: true, callsigns: [...GOV_CALLSIGNS] },
      foreign:   { on: true, home: "auto", mode: "all", countries: [] },
      large:     { on: true, categories: ["A4", "A5"], types: [...BIG_TYPES] },
      emergency: { on: true, useField: true, squawks: ["7500", "7600", "7700"] },
      category:  { on: false, categories: ["A7"] },
      watchlist: { on: false, callsigns: [], regs: [], hexes: [], types: [] },
      profile:   { on: false, lowOn: true, lowFt: 2000, fastOn: false, fastKt: 500, highOn: false, highFt: 45000 },
      everything:{ on: false }
    },
    exclude: { types: [], callsigns: [], regs: [], emergencyOverrides: true }
  });

  // Order and labels used everywhere (quick toggles, preview tags, summaries).
  const RULE_META = [
    { key: "military", label: "Military" },
    { key: "government", label: "Government / notable" },
    { key: "foreign", label: "Foreign" },
    { key: "large", label: "Large / Heavy" },
    { key: "emergency", label: "Emergency" },
    { key: "category", label: "Aircraft class" },
    { key: "watchlist", label: "Watchlist" },
    { key: "profile", label: "Unusual flight" },
    { key: "everything", label: "Everything" }
  ];

  // ---- Patterns. * = any text, ? = any one character, # = one digit. Everything else is literal.
  const reCache = new Map();
  function globRe(p) {
    let r = reCache.get(p);
    if (!r) {
      const s = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/#/g, "\\d");
      r = new RegExp("^" + s + "$");
      reCache.set(p, r);
    }
    return r;
  }
  const matchAny = (list, value) => !!value && list.some(p => globRe(p).test(value));

  // ---- Validation. Anything unexpected is dropped or replaced by the default.
  const ENTRY = {
    glob: /^[A-Z0-9*?#-]{1,24}$/,
    type: /^[A-Z0-9*?]{1,4}$/,
    hex: /^[0-9A-F]{6}$/,
    squawk: /^[0-7]{4}$/,
    country: /^[A-Z]{2}$/
  };
  function cleanList(arr, kind) {
    if (!Array.isArray(arr)) return null;
    const out = [];
    for (let x of arr) {
      x = String(x == null ? "" : x).trim().toUpperCase();
      if (ENTRY[kind].test(x) && !out.includes(x)) out.push(x);
      if (out.length >= 300) break;
    }
    return out;
  }
  const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  const bool = (v, d) => typeof v === "boolean" ? v : d;
  const oneOf = (v, list, d) => list.includes(v) ? v : d;

  function sanitize(input) {
    const d = DEFAULTS();
    const i = input && typeof input === "object" ? input : {};
    const r = i.rules || {}, x = i.exclude || {};
    const L = (v, kind, def) => cleanList(v, kind) || def;
    const cats = (v, def) => Array.isArray(v) ? [...new Set(v.filter(c => CATEGORY_LABELS[c]))] : def;
    const o = d.rules;
    return {
      v: 1,
      view: { maxDistKm: num(i.view && i.view.maxDistKm, 5, 80, d.view.maxDistKm), minElevDeg: num(i.view && i.view.minElevDeg, 0, 80, d.view.minElevDeg) },
      alerts: { realertMin: num(i.alerts && i.alerts.realertMin, 1, 1440, d.alerts.realertMin) },
      rules: {
        military: { on: bool(r.military && r.military.on, o.military.on), useDb: bool(r.military && r.military.useDb, true), callsigns: L(r.military && r.military.callsigns, "glob", o.military.callsigns) },
        government: { on: bool(r.government && r.government.on, o.government.on), useDb: bool(r.government && r.government.useDb, true), callsigns: L(r.government && r.government.callsigns, "glob", o.government.callsigns) },
        foreign: {
          on: bool(r.foreign && r.foreign.on, o.foreign.on),
          home: (() => { const h = String((r.foreign && r.foreign.home) || "auto"); return h.toLowerCase() === "auto" ? "auto" : ENTRY.country.test(h.toUpperCase()) ? h.toUpperCase() : "auto"; })(),
          mode: oneOf(r.foreign && r.foreign.mode, ["all", "only", "except"], "all"),
          countries: L(r.foreign && r.foreign.countries, "country", [])
        },
        large: { on: bool(r.large && r.large.on, o.large.on), categories: cats(r.large && r.large.categories, o.large.categories), types: L(r.large && r.large.types, "type", o.large.types) },
        emergency: { on: bool(r.emergency && r.emergency.on, o.emergency.on), useField: bool(r.emergency && r.emergency.useField, true), squawks: L(r.emergency && r.emergency.squawks, "squawk", o.emergency.squawks) },
        category: { on: bool(r.category && r.category.on, false), categories: cats(r.category && r.category.categories, o.category.categories) },
        watchlist: {
          on: bool(r.watchlist && r.watchlist.on, false),
          callsigns: L(r.watchlist && r.watchlist.callsigns, "glob", []), regs: L(r.watchlist && r.watchlist.regs, "glob", []),
          hexes: L(r.watchlist && r.watchlist.hexes, "hex", []), types: L(r.watchlist && r.watchlist.types, "type", [])
        },
        profile: {
          on: bool(r.profile && r.profile.on, false),
          lowOn: bool(r.profile && r.profile.lowOn, true), lowFt: num(r.profile && r.profile.lowFt, 100, 20000, 2000),
          fastOn: bool(r.profile && r.profile.fastOn, false), fastKt: num(r.profile && r.profile.fastKt, 100, 1500, 500),
          highOn: bool(r.profile && r.profile.highOn, false), highFt: num(r.profile && r.profile.highFt, 20000, 80000, 45000)
        },
        everything: { on: bool(r.everything && r.everything.on, false) }
      },
      exclude: {
        types: L(x.types, "type", []), callsigns: L(x.callsigns, "glob", []), regs: L(x.regs, "glob", []),
        emergencyOverrides: bool(x.emergencyOverrides, true)
      }
    };
  }

  // ---- Storage and sharing.
  function load() {
    try { return sanitize(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return sanitize(null); }
  }
  function save(S) {
    try { localStorage.setItem(KEY, JSON.stringify(S)); return true; } catch (e) { return false; }
  }
  function loadLoc() {
    try {
      const l = JSON.parse(localStorage.getItem(LOC_KEY));
      if (l && Number.isFinite(l.lat) && Number.isFinite(l.lon)) return l;
    } catch (e) { /* none saved */ }
    return null;
  }
  function saveLoc(lat, lon, home) {
    try { localStorage.setItem(LOC_KEY, JSON.stringify({ lat, lon, home: home || null })); } catch (e) { /* ignore */ }
  }
  const b64 = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64 = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
  const encodeShare = S => b64(JSON.stringify(S));
  function decodeShare(str) { try { return sanitize(JSON.parse(unb64(str))); } catch (e) { return null; } }

  // ---- The matching engine.
  // ac needs: callsign, reg, type, cat, flags, hex, country, altFt, gs, squawk, emergency.
  // Returns { reasons: [...], excluded: null | "type X" ... }.
  function evaluate(ac, S, homeCode) {
    const R = S.rules, why = [];
    const emergency = R.emergency.on && ((R.emergency.useField && ac.emergency) || R.emergency.squawks.includes(ac.squawk));

    const E = S.exclude;
    let excluded = null;
    if (matchAny(E.types, ac.type)) excluded = "type " + ac.type;
    else if (matchAny(E.callsigns, ac.callsign)) excluded = "callsign " + ac.callsign;
    else if (matchAny(E.regs, ac.reg)) excluded = "registration " + ac.reg;
    if (excluded && !(emergency && E.emergencyOverrides)) return { reasons: [], excluded };
    excluded = null;

    if (R.everything.on) why.push("everything");
    if (R.military.on && ((R.military.useDb && (ac.flags & 1)) || matchAny(R.military.callsigns, ac.callsign))) why.push("military");
    if (R.government.on && ((R.government.useDb && (ac.flags & 2)) || matchAny(R.government.callsigns, ac.callsign))) why.push("government");
    if (R.foreign.on && ac.country) {
      const F = R.foreign, home = F.home === "auto" ? homeCode : F.home;
      const away = ac.country !== home, listed = F.countries.includes(ac.country);
      if ((F.mode === "all" && away) || (F.mode === "only" && listed) || (F.mode === "except" && away && !listed)) why.push("foreign");
    }
    if (R.large.on && (R.large.categories.includes(ac.cat) || matchAny(R.large.types, ac.type))) why.push("large");
    if (emergency) why.push("emergency");
    if (R.category.on && R.category.categories.includes(ac.cat)) why.push("class");
    const W = R.watchlist;
    if (W.on && (matchAny(W.callsigns, ac.callsign) || matchAny(W.regs, ac.reg) || W.hexes.includes((ac.hex || "").toUpperCase()) || matchAny(W.types, ac.type))) why.push("watchlist");
    const P = R.profile;
    if (P.on) {
      if (P.lowOn && ac.altFt > 0 && ac.altFt < P.lowFt) why.push("low");
      if (P.fastOn && ac.gs > P.fastKt) why.push("fast");
      if (P.highOn && ac.altFt > P.highFt) why.push("high");
    }
    return { reasons: why, excluded: null };
  }

  // ---- Presets: each is a change on top of the defaults.
  const off = { on: false };
  const PRESETS = [
    { id: "classic", name: "Classic (default)", text: "Military, government, foreign, large, plus emergencies.", make: d => d },
    { id: "mil", name: "Military & government", text: "Only military and government aircraft, plus emergencies.", make: d => { d.rules.foreign.on = false; d.rules.large.on = false; return d; } },
    { id: "heavy", name: "Heavies & foreign airlines", text: "Big jets and foreign carriers, for airliner spotting.", make: d => {
      d.rules.military.on = false; d.rules.government.on = false; d.rules.large.categories = ["A3", "A4", "A5"]; return d; } },
    { id: "rare", name: "Rare birds", text: "Military, government, emergencies, and unusual big types (A380, B-52, C-5...).", make: d => {
      d.rules.foreign.on = false; d.rules.large.categories = []; d.rules.large.types = [...RARE_TYPES]; return d; } },
    { id: "heli", name: "Helicopters & low flyers", text: "Helicopters and anything under 1,500 ft.", make: d => {
      Object.assign(d.rules.military, off); Object.assign(d.rules.government, off); Object.assign(d.rules.foreign, off); Object.assign(d.rules.large, off);
      d.rules.category = { on: true, categories: ["A7"] }; d.rules.profile.on = true; d.rules.profile.lowFt = 1500; return d; } },
    { id: "emerg", name: "Emergencies only", text: "Squawk 7500 / 7600 / 7700 or an emergency status. Nothing else.", make: d => {
      ["military", "government", "foreign", "large"].forEach(k => d.rules[k].on = false); return d; } },
    { id: "all", name: "Everything", text: "Every aircraft in view counts. Handy for testing.", make: d => { d.rules.everything.on = true; return d; } }
  ];
  function preset(id, keepView) {
    const p = PRESETS.find(x => x.id === id);
    return p ? sanitize(p.make(DEFAULTS())) : null;
  }

  // One-line plain-English summary of each rule, for the settings page and the map page.
  function describe(S) {
    const R = S.rules, out = {};
    const n = (a, w) => a.length + " " + w + (a.length === 1 ? "" : "s");
    out.military = R.military.on ? [R.military.useDb ? "flagged military in the database" : null, R.military.callsigns.length ? n(R.military.callsigns, "callsign pattern") : null].filter(Boolean).join(" or ") || "no conditions set" : "off";
    out.government = R.government.on ? [R.government.useDb ? "flagged notable in the database" : null, R.government.callsigns.length ? n(R.government.callsigns, "callsign pattern") : null].filter(Boolean).join(" or ") || "no conditions set" : "off";
    out.foreign = !R.foreign.on ? "off" : R.foreign.mode === "all" ? "registered outside your home country" :
      R.foreign.mode === "only" ? (R.foreign.countries.length ? "registered in " + R.foreign.countries.join(", ") : "no countries chosen") :
        "outside home country, except " + (R.foreign.countries.join(", ") || "none");
    out.large = !R.large.on ? "off" : [R.large.categories.length ? "class " + R.large.categories.join("/") : null, R.large.types.length ? n(R.large.types, "type") : null].filter(Boolean).join(" or ") || "no conditions set";
    out.emergency = !R.emergency.on ? "off" : "squawk " + (R.emergency.squawks.join("/") || "none") + (R.emergency.useField ? " or emergency status" : "");
    out.category = !R.category.on ? "off" : R.category.categories.length ? "class " + R.category.categories.join("/") : "no classes chosen";
    const W = R.watchlist, wn = W.callsigns.length + W.regs.length + W.hexes.length + W.types.length;
    out.watchlist = !W.on ? "off" : wn ? wn + " watched entr" + (wn === 1 ? "y" : "ies") : "empty";
    const P = R.profile, pp = [];
    if (P.lowOn) pp.push("below " + P.lowFt.toLocaleString() + " ft"); if (P.fastOn) pp.push("over " + P.fastKt + " kt"); if (P.highOn) pp.push("above " + P.highFt.toLocaleString() + " ft");
    out.profile = !P.on ? "off" : pp.join(", ") || "nothing selected";
    out.everything = R.everything.on ? "every aircraft" : "off";
    return out;
  }

  const api = { KEY, LOC_KEY, CATEGORY_LABELS, BIG_TYPES, RARE_TYPES, MIL_CALLSIGNS, GOV_CALLSIGNS, RULE_META, PRESETS, DEFAULTS, ENTRY,
    sanitize, load, save, loadLoc, saveLoc, encodeShare, decodeShare, evaluate, preset, describe, globRe };
  if (typeof module !== "undefined") module.exports = api;
  return api;
})();
