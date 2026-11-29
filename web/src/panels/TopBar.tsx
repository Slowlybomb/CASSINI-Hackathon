// Top bar: scenario title, the flood forecast timeline, basemap toggle.
//
// The timeline has a node per frame after the dam breach. Each frame shows the
// AI forecast first; "Reveal observed" then shows the observed flood. The step
// is kept on the server, so phones follow it.

import type { FloodReplay, ReplayStep } from '../api/types';
import { formatUtc } from '../data/format';
import { frameAt, hoursLabel, nextLabel, nextStep, nodeState } from '../feed/replay';
import type { Basemap, BasemapId } from '../map/basemaps';

interface Props {
  title: string;
  /** "Data as of": the latest observation shown. */
  updatedAt: Date | null;
  simulated: boolean;
  replay: FloodReplay;
  /** While a step is being saved. */
  stepping: boolean;
  /** False while the server can't be reached. */
  online: boolean;
  onStep(step: ReplayStep | null): void;
  basemaps: Basemap[];
  basemapId: BasemapId | null;
  onBasemap(id: BasemapId): void;
}

export function TopBar({ title, updatedAt, simulated, replay, stepping, online, onStep, basemaps, basemapId, onBasemap }: Props) {
  const { step } = replay;
  const next = nextStep(replay);
  const current = step ? frameAt(replay, step.frame) : undefined;

  return (
    <header className="top-bar">
      <div className="top-bar-title">
        <h1>{title}</h1>
        <p className="muted">
          {current && step
            ? <>
                {step.phase === 'forecast' ? 'AI forecast' : 'Observed'} for {hoursLabel(current)} · {formatUtc(current.at)}
                {(step.phase === 'forecast' || current.simulated) && <span className="chip chip-simulated">Simulated</span>}
              </>
            : <>
                {updatedAt ? `Data as of ${formatUtc(updatedAt)}` : 'No data yet'}
                {simulated && <span className="chip chip-simulated">Simulated feed</span>}
              </>}
        </p>
      </div>

      {replay.frames.length > 0 ? (
        <div className="replay" role="group" aria-label="Flood forecast timeline">
          <ol className="replay-nodes">
            {replay.frames.map((frame) => {
              const state = nodeState(frame.frame, step);
              const active = step?.frame === frame.frame;
              return (
                <li key={frame.frame} className={`replay-node is-${state}${active ? ' is-active' : ''}`}>
                  <button
                    disabled={!online || stepping}
                    aria-current={active ? 'step' : undefined}
                    aria-label={`${hoursLabel(frame)} after the breach${
                      state === 'observed' ? ', observed' : state === 'forecast' ? ', forecast shown' : ''}`}
                    title={`${formatUtc(frame.at)}${frame.simulated ? ' (simulated)' : ' (observed survey)'}`}
                    onClick={() => onStep({ frame: frame.frame, phase: 'forecast' })}
                  >
                    <span className="replay-dot" aria-hidden="true" />
                    <span className="replay-hours" aria-hidden="true">{hoursLabel(frame)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <button className="button-primary" disabled={!online || stepping || !next} onClick={() => onStep(next)}>
            {nextLabel(replay, next)}
          </button>
          {step && (
            <button className="button-quiet" disabled={!online || stepping} onClick={() => onStep(null)}
              title="End the replay and show the full observed flood">
              End replay
            </button>
          )}
        </div>
      ) : (
        <p className="replay-empty muted small">No flood forecast frames. Run floods/frames.py to load them.</p>
      )}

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
