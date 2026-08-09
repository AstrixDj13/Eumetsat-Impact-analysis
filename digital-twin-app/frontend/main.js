import './style.css'
import maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';
import { WindLayer } from '@sakitam-gis/mapbox-wind';
import { initChatbox } from './chat.js';

initChatbox();

// Resolve asset paths against Vite's base URL so the app works at the dev
// root and under a GitHub Pages project subpath (base: './').
const BASE = import.meta.env.BASE_URL;
const asset = (p) => BASE + String(p).replace(/^\//, '');
const API_URL = import.meta.env.VITE_API_URL || '';

window.fullGeojson = null;
let era5Data = null;
let dateKeys = []; // Array of dates like "2025-01-22"
let timeKeysByDate = {}; // Map of "2025-01-22" -> ["2025-01-22T00...", ...]
let currentSelectedDate = null;
let currentIndexInDate = 0;
let isPlaying = false;
let playInterval = null;
let windLayer = null;
let esbData = null;
let fciMeta = null;
let fciIndex = 0;
let fciTimer = null;

// Initialize MapLibre GL JS
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  center: [-7.5, 53.5], // Center of Ireland
  zoom: 6,
  pitch: 45,
});

map.addControl(new maplibregl.NavigationControl(), 'top-right');

map.on('load', async () => {
  // Fetch full GeoJSON into memory
  try {
    const geoRes = await fetch(`${API_URL}/api/storms/eowyn/social-impacts`);
    window.fullGeojson = await geoRes.json();
  } catch (e) {
    console.error("Failed to load geojson:", e);
  }

  // 1. Add the GeoJSON source (initially empty)
  map.addSource('storm-eowyn', {
    type: 'geojson',
    data: window.fullGeojson, // start with all points visible
    cluster: true,
    clusterMaxZoom: 10,
    clusterRadius: 50
  });

  // 2. Add Cluster styling
  map.addLayer({
    id: 'clusters',
    type: 'circle',
    source: 'storm-eowyn',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': [
        'step',
        ['get', 'point_count'],
        '#0284c7', 10,
        '#0ea5e9', 50,
        '#38bdf8'
      ],
      'circle-radius': [
        'step',
        ['get', 'point_count'],
        15, 10,
        20, 50,
        30
      ],
      'circle-stroke-width': 1,
      'circle-stroke-color': '#fff'
    }
  });

  map.addLayer({
    id: 'cluster-count',
    type: 'symbol',
    source: 'storm-eowyn',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': '{point_count_abbreviated}',
      'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
      'text-size': 12
    },
    paint: {
      'text-color': '#ffffff'
    }
  });

  // 3. Add Unclustered Points (glow effect)
  map.addLayer({
    id: 'unclustered-point-glow',
    type: 'circle',
    source: 'storm-eowyn',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': ['get', 'marker_color'],
      'circle-radius': 12,
      'circle-blur': 1,
      'circle-opacity': 0.6
    }
  });

  // 4. Add Unclustered Points (core)
  map.addLayer({
    id: 'unclustered-point',
    type: 'circle',
    source: 'storm-eowyn',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': ['get', 'marker_color'],
      'circle-radius': 6,
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff'
    }
  });

  // 5. Add EUBUCCO LoD1 buildings (3D), coloured by sting-jet peak wind
  await addBuildings();

  // Sub-grid headline stat in the sidebar
  loadExposureStats();
  loadESB();
  loadFCI();

  // Initialize ERA5 integration
  await loadERA5Data();

  // Interactions
  map.on('click', 'clusters', (e) => {
    const features = map.queryRenderedFeatures(e.point, { layers: ['clusters'] });
    const clusterId = features[0].properties.cluster_id;
    map.getSource('storm-eowyn').getClusterExpansionZoom(clusterId, (err, zoom) => {
      if (err) return;
      map.easeTo({ center: features[0].geometry.coordinates, zoom: zoom });
    });
  });

  map.on('click', 'unclustered-point', (e) => {
    const coords = e.features[0].geometry.coordinates.slice();
    const props = e.features[0].properties;
    while (Math.abs(e.lngLat.lng - coords[0]) > 180) {
      coords[0] += e.lngLat.lng > coords[0] ? 360 : -360;
    }
    map.flyTo({ center: coords, zoom: 15, pitch: 60, duration: 1500 });
    setTimeout(() => { performBuildingAnalysis(coords, props); }, 1500);
  });

  map.on('mouseenter', 'unclustered-point', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'unclustered-point', () => { map.getCanvas().style.cursor = ''; });
});

