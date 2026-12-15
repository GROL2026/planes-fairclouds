// "Chem Trails Detected" - a joke filter. SATIRE: when ticked it invents 5-9 fake flights around
// the watch point. Nothing here is real data. Loaded after app.js; it wraps a few app.js functions
// so the rest of the app is untouched. To remove the joke: delete this file, its <script> tag and
// the #chem block in index.html.
(() => {
  const PREFIXES = ["ATMOS", "STRATO", "AEROSOL", "CIRRUS", "HAZE", "MISTER", "VAPOR", "NIMBUS"];
  const AGENCIES = [
    "Bureau of Atmospheric Particulate Enrichment",
    "Office of Sky Seasoning & Cloud Affairs",
    "Dept. of Stratospheric Aerosol Logistics",
    "Joint Task Force Cirrus Enhancement",
    "Federal Agency for Overhead Haze Management"
  ];
  const MODELS = [
    "Boeing KC-135R Stratotanker (Aerosol Dispersal Variant)",
    "Boeing KC-135R Stratotanker (Dispersal Variant, Block III)",
    "Boeing 707-320 (Particulate Release Configuration)",
    "Lockheed C-130H Hercules (Mist Delivery Pod)"
  ];
  const PAYLOADS = [
    "Barium-Flavored Sky Sprinkles",
    "Government-Grade Mind-Calming Aerosol (Lot 7)",
    "Industrial Cirrus Enhancement Compound",
    "Premium Lavender Haze (Unapproved)",
    "Extra-Strength Contrail Concentrate",
    "Fluoridated Cloud Seed, Cloud Grade"
  ];
  const GREEK = ["ALPHA", "BRAVO", "CHARLIE", "DELTA", "ECHO", "FOXTROT"];

  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const isOn = () => $("chem-toggle").checked;
  const notFake = a => !a.fake;
  let sig = "";

  function makeFakes(lat, lon) {
    const n = 5 + Math.floor(Math.random() * 5);           // 5 to 9 sorties
    const now = Date.now();
    const used = new Set();
    const out = [];
    for (let i = 0; i < n; i++) {
      const altFt = Math.round(rnd(30000, 41000) / 100) * 100;
      const altM = altFt * FT_TO_M;
      // keep every fake inside the current distance + elevation gate so it is always "in view"
      const minE = Math.min(S.view.minElevDeg + 3, 85);
      const dmax = Math.min(S.view.maxDistKm * 0.9, altM / Math.tan(minE * Math.PI / 180) / 1000 * 0.9);
      const dist = Math.max(0.5, dmax * (0.25 + 0.75 * Math.random()));
      const brg = rnd(0, 360);
      const [la, lo] = destPoint(lat, lon, brg, dist * 1000);
      const track = (brg + (Math.random() < 0.5 ? 90 : 270)) % 360;
      let callsign;
      do { callsign = pick(PREFIXES) + (1 + Math.floor(Math.random() * 98)); } while (used.has(callsign));
      used.add(callsign);
      const hex = "fc" + String(i + 1).padStart(2, "0") + Math.floor(Math.random() * 256).toString(16).padStart(2, "0");
      const trail = [];
      for (let k = 8; k >= 0; k--) trail.push(destPoint(la, lo, (track + 180) % 360, k * 6000));
      trails.set(hex, { pts: trail, seen: now });
      out.push({
        fake: true, hex, callsign,
        reg: "N" + (100 + Math.floor(Math.random() * 900)) + "CT",
        type: "K35R", op: pick(AGENCIES), cat: "A5", flags: 0,
        lat: la, lon: lo, t0: now, altFt, altM,
        gs: Math.round(rnd(150, 230)), track, vr: 0,
        squawk: "0420", emergency: "", country: "US",
        model: pick(MODELS), payload: pick(PAYLOADS),
        corridor: (1 + Math.floor(Math.random() * 9)) + "-" + pick(GREEK)
      });
    }
    return out;
  }

  // --- wrap app.js functions (they are plain globals, so reassigning them is enough) ---
  const _fetch = fetchAircraft;
  fetchAircraft = async (lat, lon) => {
    const list = await _fetch(lat, lon);
    return isOn() ? list.filter(notFake).concat(makeFakes(lat, lon)) : list;
  };

  const _judge = judge;
  judge = ac => ac.fake ? ["chem trails detected", "dispersal active"] : _judge(ac);

  const _enrich = enrich;
  enrich = ac => { if (!ac.fake) _enrich(ac); };   // never look fake planes up in the real database

  const _box = boxHtml;
  boxHtml = (ac, dist, elev) => {
    if (!ac.fake) return _box(ac, dist, elev);
    return `
    <div class="title">${esc(ac.callsign)} <span class="type">${esc(ac.reg)}</span></div>
    <div class="model">${esc(ac.model)}</div>
    <div class="owner">${esc(ac.op)}</div>
    <div class="route">Payload: ${esc(ac.payload)}<br><span class="dim">Dispersal Corridor ${esc(ac.corridor)} · Clearance: CLASSIFIED (Level 9)</span></div>
    <div class="meta">Registry: United States (allegedly) · ${num(ac.altFt)} ft (${num(ac.altM)} m) · ${num(ac.gs)} kt (${num(ac.gs * 1.852)} km/h)</div>
    <div class="meta">Heading ${Math.round(ac.track)}° · level · squawk ${esc(ac.squawk)} · nozzles open</div>
    <div class="meta">${(dist * 0.621371).toFixed(1)} mi (${dist.toFixed(1)} km) away · ${elev.toFixed(0)}° above horizon · SATIRE, NOT REAL</div>
    <div class="why">${ac.reasons.map(r => `<span>${esc(r)}</span>`).join("")}</div>`;
  };

  const _render = renderAircraft;
  renderAircraft = (interesting, others) => {
    _render(interesting, others);
    live.forEach(e => {
      if (!e.ac.fake) return;
      e.line.setStyle({ color: "#f1f5f9", weight: 6, opacity: 0.9, lineCap: "round" });   // the "chem trail"
      e.marker.setIcon(L.divIcon({
        className: "plane-icon",
        html: `<div style="transform:rotate(${e.ac.track - 45}deg);font-size:20px;color:#a3e635;text-shadow:0 0 6px #a3e635">✈︎</div>`,
        iconSize: [24, 24]
      }));
    });
  };

  const _setLocation = setLocation;
  setLocation = (lat, lon, label) => {
    _setLocation(lat, lon, label);
    if (isOn()) { lastAircraft = makeFakes(lat, lon); applyFilters(); }
  };

  const _apply = applyFilters;
  applyFilters = () => {
    if (isOn() && userLat != null) {
      const key = [S.view.maxDistKm, S.view.minElevDeg, userLat, userLon].join("|");
      const now = Date.now();
      const vis = lastAircraft.filter(a => {
        if (!a.fake) return false;
        const p = projected(a, now), d = haversine(userLat, userLon, p[0], p[1]);
        return d <= S.view.maxDistKm && elevationAngle(a.altM, d) >= S.view.minElevDeg;
      }).length;
      if (key !== sig || vis < 5) {      // keep 5-9 sorties on screen
        sig = key;
        lastAircraft = lastAircraft.filter(notFake).concat(makeFakes(userLat, userLon));
      }
    }
    _apply();
    updateNote();
  };

  function updateNote() {
    const el = $("chem-note");
    if (!isOn()) { el.hidden = true; return; }
    const n = lastAircraft.filter(a => a.fake).length;
    el.hidden = false;
    el.innerHTML = `<b>ATMOSPHERIC AEROSOL SURVEILLANCE BULLETIN AASB-${new Date().toISOString().slice(0, 10)}</b><br>` +
      `${n} active dispersal sorties confirmed in sector. Authorized by the Office of Sky Seasoning.<br>` +
      `<i>Satire: these flights are made up. No chemtrails were detected.</i>`;
  }

  $("chem-toggle").onchange = () => {
    if (isOn()) {
      if (userLat == null) {                       // no watch point yet: use wherever the map is centered
        const c = map.getCenter();
        setPlaceNote("Map center");
        setLocation(c.lat, c.lng, "Map center");
        return;
      }
      sig = "";
    } else {
      lastAircraft = lastAircraft.filter(notFake);
    }
    applyFilters();
  };
})();
