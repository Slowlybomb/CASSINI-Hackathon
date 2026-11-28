// Map logic for index.html. `npm run build` compiles this to dist/preview.js.
// SCENARIO (scenario.json) and FEATURES (features.geojson) come from dist/preview_data.js.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// MapLibre is loaded from the CDN by index.html as the global `maplibregl`;
// its types come from the maplibre-gl npm package.
type FilterSpecification = maplibregl.FilterSpecification;

interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

interface Stage {
  id: string;
  visibleFeatureIds: string[];
  activeRouteId: string;
  updatedAt: string;  // ISO 8601 UTC
}

interface Scenario {
  schemaVersion: number;
  id: string;
  title: string;
  basemap: { styleUrl: string; attribution: string };
  bounds: Bounds;
  zoom: { min: number; max: number };
  stages: Stage[];
}

type FeatureKind = 'start' | 'refuge' | 'route' | 'closure' | 'flood_extent';

interface FeatureProperties {
  id: string;
  kind: FeatureKind;
  label: string;
  source: string;
  simulated: boolean;
  observedAt?: string;  // ISO 8601 UTC, when known
}

interface SatelliteBasemap {
  id: string;
  name: string;
  tiles: string;
  maxzoom: number;
  attribution: string;
}

declare const SCENARIO: Scenario;
declare const FEATURES: GeoJSON.FeatureCollection<GeoJSON.Geometry, FeatureProperties>;

// ---------------------------------------------------------------------------
// Settings: edit these to change how the preview looks.
// ---------------------------------------------------------------------------

const COLORS = {
  initialRoute: '#1a9e4b',  // green
  detourRoute: '#e07b00',   // orange
  closure: '#d11111',       // red
  closureLabel: '#b00000',
  flood: '#2b7bd6',         // blue
  refuge: '#1a9e4b',
  start: '#222222',
  bounds: '#555555',
};

// Font must exist in the basemap style's glyphs (OpenFreeMap Liberty has Noto Sans).
const LABEL_FONT = ['Noto Sans Bold'];

// Satellite basemaps drawn on top of the vector map. For previewing only:
// their terms have not been checked for offline use in the app.
const SATELLITE_BASEMAPS: SatelliteBasemap[] = [
  {
    id: 'esri',
    name: 'Satellite (Esri)',
    tiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxzoom: 19,
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  },
  {
    id: 'eox',
    name: 'Sentinel-2 (EOX)',
    tiles: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg',
    maxzoom: 15,
    attribution: 'Sentinel-2 cloudless 2024 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024)',
  },
];

// Layers that show scenario features, and which feature kind each one draws
// (null = all Point features). Used to apply the stage filter to every layer.
const FEATURE_LAYERS: Record<string, FeatureKind | null> = {
  'flood': 'flood_extent',
  'routes': 'route',
  'closure': 'closure',
  'closure-label': 'closure',
  'points': null,
};

// Layers that open a popup when clicked.
const CLICKABLE_LAYERS = ['flood', 'routes', 'closure', 'points'];

// ---------------------------------------------------------------------------
// Map setup
// ---------------------------------------------------------------------------

const bounds = SCENARIO.bounds;

const map = new maplibregl.Map({
  container: 'map',
  style: SCENARIO.basemap.styleUrl,
  bounds: [[bounds.west, bounds.south], [bounds.east, bounds.north]],
  fitBoundsOptions: { padding: 40 },
  attributionControl: { customAttribution: SCENARIO.basemap.attribution },
});

element('title').textContent = SCENARIO.title;

map.on('load', () => {
  addSatelliteLayers();
  addBoundsLayer();
  addFeatureLayers();
  addPopups();

  createStageButtons();
  createBasemapButtons();
  showStage(SCENARIO.stages[0]);
});

// ---------------------------------------------------------------------------
// Layers (added in drawing order: later layers draw on top)
// ---------------------------------------------------------------------------

function addSatelliteLayers(): void {
  for (const basemap of SATELLITE_BASEMAPS) {
    map.addSource(basemap.id, {
      type: 'raster',
      tiles: [basemap.tiles],
      tileSize: 256,
      maxzoom: basemap.maxzoom,
      attribution: basemap.attribution,
    });
    map.addLayer({
      id: basemap.id,
      type: 'raster',
      source: basemap.id,
      layout: { visibility: 'none' },
    });
  }
}

function addBoundsLayer(): void {
  const outline: GeoJSON.Position[] = [
    [bounds.west, bounds.south],
    [bounds.east, bounds.south],
    [bounds.east, bounds.north],
    [bounds.west, bounds.north],
    [bounds.west, bounds.south],
  ];

  map.addSource('bounds', {
    type: 'geojson',
    data: {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: outline },
    },
  });

  map.addLayer({
    id: 'bounds',
    type: 'line',
    source: 'bounds',
    paint: {
      'line-color': COLORS.bounds,
      'line-width': 1.5,
      'line-dasharray': [3, 3],
    },
  });
}

