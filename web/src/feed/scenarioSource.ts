// Observed hazards from the shared scenario files.
//
// The scenario also holds a simulated refuge, bridge closure, routes and replay
// stages for the phone app's demo. The dashboard leaves those out: refuges and
// incidents come from the SAOL server instead. Only hazards that aren't marked
// simulated are passed on, at their observation time (today: the UNOSAT / ICEYE
// flood footprint at 13:01 UTC on 7 June 2023).

import { isHazard } from '../data/scenario';
import type { SituationEvent, SituationSource } from '../data/sources';
import type { Scenario } from '../data/types';

export function scenarioSource(scenario: Scenario): SituationSource {
  const observed = [...scenario.features.values()].filter(
    (f) => isHazard(f) && f.simulated !== true && f.observedAt !== null,
  );

  return {
    name: 'Observed hazards',
    simulated: false,
    // Fixed data, so `until` is applied by mergeEvents.
    events: () =>
      observed.map((feature): SituationEvent => ({ type: 'feature', at: feature.observedAt as Date, feature })),
  };
}
