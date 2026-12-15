// Settings page for "Interesting". Every change is validated, saved, and re-judged live.

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clone = o => JSON.parse(JSON.stringify(o));

// Friendly names shown when hovering a type chip.
const TYPE_NAMES = {
  A388: "Airbus A380-800", A380: "Airbus A380", A225: "Antonov An-225", A124: "Antonov An-124", B741: "Boeing 747-100", B742: "Boeing 747-200",
  B743: "Boeing 747-300", B744: "Boeing 747-400", B748: "Boeing 747-8", B772: "Boeing 777-200", B77L: "Boeing 777-200LR", B77W: "Boeing 777-300ER",
  B773: "Boeing 777-300", B788: "Boeing 787-8", B789: "Boeing 787-9", B78X: "Boeing 787-10", A332: "Airbus A330-200", A333: "Airbus A330-300",
  A338: "Airbus A330-800", A339: "Airbus A330-900", A342: "Airbus A340-200", A343: "Airbus A340-300", A345: "Airbus A340-500", A346: "Airbus A340-600",
  A358: "Airbus A350-800", A359: "Airbus A350-900", A35K: "Airbus A350-1000", A310: "Airbus A310", B762: "Boeing 767-200", B763: "Boeing 767-300",
  B764: "Boeing 767-400", MD11: "McDonnell Douglas MD-11", IL96: "Ilyushin Il-96", C5M: "Lockheed C-5M Galaxy", C5: "Lockheed C-5 Galaxy",
  C17: "Boeing C-17 Globemaster III", B52: "Boeing B-52 Stratofortress", B1: "Rockwell B-1 Lancer", B2: "Northrop B-2 Spirit",
  K35R: "Boeing KC-135R tanker", KC10: "McDonnell Douglas KC-10 tanker", KC46: "Boeing KC-46 Pegasus", E3CF: "Boeing E-3 Sentry AWACS",
  E6: "Boeing E-6 Mercury", B703: "Boeing 707", C135: "Boeing C-135", C172: "Cessna 172", B738: "Boeing 737-800", A320: "Airbus A320", C130: "Lockheed C-130 Hercules"
};

let S = PlanesRules.load();
let undoStack = [];
let lastPush = 0;
let preview = { ac: [], loc: null, home: "US", at: 0, error: "" };

// ---------- paths ----------
const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) {
  const ks = p.split("."), last = ks.pop();
  ks.reduce((a, k) => a[k], o)[last] = v;
}

// ---------- save / undo ----------
let saveTimer = null;
function commit(bulk) {
  const now = Date.now();
  if (bulk || now - lastPush > 1500) { undoStack.push(JSON.stringify(S)); if (undoStack.length > 30) undoStack.shift(); }
  lastPush = now;
  S = PlanesRules.sanitize(S);
  const ok = PlanesRules.save(S);
  const el = $("save-state");
  el.textContent = ok ? "Saved ✓" : "Could not save here (private mode?). Changes last until you leave.";
  el.classList.toggle("bad", !ok);
  clearTimeout(saveTimer);
  if (ok) saveTimer = setTimeout(() => { el.textContent = "All changes saved"; }, 2500);
  renderAll();
}
function replaceSettings(next, keepView) {
  undoStack.push(JSON.stringify(S)); lastPush = Date.now();
  if (keepView) next.view = S.view, next.alerts = S.alerts;
  S = PlanesRules.sanitize(next);
  PlanesRules.save(S);
  $("save-state").textContent = "Saved ✓";
  renderAll();
}
$("undo-btn").onclick = () => {
  const prev = undoStack.pop();
  if (!prev) return;
  S = PlanesRules.sanitize(JSON.parse(prev)); lastPush = 0;
  PlanesRules.save(S);
  $("save-state").textContent = "Undone ✓";
  renderAll();
};

// ---------- rendering ----------
const focused = el => el === document.activeElement;