async function addBuildings() {
  let data;
  try {
    const res = await fetch(`${API_URL}/api/storms/eowyn/buildings`);
    data = await res.json();
  } catch (e) {
    console.error('Failed to load buildings:', e);
    return;
  }
  map.addSource('buildings', { type: 'geojson', data });

  // Shared LoD1 extrusion paint. Colour = ERA5 850 hPa peak wind (sting-jet
  // forcing); buildings within 100 m of a confirmed impact are flagged red.
  const extrusionPaint = {
    'fill-extrusion-height': ['get', 'height'],
    'fill-extrusion-base': 0,
    'fill-extrusion-opacity': 0.85,
    'fill-extrusion-color': [
      'case',
      ['<=', ['get', 'dist_pin_m'], 100], '#ff3b30',
      ['interpolate', ['linear'], ['get', 'peak_kt'],
        75, '#fee08b', 85, '#fdae61', 95, '#f46d43', 102, '#d73027']
    ]
  };
  map.addLayer({
    id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings',
    minzoom: 12, paint: extrusionPaint
  });

  // Second, INDEPENDENT building-height layer: GlobalBuildingAtlas (GBA, Zhu
  // et al. 2025). Same OSM footprints as EUBUCCO in Ireland, but an independent
  // ML height model (~4 m lower on median), so toggling visualises height-model
  // disagreement. Hidden by default; the building-source selector switches it on.
  try {
    const gba = await (await fetch(`${API_URL}/api/assets/json/buildings_gba.geojson`)).json();
    map.addSource('buildings-gba', { type: 'geojson', data: gba });
    map.addLayer({
      id: 'buildings-gba-3d', type: 'fill-extrusion', source: 'buildings-gba',
      minzoom: 12, paint: extrusionPaint,
      layout: { visibility: 'none' }
    });
  } catch (e) {
    console.warn('GBA building layer unavailable:', e);
  }
}

async function loadExposureStats() {
  try {
    const s = await (await fetch(`${API_URL}/api/assets/json/exposure_stats.json`)).json();
    const el = document.getElementById('subgrid-stat');
    if (el) {
      el.innerHTML =
        `Sub-grid: one ~28 km ERA5 cell spans up to ` +
        `<strong>${s.buildings_per_cell_max.toLocaleString()}</strong> buildings; ` +
        `<strong>${s.buildings_within_100m_of_impact.toLocaleString()}</strong> lie ≤100 m of a report.`;
    }
  } catch (e) {
    console.error('Failed to load exposure stats:', e);
  }
}

async function loadERA5Data() {
  try {
    const res = await fetch(`${API_URL}/api/assets/json/era5_wind.json`);
    era5Data = await res.json();
    
    // Group keys by date
    const allKeys = Object.keys(era5Data).sort();
    allKeys.forEach(k => {
      const datePart = k.split('T')[0];
      if (!timeKeysByDate[datePart]) timeKeysByDate[datePart] = [];
      timeKeysByDate[datePart].push(k);
    });
    dateKeys = Object.keys(timeKeysByDate).sort();
    
    if (dateKeys.length > 0) {
      setupDropdown();

      // Wind is NOT added at load. The particle animation only runs while the
      // layer exists, so we add it on toggle-on and remove it on toggle-off —
      // that way the winds truly stop when the toggle is off.
      const era5Cb = document.getElementById('layer-era5');
      era5Cb.disabled = false;
      era5Cb.addEventListener('change', (e) => {
        if (e.target.checked) enableWind();
        else disableWind();
      });
    }
  } catch(e) {
    console.error("Failed to load ERA5 data:", e);
  }
}

function enableWind() {
  if (map.getLayer('wind')) map.removeLayer('wind'); // guard against a stale layer
  currentIndexInDate = 0;
  const timeKey = timeKeysByDate[currentSelectedDate][0];
  windLayer = new WindLayer('wind', era5Data[timeKey], {
    windOptions: {
      colorScale: ["#bae6fd", "#7dd3fc", "#38bdf8", "#0ea5e9", "#0284c7"],
      velocityScale: 1 / 50,
      paths: 800,        // fewer streamlines -> far less clutter (was 3000)
      maxAge: 90,
      globalAlpha: 0.85,
      width: 1.5
    }
  });
  // Insert beneath our data layers so the wind sits just above the ground,
  // not floating above the 3D cityscape.
  const beforeId = map.getLayer('clusters') ? 'clusters' : undefined;
  map.addLayer(windLayer, beforeId);
  document.getElementById('timeline-panel').style.display = 'flex';
  updateMapForCurrentTime();
}

