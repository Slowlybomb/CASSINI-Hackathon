import { readFileSync } from 'node:fs';
import type { Feature, FeatureCollection } from 'geojson';
import type { KhersonStage } from './store.ts';

/** Load the same historical exercise used in the browser preview. */
export function loadKhersonDemo() {
  const directory = new URL('../../app/assets/scenarios/flood_demo/', import.meta.url);
  const { stages } = JSON.parse(readFileSync(new URL('scenario.json', directory), 'utf8')) as {
    stages: Record<Exclude<KhersonStage, 'off'>, { visibleFeatureIds: string[]; activeRouteId: string }>;
  };
  const { features } = JSON.parse(readFileSync(new URL('features.geojson', directory), 'utf8')) as FeatureCollection;
  const byId = new Map(features.map((feature) => [String(feature.id), feature]));
  const refuge = features.find((feature) => feature.properties?.kind === 'refuge');
  const initial = byId.get(stages.initial.activeRouteId);
  const detour = byId.get(stages.closure.activeRouteId);
  if (!refuge || !initial || !detour) throw new Error('Kherson replay requires a refuge and two routes');
  const refugeId = String(refuge.id);
  const detourId = detour.id;
  const extraMetres = Number(detour.properties?.distanceM) - Number(initial.properties?.distanceM);

  function stageFeatures(stage: Exclude<KhersonStage, 'off'>): Feature[] {
    const { visibleFeatureIds, activeRouteId } = stages[stage];
    return visibleFeatureIds.flatMap((id) => {
      const feature = byId.get(id);
      if (!feature) throw new Error(`Kherson replay is missing feature ${id}`);
      const kind = feature.properties?.kind;
      if (kind === 'route' && id !== activeRouteId) return [];
      const properties = kind === 'route'
        ? {
            refugeId,
            ...(id === detourId && extraMetres > 0
              ? { description: `Simulated bridge closure · detour adds ${extraMetres} m` }
              : {}),
          }
        : kind === 'closure' ? { typeLabel: 'Bridge closed' }
        : kind === 'refuge' ? { label: 'Svobody Square refuge', status: 'open' }
        : {};
      return [{ ...feature, properties: { ...feature.properties, ...properties } }];
    });
  }

  return {
    featuresFor: { off: [], initial: stageFeatures('initial'), closure: stageFeatures('closure') },
    ids: [...new Set([...stages.initial.visibleFeatureIds, ...stages.closure.visibleFeatureIds])],
  };
}