function addFeatureLayers(): void {
  map.addSource('features', { type: 'geojson', data: FEATURES });

  map.addLayer({
    id: 'flood',
    type: 'fill',
    source: 'features',
    paint: {
      'fill-color': COLORS.flood,
      'fill-opacity': 0.35,
    },
  });

  map.addLayer({
    id: 'routes',
    type: 'line',
    source: 'features',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': [
        'case',
        ['==', ['get', 'id'], 'route-detour'], COLORS.detourRoute,
        COLORS.initialRoute,
      ],
      'line-width': 6,
    },
  });

  map.addLayer({
    id: 'closure',
    type: 'line',
    source: 'features',
    paint: {
      'line-color': COLORS.closure,
      'line-width': 12,
    },
  });

  map.addLayer({
    id: 'closure-label',
    type: 'symbol',
    source: 'features',
    layout: {
      'symbol-placement': 'line-center',
      'text-field': ['get', 'label'],
      'text-font': LABEL_FONT,
      'text-size': 14,
      'text-offset': [0, -1.4],
      'text-keep-upright': true,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: {
      'text-color': COLORS.closureLabel,
      'text-halo-color': 'white',
      'text-halo-width': 2,
    },
  });

  map.addLayer({
    id: 'points',
    type: 'circle',
    source: 'features',
    paint: {
      'circle-radius': 8,
      'circle-color': [
        'match', ['get', 'kind'],
        'refuge', COLORS.refuge,
        'start', COLORS.start,
        '#999999',
      ],
      'circle-stroke-color': 'white',
      'circle-stroke-width': 2,
    },
  });
}

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

// Shows only the features listed for the stage. Pass null to show everything.
function showStage(stage: Stage | null): void {
  const visibleIds = stage
    ? stage.visibleFeatureIds
    : FEATURES.features.map((feature) => feature.properties.id);

  const isVisible: FilterSpecification = ['in', ['get', 'id'], ['literal', visibleIds]];

  for (const [layerId, kind] of Object.entries(FEATURE_LAYERS)) {
    const matchesLayer: FilterSpecification = kind
      ? ['==', ['get', 'kind'], kind]
      : ['==', ['geometry-type'], 'Point'];
    map.setFilter(layerId, ['all', matchesLayer, isVisible]);
  }

  element('stage-info').innerHTML = stage
    ? `Active route: <b>${escapeHtml(stage.activeRouteId)}</b><br>Updated: ${escapeHtml(stage.updatedAt)}`
    : 'Showing all features';

  setActiveButton('stage-buttons', stage ? stage.id : 'all');
}

function createStageButtons(): void {
  const choices: (Stage | null)[] = [...SCENARIO.stages, null];  // null = "all"
  for (const stage of choices) {
    const id = stage ? stage.id : 'all';
    addButton('stage-buttons', id, id, () => showStage(stage));
  }
}

// ---------------------------------------------------------------------------
// Basemap switch
// ---------------------------------------------------------------------------

// 'map' shows the vector basemap; any other id shows that satellite layer.
function showBasemap(basemapId: string): void {
  for (const basemap of SATELLITE_BASEMAPS) {
    const visibility = basemap.id === basemapId ? 'visible' : 'none';
    map.setLayoutProperty(basemap.id, 'visibility', visibility);
  }
  setActiveButton('basemap-buttons', basemapId);
}

function createBasemapButtons(): void {
  addButton('basemap-buttons', 'map', 'Map', () => showBasemap('map'));
  for (const basemap of SATELLITE_BASEMAPS) {
    addButton('basemap-buttons', basemap.id, basemap.name, () => showBasemap(basemap.id));
  }
  setActiveButton('basemap-buttons', 'map');
}

// ---------------------------------------------------------------------------
// Popups
// ---------------------------------------------------------------------------

function addPopups(): void {
  for (const layerId of CLICKABLE_LAYERS) {
    map.on('click', layerId, (event) => {
      const feature = event.features?.[0];
      if (!feature) return;
      const props = feature.properties as FeatureProperties;

      new maplibregl.Popup()
        .setLngLat(event.lngLat)
        .setHTML(`
          <b>${escapeHtml(props.label)}</b><br>
          id: ${escapeHtml(props.id)}<br>
          source: ${escapeHtml(props.source)}<br>
          observedAt: ${escapeHtml(props.observedAt ?? '—')}
        `)
        .addTo(map);
    });

    map.on('mouseenter', layerId, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`preview.html has no element with id "${id}"`);
  return found;
}

function addButton(rowId: string, key: string, text: string, onClick: () => void): void {
  const button = document.createElement('button');
  button.textContent = text;
  button.dataset.key = key;
  button.addEventListener('click', onClick);
  element(rowId).appendChild(button);
}

function setActiveButton(rowId: string, key: string): void {
  for (const button of Array.from(element(rowId).children)) {
    if (button instanceof HTMLElement) {
      button.classList.toggle('active', button.dataset.key === key);
    }
  }
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
