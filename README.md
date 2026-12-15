# planes.fairclouds.com

Interesting aircraft overhead & in view.

Notifies you when a **military**, **government**, **foreign**, or **large/heavy** aircraft is close enough and at a high enough elevation angle that you should be able to see it.

## Features
- Browser geolocation
- Live map (Leaflet + OpenStreetMap)
- Filters for military / government / foreign / large
- Distance + elevation-angle visibility gate
- Browser notifications
- Auto-refresh (every 3 minutes)
- Data from OpenSky Network (non-commercial) + adsb.lol (unfiltered military)

## Deploy
This is a pure static site. Deploy the `public/` folder to:

- **Cloudflare Pages** (recommended — point planes.fairclouds.com CNAME)
- Vercel
- Netlify
- GitHub Pages

### Cloudflare Pages
1. Connect the GitHub repo
2. Build command: (none)
3. Output directory: `public`
4. Custom domain: `planes.fairclouds.com`

### Local
```bash
cd public
python3 -m http.server 8080
# open http://localhost:8080
```

## Notes
- OpenSky free tier has rate limits. The 3-minute poll is conservative.
- Military detection uses adsb.lol `/v2/mil` + callsign heuristics.
- “In view” is geometric only (ignores terrain, buildings, weather).
- Personal / non-commercial use only, per OpenSky terms.
- Coverage depends on volunteer ADS-B receivers.

## Customize
Edit filters and thresholds in the sidebar, or tweak the logic in `public/app.js`.
