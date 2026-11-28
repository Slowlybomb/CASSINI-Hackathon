// Map logic for index.html. `npm run build` compiles this to dist/preview.js.
// SCENARIO (scenario.json) and FEATURES (features.geojson) come from dist/preview_data.js.

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// MapLibre is loaded from the CDN by index.html as the global `maplibregl`;
// its types come from the maplibre-gl npm package.
type FilterSpecification = maplibregl.FilterSpecification;

// Matches the data contract in app/PLAN.md and lib/flood_demo/flood_scenario.dart.

type StageId = 'initial' | 'closure';

interface StageData {
  visibleFeatureIds: string[];
  activeRouteId: string;
  updatedAt: string;  // ISO 8601 UTC
}

interface Stage extends StageData {
  id: StageId;
}

interface Scenario {
  id: string;
  schemaVersion: number;
  title: string;
  basemapStyleUrl: string | null;  // null = no downloadable basemap
  bounds: [west: number, south: number, east: number, north: number];
  minZoom: number;
  maxZoom: number;
  stages: Record<StageId, StageData>;
}

type FeatureKind = 'start' | 'refuge' | 'route' | 'closure' | 'flood' | 'context';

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
  context: '#7a7a7a',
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

// Layers that show scenario features, and which feature kinds each one draws.
// Used to apply the stage filter to every layer.
const FEATURE_LAYERS: Record<string, FeatureKind[]> = {
  'flood': ['flood'],
  'context': ['context'],
  'routes': ['route'],
  'closure': ['closure'],
  'closure-label': ['closure'],
  'points': ['start', 'refuge'],
};

// Layers that open a popup when clicked.
const CLICKABLE_LAYERS = ['flood', 'routes', 'closure', 'points'];

// ---------------------------------------------------------------------------
// Map setup
// ---------------------------------------------------------------------------

const [west, south, east, north] = SCENARIO.bounds;

const STAGES: Stage[] = (['initial', 'closure'] as const).map(
  (id) => ({ id, ...SCENARIO.stages[id] }),
);

// Plain background when the scenario has no basemap (schematic development).
const BLANK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f2efe9' } }],
};

// MapLibre shows the basemap's attribution automatically from its style.
const map = new maplibregl.Map({
  container: 'map',
  style: SCENARIO.basemapStyleUrl ?? BLANK_STYLE,
  bounds: [[west, south], [east, north]],
  fitBoundsOptions: { padding: 40 },
});

element('title').textContent = SCENARIO.title;

map.on('load', () => {
  addSatelliteLayers();
  addBoundsLayer();
  addFeatureLayers();
  addPopups();

  createStageButtons();
  createBasemapButtons();
  showStage(STAGES[0]);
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
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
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
    id: 'context',
    type: 'line',
    source: 'features',
    paint: {
      'line-color': COLORS.context,
      'line-width': 2,
    },
  });

  map.addLayer({
    id: 'closure',
    type: 'circle',
    source: 'features',
    paint: {
      'circle-radius': 10,
      'circle-color': COLORS.closure,
      'circle-stroke-color': 'white',
      'circle-stroke-width': 3,
    },
  });

  map.addLayer({
    id: 'closure-label',
    type: 'symbol',
    source: 'features',
    layout: {
      'text-field': ['get', 'label'],
      'text-font': LABEL_FONT,
      'text-size': 14,
      'text-anchor': 'bottom',
      'text-offset': [0, -1.2],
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

  for (const [layerId, kinds] of Object.entries(FEATURE_LAYERS)) {
    const matchesLayer: FilterSpecification = ['in', ['get', 'kind'], ['literal', kinds]];
    map.setFilter(layerId, ['all', matchesLayer, isVisible]);
  }

  element('stage-info').innerHTML = stage
    ? `Active route: <b>${escapeHtml(stage.activeRouteId)}</b><br>Updated: ${escapeHtml(stage.updatedAt)}`
    : 'Showing all features';

  setActiveButton('stage-buttons', stage ? stage.id : 'all');
}

function createStageButtons(): void {
  const choices: (Stage | null)[] = [...STAGES, null];  // null = "all"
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
