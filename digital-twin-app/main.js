import './style.css'
import maplibregl from 'maplibre-gl';
import * as turf from '@turf/turf';
import { WindLayer } from '@sakitam-gis/mapbox-wind';

window.fullGeojson = null;
let era5Data = null;
let dateKeys = []; // Array of dates like "2025-01-22"
let timeKeysByDate = {}; // Map of "2025-01-22" -> ["2025-01-22T00...", ...]
let currentSelectedDate = null;
let currentIndexInDate = 0;
let isPlaying = false;
let playInterval = null;
let windLayer = null;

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
    const geoRes = await fetch('/storm_eowyn_digital_twin.geojson');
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

async function loadERA5Data() {
  try {
    const res = await fetch('/era5_wind.json');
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
      
      // Initialize the Wind Layer with the LAST timestep to show full storm extent by default
      const lastDate = dateKeys[dateKeys.length - 1];
      const timeKeys = timeKeysByDate[lastDate];
      const lastIndex = timeKeys.length - 1;
      
      windLayer = new WindLayer('wind', era5Data[timeKeys[lastIndex]], {
        windOptions: {
          colorScale: ["#bae6fd", "#7dd3fc", "#38bdf8", "#0ea5e9", "#0284c7"], // Brighter blues
          velocityScale: 1/50, // Increased scale so particles travel further
          paths: 3000,         // More particles
          date: new Date(allKeys[0]),
          maxAge: 120,
          globalAlpha: 0.9,
          width: 2
        }
      });
      map.addLayer(windLayer);
      map.setLayoutProperty('wind', 'visibility', 'none'); // Hidden by default

      // Setup Layer Controls
      const era5Cb = document.getElementById('layer-era5');
      era5Cb.disabled = false;
      era5Cb.addEventListener('change', (e) => {
        if (e.target.checked) {
          // WIND ON -> Show Timeline, start from beginning of selected date
          map.setLayoutProperty('wind', 'visibility', 'visible');
          document.getElementById('timeline-panel').style.display = 'flex';
          currentIndexInDate = 0;
          updateMapForCurrentTime();
        } else {
          // WIND OFF -> Hide Timeline, show full geojson
          map.setLayoutProperty('wind', 'visibility', 'none');
          document.getElementById('timeline-panel').style.display = 'none';
          pausePlayback();
          if (window.fullGeojson) {
            map.getSource('storm-eowyn').setData(window.fullGeojson);
          }
        }
      });
    }
  } catch(e) {
    console.error("Failed to load ERA5 data:", e);
  }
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

// (The performBuildingAnalysis, updateSidebar, and layer-social toggle functions remain identical)
function performBuildingAnalysis(coords, props) {
  const centerPt = turf.point(coords);
  const allFeatures = map.queryRenderedFeatures();
  const buildingFeatures = allFeatures.filter(f => 
    (f.layer.id.toLowerCase().includes('building') || 
     (f['source-layer'] && f['source-layer'].toLowerCase().includes('building'))) && 
    (f.geometry.type.includes('Polygon') || f.geometry.type.includes('LineString'))
  );

  let affectedCount = 0;
  buildingFeatures.forEach(bf => {
    try {
      let geom;
      if(bf.geometry.type === 'Polygon' || bf.geometry.type === 'MultiPolygon') geom = turf.polygon(bf.geometry.coordinates);
      else if (bf.geometry.type === 'LineString' || bf.geometry.type === 'MultiLineString') geom = turf.lineString(bf.geometry.coordinates);
      else return;
      const centroid = turf.centroid(geom);
      if (turf.distance(centerPt, centroid, {units: 'kilometers'}) <= 0.5) affectedCount++;
    } catch(e) { }
  });
  updateSidebar(props, affectedCount);
}

function updateSidebar(props, buildingCount) {
  const container = document.getElementById('data-container');
  let badgeClass = 'default';
  if (props.primary_impact === 'PowerOutage') badgeClass = 'power';
  else if (props.primary_impact === 'RoofDamage') badgeClass = 'roof';
  else if (props.primary_impact === 'FallenTree') badgeClass = 'tree';
  else if (props.primary_impact === 'TransportDisruption') badgeClass = 'transport';
  else if (props.primary_impact === 'InjuryDeath') badgeClass = 'injury';

  let sentimentEmoji = '😐';
  if (props.sentiment_label === 'positive') sentimentEmoji = '😊';
  if (props.sentiment_label === 'negative') sentimentEmoji = '😡';

  const html = `
    <div class="impact-card">
      <div class="card-header">
        <span class="badge ${badgeClass}">${props.primary_impact || 'Report'}</span>
        <span class="sentiment ${props.sentiment_label}">
          ${sentimentEmoji} ${props.sentiment_score ? parseFloat(props.sentiment_score).toFixed(2) : ''}
        </span>
      </div>
      <div class="text-content">"${props.text_excerpt}"</div>
      <div class="meta-info">
        <div><strong>Location:</strong> ${props.location}</div>
        <div><strong>Source:</strong> ${props.subreddit}</div>
        <div><strong>Phase:</strong> ${props.storm_phase}</div>
        <div><strong>Time UTC:</strong> ${new Date(props.timestamp_utc).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</div>
      </div>
      <div class="building-analysis">
        <div class="building-icon">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"></rect><path d="M9 22v-4h6v4"></path><path d="M8 6h.01"></path><path d="M16 6h.01"></path><path d="M12 6h.01"></path><path d="M12 10h.01"></path><path d="M12 14h.01"></path><path d="M16 10h.01"></path><path d="M16 14h.01"></path><path d="M8 10h.01"></path><path d="M8 14h.01"></path></svg>
        </div>
        <div class="building-text">
          <h4>Rendered Buildings (500m)</h4>
          <p>${buildingCount > 0 ? buildingCount + ' structures' : (buildingCount === 0 ? 'Map zoomed out or data unavailable' : 'Data loading...')}</p>
        </div>
      </div>
    </div>`;
  container.innerHTML = html + container.innerHTML;
  const emptyState = container.querySelector('.empty-state');
  if (emptyState) emptyState.remove();
}

document.getElementById('layer-social').addEventListener('change', (e) => {
  const vis = e.target.checked ? 'visible' : 'none';
  ['clusters', 'cluster-count', 'unclustered-point', 'unclustered-point-glow'].forEach(l => {
    if(map.getLayer(l)) map.setLayoutProperty(l, 'visibility', vis);
  });
});
