// Right side: field reports. Collapsed to a slim tab by default; opens to a compact list.

import { useState } from 'react';
import { formatUtcTime } from '../data/format';
import type { FieldReport } from '../data/types';
import type { Selection } from '../map/SituationMap';

interface Props {
  reports: FieldReport[];
  selection: Selection | null;
  open: boolean;
  onToggle(): void;
  onSelect(selection: Selection): void;
}

const TREND = { rising: '↑', steady: '→', falling: '↓' };
const TREND_LABEL = { rising: 'rising', steady: 'steady', falling: 'falling' };

export function FieldReports({ reports, selection, open, onToggle, onSelect }: Props) {
  const [showAll, setShowAll] = useState(false);
  const latestByStation = new Map<string, FieldReport>();
  for (const report of reports) if (!latestByStation.has(report.stationId)) latestByStation.set(report.stationId, report);
  const stations = [...latestByStation.values()];
  const alerts = stations.filter((r) => r.threshold).length;

  if (!open) {
    return (
      <button className="reports-tab" onClick={onToggle} aria-expanded={false} aria-label="Show field reports">
        <span className="reports-tab-title">Field reports</span>
        <span className="reports-tab-count">{stations.length}</span>
        {alerts > 0 && <span className="reports-tab-alert" title={`${alerts} above alert level`}>{alerts}</span>}
      </button>
    );
  }

  const row = (report: FieldReport) => (
    <li key={report.id}>
      <button
        className={`compact-row${selection?.type === 'station' && selection.id === report.stationId ? ' is-selected' : ''}`}
        onClick={() => onSelect({ type: 'station', id: report.stationId })}
        title={`${report.stationLabel}: ${report.waterLevelCm} cm, ${TREND_LABEL[report.trend]}${report.threshold ? ` · ${report.threshold}` : ''} · ${report.delivery}`}
      >
        <span className={`swatch swatch-${report.threshold ? 'alert' : 'station'}`} aria-hidden="true" />
        <span className="compact-row-label">{report.stationLabel}</span>
        <span className={`compact-row-value${report.threshold ? ' alert-text' : ''}`}>
          {report.waterLevelCm} cm {TREND[report.trend]}
        </span>
        <span className="muted small">{formatUtcTime(report.at)}</span>
      </button>
    </li>
  );

  return (
    <aside className="panel panel-right panel-compact" aria-label="Field reports">
      <section>
        <div className="section-header">
          <h2>Field reports</h2>
          <button className="button-quiet" onClick={onToggle} aria-expanded={true} aria-label="Hide field reports">Hide</button>
        </div>
        <p className="muted small">
          Latest per station{alerts ? ` · ${alerts} above alert level` : ''} · <span className="chip chip-simulated">Simulated</span>
        </p>
        <ul className="list">{stations.map(row)}</ul>
      </section>
      <section>
        <button className="text-button small" aria-expanded={showAll} onClick={() => setShowAll((s) => !s)}>
          {showAll ? 'Hide' : 'Show'} all readings ({reports.length})
        </button>
        {showAll && <ul className="list">{reports.slice(0, 60).map(row)}</ul>}
      </section>
    </aside>
  );
}
