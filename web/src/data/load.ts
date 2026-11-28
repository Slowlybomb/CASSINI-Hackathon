// Loads the bundled data through Vite.
//
// The scenario files are read from app/assets (aliased as @scenario) so the
// dashboard and the phone app always show the same scenario.

import manifestText from '@scenario/scenario.json?raw';
import featuresText from '@scenario/features.geojson?raw';
import satelliteStyle from '@mapstyles/satellite.json';
import type { StyleSpecification } from 'maplibre-gl';
import { parseScenario } from './scenario';
import type { Scenario } from './types';

/** The shared Kherson scenario, validated. Throws ScenarioFormatError if invalid. */
export function loadScenario(): Scenario {
  return parseScenario(manifestText, featuresText);
}

/** Text of each AI estimates file in web/data/estimates/, keyed by path. Empty if none. */
export function loadEstimateFiles(): Record<string, string> {
  return import.meta.glob<string>('../../data/estimates/*.geojson', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
}

/**
 * Bundled map styles, keyed by the URL the scenario uses for them.
 *
 * The phone app serves bundled styles from https://saol-assets.invalid/<asset path>,
 * a host only its iOS network handler answers. The web app uses the file directly.
 */
export const BUNDLED_STYLES: Record<string, StyleSpecification> = {
  'https://saol-assets.invalid/assets/map_styles/satellite.json':
    satelliteStyle as unknown as StyleSpecification,
};
