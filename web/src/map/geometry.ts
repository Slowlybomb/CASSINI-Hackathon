// Geometry helpers for camera moves.

import type { Geometry, Position } from 'geojson';

/** [west, south, east, north] of a geometry. */
export function boundsOf(geometry: Geometry): [number, number, number, number] {
  const positions: Position[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value) && typeof value[0] === 'number') positions.push(value as Position);
    else if (Array.isArray(value)) value.forEach(collect);
  };
  if ('coordinates' in geometry) collect(geometry.coordinates);

  const lons = positions.map((p) => p[0]);
  const lats = positions.map((p) => p[1]);
  return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
}
