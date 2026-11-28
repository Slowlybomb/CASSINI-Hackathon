// React hook for the live incident view: a running clock, plus an optional
// moment in history to look back at.

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  mergeEvents,
  situationAt,
  situationKey,
  type Situation,
  type SituationSource,
} from '../data/sources';
import { historyStart, liveTimeAfter, TICK_MS } from './clock';

export interface LiveFeed {
  /** Current incident time. */
  liveTime: Date;
  /** The time being viewed: liveTime, or a moment in history. */
  viewTime: Date;
  /** True while viewing a past moment instead of live. */
  inHistory: boolean;
  /** Earliest time the history slider can reach. */
  historyFrom: Date;
  situation: Situation;
  viewHistory(time: Date): void;
  goLive(): void;
}

export function useLiveFeed(sources: SituationSource[], liveStart: Date): LiveFeed {
  const [liveTime, setLiveTime] = useState(liveStart);
  const [historyTime, setHistoryTime] = useState<Date | null>(null);

  // Advance the live clock once per tick.
  useEffect(() => {
    const startedAt = performance.now();
    const timer = setInterval(() => {
      setLiveTime(liveTimeAfter(liveStart, performance.now() - startedAt));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [liveStart]);

  const events = useMemo(() => mergeEvents(sources, liveTime), [sources, liveTime]);
  const historyFrom = useMemo(() => historyStart(events.map((e) => e.at), liveStart), [events, liveStart]);
  const viewTime = historyTime ?? liveTime;

  // Keep the same situation object while nothing changes, so the map isn't redrawn every tick.
  const latest = situationAt(events, viewTime);
  const stable = useRef(latest);
  if (situationKey(stable.current) !== situationKey(latest)) stable.current = latest;

  return {
    liveTime,
    viewTime,
    inHistory: historyTime !== null,
    historyFrom,
    situation: stable.current,
    viewHistory: (time) => setHistoryTime(time.getTime() >= liveTime.getTime() ? null : time),
    goLive: () => setHistoryTime(null),
  };
}
