// Cloudflare Worker "planes-api" - CORS proxy for adsb.lol point queries.
// Deployed at https://planes-api.wayne-a-harris.workers.dev
const A = "https://planes.fairclouds.com";

export default {
  async fetch(q) {
    const o = q.headers.get("Origin") || "";
    const h = { "Access-Control-Allow-Origin": o === A ? o : A, "Vary": "Origin" };
    if (q.method === "OPTIONS") {
      return new Response(null, { headers: { ...h, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" } });
    }
    const m = new URL(q.url).pathname.match(/^\/point\/(-?\d{1,3}(?:\.\d{1,4})?)\/(-?\d{1,3}(?:\.\d{1,4})?)\/(\d{1,3})$/);
    if (!m) return new Response("Not found", { status: 404, headers: h });
    const r = Math.min(+m[3], 100);
    const u = "https://api.adsb.lol/v2/point/" + m[1] + "/" + m[2] + "/" + r;
    const p = await fetch(u, { cf: { cacheTtl: 20, cacheEverything: true } });
    return new Response(p.body, { status: p.status, headers: { ...h, "Content-Type": "application/json", "Cache-Control": "public, max-age=20" } });
  }
};
