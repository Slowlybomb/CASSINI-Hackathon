// The map legend: one row per layer on the map, in plain words, with where it
// comes from and when. Each row shows or hides its layer on this dashboard only.

import { formatUtc } from '../data/format';
import type { ScenarioFeature } from '../data/types';
import { hectares, LEGEND_LAYERS, legendLayerOf, percent, type LegendLayer } from '../feed/replay';

interface Props {
  /** Every feature that could be drawn, before hiding layers. */
  features: ScenarioFeature[];
  hidden: ReadonlySet<LegendLayer>;
  onToggle(layer: LegendLayer): void;
  /** The fire's final areas, sent once the last step is revealed; null before. */
  comparison: Record<string, number | null> | null;
}

const TEXT: Record<LegendLayer, { label: string; note: (sample: ScenarioFeature) => string }> = {
  flood: {
    label: 'Flood water',
    note: (f) => (f.simulated ? 'Simulated spread' : `Observed${when(f)}`),
  },
  floodForecast: { label: 'Flood forecast (AI)', note: () => 'Where water is expected next' },
  burnt: {
    label: 'Burnt land',
    note: (f) => (f.simulated ? 'Simulated spread' : `Observed, Sentinel-2${when(f)}`),
  },
  fireForecast: { label: 'Fire forecast (AI)', note: () => 'Where fire is expected next' },
  effis: { label: 'EFFIS outline', note: () => 'EU fire service, independent check' },
  starts: { label: 'Fire start', note: () => 'Reported ignition points' },
};

function when(feature: ScenarioFeature): string {
  return feature.observedAt ? ` · ${formatUtc(feature.observedAt)}` : '';
}

export function Legend({ features, hidden, onToggle, comparison }: Props) {
  const samples = new Map<LegendLayer, ScenarioFeature>();
  for (const feature of features) {
    const layer = legendLayerOf(feature);
    if (layer && !samples.has(layer)) samples.set(layer, feature);
  }
  const rows = LEGEND_LAYERS.filter((layer) => samples.has(layer));
  if (rows.length === 0) return null;

  return (
    <section className="map-legend" aria-label="Map legend">
      <h2 className="map-legend-title">On the map</h2>
      <ul>
        {rows.map((layer) => {
          const shown = !hidden.has(layer);
          return (
            <li key={layer}>
              <button className={`legend-row${shown ? '' : ' is-hidden'}`} aria-pressed={shown} onClick={() => onToggle(layer)}
                title={shown ? 'Hide on this dashboard' : 'Show again'}>
                <span className={`legend-swatch legend-${layer}`} aria-hidden="true" />
                <span className="legend-text">
                  <span>{TEXT[layer].label}</span>
                  <span className="muted small">{TEXT[layer].note(samples.get(layer)!)}</span>
                </span>
                <span className="legend-eye" aria-hidden="true">{shown ? 'On' : 'Off'}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {comparison && (
        <div className="map-legend-comparison" role="note" aria-label="How the fire forecast compares">
          <h3 className="map-legend-title">Fire by 8 June</h3>
          <dl>
            <dt>Forecast</dt><dd>{hectares(comparison.forecastHa)}</dd>
            <dt>Burnt (Sentinel-2)</dt><dd>{hectares(comparison.observedHa)}</dd>
            {comparison.effisHa != null && <><dt>EFFIS</dt><dd>{hectares(comparison.effisHa)}</dd></>}
            {comparison.forecastCoversEffis != null && (
              <><dt>Forecast covers EFFIS</dt><dd>{percent(comparison.forecastCoversEffis)}</dd></>
            )}
          </dl>
        </div>
      )}
      <p className="muted small map-legend-note">Select a row to hide it. Hiding an observed layer shows the whole forecast.</p>
    </section>
  );
}
