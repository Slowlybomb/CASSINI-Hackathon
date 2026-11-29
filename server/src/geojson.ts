// Records as GeoJSON features in the shared format (see app/PLAN.md, "Data handoff").
//
// The phone app already understands `kind: "refuge"` (Point) and `kind: "closure"`
// (Point). Road and bridge closures at a point use "closure". Other incidents, and
// closures drawn as a line or area, use `kind: "incident"`, which the phone app's
// parser needs to learn (see server/README.md).

import type { Feature, FeatureCollection } from 'geojson';
import type { Estimate, FloodArea, Incident, IncidentType, Refuge } from './types.ts';

const SOURCE = 'SAOL authority dashboard';

const INCIDENT_LABELS: Record<IncidentType, string> = {
  road_closure: 'Road closure',
  bridge_closed: 'Bridge closed',
  flooded_road: 'Flooded road',
  people_trapped: 'People trapped',
  evacuation_needed: 'Evacuation needed',
  fire_start: 'Fire start',
  other: 'Incident',
};

export function refugeFeature(refuge: Refuge): Feature {
  return {
    type: 'Feature',
    id: refuge.id,
    geometry: { type: 'Point', coordinates: refuge.position },
    properties: {
      id: refuge.id,
      kind: 'refuge',
      label: refuge.name,
      source: SOURCE,
      observedAt: refuge.updatedAt,
      simulated: false,
      status: refuge.status,
      capacity: refuge.capacity,
      createdAt: refuge.createdAt,
      updatedAt: refuge.updatedAt,
      revision: refuge.revision,
    },
  };
}

export function incidentFeature(incident: Incident): Feature {
  const isClosure = (incident.type === 'road_closure' || incident.type === 'bridge_closed') &&
    incident.geometry.type === 'Point';
  return {
    type: 'Feature',
    id: incident.id,
    geometry: incident.geometry,
    properties: {
      id: incident.id,
      kind: isClosure ? 'closure' : 'incident',
      label: incident.title,
      source: SOURCE,
      observedAt: incident.reportedAt,
      simulated: false,
      incidentType: incident.type,
      typeLabel: INCIDENT_LABELS[incident.type],
      severity: incident.severity,
      status: incident.status,
      description: incident.description,
      createdAt: incident.createdAt,
      updatedAt: incident.updatedAt,
      revision: incident.revision,
    },
  };
}

/** A flood area. The phone app draws `kind: "flood"` as a blue area. */
export function floodAreaFeature(flood: FloodArea): Feature {
  return {
    type: 'Feature',
    id: flood.id,
    geometry: flood.geometry,
    properties: {
      id: flood.id,
      kind: 'flood',
      label: flood.name,
      source: flood.source,
      observedAt: flood.observedAt,
      simulated: false,
      ...(flood.attribution ? { attribution: flood.attribution } : {}),
      createdAt: flood.createdAt,
      updatedAt: flood.updatedAt,
      revision: flood.revision,
    },
  };
}

export function collection(features: Feature[]): FeatureCollection {
  return { type: 'FeatureCollection', features };
}

export function estimateFeatures(estimates: Estimate[]): Feature[] {
  return estimates.flatMap((estimate): Feature[] => {
    if (estimate.geometry === null) return [];
    const flood = estimate.model === 'flood-ensemble';
    const years = [...new Set([estimate.beforeObservedAt, estimate.observedAt]
      .filter((time): time is string => time !== null).map((time) => time.slice(0, 4)))];
    return [{
      type: 'Feature',
      id: estimate.id,
      geometry: estimate.geometry,
      properties: {
        id: estimate.id,
        kind: flood ? 'flood' : 'fire',
        label: flood ? 'Estimated flooded land' : 'Estimated burned area',
        model: estimate.model,
        regionId: estimate.regionId,
        source: estimate.source,
        observedAt: estimate.observedAt,
        updatedAt: estimate.updatedAt,
        beforeObservedAt: estimate.beforeObservedAt,
        revision: estimate.revision,
        estimated: true,
        simulated: estimate.simulated,
        attribution: estimate.simulated ? null : `Contains modified Copernicus Sentinel data ${years.join(', ')}`,
        ...(estimate.beforeObservedAt ? { description: `Baseline imagery ${estimate.beforeObservedAt}` } : {}),
      },
    }];
  });
}
