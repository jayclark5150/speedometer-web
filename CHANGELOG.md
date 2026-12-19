# Changelog

## 1.2.0

- **Route thumbnail** on each History card — the saved track is drawn as an inline SVG
  polyline (start/end markers included). Keyless and works offline; no map image service.

## 1.1.0

- **Average speed** stat added to the live display and to each saved trip card.
- **GPX export** — every trip in History has a "↓ GPX" button that downloads a
  standard `.gpx` track (with timestamps) you can open in Strava, Garmin, Google Earth, etc.
- **Offline support** — a service worker pre-caches the app shell and Leaflet, so the app
  loads and runs without a connection (map tiles still need the network).
- Saved trips now store per-point timestamps.

## 1.0.0

- Initial web port of iOSSpeedometer.
- Live GPS speed with mph/km/h toggle and accuracy indicator.
- Drive / Walk / Bike modes with automatic trip detection.
- Trip stats: distance, duration, max speed.
- Live route map (Leaflet + OpenStreetMap).
- Trip history in localStorage.
- Wake Lock screen persistence; installable as a PWA.
