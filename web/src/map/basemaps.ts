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

/** The basemaps the scenario configures. Map comes first and is the default. */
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

function resolveStyle(url: string): string | StyleSpecification {
  return BUNDLED_STYLES[url] ?? url;
}
