// Types for the shared scenario format.
//
// They mirror the data contract in app/PLAN.md ("Data handoff") and the parser in
// app/lib/flood_demo/flood_scenario.dart, so both apps read the same files.

import type { Geometry } from 'geojson';

export type StageId = 'initial' | 'closure';

/** [west, south, east, north] in degrees. */
export type Bounds = [number, number, number, number];

/** scenario.json as stored on disk. */
export interface ScenarioManifest {
  id: string;
  schemaVersion: number;
  title: string;
  basemapStyleUrl: string | null;
  basemapAttribution?: string;
  satelliteStyleUrl?: string;
  satelliteAttribution?: string;
  dataAttribution?: string;
  bounds: Bounds;
  minZoom: number;
  maxZoom: number;
  stages: Record<StageId, StageData>;
}

export interface StageData {
  visibleFeatureIds: string[];
  activeRouteId: string;
  updatedAt: string;  // ISO 8601 UTC
}

/**
 * Feature kinds the shared contract defines. Other kinds (for example `fire` or
 * `smoke` from AI hazard detection) are accepted and listed generically.
 */
export const KNOWN_KINDS = ['start', 'refuge', 'closure', 'route', 'context', 'flood'] as const;
export type KnownKind = (typeof KNOWN_KINDS)[number];

export interface FeatureProperties {
  id: string;
  kind: string;
  label: string;
  source: string;
  observedAt?: string;  // ISO 8601 UTC, when known
  simulated?: boolean;  // invented for the scenario; absent when unknown
  estimated?: boolean;  // a model estimate, such as an AI-detected hazard
  distanceM?: number;   // route length
  durationS?: number;   // route travel time
  license?: string;
  [extra: string]: unknown;
}

/** A validated feature. `observedAt` is parsed; the original properties are kept. */
export interface ScenarioFeature {
  id: string;
  kind: string;
  label: string;
  source: string;
  observedAt: Date | null;
  simulated: boolean | null;
  estimated: boolean;
  distanceM: number | null;
  durationS: number | null;
  geometry: Geometry;
  properties: FeatureProperties;
}

export interface Stage {
  id: StageId;
  features: ScenarioFeature[];
  route: ScenarioFeature;
  updatedAt: Date;
}

export interface Scenario {
  manifest: ScenarioManifest;
  features: Map<string, ScenarioFeature>;
  stages: Record<StageId, Stage>;
}

/** Provenance shown on each feature, as in the phone app. */
export type Provenance = 'Observed' | 'Simulated' | 'Estimate';

/** A water-level reading from a field station. */
export interface FieldReport {
  id: string;
  stationId: string;
  stationLabel: string;
  position: [number, number];  // [longitude, latitude]
  at: Date;
  waterLevelCm: number;        // above the station's normal level
  trend: 'rising' | 'steady' | 'falling';
  threshold?: string;          // set while the reading is at or above the alert level
  alertRaised?: boolean;       // true on the first reading that reaches the alert level
  delivery: string;            // how the report reached the backend
  simulated: boolean;
}
