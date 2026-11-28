// Top bar: scenario title, live status and clock, history slider, basemap toggle.

import { formatUtc, formatUtcTime } from '../data/format';
import type { LiveFeed } from '../feed/useLiveFeed';
import type { Basemap, BasemapId } from '../map/basemaps';

interface Props {
  title: string;
  feed: LiveFeed;
  simulated: boolean;
  basemaps: Basemap[];
  basemapId: BasemapId | null;
  onBasemap(id: BasemapId): void;
}

export function TopBar({ title, feed, simulated, basemaps, basemapId, onBasemap }: Props) {
  const { situation, liveTime, viewTime, inHistory, historyFrom } = feed;
  const from = historyFrom.getTime();
  const to = liveTime.getTime();

  return (
    <header className="top-bar">
      <div className="top-bar-title">
        <h1>{title}</h1>
        <p className="muted">
          {situation.updatedAt ? `Data as of ${formatUtc(situation.updatedAt)}` : 'No data yet'}
          {simulated && <span className="chip chip-simulated">Simulated feed</span>}
        </p>
      </div>

      <div className="top-bar-live" role="group" aria-label="Live status and history">
        {inHistory ? (
          <span className="history-badge">History</span>
        ) : (
          <span className="live-badge" aria-label="Live"><span className="live-dot" />LIVE</span>
        )}
        <span className="clock" aria-live="off">{formatUtc(viewTime)}</span>

        <input
          className="history-slider"
          type="range"
          aria-label="Look back in time"
          min={from}
          max={to}
          step={60_000}
          value={viewTime.getTime()}
          onChange={(e) => feed.viewHistory(new Date(Number(e.target.value)))}
        />
        <span className="muted small history-range">
          {formatUtcTime(historyFrom)}–{formatUtcTime(liveTime)}
        </span>
        {inHistory && (
          <button className="button-primary" onClick={feed.goLive}>Back to live</button>
        )}
      </div>

      {basemaps.length > 0 && (
        <div className="segmented" role="radiogroup" aria-label="Basemap">
          {basemaps.map((basemap) => (
            <button
              key={basemap.id}
              role="radio"
              aria-checked={basemapId === basemap.id}
              className={basemapId === basemap.id ? 'is-selected' : ''}
              onClick={() => onBasemap(basemap.id)}
            >
              {basemap.name}
            </button>
          ))}
        </div>
      )}
    </header>
  );
}
