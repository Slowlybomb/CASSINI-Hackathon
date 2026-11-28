// The full-window situation map.

import { useEffect, useMemo, useRef } from 'react';
import {
  MapLibreMap,
  Marker,
  NavigationControl,
  type GeoJSONSource,
  type MapLayerMouseEvent,
  type MapMouseEvent,
  type RasterDEMSourceSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './worker';
import type { Incident, Position, Refuge } from '../api/types';
import type { Situation } from '../data/sources';
import type { FieldReport, Scenario } from '../data/types';
import { isDrawing, type Draft } from '../editing/draft';
import { BLANK_STYLE, type Basemap } from './basemaps';
import { boundsOf } from './geometry';
import { addLayers, CLICKABLE_LAYERS, draftData, incidentData, situationData, type LayerData, type SourceId } from './layers';
import { draftMarker, featureMarker, incidentMarker, refugeMarker, stationMarker } from './markers';

export type Selection =
  | { type: 'feature'; id: string }
  | { type: 'station'; id: string }
  | { type: 'refuge'; id: string }
  | { type: 'incident'; id: string };

/** A request to move the camera, e.g. after picking a row in a panel. */
export type FocusRequest = { type: 'globe' } | { type: 'area'; bounds: [number, number, number, number] };

interface Props {
  scenario: Scenario;
  situation: Situation;
  refuges: Refuge[];
  incidents: Incident[];
  draft: Draft | null;
  basemap: Basemap | null;
  terrain: boolean;
  selection: Selection | null;
  focus: FocusRequest | null;
  reportsOpen: boolean;
  onFocusScenario(): void;
  onSelect(selection: Selection | null): void;
  onMapClick(position: Position): void;
  onFinishDraft(): void;
  onMoveRefuge(id: string, position: Position): void;
  onMoveIncident(id: string, position: Position): void;
}

// Below this zoom, marker chips are hidden so markers don't pile up.
const CHIP_MIN_ZOOM = 13;
const SCENARIO_PIN_MAX_ZOOM = 5;
const TERRAIN_PITCH = 55;
const TERRAIN_SOURCE = 'saol-terrain';
const HILLSHADE_SOURCE = 'saol-hillshade-dem';
const HILLSHADE_LAYER = 'saol-hillshade';
const ELEVATION_TILES: RasterDEMSourceSpecification = {
  type: 'raster-dem',
  tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'],
  encoding: 'terrarium',
  tileSize: 512,
  maxzoom: 12,
};

function showTerrain(map: MapLibreMap, enabled: boolean) {
  if (enabled === Boolean(map.getSource(TERRAIN_SOURCE))) return;
  if (enabled) {
    map.addSource(TERRAIN_SOURCE, ELEVATION_TILES);
    map.addSource(HILLSHADE_SOURCE, ELEVATION_TILES);
    map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: 1 });
    const before = map.getStyle().layers.find((layer) => layer.type === 'symbol' || layer.id === 'flood-fill');
    map.addLayer({
      id: HILLSHADE_LAYER,
      type: 'hillshade',
      source: HILLSHADE_SOURCE,
      paint: { 'hillshade-exaggeration': 0.35 },
    }, before?.id);
  } else {
    map.setTerrain(null);
    map.removeLayer(HILLSHADE_LAYER);
    map.removeSource(HILLSHADE_SOURCE);
    map.removeSource(TERRAIN_SOURCE);
  }
}

function cameraPadding(element: HTMLElement, reportsOpen: boolean) {
  // The compact layout shows one dismissible panel, with the camera centered underneath.
  if (element.clientWidth <= 760) return { top: 118, bottom: 76, left: 20, right: 20 };
  const panel = Math.min(320, Math.floor(element.clientWidth * 0.32)) + 32;
  return { top: 88, bottom: 76, left: panel, right: reportsOpen ? panel : 72 };
}

function fitArea(
  map: MapLibreMap,
  [west, south, east, north]: [number, number, number, number],
  element: HTMLElement,
  reportsOpen: boolean,
  pitch: number,
) {
  map.fitBounds([[west, south], [east, north]], {
    padding: cameraPadding(element, reportsOpen),
    absolutePadding: true,
    maxZoom: 15,
    duration: 1100,
    pitch,
  });
}

