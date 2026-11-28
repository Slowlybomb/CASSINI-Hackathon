// Simulated field stations: water levels that keep arriving while the dashboard runs.
//
// These stand in for readings that, in the planned system, a field station sends
// over Bluetooth to an Emergency Communicator and on through Kinéis satellites.
// Nothing here has been sent through Kinéis, so every report is marked simulated
// and its delivery reads "Simulated satellite relay" (see AGENTS.md).
//
// Each station follows its anchor readings, then keeps its trend. Small variations
// come from a fixed hash, so the same time always gives the same reading.

import type { SituationEvent, SituationSource } from '../data/sources';
import type { FieldReport } from '../data/types';

export interface Station {
  id: string;
  label: string;
  position: [number, number];  // [longitude, latitude]
  alertLevelCm: number;
  alertText: string;
  intervalMinutes: number;     // time between reports
  /** [UTC time on the incident date as "HH:MM", water level in cm above normal] */
  anchors: [string, number][];
  driftCmPerHour: number;      // trend after the last anchor
  variationCm: number;         // size of the reading-to-reading variation
}

// ---------------------------------------------------------------------------
// Stations: edit here to change the simulated feed.
// ---------------------------------------------------------------------------

const INCIDENT_DATE = '2023-06-07';
const DELIVERY = 'Simulated satellite relay';

export const STATIONS: Station[] = [
  {
    id: 'station-pankrativskyi',
    label: 'Pankrativskyi Bridge ravine',
    position: [32.60275, 46.64032],
    alertLevelCm: 75,
    alertText: 'Above bridge alert level (75 cm)',
    intervalMinutes: 10,
    anchors: [['14:30', 12], ['15:30', 41], ['16:10', 74], ['16:40', 84]],
    driftCmPerHour: 3,
    variationCm: 1.5,
  },
  {
    id: 'station-ostrivske',
    label: 'Ostrivske highway bridge',
    position: [32.5954, 46.6278],
    alertLevelCm: 120,
    alertText: 'Above road alert level (120 cm)',
    intervalMinutes: 10,
    anchors: [['14:33', 96], ['15:43', 108], ['16:33', 117]],
    driftCmPerHour: 6,
    variationCm: 1.5,
  },
  {
    id: 'station-riverfront',
    label: 'Dnipro riverfront',
    position: [32.6125, 46.6335],
    alertLevelCm: 150,
    alertText: 'Above embankment alert level (150 cm)',
    intervalMinutes: 10,
    anchors: [['14:36', 131], ['15:46', 137], ['16:36', 140]],
    driftCmPerHour: 4,
    variationCm: 2,
  },
];

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

export function stationsSource(stations: Station[] = STATIONS): SituationSource {
  return {
    name: 'Simulated field stations',
    simulated: true,
    events: (until) => stations.flatMap((station) => stationEvents(station, until)),
  };
}

function stationEvents(station: Station, until: Date): SituationEvent[] {
  const anchors = station.anchors.map(([time, level]) => ({ at: utc(time), level }));
  const step = station.intervalMinutes * 60_000;
  const events: SituationEvent[] = [];
  let previous: number | null = null;

  for (let t = anchors[0].at.getTime(); t <= until.getTime(); t += step) {
    const level = Math.round(levelAt(station, anchors, t));
    const above = level >= station.alertLevelCm;
    const report: FieldReport = {
      id: `${station.id}-${t}`,
      stationId: station.id,
      stationLabel: station.label,
      position: station.position,
      at: new Date(t),
      waterLevelCm: level,
      trend: previous === null || Math.abs(level - previous) <= 1 ? 'steady' : level > previous ? 'rising' : 'falling',
      threshold: above ? station.alertText : undefined,
      alertRaised: above && (previous === null || previous < station.alertLevelCm),
      delivery: DELIVERY,
      simulated: true,
    };
    events.push({ type: 'report', at: report.at, report });
    previous = level;
  }
  return events;
}

/** Interpolates between anchors, then follows the drift, plus a small fixed variation. */
function levelAt(station: Station, anchors: { at: Date; level: number }[], t: number): number {
  const last = anchors[anchors.length - 1];
  let level: number;
  if (t >= last.at.getTime()) {
    level = last.level + (station.driftCmPerHour * (t - last.at.getTime())) / 3_600_000;
  } else {
    const next = anchors.findIndex((a) => a.at.getTime() > t);
    const a = anchors[Math.max(next - 1, 0)];
    const b = anchors[next];
    const share = (t - a.at.getTime()) / (b.at.getTime() - a.at.getTime());
    level = a.level + share * (b.level - a.level);
  }
  return level + station.variationCm * variation(`${station.id}:${t}`);
}

/** A fixed value in [-1, 1] for a key (FNV-1a hash). */
function variation(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 0xffffffff) * 2 - 1;
}

function utc(time: string): Date {
  return new Date(`${INCIDENT_DATE}T${time}:00Z`);
}