function disableWind() {
  if (windLayer) {
    // WindLayer runs its own animation loop + map event listeners. map.removeLayer
    // (onRemove) does NOT stop them — only the library's remove() calls wind.stop()
    // and unregisters the listeners, so the particles actually stop.
    try { windLayer.remove(); } catch (e) { console.warn('wind teardown', e); }
    windLayer = null;
  }
  if (map.getLayer('wind')) { try { map.removeLayer('wind'); } catch (e) {} }
  document.getElementById('timeline-panel').style.display = 'none';
  pausePlayback();
  if (window.fullGeojson) map.getSource('storm-eowyn').setData(window.fullGeojson);
}

// --- ESB Networks power-outage time series --------------------------------
async function loadESB() {
  try {
    const j = await (await fetch(`${API_URL}/api/storms/eowyn/metadata`)).json();
    esbData = j.esb_outage_data;
  } catch (e) {
    console.error('Failed to load ESB data:', e);
  }
}

function updateEsb(ms) {
  const el = document.getElementById('esb-readout');
  if (!el || !esbData) return;
  let cust = null;
  for (const p of esbData) {
    if (new Date(p.t).getTime() <= ms) cust = p.cust; else break;
  }
  el.innerHTML = cust != null
    ? `⚡ <strong>${cust.toLocaleString()}</strong> without power (ESB)`
    : '⚡ pre-storm — grid nominal';
}

// --- EUMETSAT MTG-FCI natural-colour overlay (looping replay) --------------
async function loadFCI() {
  try {
    fciMeta = await (await fetch(`${API_URL}/api/assets/json/fci_overlays.json`)).json();
  } catch (e) { return; }
  if (!fciMeta || !fciMeta.frames || !fciMeta.frames.length) return;
  const cb = document.getElementById('layer-eumetsat');
  cb.disabled = false;
  cb.addEventListener('change', (e) => {
    if (e.target.checked) enableFCI(); else disableFCI();
  });
  const btn = document.getElementById('fci-play-btn');
  if (btn) btn.addEventListener('click', () => { fciTimer ? stopFciPlay() : startFciPlay(); });
}

function fciTimeLabel(t) {
  return new Date(t).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'UTC'
  }) + ' UTC';
}

function showFciFrame(i) {
  const f = fciMeta.frames[i];
  if (map.getSource('fci')) {
    map.getSource('fci').updateImage({ url: asset(f.url), coordinates: fciMeta.coordinates });
  }
  const el = document.getElementById('fci-time');
  if (el) el.textContent = `${fciTimeLabel(f.time)} · ${f.label.split('—').pop().trim()}`;
}

function startFciPlay() {
  stopFciPlay();
  fciTimer = setInterval(() => {
    fciIndex = (fciIndex + 1) % fciMeta.frames.length;
    showFciFrame(fciIndex);
  }, 1300);
  const b = document.getElementById('fci-play-btn'); if (b) b.textContent = '⏸';
}

function stopFciPlay() {
  if (fciTimer) { clearInterval(fciTimer); fciTimer = null; }
  const b = document.getElementById('fci-play-btn'); if (b) b.textContent = '▶';
}

function enableFCI() {
  fciIndex = 0;
  const f = fciMeta.frames[0];
  if (!map.getSource('fci')) {
    map.addSource('fci', { type: 'image', url: asset(f.url), coordinates: fciMeta.coordinates });
    const beforeId = map.getLayer('clusters') ? 'clusters' : undefined;
    map.addLayer({
      id: 'fci-layer', type: 'raster', source: 'fci',
      paint: { 'raster-opacity': 0.92, 'raster-fade-duration': 0 }
    }, beforeId);
  } else {
    map.setLayoutProperty('fci-layer', 'visibility', 'visible');
  }
  const panel = document.getElementById('fci-panel');
  if (panel) panel.style.display = 'flex';
  showFciFrame(0);
  startFciPlay();   // auto-replay the storm sequence
}

function disableFCI() {
  stopFciPlay();
  if (map.getLayer('fci-layer')) map.setLayoutProperty('fci-layer', 'visibility', 'none');
  const panel = document.getElementById('fci-panel');
  if (panel) panel.style.display = 'none';
}

function setupDropdown() {
  const dropdown = document.getElementById('date-dropdown');
  dropdown.innerHTML = '';
  
  dateKeys.forEach(date => {
    const opt = document.createElement('option');
    opt.value = date;
    const d = new Date(date);
    opt.textContent = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    dropdown.appendChild(opt);
  });

  currentSelectedDate = dateKeys[0];
  dropdown.addEventListener('change', (e) => {
    currentSelectedDate = e.target.value;
    currentIndexInDate = 0;
    updateMapForCurrentTime();
  });

  const playBtn = document.getElementById('play-pause-btn');
  playBtn.addEventListener('click', () => {
    if (isPlaying) pausePlayback();
    else startPlayback();
  });
}

