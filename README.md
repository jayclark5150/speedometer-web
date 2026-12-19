# Speedometer (Web)

**Version 1.2.0** · [Changelog](CHANGELOG.md)

A GPS-based speedometer and trip computer that runs entirely in the browser — a web port of
[iOSSpeedometer](https://github.com/jayclark5150/iOSSpeedometer). No build step, no backend,
no accounts. It's a static site you can host for free on GitHub Pages.

## Features

- **Live speed** — large readout driven by the device GPS, with mph ⇄ km/h toggle.
- **GPS accuracy indicator** — color-coded signal quality with the current ± error in meters.
- **Activity modes** — Drive / Walk / Bike, each with its own auto-start threshold.
- **Automatic trip detection** — recording starts when you begin moving.
- **Trip stats** — distance, elapsed time, average speed, and max speed.
- **Live map + route** — your path drawn on an OpenStreetMap basemap (via Leaflet, no API key).
- **Trip history** — completed trips saved locally in your browser (`localStorage`), each with
  a mini route-map thumbnail.
- **GPX export** — download any saved trip as a standard `.gpx` track (with timestamps) for
  Strava, Garmin Connect, Google Earth, etc.
- **Offline support** — a service worker caches the app shell, so it loads without a
  connection (live map tiles still need the network).
- **Screen stays awake** while recording (Wake Lock API, where supported).
- **Installable** as a PWA (Add to Home Screen).

## How it works

Everything is client-side vanilla JavaScript:

| Original (iOS) | Web equivalent |
| --- | --- |
| Core Location | `navigator.geolocation.watchPosition` |
| MapKit | Leaflet + OpenStreetMap tiles |
| SwiftData persistence | `localStorage` |
| Prevent screen lock | Wake Lock API |
| Apple Health workouts | *(not available on the web — omitted)* |

## Running locally

Geolocation requires a **secure context**, so `file://` won't work. Serve over HTTP on
`localhost` (treated as secure) or over HTTPS:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

On a phone you need real HTTPS — deploy to GitHub Pages (below) and open that URL.

## Deploy to GitHub Pages

1. Create a repo on GitHub and push this folder (the local git repo is already initialized):
   ```sh
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
2. In the repo: **Settings → Pages → Build and deployment**.
3. Set **Source: Deploy from a branch**, **Branch: `main` / `root`**, then **Save**.
4. Your app will be live at `https://<you>.github.io/<repo>/` within a minute.

## Files

- `index.html` — markup and CDN includes
- `styles.css` — dark UI styling
- `app.js` — all logic (geolocation, map, trips, history, GPX export, wake lock)
- `sw.js` — service worker for offline app-shell caching
- `manifest.webmanifest`, `icon.svg` — PWA install metadata
- `CHANGELOG.md` — version history

## Notes & limitations

- GPS speed/accuracy quality depends on the device. Phones with real GPS are far better than
  laptops using Wi-Fi positioning.
- Browsers throttle background tabs; keep the tab foregrounded while recording.
- iOS Safari supports Geolocation and Wake Lock (16.4+). Add to Home Screen for a full-screen feel.

## License

MIT — see [LICENSE](LICENSE).
