// Top bar: scenario title, the shared forecast timeline, basemap toggle.
//
// One timeline steps through the flood (Kakhovka dam breach) and the fire
// (Oleshky Sands) together, at the same times (floods/timeline.py). Each step
// shows both AI forecasts first; "Reveal observed" then shows what was observed.
// The step is kept on the server, so phones follow it.

import type { FloodReplay, ReplayFrame, ReplayStep } from '../api/types';
import { formatUtc } from '../data/format';
import { frameAt, nextLabel, nextStep, nodeState, percent, stepTime } from '../feed/replay';
import type { Basemap, BasemapId } from '../map/basemaps';

interface Props {
  title: string;
  /** "Data as of": the latest observation shown. */
  updatedAt: Date | null;
  simulated: boolean;
  flood: FloodReplay;
  fire: FloodReplay;
  /** While a step is being saved. */
  stepping: boolean;
  /** False while the server can't be reached. */
  online: boolean;
  onStep(step: ReplayStep | null): void;
  basemaps: Basemap[];
  basemapId: BasemapId | null;
  onBasemap(id: BasemapId): void;
}

export function TopBar({
  title, updatedAt, simulated, flood, fire, stepping, online, onStep, basemaps, basemapId, onBasemap,
}: Props) {
  // The timeline: the replay with the most frames; both share the step.
  const timeline = flood.frames.length >= fire.frames.length ? flood : fire;
  const step = flood.step ?? fire.step;
  const replay = { ...timeline, step };
  const next = nextStep(replay);
  const current = step ? frameAt(replay, step.frame) : undefined;

  const scores = (name: string, frame: ReplayFrame | undefined, of: string) => {
    if (!frame || !step || (frame.confidence === null && frame.coverage === null)) return null;
    return (
      <span className="score-line" key={name}>
        <span className="score-name">{name}</span>
        {frame.confidence !== null && (
          <span className="chip chip-estimate" title="How sure the forecast was before the reveal">
            Confidence {percent(frame.confidence)}
          </span>
        )}
        {step.phase === 'observed' && frame.coverage !== null && (
          <span className="chip chip-observed" title={`Measured against what was observed: how much ${of} the forecast covered, and how much of the forecast was a false alarm`}>
            Covered {percent(frame.coverage)}{frame.falseAlarm !== null && ` · ${percent(frame.falseAlarm)} false alarm`}
          </span>
        )}
      </span>
    );
  };

  return (
    <header className="top-bar">
      <div className="top-bar-title">
        <h1>{title}</h1>
        <p className="muted">
          {current && step
            ? <>
                {step.phase === 'forecast' ? 'AI forecasts' : 'Observed'} for {stepTime(current.at)} UTC
                {(step.phase === 'forecast' || current.simulated) && <span className="chip chip-simulated">Simulated</span>}
              </>
            : <>
                {updatedAt ? `Data as of ${formatUtc(updatedAt)}` : 'No data yet'}
                {simulated && <span className="chip chip-simulated">Simulated feed</span>}
              </>}
        </p>
      </div>

      {replay.frames.length > 0 ? (
        <div className="replay" role="group" aria-label="Flood and fire forecast timeline">
          <ol className="replay-nodes">
            {replay.frames.map((frame) => {
              const state = nodeState(frame.frame, step);
              const active = step?.frame === frame.frame;
              return (
                <li key={frame.frame} className={`replay-node is-${state}${active ? ' is-active' : ''}`}>
                  <button
                    disabled={!online || stepping}
                    aria-current={active ? 'step' : undefined}
                    aria-label={`${stepTime(frame.at)} UTC${
                      state === 'observed' ? ', observed' : state === 'forecast' ? ', forecast shown' : ''}`}
                    title={`${formatUtc(frame.at)}`}
                    onClick={() => onStep({ frame: frame.frame, phase: 'forecast' })}
                  >
                    <span className="replay-dot" aria-hidden="true" />
                    <span className="replay-hours" aria-hidden="true">
                      <span className="replay-day">{stepTime(frame.at).split(' ').slice(0, 2).join(' ')}</span>
                      <span>{stepTime(frame.at).split(' ')[2]}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {step && (
            <div className="replay-scores">
              {scores('Flood', frameAt(flood, step.frame), 'of the water')}
              {scores('Fire', frameAt(fire, step.frame), 'of the burnt land')}
            </div>
          )}
          <button className="button-primary" disabled={!online || stepping || !next} onClick={() => onStep(next)}>
            {nextLabel(replay, next)}
          </button>
          {step && (
            <button className="button-quiet" disabled={!online || stepping} onClick={() => onStep(null)}
              title="End the replay and show the full observed flood and burnt land">
              End replay
            </button>
          )}
        </div>
      ) : (
        <p className="replay-empty muted small">No forecast frames. Run floods/frames.py and fires/frames.py to load them.</p>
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