function startPlayback() {
  isPlaying = true;
  document.getElementById('icon-play').style.display = 'none';
  document.getElementById('icon-pause').style.display = 'block';
  
  const currentKeys = timeKeysByDate[currentSelectedDate];
  
  playInterval = setInterval(() => {
    if (currentIndexInDate >= currentKeys.length - 1) {
      pausePlayback(); // Stop at end of day
    } else {
      currentIndexInDate++;
      updateMapForCurrentTime();
    }
  }, 1000); // 1 sec per frame
}

function pausePlayback() {
  isPlaying = false;
  document.getElementById('icon-play').style.display = 'block';
  document.getElementById('icon-pause').style.display = 'none';
  if (playInterval) clearInterval(playInterval);
}

function updateMapForCurrentTime() {
  if (!currentSelectedDate) return;
  const timeKey = timeKeysByDate[currentSelectedDate][currentIndexInDate];
  
  // 1. Update display
  const dateObj = new Date(timeKey);
  document.getElementById('current-time-display').innerText = 
    dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';

  // ESB outage readout, synced to the timeline (FCI has its own replay control)
  updateEsb(dateObj.getTime());

  // 2. Update Wind Layer
  if (windLayer && era5Data[timeKey]) {
    windLayer.setData(era5Data[timeKey]);
  }

  // 3. Update GeoJSON Source Dynamically
  // Filter memory geojson to only include points up to `timeKey`
  if (window.fullGeojson) {
    const selectedTimeMs = dateObj.getTime();
    
    // Create a new feature collection
    const filteredFeatures = window.fullGeojson.features.filter(f => {
      const fTimeMs = new Date(f.properties.timestamp_utc).getTime();
      return fTimeMs <= selectedTimeMs;
    });

    const newData = {
      type: "FeatureCollection",
      features: filteredFeatures
    };
    
    map.getSource('storm-eowyn').setData(newData);
  }
}

// Reproducible building context: counts are precomputed from the EUBUCCO layer
// (data_prep/build_exposure.py) and stored on each pin — replaces the old
// zoom-dependent basemap queryRenderedFeatures scan.
function performBuildingAnalysis(coords, props) {
  updateSidebar(props);
}

function updateSidebar(props) {
  const container = document.getElementById('data-container');
  let badgeClass = 'default';
  if (props.primary_impact === 'PowerOutage') badgeClass = 'power';
  else if (props.primary_impact === 'RoofDamage') badgeClass = 'roof';
  else if (props.primary_impact === 'FallenTree') badgeClass = 'tree';
  else if (props.primary_impact === 'TransportDisruption') badgeClass = 'transport';
  else if (props.primary_impact === 'InjuryDeath') badgeClass = 'injury';

  // Discussion context: each pin is a Reddit submission or a comment within a
  // thread. Show the record type + parent discussion title and link out to the
  // full thread, rather than crowding every comment onto the map.
  const isComment = (props.record_type || '').toLowerCase() === 'comment';
  const typeLabel = isComment ? '💬 Comment' : '📝 Submission';
  const threadHtml = (isComment && props.thread_title)
    ? `<div class="thread-context">${typeLabel} in discussion:<br><em>“${props.thread_title}”</em></div>`
    : `<div class="thread-context">${typeLabel}</div>`;
  const redditLink = props.permalink
    ? `<a class="reddit-link" href="${props.permalink}" target="_blank" rel="noopener">View full discussion on Reddit ↗</a>`
    : '';

  const html = `
    <div class="impact-card">
      <div class="card-header">
        <span class="badge ${badgeClass}">${props.primary_impact || 'Report'}</span>
      </div>
      ${threadHtml}
      <div class="text-content">"${props.text_excerpt}"</div>
      <div class="meta-info">
        <div><strong>Location:</strong> ${props.location}</div>
        <div><strong>Source:</strong> ${props.subreddit}</div>
        <div><strong>Phase:</strong> ${props.storm_phase}</div>
        <div><strong>Time UTC:</strong> ${new Date(props.timestamp_utc).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</div>
      </div>
      ${redditLink}
      <div class="building-analysis">
        <div class="building-icon">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"></rect><path d="M9 22v-4h6v4"></path><path d="M8 6h.01"></path><path d="M16 6h.01"></path><path d="M12 6h.01"></path><path d="M12 10h.01"></path><path d="M12 14h.01"></path><path d="M16 10h.01"></path><path d="M16 14h.01"></path><path d="M8 10h.01"></path><path d="M8 14h.01"></path></svg>
        </div>
        <div class="building-text">
          <h4>Sting-jet exposure</h4>
          <p>
            Modelled peak wind here: <strong>${props.peak_kt != null ? Math.round(props.peak_kt) : '–'} kt</strong>
            (ERA5 850 hPa)${props.exposed
              ? ' — above the 48 kt sting-jet damaging-wind threshold, so this location lay under the modelled damaging-wind swath'
              : ' — below the 48 kt damaging-wind threshold'}.
            <span class="wind-note">850 hPa is the sting-jet forcing level (~1.5 km aloft), not the surface gust.</span><br>
            <strong>${props.buildings_500m ?? '–'}</strong> buildings within 500 m
            (<strong>${props.buildings_100m ?? '–'}</strong> within 100 m)
          </p>
        </div>
      </div>
    </div>`;
  container.innerHTML = html; // single-select: show only the clicked post
}

