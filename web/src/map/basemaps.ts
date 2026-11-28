// The Map and Satellite basemaps, from the scenario's style URLs.

import type { StyleSpecification } from 'maplibre-gl';
import { BUNDLED_STYLES } from '../data/load';
import type { ScenarioManifest } from '../data/types';

export type BasemapId = 'map' | 'satellite';

export interface Basemap {
  id: BasemapId;
  name: string;
  style: string | StyleSpecification;
  attribution: string;
}

/** The basemaps the scenario configures, in control order. */
export function basemapsFor(manifest: ScenarioManifest): Basemap[] {
  const basemaps: Basemap[] = [];
  if (manifest.basemapStyleUrl) {
    basemaps.push({
      id: 'map',
      name: 'Map',
      style: resolveStyle(manifest.basemapStyleUrl),
      attribution: manifest.basemapAttribution ?? '',
    });
  }
  if (manifest.satelliteStyleUrl) {
    basemaps.push({
      id: 'satellite',
      name: 'Satellite',
      style: resolveStyle(manifest.satelliteStyleUrl),
      attribution: manifest.satelliteAttribution ?? '',
    });
  }
  return basemaps;
}

/** Plain dark background when no basemap is configured. */
export const BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#1a1a1a' } }],
};

/** Keep the current style visible if a remote style cannot be downloaded. */
export async function resolveBasemap(basemap: Basemap): Promise<Basemap> {
  if (typeof basemap.style !== 'string') return basemap;
  const response = await fetch(basemap.style, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Basemap answered ${response.status}`);
  const style = await response.json() as StyleSpecification;
  if (style?.version !== 8 || !style.sources || !Array.isArray(style.layers)) throw new Error('Invalid basemap style');
  return { ...basemap, style };
}

function resolveStyle(url: string): string | StyleSpecification {
  return BUNDLED_STYLES[url] ?? url;
}
