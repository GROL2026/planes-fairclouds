# planes.fairclouds.com

Interesting aircraft overhead & in view.

Shows (and can notify you about) **military**, **government**, **foreign**, and **large/heavy** aircraft that are close enough and high enough above the horizon that you should be able to see them.

## Features
- Place search (city, airport name, or coordinates), browser geolocation, or click the map
- Live map (Leaflet + OpenStreetMap)
- Filters for military / government / foreign / large
- Distance + elevation-angle visibility gate (sliders re-filter instantly)
- Browser notifications (only while the tab is open)
- Auto-refresh every 3 minutes
- Data from adsb.lol

## How it works
A static site (the `public/` folder) deployed to **GitHub Pages** by `.github/workflows/pages.yml` on every push to `main`. The custom domain comes from `public/CNAME` and the `planes` CNAME record at GoDaddy.

Browsers cannot read adsb.lol directly (it sends no CORS header), so the page calls a tiny **Cloudflare Worker** (`planes-api`, free plan) that fetches `https://api.adsb.lol/v2/point/{lat}/{lon}/{radius}` and adds the CORS header. It only answers `/point/<lat>/<lon>/<radius>` (radius capped at 100 nm) and caches for 20 seconds. Source: `worker/planes-api.js` (paste into the Worker editor in the Cloudflare dashboard to change it).

## Notes
- "Military" uses adsb.lol's military flag plus a few callsign prefixes.
- "Foreign" compares the aircraft's ICAO address block with the country of the watch point.
- "Large / Heavy" means ADS-B category A4/A5 or a known big-jet type.
- "In view" is geometric only (ignores terrain, buildings, weather).
- Coverage depends on volunteer ADS-B receivers.
- Personal / non-commercial use.

## Local
```bash
cd public
python3 -m http.server 8080
```
The Worker only allows requests from planes.fairclouds.com, so aircraft data will not load from localhost.
