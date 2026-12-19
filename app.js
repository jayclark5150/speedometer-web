/* Speedometer — GPS speed & trip computer (web version)
 * Vanilla JS. Uses Geolocation, Leaflet, localStorage, Wake Lock. */
(() => {
  'use strict';

  const VERSION = '1.2.0';

  // ---- Config per activity mode -------------------------------------------
  const MODES = {
    drive: { label: 'Drive', autoStartSpeed: 2.0, minMoveAccuracy: 30 }, // m/s ~4.5mph
    walk:  { label: 'Walk',  autoStartSpeed: 0.4, minMoveAccuracy: 20 },
    bike:  { label: 'Bike',  autoStartSpeed: 0.8, minMoveAccuracy: 25 },
  };

  const MS_TO_MPH = 2.2369362921;
  const MS_TO_KMH = 3.6;
  const M_TO_MI = 0.000621371192;
  const M_TO_KM = 0.001;

  // ---- State ---------------------------------------------------------------
  const state = {
    unit: localStorage.getItem('spd_unit') || 'mph', // 'mph' | 'kmh'
    mode: localStorage.getItem('spd_mode') || 'drive',
    watchId: null,
    recording: false,
    trip: null,          // { start, points:[{lat,lng,t}], distance, maxSpeed }
    lastPoint: null,     // {lat,lng,t}
    wakeLock: null,
    map: null,
    marker: null,
    polyline: null,
    followMap: true,
    durationTimer: null,
  };

  // ---- Element refs --------------------------------------------------------
  const el = (id) => document.getElementById(id);
  const refs = {
    speedValue: el('speed-value'),
    unitToggle: el('unit-toggle'),
    statDistance: el('stat-distance'),
    statDistanceLabel: el('stat-distance-label'),
    statDuration: el('stat-duration'),
    statAvg: el('stat-avg'),
    statMax: el('stat-max'),
    gpsDot: el('gps-dot'),
    gpsText: el('gps-text'),
    startBtn: el('start-btn'),
    historyBtn: el('history-btn'),
    modeSwitch: el('mode-switch'),
    recBadge: el('recording-badge'),
    banner: el('banner'),
    speedScreen: el('speed-screen'),
    historyScreen: el('history-screen'),
    historyList: el('history-list'),
    historyEmpty: el('history-empty'),
  };

  // ---- Unit helpers --------------------------------------------------------
  const speedLabel = () => (state.unit === 'mph' ? 'mph' : 'km/h');
  const distLabel = () => (state.unit === 'mph' ? 'mi' : 'km');
  const toSpeed = (ms) => (state.unit === 'mph' ? ms * MS_TO_MPH : ms * MS_TO_KMH);
  const toDist = (m) => (state.unit === 'mph' ? m * M_TO_MI : m * M_TO_KM);

  // ---- Geometry: haversine distance in meters ------------------------------
  function haversine(a, b) {
    const R = 6371000;
    const dLat = (b.lat - a.lat) * Math.PI / 180;
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const lat1 = a.lat * Math.PI / 180;
    const lat2 = b.lat * Math.PI / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // ---- Banner --------------------------------------------------------------
  let bannerTimer = null;
  function showBanner(msg, isError = false, autoHide = 0) {
    refs.banner.textContent = msg;
    refs.banner.classList.toggle('error', isError);
    refs.banner.classList.remove('hidden');
    clearTimeout(bannerTimer);
    if (autoHide) bannerTimer = setTimeout(() => refs.banner.classList.add('hidden'), autoHide);
  }
  const hideBanner = () => refs.banner.classList.add('hidden');

  // ---- Display updates -----------------------------------------------------
  function renderSpeed(ms) {
    const v = toSpeed(Math.max(0, ms || 0));
    refs.speedValue.textContent = Math.round(v);
  }

  function renderStats() {
    const t = state.trip;
    const dist = t ? t.distance : 0;
    const maxMs = t ? t.maxSpeed : 0;
    const elapsedMs = t ? Date.now() - t.start : 0;
    refs.statDistance.textContent = toDist(dist).toFixed(1);
    refs.statDistanceLabel.textContent = distLabel();
    refs.statMax.textContent = Math.round(toSpeed(maxMs));
    refs.statAvg.textContent = Math.round(toSpeed(avgSpeedMs(dist, elapsedMs)));
    refs.statDuration.textContent = formatDuration(elapsedMs);
  }

  // Average speed (m/s) over the whole trip = total distance / total elapsed time.
  function avgSpeedMs(distanceM, elapsedMs) {
    const sec = elapsedMs / 1000;
    return sec > 0 ? distanceM / sec : 0;
  }

  function renderUnits() {
    refs.unitToggle.textContent = speedLabel();
    renderStats();
  }

  function formatDuration(ms) {
    const total = Math.floor(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function renderGps(accuracy) {
    refs.gpsDot.className = 'gps-dot';
    if (accuracy == null) {
      refs.gpsText.textContent = 'No signal';
      return;
    }
    let cls, label;
    if (accuracy <= 10) { cls = 'good'; label = 'Strong'; }
    else if (accuracy <= 30) { cls = 'ok'; label = 'Fair'; }
    else { cls = 'poor'; label = 'Weak'; }
    refs.gpsDot.classList.add(cls);
    refs.gpsText.textContent = `${label} ±${Math.round(accuracy)}m`;
  }

  // ---- Map -----------------------------------------------------------------
  function initMap() {
    state.map = L.map('map', {
      zoomControl: false,
      attributionControl: true,
      dragging: true,
    }).setView([0, 0], 2);

    // Standard OSM tiles (free, no API key). Darkened via CSS filter on #map .leaflet-tile.
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(state.map);

    state.polyline = L.polyline([], { color: '#34d399', weight: 5, opacity: 0.9 }).addTo(state.map);

    // If user pans, stop auto-following until next trip start.
    state.map.on('dragstart', () => { state.followMap = false; });
  }

  function updateMap(point) {
    const latlng = [point.lat, point.lng];
    if (!state.marker) {
      state.marker = L.circleMarker(latlng, {
        radius: 8, color: '#042016', weight: 3, fillColor: '#34d399', fillOpacity: 1,
      }).addTo(state.map);
    } else {
      state.marker.setLatLng(latlng);
    }
    if (state.recording) state.polyline.addLatLng(latlng);
    if (state.followMap) {
      const z = state.map.getZoom() < 15 ? 16 : state.map.getZoom();
      state.map.setView(latlng, z, { animate: true });
    }
  }

  // ---- Geolocation ---------------------------------------------------------
  function startWatching() {
    if (!('geolocation' in navigator)) {
      showBanner('Geolocation is not supported by this browser.', true);
      return;
    }
    if (!window.isSecureContext) {
      showBanner('Location requires HTTPS. Open this page over https:// (GitHub Pages works).', true);
      return;
    }
    state.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
      enableHighAccuracy: true,
      maximumAge: 1000,
      timeout: 15000,
    });
  }

  function onPosition(pos) {
    hideBanner();
    const { latitude: lat, longitude: lng, accuracy, speed } = pos.coords;
    const now = pos.timestamp || Date.now();
    const point = { lat, lng, t: now };

    renderGps(accuracy);

    // Derive speed: prefer device-provided speed, else compute from movement.
    let ms = (speed != null && speed >= 0) ? speed : computeSpeed(point);
    renderSpeed(ms);

    updateMap(point);

    // Auto-start trip on movement.
    const cfg = MODES[state.mode];
    if (!state.recording && ms >= cfg.autoStartSpeed && accuracy <= cfg.minMoveAccuracy) {
      startTrip();
    }

    // Accumulate while recording (ignore noisy fixes).
    if (state.recording && accuracy <= cfg.minMoveAccuracy) {
      if (state.lastPoint) {
        const d = haversine(state.lastPoint, point);
        // Reject GPS jitter: require at least ~3m of movement.
        if (d >= 3) {
          state.trip.distance += d;
          state.trip.points.push(point);
        }
      } else {
        state.trip.points.push(point);
      }
      if (ms > state.trip.maxSpeed) state.trip.maxSpeed = ms;
      renderStats();
    }

    state.lastPoint = point;
  }

  function computeSpeed(point) {
    if (!state.lastPoint) return 0;
    const dt = (point.t - state.lastPoint.t) / 1000;
    if (dt <= 0) return 0;
    const d = haversine(state.lastPoint, point);
    return d / dt;
  }

  function onPositionError(err) {
    const msgs = {
      1: 'Location permission denied. Enable it in your browser settings to use the speedometer.',
      2: 'Location unavailable. Check that GPS/location services are on.',
      3: 'Location request timed out. Retrying…',
    };
    renderGps(null);
    renderSpeed(0);
    showBanner(msgs[err.code] || 'Location error.', err.code !== 3, err.code === 3 ? 4000 : 0);
  }

  // ---- Trip lifecycle ------------------------------------------------------
  function startTrip() {
    if (state.recording) return;
    state.recording = true;
    state.trip = { start: Date.now(), points: [], distance: 0, maxSpeed: 0, mode: state.mode };
    state.polyline.setLatLngs([]);
    state.followMap = true;
    refs.startBtn.textContent = 'Stop Trip';
    refs.startBtn.classList.add('recording');
    refs.recBadge.classList.remove('hidden');
    requestWakeLock();
    clearInterval(state.durationTimer);
    state.durationTimer = setInterval(renderStats, 1000);
    renderStats();
  }

  function stopTrip() {
    if (!state.recording) return;
    state.recording = false;
    clearInterval(state.durationTimer);
    refs.startBtn.textContent = 'Start Trip';
    refs.startBtn.classList.remove('recording');
    refs.recBadge.classList.add('hidden');
    releaseWakeLock();

    const t = state.trip;
    if (t && (t.distance > 10 || t.points.length > 2)) {
      saveTrip({
        start: t.start,
        end: Date.now(),
        distance: t.distance,
        maxSpeed: t.maxSpeed,
        mode: t.mode,
        points: t.points.map((p) => [round(p.lat), round(p.lng), p.t]),
      });
      showBanner('Trip saved to history.', false, 2500);
    }
    state.trip = null;
    renderStats();
  }

  const round = (n) => Math.round(n * 1e5) / 1e5;

  // ---- Wake Lock -----------------------------------------------------------
  async function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
    } catch (_) { /* ignored — non-critical */ }
  }
  function releaseWakeLock() {
    if (state.wakeLock) { state.wakeLock.release().catch(() => {}); state.wakeLock = null; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.recording && !state.wakeLock) {
      requestWakeLock();
    }
  });

  // ---- History (localStorage) ----------------------------------------------
  const HISTORY_KEY = 'spd_trips';

  function loadTrips() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; }
    catch (_) { return []; }
  }
  function saveTrip(trip) {
    const trips = loadTrips();
    trips.unshift(trip);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(trips.slice(0, 100)));
  }
  function deleteTrip(index) {
    const trips = loadTrips();
    trips.splice(index, 1);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(trips));
    renderHistory();
  }
  function clearHistory() {
    if (!confirm('Delete all saved trips?')) return;
    localStorage.removeItem(HISTORY_KEY);
    renderHistory();
  }

  function renderHistory() {
    const trips = loadTrips();
    refs.historyList.innerHTML = '';
    refs.historyEmpty.classList.toggle('hidden', trips.length > 0);

    trips.forEach((trip, i) => {
      const card = document.createElement('div');
      card.className = 'trip-card';
      const date = new Date(trip.start);
      const dateStr = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
        ' · ' + date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      card.innerHTML = `
        <div class="trip-card-top">
          <span class="trip-date">${dateStr}</span>
          <span class="trip-mode">${(trip.mode || 'drive')}</span>
          <div class="trip-actions">
            <button class="trip-export" aria-label="Export GPX">↓ GPX</button>
            <button class="trip-delete" aria-label="Delete">✕</button>
          </div>
        </div>
        <div class="trip-thumb">${tripThumbnail(trip)}</div>
        <div class="trip-stats">
          <div><div class="trip-stat-value">${toDist(trip.distance).toFixed(1)} ${distLabel()}</div><div class="trip-stat-label">distance</div></div>
          <div><div class="trip-stat-value">${formatDuration(trip.end - trip.start)}</div><div class="trip-stat-label">time</div></div>
          <div><div class="trip-stat-value">${Math.round(toSpeed(avgSpeedMs(trip.distance, trip.end - trip.start)))} ${speedLabel()}</div><div class="trip-stat-label">avg</div></div>
          <div><div class="trip-stat-value">${Math.round(toSpeed(trip.maxSpeed))} ${speedLabel()}</div><div class="trip-stat-label">max</div></div>
        </div>`;
      card.querySelector('.trip-delete').addEventListener('click', () => deleteTrip(i));
      card.querySelector('.trip-export').addEventListener('click', () => exportTrip(trip));
      refs.historyList.appendChild(card);
    });
  }

  // ---- Route thumbnail (inline SVG) ----------------------------------------
  // Draw the stored track as a small polyline. Keyless, offline, no network.
  function tripThumbnail(trip, w = 320, h = 90, pad = 10) {
    const pts = trip.points || [];
    if (pts.length < 2) {
      return `<svg class="thumb-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
        <circle cx="${w / 2}" cy="${h / 2}" r="4" fill="#34d399"/></svg>`;
    }
    // Project to a local planar frame: correct longitude for latitude.
    const midLat = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const k = Math.cos(midLat * Math.PI / 180) || 1;
    const xs = pts.map((p) => p[1] * k);
    const ys = pts.map((p) => p[0]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = (maxX - minX) || 1e-9;
    const spanY = (maxY - minY) || 1e-9;
    // Fit while preserving aspect ratio.
    const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
    const offX = (w - spanX * scale) / 2;
    const offY = (h - spanY * scale) / 2;
    const coords = pts.map((p) => {
      const x = offX + (p[1] * k - minX) * scale;
      const y = h - (offY + (p[0] - minY) * scale); // flip Y: north = up
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    });
    const d = coords.map((c, i) => (i ? 'L' : 'M') + c[0] + ' ' + c[1]).join(' ');
    const start = coords[0], end = coords[coords.length - 1];
    return `<svg class="thumb-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">
      <path d="${d}" fill="none" stroke="#34d399" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${start[0]}" cy="${start[1]}" r="4" fill="#9ca3af"/>
      <circle cx="${end[0]}" cy="${end[1]}" r="4.5" fill="#34d399"/>
    </svg>`;
  }

  // ---- GPX export ----------------------------------------------------------
  function tripToGpx(trip) {
    const esc = (s) => String(s).replace(/[<&>]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' }[c]));
    const name = 'Speedometer ' + (trip.mode || 'trip') + ' ' + new Date(trip.start).toISOString();
    const pts = (trip.points || []).map((p) => {
      const t = p[2] ? `<time>${new Date(p[2]).toISOString()}</time>` : '';
      return `      <trkpt lat="${p[0]}" lon="${p[1]}">${t}</trkpt>`;
    }).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Speedometer Web" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(name)}</name>
    <time>${new Date(trip.start).toISOString()}</time>
  </metadata>
  <trk>
    <name>${esc(name)}</name>
    <type>${esc(trip.mode || 'trip')}</type>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>`;
  }

  function exportTrip(trip) {
    if (!trip.points || trip.points.length === 0) {
      showBanner('This trip has no route points to export.', true, 3000);
      return;
    }
    const blob = new Blob([tripToGpx(trip)], { type: 'application/gpx+xml' });
    const url = URL.createObjectURL(blob);
    const d = new Date(trip.start);
    const pad = (n) => String(n).padStart(2, '0');
    const fname = `speedometer-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.gpx`;
    const a = document.createElement('a');
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- Screen navigation ---------------------------------------------------
  function showScreen(name) {
    refs.speedScreen.classList.toggle('active', name === 'speed');
    refs.historyScreen.classList.toggle('active', name === 'history');
    if (name === 'history') renderHistory();
    else setTimeout(() => state.map && state.map.invalidateSize(), 50);
  }

  // ---- Wiring --------------------------------------------------------------
  function setMode(mode) {
    if (!MODES[mode]) return;
    state.mode = mode;
    localStorage.setItem('spd_mode', mode);
    [...refs.modeSwitch.children].forEach((b) =>
      b.classList.toggle('active', b.dataset.mode === mode));
  }

  function toggleUnit() {
    state.unit = state.unit === 'mph' ? 'kmh' : 'mph';
    localStorage.setItem('spd_unit', state.unit);
    renderUnits();
  }

  function init() {
    initMap();
    setMode(state.mode);
    renderUnits();
    renderGps(null);

    refs.unitToggle.addEventListener('click', toggleUnit);
    refs.startBtn.addEventListener('click', () => (state.recording ? stopTrip() : startTrip()));
    refs.historyBtn.addEventListener('click', () => showScreen('history'));
    el('history-back').addEventListener('click', () => showScreen('speed'));
    el('clear-history').addEventListener('click', clearHistory);
    refs.modeSwitch.addEventListener('click', (e) => {
      if (e.target.dataset.mode) setMode(e.target.dataset.mode);
    });

    startWatching();
    setTimeout(() => state.map && state.map.invalidateSize(), 200);
    registerServiceWorker();
    console.info(`Speedometer v${VERSION}`);
  }

  // ---- Offline support -----------------------------------------------------
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline is best-effort */ });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