function renderPresets() {
  const box = $("presets");
  const cur = JSON.stringify(withFixed(S));
  box.innerHTML = PlanesRules.PRESETS.map(p => {
    const active = JSON.stringify(withFixed(PlanesRules.preset(p.id))) === cur;
    return `<button type="button" class="preset${active ? " active" : ""}" data-preset="${p.id}">
      <b>${esc(p.name)}</b><span>${esc(p.text)}</span>${active ? "<i>In use</i>" : ""}</button>`;
  }).join("");
  box.querySelectorAll("[data-preset]").forEach(b => {
    b.onclick = () => {
      const next = PlanesRules.preset(b.dataset.preset);
      replaceSettings(next, true);
    };
  });
}
// Compare rules only (the map distance and alert timing are not part of a preset).
function withFixed(s) { const c = clone(s); delete c.view; delete c.alerts; return c; }

function renderChips(box) {
  const path = box.dataset.list, kind = box.dataset.kind;
  const items = getPath(S, path);
  if (!box._built) {
    box._built = true;
    box.innerHTML = `<div class="chips"></div><div class="add"><input type="text" list="${kind === "country" ? "dl-country" : ""}" placeholder="${esc(box.dataset.ph || "")}" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Add entry"><button type="button" class="btn small">Add</button><button type="button" class="link reset">Reset list</button></div><div class="err" role="alert"></div>`;
    const input = box.querySelector("input"), err = box.querySelector(".err");
    const add = () => {
      const parts = input.value.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
      if (!parts.length) return;
      const bad = [], list = getPath(S, path).slice();
      for (let raw of parts) {
        let v = raw.toUpperCase();
        if (kind === "country") v = countryCode(raw);
        if (v && PlanesRules.ENTRY[kind].test(v)) { if (!list.includes(v)) list.push(v); } else bad.push(raw);
      }
      if (bad.length) { err.textContent = `Not valid here: ${bad.join(", ")}. ${HINTS[kind]}`; input.value = bad.join(" "); }
      else { err.textContent = ""; input.value = ""; }
      if (list.length !== getPath(S, path).length) { setPath(S, path, list); commit(); }
    };
    input.onkeydown = e => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } };
    input.onchange = add;
    box.querySelector(".btn").onclick = add;
    box.querySelector(".reset").onclick = () => {
      setPath(S, path, getPath(PlanesRules.DEFAULTS(), path)); err.textContent = ""; commit(true);
    };
  }
  const chips = box.querySelector(".chips");
  chips.innerHTML = items.length ? items.map(v => {
    const title = kind === "type" ? TYPE_NAMES[v] : kind === "country" ? COUNTRY_NAMES[v] : kind === "glob" ? globHelp(v) : "";
    return `<span class="chip" ${title ? `title="${esc(title)}"` : ""}>${esc(v)}<button type="button" aria-label="Remove ${esc(v)}" data-v="${esc(v)}">×</button></span>`;
  }).join("") : '<span class="none">None</span>';
  chips.querySelectorAll("button").forEach(b => {
    b.onclick = () => { setPath(S, path, getPath(S, path).filter(x => x !== b.dataset.v)); commit(true); };
  });
  const def = JSON.stringify(getPath(PlanesRules.DEFAULTS(), path));
  box.querySelector(".reset").hidden = JSON.stringify(items) === def || def === "[]";
}
const HINTS = {
  glob: "Use letters, digits, and * ? # only (max 24).",
  type: "Use an ICAO type code of up to 4 letters or digits, like B744.",
  hex: "Use exactly 6 hex characters, like A1B2C3.",
  squawk: "Use 4 digits from 0 to 7, like 7700.",
  country: "Use a 2-letter country code or a name from the list."
};
function globHelp(v) {
  if (!/[*?#]/.test(v)) return "Exact match";
  return "Pattern: " + v.replace(/\*/g, "any text").replace(/\?/g, "any character").replace(/#/g, "a digit");
}
function countryCode(raw) {
  const t = raw.trim().replace(/\s+—.*$/, "").toUpperCase();
  if (COUNTRY_NAMES[t]) return t;
  const hit = Object.entries(COUNTRY_NAMES).find(([, n]) => n.toUpperCase() === t);
  return hit ? hit[0] : null;
}

function renderChecks(box) {
  const path = box.dataset.checks, cur = getPath(S, path);
  if (!box._built) {
    box._built = true;
    box.innerHTML = box.dataset.cats.split(" ").map(c =>
      `<label class="opt"><input type="checkbox" value="${c}"> <b>${c}</b> ${esc(PlanesRules.CATEGORY_LABELS[c])}</label>`).join("");
    box.querySelectorAll("input").forEach(i => {
      i.onchange = () => {
        const set = new Set(getPath(S, path));
        i.checked ? set.add(i.value) : set.delete(i.value);
        setPath(S, path, [...set]); commit(true);
      };
    });
  }
  box.querySelectorAll("input").forEach(i => { i.checked = cur.includes(i.value); });
}

function renderControls() {
  document.querySelectorAll("[data-path]").forEach(el => {
    const v = getPath(S, el.dataset.path);
    if (el.type === "checkbox") el.checked = !!v;
    else if (!focused(el)) el.value = v;
  });
  document.querySelectorAll("[data-list]").forEach(renderChips);
  document.querySelectorAll("[data-checks]").forEach(renderChecks);
  const sums = PlanesRules.describe(S);
  document.querySelectorAll(".rule").forEach(r => {
    const k = r.dataset.rule, on = S.rules[k].on;
    r.classList.toggle("off", !on);
    r.querySelector("[data-sum]").textContent = (on ? "Matches: " : "") + sums[k];
  });
  $("v-dist").textContent = S.view.maxDistKm;
  $("v-dist-mi").textContent = (S.view.maxDistKm * 0.621371).toFixed(0);
  $("v-elev").textContent = S.view.minElevDeg;
  const F = S.rules.foreign;
  $("foreign-countries").hidden = F.mode === "all";
  $("foreign-list-label").textContent = F.mode === "only" ? "Only flag aircraft from" : "Don't flag aircraft from";
  $("undo-btn").disabled = undoStack.length === 0;
}

// ---------- generic bindings ----------
document.addEventListener("input", e => {
  const el = e.target, p = el.dataset && el.dataset.path;
  if (!p) return;
  if (el.type === "checkbox") setPath(S, p, el.checked);
  else if (el.type === "number" || el.type === "range") { if (el.value === "" || !Number.isFinite(Number(el.value))) return; setPath(S, p, Number(el.value)); }
  else setPath(S, p, el.value);
  commit(el.type === "checkbox" || el.tagName === "SELECT");
});
// Number boxes: snap back to the allowed range when the person leaves them.
document.addEventListener("focusout", e => { if (e.target.type === "number" && e.target.dataset.path) renderControls(); });

// ---------- selects ----------
(function fillSelects() {
  const names = Object.entries(COUNTRY_NAMES).sort((a, b) => a[1].localeCompare(b[1]));
  $("home-select").innerHTML = '<option value="auto">Detect from my watch point</option>' +
    names.map(([c, n]) => `<option value="${c}">${esc(n)} (${c})</option>`).join("");
  $("t-country").innerHTML = '<option value="">Unknown</option>' + names.map(([c, n]) => `<option value="${c}">${esc(n)} (${c})</option>`).join("");
  $("t-cat").innerHTML = '<option value="">Unknown</option>' + Object.entries(PlanesRules.CATEGORY_LABELS).map(([c, n]) => `<option value="${c}">${c} ${esc(n)}</option>`).join("");
  const dl = document.createElement("datalist");
  dl.id = "dl-country";
  dl.innerHTML = names.map(([c, n]) => `<option value="${c} — ${esc(n)}">`).join("");
  document.body.appendChild(dl);
})();

// ---------- tester ----------
function runTest() {
  const ac = {
    callsign: $("t-callsign").value.trim().toUpperCase(), type: $("t-type").value.trim().toUpperCase(),
    reg: $("t-reg").value.trim().toUpperCase(), hex: $("t-hex").value.trim().toUpperCase(),
    cat: $("t-cat").value, country: $("t-country").value || null,
    altFt: Number($("t-alt").value) || 0, gs: Number($("t-gs").value) || 0, squawk: $("t-squawk").value.trim(), emergency: "",
    flags: ($("t-mil").checked ? 1 : 0) | ($("t-int").checked ? 2 : 0)
  };
  const home = homeFor();
  const r = PlanesRules.evaluate(ac, S, home);
  const out = $("t-result");
  if (r.excluded) { out.className = "t-result no"; out.textContent = `Hidden by your exclusions (${r.excluded}).`; }
  else if (r.reasons.length) { out.className = "t-result yes"; out.innerHTML = "Interesting: " + r.reasons.map(tag).join(" "); }
  else { out.className = "t-result no"; out.textContent = "Not interesting. No rule matches."; }
}
document.querySelectorAll(".grid-test input, .grid-test select").forEach(el => { el.oninput = runTest; el.onchange = runTest; });

// ---------- preview ----------
const tag = r => `<span class="tag t-${esc(r)}">${esc(r)}</span>`;
function homeFor() {
  const h = S.rules.foreign.home;
  return h === "auto" ? (preview.home || "US") : h;
}
function parseLoc(t) {
  const m = String(t).trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
async function loadPreview(loc, home) {
  preview.loc = loc; preview.home = home || preview.home;
  $("pv-loc").value = `${loc.lat.toFixed(3)}, ${loc.lon.toFixed(3)}`;
  $("pv-summary").textContent = "Loading aircraft…";
  try {
    const res = await fetch(`${API}/${loc.lat.toFixed(2)}/${loc.lon.toFixed(2)}/${FETCH_RADIUS_NM}`);
    if (!res.ok) throw new Error("Data source returned " + res.status);
    const data = await res.json();
    preview.ac = (data.ac || []).filter(a => typeof a.lat === "number" && typeof a.lon === "number" && a.alt_baro !== "ground").map(normalize);
    preview.at = Date.now(); preview.error = "";
  } catch (e) {
    preview.error = (e && e.message) || "Could not load aircraft."; preview.ac = [];
  }
  renderPreview();
}
function renderPreview() {
  if (!preview.loc) return;
  if (preview.error) { $("pv-summary").textContent = preview.error + " Try Go again in a minute."; $("pv-table").innerHTML = ""; $("live-count").textContent = "Preview unavailable"; return; }
  const home = homeFor(), only = $("pv-only").checked;
  const rows = preview.ac.map(ac => {
    const dist = haversine(preview.loc.lat, preview.loc.lon, ac.lat, ac.lon);
    const elev = elevationAngle(ac.altM, dist);
    const r = PlanesRules.evaluate(ac, S, home);
    return { ac, dist, elev, r, inView: dist <= S.view.maxDistKm && elev >= S.view.minElevDeg };
  });
  const match = rows.filter(x => x.r.reasons.length), shown = match.filter(x => x.inView);
  rows.sort((a, b) => (b.r.reasons.length > 0) - (a.r.reasons.length > 0) || a.dist - b.dist);
  const list = only ? rows.filter(x => x.r.reasons.length) : rows;
  const age = Math.max(0, Math.round((Date.now() - preview.at) / 1000));
  $("pv-summary").innerHTML = `<b>${match.length}</b> of ${rows.length} aircraft match · <b>${shown.length}</b> would show on the map now · home ${esc(home)} · ${age}s old`;
  $("live-count").textContent = `${match.length} of ${rows.length} nearby aircraft match · see preview ↓`;
  $("pv-table").innerHTML = list.length ? `<table><thead><tr><th>Aircraft</th><th>Alt</th><th>Dist</th><th>Result</th></tr></thead><tbody>` +
    list.slice(0, 80).map(x => {
      const a = x.ac, name = a.callsign || a.reg || a.hex;
      const res = x.r.reasons.length ? x.r.reasons.map(tag).join(" ") + (x.inView ? "" : ' <span class="dim">out of view</span>')
        : x.r.excluded ? `<span class="dim">hidden: ${esc(x.r.excluded)}</span>` : '<span class="dim">—</span>';
      return `<tr class="${x.r.reasons.length ? "hit" : ""}"><td><b>${esc(name)}</b><div class="dim">${esc(a.type || "?")}${a.country ? " · " + esc(a.country) : ""}</div></td>
        <td>${Math.round(a.altFt / 100) * 100 ? (Math.round(a.altFt / 100) * 100).toLocaleString() : "0"} ft</td><td>${x.dist.toFixed(0)} km</td><td>${res}</td></tr>`;
    }).join("") + "</tbody></table>" : '<p class="empty">Nothing to show.</p>';
}
$("pv-only").onchange = renderPreview;
$("pv-go").onclick = () => {
  const loc = parseLoc($("pv-loc").value);
  if (!loc) { $("pv-summary").textContent = "Enter coordinates like 39.83, -84.05."; return; }
  loadPreview(loc);
};
$("pv-loc").onkeydown = e => { if (e.key === "Enter") $("pv-go").click(); };
$("pv-saved").onclick = () => {
  const l = PlanesRules.loadLoc();
  if (l) loadPreview(l, l.home); else $("pv-summary").textContent = "No location saved yet. Set a watch point on the map page first, or enter coordinates.";
};
$("pv-here").onclick = () => {
  if (!navigator.geolocation) { $("pv-summary").textContent = "This browser has no location. Enter coordinates instead."; return; }
  navigator.geolocation.getCurrentPosition(p => loadPreview({ lat: p.coords.latitude, lon: p.coords.longitude }),
    () => { $("pv-summary").textContent = "Location was blocked. Enter coordinates instead."; }, { timeout: 10000 });
};
setInterval(() => { if (!document.hidden && preview.loc && Date.now() - preview.at > 45000) loadPreview(preview.loc); }, 15000);
setInterval(() => { if (!document.hidden && preview.loc && !preview.error) renderPreview(); }, 5000);

// ---------- backup / share ----------
function msg(t, bad) { const m = $("io-msg"); m.textContent = t; m.classList.toggle("bad", !!bad); }
$("copy-link").onclick = async () => {
  const url = `${location.origin}/settings.html#s=${PlanesRules.encodeShare(S)}`;
  try { await navigator.clipboard.writeText(url); msg("Link copied. Anyone who opens it can apply these settings."); }
  catch (e) { prompt("Copy this link:", url); }
};
$("export-btn").onclick = () => {
  const blob = new Blob([JSON.stringify(S, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "planes-interesting-settings.json";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  msg("Downloaded planes-interesting-settings.json");
};
$("import-file").onchange = async e => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  if (f.size > 200000) { msg("That file is too big to be a settings file.", true); return; }
  try {
    const obj = JSON.parse(await f.text());
    if (!obj || typeof obj !== "object" || !obj.rules) throw new Error("bad");
    replaceSettings(obj); msg("Imported. Anything invalid in the file was ignored.");
  } catch (err) { msg("That file is not a valid settings file.", true); }
};
$("reset-btn").onclick = () => {
  if (!confirm("Reset all settings to the defaults? You can still use Undo afterwards.")) return;
  replaceSettings(PlanesRules.DEFAULTS()); msg("Reset to defaults.");
};

// A share link: ask before applying, never silently.
(function sharedLink() {
  const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  const incoming = PlanesRules.decodeShare(m[1]);
  history_replace();
  if (!incoming) { msg("The shared link could not be read.", true); return; }
  $("shared-banner").hidden = false;
  $("shared-apply").onclick = () => { replaceSettings(incoming); $("shared-banner").hidden = true; msg("Shared settings applied."); };
  $("shared-ignore").onclick = () => { $("shared-banner").hidden = true; };
})();
function history_replace() { try { window.history.replaceState(null, "", location.pathname); } catch (e) { /* ignore */ } }

// Changes made in another tab show up here too.
window.addEventListener("storage", e => { if (e.key === PlanesRules.KEY) { S = PlanesRules.load(); renderAll(); } });

function renderAll() { renderPresets(); renderControls(); renderPreview(); runTest(); }

renderAll();
{
  const l = PlanesRules.loadLoc();
  if (l) loadPreview(l, l.home);
  else $("pv-summary").textContent = "No watch point saved yet. Enter coordinates (like 39.83, -84.05) or use your location.";
}
