// Where the dashboard's data comes from.
//
// Every source produces timed events. The dashboard merges them, orders them by
// time and shows the situation at the current clock time. Today the sources are
// the shared scenario files, simulated field stations and optional AI estimates.
// A real backend can later be added as another SituationSource without changing
// the panels or the map.

import type { FieldReport, ScenarioFeature, Stage } from './types';

export type SituationEvent =
  /** A hazard or other feature becomes known, such as the observed flood footprint. */
  | { type: 'feature'; at: Date; feature: ScenarioFeature }
  /** The scenario moves to a stage: its visible features and active route. */
  | { type: 'stage'; at: Date; stage: Stage }
  /** A reading arrives from a field station. */
  | { type: 'report'; at: Date; report: FieldReport };

export interface SituationSource {
  /** A short name, such as "Simulated field stations". */
  readonly name: string;
  /** Whether the events are simulated rather than received from the field. */
  readonly simulated: boolean;
  /** Every event up to and including `until`. Sources that run live keep producing new ones. */
  events(until: Date): SituationEvent[];
}

/** Situation at one moment: what the map and panels show. */
export interface Situation {
  /** The latest stage reached, or null before the first stage. */
  stage: Stage | null;
  /** Features to draw: the stage's features plus standalone feature events. */
  features: ScenarioFeature[];
  /** Field reports received so far, newest first. */
  reports: FieldReport[];
  /** Time of the latest event reached, for the "data as of" label. */
  updatedAt: Date | null;
}

/** Merges events from several sources up to `until`, sorted by time. */
export function mergeEvents(sources: SituationSource[], until: Date): SituationEvent[] {
  return sources
    .flatMap((source) => source.events(until))
    .filter((event) => event.at <= until)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** The situation at `time`, from events sorted by mergeEvents. */
export function situationAt(events: SituationEvent[], time: Date): Situation {
  let stage: Stage | null = null;
  let updatedAt: Date | null = null;
  const standalone = new Map<string, ScenarioFeature>();
  const reports: FieldReport[] = [];

  for (const event of events) {
    if (event.at > time) break;
    updatedAt = event.at;
    if (event.type === 'stage') stage = event.stage;
    if (event.type === 'feature') standalone.set(event.feature.id, event.feature);
    if (event.type === 'report') reports.unshift(event.report);
  }

  const features = new Map<string, ScenarioFeature>(standalone);
  for (const feature of stage?.features ?? []) features.set(feature.id, feature);

  return { stage, features: [...features.values()], reports, updatedAt };
}

/** A key that changes only when the situation's content changes. */
export function situationKey(situation: Situation): string {
  return [
    situation.stage?.id ?? '-',
    situation.features.length,
    situation.reports.length,
    situation.updatedAt?.getTime() ?? 0,
  ].join('|');
}
