// Top bar: scenario title, the forecast timeline (flood or fire), basemap toggle.
//
// The timeline has a node per frame after the event started. Each frame shows the
// AI forecast first; "Reveal observed" then shows what was observed. The step is
// kept on the server, so phones follow it. With fire frames loaded, a switch picks
// the flood (Kakhovka dam breach) or fire (Oleshky Sands) timeline.

import type { FloodReplay, ReplayHazard, ReplayStep } from '../api/types';
import { formatUtc } from '../data/format';
import { frameAt, HAZARD_TEXT, hectares, hoursLabel, nextLabel, nextStep, nodeState, percent } from '../feed/replay';
import type { Basemap, BasemapId } from '../map/basemaps';

interface Props {
  title: string;
  /** "Data as of": the latest observation shown. */
  updatedAt: Date | null;
  simulated: boolean;
  /** Which timeline is shown, and the hazards that have frames. */
  hazard: ReplayHazard;
  hazards: ReplayHazard[];
  onHazard(hazard: ReplayHazard): void;
  replay: FloodReplay;
  /** While a step is being saved. */
  stepping: boolean;
  /** False while the server can't be reached. */
  online: boolean;
  onStep(step: ReplayStep | null): void;
  /** Whether the observed layer is drawn. Off compares the whole AI forecast alone. */
  showReal: boolean;
  onToggleReal(): void;
  /** Whether the reference outline (EFFIS) is drawn; only when the replay has one. */
  showReference: boolean;
  onToggleReference(): void;
  basemaps: Basemap[];
  basemapId: BasemapId | null;
  onBasemap(id: BasemapId): void;
}

