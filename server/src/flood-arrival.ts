// When the flood replay's water reaches an automatic incident suggestion.
//
// Suggestions such as "bridge possibly cut off" (floods/bridges.py) come from the
// final flood extent. During the replay they should appear only once the water
// shown has reached them. Bridges are stored as a point, but bridges.py judged the
// whole bridge, so a long bridge's centre can sit far from the water. The rule is
// relative: a suggestion is reached at the first frame whose water comes as close
// to it as the final flood does, give or take REACH_MARGIN_M. Suggestions farther
// than FLOOD_RELATED_M from the final flood aren't about the flood and always show.

import type { Store } from './store.ts';
import type { FloodGeometry, Incident, IncidentGeometry, Position } from './types.ts';

const REACH_MARGIN_M = 150;
const FLOOD_RELATED_M = 2_000;

/** A frame index, or -1 for an incident that shows from the start. */
type Arrival = number;

interface Cache {
  framesRevision: number;
  areas: Map<number, Area | null>;
  arrivals: Map<string, Arrival>;
}

let cache: Cache | null = null;

/**
 * Whether an incident shows when the replay's water is that of `waterFrame`
 * (-1: no water yet). Incidents entered by hand always show.
 */
export function incidentReached(store: Store, incident: Incident, waterFrame: number): boolean {
  if (!incident.suggested) return true;
  return arrivalFrame(store, incident) <= waterFrame;
}

function arrivalFrame(store: Store, incident: Incident): Arrival {
  const framesRevision = store.replayFramesRevision();
  if (cache?.framesRevision !== framesRevision) cache = { framesRevision, areas: new Map(), arrivals: new Map() };
  const key = `${incident.id}@${JSON.stringify(incident.geometry)}`;
  const known = cache.arrivals.get(key);
  if (known !== undefined) return known;

  const frames = store.replayFrameTimes().map((f) => f.frame);
  const points = positions(incident.geometry).map(toMetres);
  const final = frames.length ? area(store, cache, frames[frames.length - 1]) : null;
  const finalDistance = final ? distance(points, final) : Infinity;
  let arrival: Arrival = -1;
  if (finalDistance <= FLOOD_RELATED_M) {
    arrival = frames[frames.length - 1];
    for (const frame of frames) {
      const water = area(store, cache, frame);
      if (water && distance(points, water, finalDistance + REACH_MARGIN_M) <= finalDistance + REACH_MARGIN_M) {
        arrival = frame;
        break;
      }
    }
  }
  cache.arrivals.set(key, arrival);
  return arrival;
}

// ---------------------------------------------------------------------------
// Geometry in local metres (equirectangular around the lower Dnipro)
// ---------------------------------------------------------------------------

type Point = [number, number];
interface Ring { points: Point[]; box: Box }
interface Polygon { rings: Ring[]; box: Box }
type Area = Polygon[];
type Box = [number, number, number, number];

const LAT0 = 46.65;
const MX = 111_320 * Math.cos((LAT0 * Math.PI) / 180);
const MY = 110_540;
const toMetres = ([lon, lat]: Position): Point => [lon * MX, lat * MY];

function area(store: Store, current: Cache, frame: number): Area | null {
  if (!current.areas.has(frame)) {
    const observed = store.replayFrame(frame)?.observed ?? null;
    current.areas.set(frame, observed ? toArea(observed) : null);
  }
  return current.areas.get(frame) ?? null;
}

function toArea(geometry: FloodGeometry): Area {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return polygons.map((rings) => {
    const converted = rings.map((ring) => {
      const points = ring.map(toMetres);
      return { points, box: boxOf(points) };
    });
    return { rings: converted, box: converted[0].box };
  });
}

function positions(geometry: IncidentGeometry): Position[] {
  if (geometry.type === 'Point') return [geometry.coordinates];
  if (geometry.type === 'LineString') return geometry.coordinates;
  return geometry.coordinates[0];
}

/** Shortest distance from any of the points to the area, 0 inside. Stops early once under `enough`. */
export function distance(points: Point[], target: Area, enough = 0): number {
  let best = Infinity;
  for (const point of points) {
    for (const polygon of target) {
      if (boxDistance(point, polygon.box) >= best) continue;
      if (inside(point, polygon)) return 0;
      for (const ring of polygon.rings) {
        if (boxDistance(point, ring.box) >= best) continue;
        best = Math.min(best, ringDistance(point, ring.points));
      }
      if (best <= enough) return best;
    }
  }
  return best;
}

function inside(point: Point, polygon: Polygon): boolean {
  const [outer, ...holes] = polygon.rings;
  return inRing(point, outer.points) && !holes.some((hole) => inRing(point, hole.points));
}

function inRing([x, y]: Point, ring: Point[]): boolean {
  let result = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
  }
  return result;
}

function ringDistance([px, py]: Point, ring: Point[]): number {
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}

function boxOf(points: Point[]): Box {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    west = Math.min(west, x); south = Math.min(south, y);
    east = Math.max(east, x); north = Math.max(north, y);
  }
  return [west, south, east, north];
}

function boxDistance([x, y]: Point, [west, south, east, north]: Box): number {
  return Math.hypot(Math.max(west - x, 0, x - east), Math.max(south - y, 0, y - north));
}
