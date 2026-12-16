// "Santa Tracker" - a seasonal just-for-fun overlay. Loaded after app.js; it only reads app.js globals
// (map, userLat, userLon, S, destPoint, haversine, elevationAngle, num, esc, $) and wraps nothing.
//
// Sightings: one about every 10-15 minutes, around the clock, whether or not anyone is watching.
// There is no server. The schedule is a pure function of the clock (a seeded hash from a fixed start
// date), so every visitor computes the same sightings at the same moments. The sleigh's position is
// placed relative to each visitor's own watch point.
// To remove it: delete this file, its <script> tag and the #santa block in index.html.
(() => {
  const KEY = "planes.santa.on";
  const DUR = 150000;                       // a sighting stays in view for 2.5 minutes
  const ANCHOR = Date.UTC(2026, 10, 1);     // schedule origin (Nov 1 2026 UTC)
  const DAY = 86400000;

  const REINDEER = ["Dasher", "Dancer", "Prancer", "Vixen", "Comet", "Cupid", "Donner", "Blitzen", "Rudolph"];
  const DIRS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
  const LINES = [
    "Sleigh on a low-level test run. Rudolph reports a slight crosswind.",
    "Dasher is ahead of schedule. Dancer is not amused.",
    "Peppermint contrails detected. Smells like cocoa.",
    "Jingle bells heard on 121.5 MHz guard frequency.",
    "Squawking 1225. Flight plan: direct North Pole, VFR, no flight following.",
    "Reindeer holding tight formation. Vixen showing off.",
    "Rudolph's nose is bouncing off the cloud deck. Very festive.",
    "Elf navigator requests a vector around a snow squall.",
    "Last-minute list check. Someone moved from Naughty to Nice.",
    "Sleigh sags a little. Heavy load of toys, light load of cookies.",
    "Blitzen lost a bell. Spare bell deployed.",
    "Pilot waves. This is not a drill. This is a very merry pass.",
    "Cookie crumbs reported falling. Please do not feed the reindeer.",
    "Santa asks if the chimney is clear. Flight crew says maybe.",
    "Comet and Cupid swapped positions mid-flight. Smooth.",
    "Brief hover to adjust the sack. Everything accounted for."
  ];

  // ---- the shared schedule -------------------------------------------------------------------
  function hash(i, k) {                     // deterministic 0..1 from two integers
    let t = (Math.imul(i, 374761393) + Math.imul(k, 668265263) + 1013904223) | 0;
    t = Math.imul(t ^ (t >>> 15), 2246822519);
    t ^= t >>> 13;
    t = Math.imul(t, 3266489917);
    t ^= t >>> 16;
    return (t >>> 0) / 4294967296;
  }
  const pick = (a, x) => a[Math.floor(x * a.length) % a.length];

  const starts = [];                        // starts[i] = when sighting i begins
  let cursor = ANCHOR;
  function ensure(upTo) {
    while (cursor <= upTo) {
      cursor += 600000 + 300000 * hash(starts.length, 1);   // gap of 10 to 15 minutes
      starts.push(cursor);
    }
  }
  function latestIndex(now) {
    ensure(now + 3600000);
    let i = starts.length - 1;
    while (i >= 0 && starts[i] > now) i--;
    return i;
  }
  function sighting(i) {
    const r = k => hash(i, k + 10);
    const brg = r(1) * 360;
    return {
      i, start: starts[i], brg,
      dir: DIRS[Math.round(brg / 45) % 8],
      frac: 0.25 + 0.5 * r(2),
      head: (brg + 90 + (r(3) - 0.5) * 60 + 360) % 360,
      elevAdd: r(4) * 25,
      lead: pick(REINDEER, r(5)),
      line: pick(LINES, r(6)),
      cookies: 3 + Math.floor(r(7) * 40),
      call: "KRINGLE" + (1 + Math.floor(r(8) * 99))
    };
  }

  // Where the sleigh is for this viewer: a path that crosses their own view, inside the distance
  // and elevation gate, flying roughly across (not toward) the watch point.
  function place(sg, now) {
    const maxD = S.view.maxDistKm, minE = S.view.minElevDeg;
    const cd = Math.max(2, sg.frac * maxD);
    const len = Math.min(120, Math.max(15, 1.6 * maxD));
    const elev = Math.min(80, Math.max(minE + 5, 25) + sg.elevAdd);
    const altM = Math.max(300, cd * 1000 * Math.tan(elev * Math.PI / 180));
    const c = destPoint(userLat, userLon, sg.brg, cd * 1000);
    const u = Math.min(1, Math.max(0, (now - sg.start) / DUR));
    const at = x => destPoint(c[0], c[1], sg.head, (x - 0.5) * len * 1000);
    const pos = at(u);
    const trail = [];
    for (let k = 0; k <= 12; k++) trail.push(at(u * k / 12));
    const dist = haversine(userLat, userLon, pos[0], pos[1]);
    return {
      pos, trail, altM, dist, u,
      ahead: at(Math.min(1.2, u + 0.02)),
      elev: elevationAngle(altM, dist),
      kmh: len / (DUR / 3600000)
    };
  }

  // ---- the season: where is Santa and what is he up to --------------------------------------
  function phase(now) {
    const d = new Date(now);
    const Y = (d.getMonth() === 0 && d.getDate() <= 6) ? d.getFullYear() - 1 : d.getFullYear();
    const launch = Date.UTC(Y, 11, 24, 10);                  // Christmas hits UTC+14 first
    const mine = new Date(Y, 11, 25, 0, 0, 0).getTime();     // midnight where this browser is
    const done = new Date(Y, 11, 25, 6, 0, 0).getTime();
    const end = Date.UTC(Y, 11, 25, 12);                     // Christmas leaves UTC-12
    const o = { Y, launch, end, flying: now >= launch && now < end };
    if (now < launch - 7 * DAY) {
      Object.assign(o, { title: "Workshop at full tilt", line: "Elves on overtime. Sightings this early are test flights.", label: "Sleigh launch in", target: launch });
    } else if (now < launch - 2 * DAY) {
      Object.assign(o, { title: "Reindeer flight training", line: "Formation drills and bell tuning. Expect low, fast passes.", label: "Sleigh launch in", target: launch });
    } else if (now < launch) {
      Object.assign(o, { title: "Final pre-flight checks", line: "Runners waxed, bells tuned, cookie bay empty and ready.", label: "Sleigh launch in", target: launch });
    } else if (now < mine) {
      Object.assign(o, { title: "🛷 SLEIGH LAUNCHED!", line: "Santa is en route, working west across the globe.", label: "Santa reaches your time zone in", target: mine });
    } else if (now < done) {
      Object.assign(o, { title: "🎅 SANTA IS IN YOUR TIME ZONE!", line: "Stay in bed. Cookie and milk levels are being assessed.", label: "Delivery window closes in", target: done });
    } else {
      Object.assign(o, { title: "Delivery complete", line: "Santa is resting. Next launch: Christmas Eve next year.", label: "", target: null });
    }
    return o;
  }
  // Santa rides the "it is midnight on Dec 25" line, from UTC+14 down to UTC-12 (26 hours).
  function globalPos(Y, now) {
    const hrs = (Date.UTC(Y, 11, 25) - now) / 3600000;
    const lon = (((15 * hrs + 540) % 360) + 360) % 360 - 180;
    const lat = 30 * Math.sin(hrs * 0.9) + 12;
    return { lat, lon, pct: Math.min(100, Math.max(0, (14 - hrs) / 26 * 100)) };
  }

  // ---- state + DOM ---------------------------------------------------------------------------
  let on = false;
  try { on = localStorage.getItem(KEY) === "1"; } catch (e) { /* storage blocked */ }
  const announced = new Set();
  let layer = null, sleighIdx = -1, trailRed, trailGreen, marker, nose, gMarker, toastTimer, lastPanel = "", lastPop = "";

  const css = document.createElement("style");
  css.textContent = `
    #santa-panel{margin:.35rem 0 .6rem;padding:.5rem .6rem;border:1px solid #b91c1c;border-left:4px solid #16a34a;border-radius:6px;background:rgba(185,28,28,.08);font-size:.78rem;line-height:1.4}
    #santa-panel .st{font-weight:700;font-size:.85rem}
    #santa-panel .ct{margin:.3rem 0}
    #santa-panel .ct b{font-variant-numeric:tabular-nums}
    #santa-panel .alert{margin:.35rem 0;padding:.3rem .45rem;border-radius:5px;background:#b91c1c;color:#fff;font-weight:700}
    #santa-panel button{margin:.2rem .3rem .2rem 0;padding:.2rem .5rem;border:1px solid #16a34a;border-radius:5px;background:transparent;color:inherit;cursor:pointer;font-size:.75rem}
    #santa-panel ul{margin:.25rem 0 0;padding-left:1.1rem}
    #santa-panel li{margin:.15rem 0}
    #santa-panel .dim{opacity:.7}
    #santa-toast{position:fixed;top:72px;left:50%;transform:translateX(-50%);z-index:3000;max-width:90vw;padding:.6rem 1rem;border-radius:8px;background:linear-gradient(90deg,#b91c1c,#15803d);color:#fff;font-weight:600;box-shadow:0 4px 16px rgba(0,0,0,.35);cursor:pointer}
    #santa-toast[hidden]{display:none}`;
  document.head.appendChild(css);

  const toast = document.createElement("div");
  toast.id = "santa-toast";
  toast.hidden = true;
  document.body.appendChild(toast);

  const fmt = ms => {
    let s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return (d ? d + "d " : "") + (d || h ? h + "h " : "") + m + "m " + s + "s";
  };
  const clock = ts => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const ago = ms => ms < 60000 ? "just now" : Math.round(ms / 60000) + " min ago";

  function sleighBox(sg, p) {
    const altFt = p.altM / 0.3048, kt = p.kmh / 1.852;
    return `
    <div class="title">🎅 ${esc(sg.call)} <span class="type">SLEIGH-1</span></div>
    <div class="model">Open Sleigh, Magic Variant (Red, Hand-Waxed Runners)</div>
    <div class="owner">North Pole Logistics &amp; Cookie Reconnaissance Ltd.</div>
    <div class="route">${esc(sg.line)}<br><span class="dim">Lead: ${esc(sg.lead)} · 9 reindeer in formation · about ${sg.cookies} cookies aboard</span></div>
    <div class="meta">Registry: North Pole · ${num(altFt)} ft (${num(p.altM)} m) · ${num(kt)} kt (${num(p.kmh)} km/h)</div>
    <div class="meta">Heading ${Math.round(sg.head)}° · level · squawk 1225 · bells ringing</div>
    <div class="meta">${(p.dist * 0.621371).toFixed(1)} mi (${p.dist.toFixed(1)} km) away · ${p.elev.toFixed(0)}° above horizon</div>
    <div class="why"><span>santa sighting</span><span>nice list: verified</span></div>`;
  }

  function showToast(html) {
    toast.innerHTML = html;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 14000);
  }
  toast.onclick = () => { toast.hidden = true; goSleigh(); };

  function goSleigh() {
    if (marker) { map.setView(marker.getLatLng(), 11); marker.openPopup(); }
  }

  function clearSleigh() {
    if (!layer) return;
    [trailRed, trailGreen, marker, nose].forEach(l => l && layer.removeLayer(l));
    trailRed = trailGreen = marker = nose = null;
    sleighIdx = -1;
    lastPop = "";
  }

  function drawSleigh(sg, p) {
    if (sleighIdx !== sg.i) {
      clearSleigh();
      sleighIdx = sg.i;
      trailRed = L.polyline([], { color: "#dc2626", weight: 5, opacity: 0.9, lineCap: "round" }).addTo(layer);
      trailGreen = L.polyline([], { color: "#16a34a", weight: 5, opacity: 0.95, dashArray: "8 12" }).addTo(layer);
      nose = L.circleMarker(p.ahead, { radius: 5, color: "#fecaca", weight: 2, fillColor: "#ef4444", fillOpacity: 1 }).addTo(layer);
      marker = L.marker(p.pos, {
        zIndexOffset: 1000,
        icon: L.divIcon({
          className: "plane-icon",
          html: '<div style="font-size:26px;text-shadow:0 0 8px #ef4444,0 0 14px #fde047">🛷</div>',
          iconSize: [30, 30]
        })
      }).addTo(layer);
      marker.bindPopup("", { maxWidth: 320 });
    }
    trailRed.setLatLngs(p.trail);
    trailGreen.setLatLngs(p.trail);
    nose.setLatLng(p.ahead);
    marker.setLatLng(p.pos);
    const html = sleighBox(sg, p);
    if (html !== lastPop) { lastPop = html; marker.setPopupContent(`<div class="popup-box">${html}</div>`); }
  }

  function announce(sg) {
    const where = userLat != null ? `Look ${sg.dir}!` : "Set a watch point to see where.";
    showToast(`🎅 Santa's sleigh spotted! ${esc(where)} <span style="opacity:.8;font-weight:400">(tap to find it)</span>`);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification("🎅 Santa's sleigh spotted!", { body: sg.line });
    }
  }

  function panelHtml(now, ph, idx, active, g) {
    let h = `<div class="st">${ph.title}</div><div>${esc(ph.line)}</div>`;
    if (ph.target) h += `<div class="ct">${esc(ph.label)}: <b>${fmt(ph.target - now)}</b></div>`;
    if (ph.flying) {
      h += `<div class="ct">Santa is near ${Math.abs(g.lat).toFixed(1)}°${g.lat >= 0 ? "N" : "S"} ${Math.abs(g.lon).toFixed(1)}°${g.lon >= 0 ? "E" : "W"}<br>` +
        `<span class="dim">${g.pct.toFixed(0)}% of the planet delivered</span></div>`;
    }
    if (active) {
      const sg = sighting(idx);
      h += `<div class="alert">🔔 SLEIGH IN SIGHT${userLat != null ? " · look " + sg.dir : ""} · leaves view in ${fmt(sg.start + DUR - now)}</div>`;
    }
    h += "<div>";
    if (active && userLat != null) h += '<button data-act="sleigh">🛷 Show sleigh</button>';
    if (ph.flying) h += '<button data-act="find">🌍 Find Santa</button>';
    if (userLat != null) h += '<button data-act="me">📍 Back to me</button>';
    h += "</div>";
    if (userLat == null) h += '<div class="dim">Set a watch point (or click the map) to see the sleigh on the map.</div>';
    h += '<div style="margin-top:.4rem"><b>Recent sightings</b> <span class="dim">(same for everyone)</span><ul>';
    for (let j = idx; j > idx - 5 && j >= 0; j--) {
      const s = sighting(j);
      const live = j === idx && active;
      h += `<li>${live ? "<b>now</b>" : clock(s.start)} <span class="dim">${live ? "" : "· " + ago(now - s.start)}</span><br>${esc(s.line)}</li>`;
    }
    h += "</ul></div>";
    return h;
  }

  function tick() {
    const panel = $("santa-panel");
    if (!on) return;
    if (!layer) layer = L.layerGroup().addTo(map);
    const now = Date.now();
    const idx = latestIndex(now);
    const sg = sighting(idx);
    const active = now - sg.start < DUR;
    const ph = phase(now);
    const g = ph.flying ? globalPos(ph.Y, now) : null;

    if (active && !announced.has(idx)) { announced.add(idx); announce(sg); }

    if (active && userLat != null) drawSleigh(sg, place(sg, now)); else clearSleigh();

    if (g) {
      if (!gMarker) {
        gMarker = L.marker([g.lat, g.lon], { icon: L.divIcon({ className: "plane-icon", html: '<div style="font-size:26px">🎅</div>', iconSize: [30, 30] }) }).addTo(layer);
        gMarker.bindTooltip("Santa, somewhere over the world");
      }
      gMarker.setLatLng([g.lat, g.lon]);
    } else if (gMarker) { layer.removeLayer(gMarker); gMarker = null; }

    const html = panelHtml(now, ph, idx, active, g);
    if (html !== lastPanel) { lastPanel = html; panel.innerHTML = html; }
  }

  $("santa-panel").addEventListener("click", e => {
    const act = e.target && e.target.dataset && e.target.dataset.act;
    if (act === "sleigh") goSleigh();
    else if (act === "me" && userLat != null) map.setView([userLat, userLon], 9);
    else if (act === "find") {
      const ph = phase(Date.now());
      if (ph.flying) { const g = globalPos(ph.Y, Date.now()); map.setView([g.lat, g.lon], 3); }
    }
  });

  function apply() {
    $("santa-toggle").checked = on;
    $("santa-panel").hidden = !on;
    if (on) { lastPanel = ""; tick(); return; }
    toast.hidden = true;
    clearSleigh();
    if (layer) { layer.clearLayers(); gMarker = null; }
  }

  $("santa-toggle").onchange = () => {
    on = $("santa-toggle").checked;
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) { /* ignore */ }
    if (on && userLat == null) {             // no watch point yet: use wherever the map is centered
      const c = map.getCenter();
      setPlaceNote("Map center");
      setLocation(c.lat, c.lng, "Map center");
    }
    apply();
  };

  setInterval(tick, 1000);
  apply();
})();