export function SituationMap(props: Props) {
  const { scenario, situation, refuges, incidents, draft, basemap, terrain, selection, focus } = props;
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const resetCamera = useRef<(() => void) | null>(null);
  const markers = useRef<Marker[]>([]);
  const currentStyle = useRef(basemap?.style ?? BLANK_STYLE);
  const styleReady = useRef(false);

  // Latest props for the map's event handlers, which are attached once.
  const live = useRef(props);
  live.current = props;

  const selectedId = selection?.id ?? null;
  const drawing = isDrawing(draft);
  const situationLayer = useMemo(() => situationData(situation.features, selectedId), [situation.features, selectedId]);
  const incidentLayer = useMemo(() => incidentData(incidents, selectedId), [incidents, selectedId]);
  const draftLayer = useMemo(() => draftData(draft), [draft]);
  const dataRef = useRef<LayerData>({ situation: situationLayer, incidents: incidentLayer, draft: draftLayer });
  dataRef.current = { situation: situationLayer, incidents: incidentLayer, draft: draftLayer };

  // Create the map once per scenario.
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const [west, south, east, north] = scenario.manifest.bounds;
    const location: Position = [(west + east) / 2, (south + north) / 2];
    const globeCamera = () => ({
      center: location,
      zoom: Math.log2(Math.min(element.clientHeight, element.clientWidth) / 300),
      pitch: 0,
      bearing: 0,
      padding: cameraPadding(element, live.current.reportsOpen),
    });
    const instance = new MapLibreMap({
      container: element,
      style: currentStyle.current,
      ...globeCamera(),
      transformStyle: (_previous, next) => ({
        ...next,
        projection: { type: 'globe' },
        sky: { 'fog-color': '#14191f', 'atmosphere-blend': 0.18 },
      }),
      attributionControl: false,  // the credit line shows attribution
    });
    instance.setPadding(globeCamera().padding);
    instance.addControl(new NavigationControl({ visualizePitch: true }), 'bottom-right');

    // Re-add the layers whenever a style finishes loading (including basemap switches).
    instance.on('style.load', () => {
      styleReady.current = true;
      showTerrain(instance, live.current.terrain);
      addLayers(instance, dataRef.current);
    });

    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'globe-pin';
    pin.textContent = scenario.manifest.title;
    pin.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!isDrawing(live.current.draft)) live.current.onFocusScenario();
    });
    new Marker({ element: pin, anchor: 'left', opacityWhenCovered: 0 })
      .setLngLat(location).addTo(instance);

    const updateZoomClass = () => {
      element.classList.toggle('is-zoomed-out', instance.getZoom() < CHIP_MIN_ZOOM);
      element.classList.toggle('is-globe-overview', instance.getZoom() < SCENARIO_PIN_MAX_ZOOM);
    };
    instance.on('zoom', updateZoomClass);
    updateZoomClass();

    // Clicking a hazard or incident selects it (unless drawing).
    for (const layer of CLICKABLE_LAYERS) {
      instance.on('click', layer, (event: MapLayerMouseEvent) => {
        if (isDrawing(live.current.draft)) return;
        const id = event.features?.[0]?.properties?.id;
        if (typeof id !== 'string') return;
        live.current.onSelect({ type: layer.startsWith('incident') ? 'incident' : 'feature', id });
      });
      instance.on('mouseenter', layer, () => {
        if (!isDrawing(live.current.draft)) instance.getCanvas().style.cursor = 'pointer';
      });
      instance.on('mouseleave', layer, () => {
        if (!isDrawing(live.current.draft)) instance.getCanvas().style.cursor = '';
      });
    }

    // While drawing, clicks add points and a double-click finishes a line or area.
    instance.on('click', (event: MapMouseEvent) => {
      if (!isDrawing(live.current.draft) || instance.project(event.lngLat).dist(event.point) > 2) return;
      const { lng, lat } = event.lngLat.wrap();
      live.current.onMapClick([lng, lat]);
    });
    instance.on('dblclick', (event: MapMouseEvent) => {
      if (!isDrawing(live.current.draft) || instance.project(event.lngLat).dist(event.point) > 2) return;
      event.preventDefault();
      live.current.onFinishDraft();
    });

    map.current = instance;
    resetCamera.current = () => instance.flyTo({ ...globeCamera(), duration: 1100 });
    return () => {
      instance.remove();
      map.current = null;
      resetCamera.current = null;
      styleReady.current = false;
    };
  }, [scenario]);

  // Drawing mode: crosshair cursor, no double-click zoom, markers don't catch clicks.
  // The class is set here rather than by React so the zoom class above isn't lost.
  useEffect(() => {
    const instance = map.current;
    container.current?.classList.toggle('is-drawing', drawing);
    if (!instance) return;
    instance.getCanvas().style.cursor = drawing ? 'crosshair' : '';
    if (drawing) {
      instance.doubleClickZoom.disable();
      if (instance.getZoom() < SCENARIO_PIN_MAX_ZOOM) live.current.onFocusScenario();
    } else {
      instance.doubleClickZoom.enable();
    }
  }, [drawing]);

  // Switch basemap without moving the camera.
  useEffect(() => {
    const style = basemap?.style ?? BLANK_STYLE;
    if (style === currentStyle.current) return;
    currentStyle.current = style;
    styleReady.current = false;
    map.current?.setStyle(style, { diff: false });
  }, [basemap]);

  useEffect(() => {
    const instance = map.current;
    const element = container.current;
    if (!instance || !element) return;
    if (styleReady.current) showTerrain(instance, terrain);
    if (terrain && instance.getZoom() < SCENARIO_PIN_MAX_ZOOM) {
      fitArea(instance, scenario.manifest.bounds, element, live.current.reportsOpen, TERRAIN_PITCH);
    } else if (terrain || instance.getPitch() !== 0) {
      instance.easeTo({ pitch: terrain ? TERRAIN_PITCH : 0, duration: 700 });
    }
  }, [terrain, scenario]);

  // Update each layer source when its data changes.
  const setData = (id: SourceId) => {
    const source = map.current?.getSource(id);
    if (source && 'setData' in source) (source as GeoJSONSource).setData(dataRef.current[id]);
  };
  useEffect(() => setData('situation'), [situationLayer]);
  useEffect(() => setData('incidents'), [incidentLayer]);
  useEffect(() => setData('draft'), [draftLayer]);

  // Rebuild the point markers when their data or the selection changes.
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    markers.current.forEach((marker) => marker.remove());
    markers.current = [];

    const add = (element: HTMLElement, position: Position, select: Selection | null, draggable = false) => {
      if (select) {
        element.addEventListener('click', (event) => {
          event.stopPropagation();
          if (!isDrawing(live.current.draft)) live.current.onSelect(select);
        });
      }
      const marker = new Marker({ element, draggable, opacityWhenCovered: 0 }).setLngLat(position).addTo(instance);
      markers.current.push(marker);
      return marker;
    };
    const isSelected = (type: Selection['type'], id: string) => selection?.type === type && selection.id === id;

    // Feed hazards at a point.
    for (const feature of situation.features) {
      if (feature.geometry.type !== 'Point') continue;
      add(featureMarker(feature, isSelected('feature', feature.id)), feature.geometry.coordinates as Position, { type: 'feature', id: feature.id });
    }

    // One marker per field station, showing its latest reading.
    const latest = new Map<string, FieldReport>();
    for (const report of situation.reports) if (!latest.has(report.stationId)) latest.set(report.stationId, report);
    for (const report of latest.values()) {
      add(stationMarker(report, isSelected('station', report.stationId)), report.position, { type: 'station', id: report.stationId });
    }

    // Refuges and point incidents from the server: draggable to move them.
    for (const refuge of refuges) {
      const marker = add(refugeMarker(refuge, isSelected('refuge', refuge.id)), refuge.position, { type: 'refuge', id: refuge.id }, true);
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat().wrap();
        live.current.onMoveRefuge(refuge.id, [lng, lat]);
      });
    }
    for (const incident of incidents) {
      if (incident.status !== 'active' || incident.geometry.type !== 'Point') continue;
      const marker = add(incidentMarker(incident, isSelected('incident', incident.id)), incident.geometry.coordinates, { type: 'incident', id: incident.id }, true);
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat().wrap();
        live.current.onMoveIncident(incident.id, [lng, lat]);
      });
    }

    // Unsaved refuge or point incident.
    if (draft?.kind === 'refuge' && draft.position) add(draftMarker('refuge'), draft.position, null);
    if (draft?.kind === 'incident' && draft.shape === 'Point' && draft.points[0]) add(draftMarker('incident'), draft.points[0], null);
  }, [situation, refuges, incidents, draft, selection]);

  // Fly to a requested area.
  useEffect(() => {
    if (!focus || !map.current || !container.current) return;
    if (focus.type === 'globe') {
      resetCamera.current?.();
      return;
    }
    fitArea(map.current, focus.bounds, container.current, live.current.reportsOpen, map.current.getPitch());
  }, [focus]);

  return <div ref={container} className="situation-map" />;
}

/** Bounds to focus on for a selection. */
export function focusBounds(
  situation: Situation,
  refuges: Refuge[],
  incidents: Incident[],
  selection: Selection,
): [number, number, number, number] | null {
  const around = ([lon, lat]: Position): [number, number, number, number] =>
    [lon - 0.004, lat - 0.003, lon + 0.004, lat + 0.003];

  switch (selection.type) {
    case 'feature': {
      const feature = situation.features.find((f) => f.id === selection.id);
      if (!feature) return null;
      return feature.geometry.type === 'Point' ? around(feature.geometry.coordinates as Position) : boundsOf(feature.geometry);
    }
    case 'station': {
      const report = situation.reports.find((r) => r.stationId === selection.id);
      return report ? around(report.position) : null;
    }
    case 'refuge': {
      const refuge = refuges.find((r) => r.id === selection.id);
      return refuge ? around(refuge.position) : null;
    }
    case 'incident': {
      const incident = incidents.find((i) => i.id === selection.id);
      if (!incident) return null;
      return incident.geometry.type === 'Point' ? around(incident.geometry.coordinates) : boundsOf(incident.geometry);
    }
  }
}