document.getElementById('layer-social').addEventListener('change', (e) => {
  const vis = e.target.checked ? 'visible' : 'none';
  ['clusters', 'cluster-count', 'unclustered-point', 'unclustered-point-glow'].forEach(l => {
    if(map.getLayer(l)) map.setLayoutProperty(l, 'visibility', vis);
  });
});

// Building-source selector: switch between EUBUCCO and GlobalBuildingAtlas
// (two independent height models on shared OSM footprints), or off.
document.querySelectorAll('input[name="bld-source"]').forEach((radio) => {
  radio.addEventListener('change', (e) => {
    const src = e.target.value;  // 'eubucco' | 'gba' | 'off'
    if (map.getLayer('buildings-3d'))
      map.setLayoutProperty('buildings-3d', 'visibility', src === 'eubucco' ? 'visible' : 'none');
    if (map.getLayer('buildings-gba-3d'))
      map.setLayoutProperty('buildings-gba-3d', 'visibility', src === 'gba' ? 'visible' : 'none');
  });
});

// --- UI Panel Toggle Logic ------------------------------------------------
const togglePanel = (btnId, panelId) => {
  const btn = document.getElementById(btnId);
  const panel = document.getElementById(panelId);
  if (btn && panel) {
    btn.addEventListener('click', () => {
      panel.classList.toggle('minimized');
      btn.textContent = panel.classList.contains('minimized') ? '+' : '-';
    });
  }
};

togglePanel('sidebar-toggle', 'sidebar');
togglePanel('timeline-toggle', 'timeline-panel');
togglePanel('legend-toggle', 'legend');

// ==========================================
// MOBILE UI LOGIC
// ==========================================

const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
const mobileDrawerClose = document.getElementById('mobile-drawer-close');
const mobileDrawer = document.getElementById('mobile-drawer');
const mobilePanelSelector = document.getElementById('mobile-panel-selector');

if (mobileMenuToggle && mobileDrawer && mobilePanelSelector) {
  // Toggle Drawer
  const toggleDrawer = () => {
    mobileDrawer.classList.toggle('open');
  };
  
  mobileMenuToggle.addEventListener('click', toggleDrawer);
  if(mobileDrawerClose) mobileDrawerClose.addEventListener('click', toggleDrawer);

  // Tab switching logic
  const updateMobileView = () => {
    if (window.innerWidth > 768) {
      // Desktop: remove active-panel classes to ensure normal desktop flow
      document.querySelectorAll('.mobile-drawer-content > *').forEach(el => {
        el.classList.remove('active-panel');
      });
      return;
    }

    // Mobile: Show only the selected panel
    const selected = mobilePanelSelector.value;
    
    // Hide all
    document.getElementById('sidebar').classList.remove('active-panel');
    document.getElementById('ai-chatbox').classList.remove('active-panel');
    document.getElementById('timeline-panel').classList.remove('active-panel');
    document.getElementById('fci-panel').classList.remove('active-panel');
    document.getElementById('legend').classList.remove('active-panel');
    
    // Show selected
    if (selected === 'sidebar') document.getElementById('sidebar').classList.add('active-panel');
    if (selected === 'ai-chatbox') document.getElementById('ai-chatbox').classList.add('active-panel');
    if (selected === 'timeline-fci') {
      document.getElementById('timeline-panel').classList.add('active-panel');
      document.getElementById('fci-panel').classList.add('active-panel');
    }
    if (selected === 'legend') document.getElementById('legend').classList.add('active-panel');
  };

  mobilePanelSelector.addEventListener('change', updateMobileView);
  window.addEventListener('resize', updateMobileView);
  
  // Initial run
  updateMobileView();
}