export function TopBar({
  title, updatedAt, simulated, hazard, hazards, onHazard, replay, stepping, online, onStep, showReal, onToggleReal,
  showReference, onToggleReference, basemaps, basemapId, onBasemap,
}: Props) {
  const { step, info } = replay;
  const text = HAZARD_TEXT[hazard];
  const next = nextStep(replay);
  const current = step ? frameAt(replay, step.frame) : undefined;
  const comparison = info?.comparison ?? null;

  return (
    <header className="top-bar">
      <div className="top-bar-title">
        <h1>{hazard === 'fire' && info ? info.title : title}</h1>
        <p className="muted">
          {current && step
            ? <>
                {step.phase === 'forecast' ? 'AI forecast' : text.observed} for {hoursLabel(current)} · {formatUtc(current.at)}
                {(step.phase === 'forecast' || current.simulated) && <span className="chip chip-simulated">Simulated</span>}
              </>
            : hazard === 'fire' && info
              ? <>Detected {formatUtc(info.startedAt)} · Sentinel-2, ERA5, EFFIS</>
              : <>
                  {updatedAt ? `Data as of ${formatUtc(updatedAt)}` : 'No data yet'}
                  {simulated && <span className="chip chip-simulated">Simulated feed</span>}
                </>}
        </p>
      </div>

      {hazards.length > 1 && (
        <div className="segmented hazard-switch" role="radiogroup" aria-label="Forecast replay">
          {hazards.map((h) => (
            <button key={h} role="radio" aria-checked={hazard === h} className={hazard === h ? 'is-selected' : ''}
              onClick={() => onHazard(h)}>
              <span className={`swatch swatch-${h}`} aria-hidden="true" />
              {HAZARD_TEXT[h].name}
            </button>
          ))}
        </div>
      )}

      {replay.frames.length > 0 ? (
        <div className="replay" role="group" aria-label={`${text.name} forecast timeline`}>
          <ol className="replay-nodes">
            {replay.frames.map((frame) => {
              const state = nodeState(frame.frame, step);
              const active = step?.frame === frame.frame;
              return (
                <li key={frame.frame} className={`replay-node is-${state}${active ? ' is-active' : ''}`}>
                  <button
                    disabled={!online || stepping}
                    aria-current={active ? 'step' : undefined}
                    aria-label={`${hoursLabel(frame)} ${text.after}${
                      state === 'observed' ? ', observed' : state === 'forecast' ? ', forecast shown' : ''}`}
                    title={[
                      `${formatUtc(frame.at)}${frame.simulated ? ' (simulated)' : ' (observed by satellite)'}`,
                      frame.confidence !== null ? `Forecast confidence ${percent(frame.confidence)}` : '',
                      frame.coverage !== null ? `Covered ${percent(frame.coverage)} ${text.coverageOf}` : '',
                    ].filter(Boolean).join(' · ')}
                    onClick={() => onStep({ frame: frame.frame, phase: 'forecast' })}
                  >
                    <span className="replay-dot" aria-hidden="true" />
                    <span className="replay-hours" aria-hidden="true">{hoursLabel(frame)}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {current && step && (current.confidence !== null || step.phase === 'observed') && (
            <div className="replay-scores">
              {current.confidence !== null && (
                <span className="chip chip-estimate"
                  title={hazard === 'fire'
                    ? 'Share of the area any ensemble run burns that at least 80% of the 12 runs agree on'
                    : 'The AI forecast\'s own confidence for this frame, before the reveal (simulated)'}>
                  Confidence {percent(current.confidence)}
                </span>
              )}
              {step.phase === 'observed' && current.coverage !== null && (
                <span className="chip chip-observed"
                  title="Measured against what was observed: how much of it the forecast covered, and how much of the forecast was a false alarm">
                  Covered {percent(current.coverage)}
                  {current.falseAlarm !== null && ` · ${percent(current.falseAlarm)} false alarm`}
                </span>
              )}
            </div>
          )}
          <button className="button-primary" disabled={!online || stepping || !next} onClick={() => onStep(next)}>
            {nextLabel(replay, next)}
          </button>
          {step && (
            <button className="button-quiet" disabled={!online || stepping} onClick={() => onStep(null)}
              title={`End the replay and show the live ${hazard === 'fire' ? 'map' : 'observed flood'}`}>
              End replay
            </button>
          )}
        </div>
      ) : (
        <p className="replay-empty muted small">{text.empty}</p>
      )}

      <button
        className={`button-quiet real-flood-toggle${showReal ? ' is-selected' : ''}`}
        aria-pressed={showReal}
        title={showReal
          ? 'Hide what was observed to compare it with the whole AI forecast (this dashboard only)'
          : 'Show what was observed again'}
        onClick={onToggleReal}
      >
        <span className={`swatch swatch-${hazard}`} aria-hidden="true" />
        {text.real} {showReal ? 'on' : 'off'}
      </button>

      {info?.reference && (
        <button
          className={`button-quiet real-flood-toggle${showReference ? ' is-selected' : ''}`}
          aria-pressed={showReference}
          title={`${info.reference.label}, ${formatUtc(info.reference.observedAt)}: an independent European outline of the same fire`}
          onClick={onToggleReference}
        >
          <span className="swatch swatch-reference" aria-hidden="true" />
          EFFIS {showReference ? 'on' : 'off'}
        </button>
      )}

      {comparison && (
        <div className="replay-comparison" role="note" aria-label="How the forecast compares">
          <span className="chip chip-estimate" title="The 48 h AI forecast (at least half of the ensemble runs)">
            Forecast {hectares(comparison.forecastHa)}
          </span>
          <span className="chip chip-observed" title="Burn scar mapped by the fire_s2 model on Sentinel-2">
            Sentinel-2 {hectares(comparison.observedHa)}
          </span>
          {comparison.effisHa !== undefined && (
            <span className="chip chip-reference"
              title={`EFFIS reports ${hectares(comparison.effisReportedHa)}. Overlap (IoU) with SAOL's burn map: ${
                comparison.observedVsEffisIou === null || comparison.observedVsEffisIou === undefined
                  ? '–' : percent(comparison.observedVsEffisIou)}`}>
              EFFIS {hectares(comparison.effisHa)}
              {comparison.forecastCoversEffis !== null && comparison.forecastCoversEffis !== undefined &&
                ` · forecast covers ${percent(comparison.forecastCoversEffis)}`}
            </span>
          )}
        </div>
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
