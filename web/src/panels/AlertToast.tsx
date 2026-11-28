// A short-lived alert when a field station first reaches its alert level.

import { useEffect, useRef, useState } from 'react';
import { formatUtcTime } from '../data/format';
import type { FieldReport } from '../data/types';
import type { Selection } from '../map/SituationMap';

const SHOW_FOR_MS = 8000;

interface Props {
  reports: FieldReport[];
  live: boolean;
  onSelect(selection: Selection): void;
}

export function AlertToast({ reports, live, onSelect }: Props) {
  const [alert, setAlert] = useState<FieldReport | null>(null);
  // Alerts that were already in the data when the dashboard opened aren't announced.
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    const raised = reports.filter((r) => r.alertRaised);
    if (seen.current === null) {
      seen.current = new Set(raised.map((r) => r.id));
      return;
    }
    const fresh = raised.find((r) => !seen.current?.has(r.id));
    raised.forEach((r) => seen.current?.add(r.id));
    if (fresh && live) setAlert(fresh);
  }, [reports, live]);

  useEffect(() => {
    if (!alert) return;
    const timer = setTimeout(() => setAlert(null), SHOW_FOR_MS);
    return () => clearTimeout(timer);
  }, [alert]);

  if (!alert) return null;
  return (
    <div className="alert-toast" role="alert">
      <span className="swatch swatch-alert" aria-hidden="true" />
      <button
        className="alert-toast-body"
        onClick={() => {
          onSelect({ type: 'station', id: alert.stationId });
          setAlert(null);
        }}
      >
        <strong>{alert.stationLabel}: {alert.threshold}</strong>
        <span className="muted small">
          {alert.waterLevelCm} cm at {formatUtcTime(alert.at)} UTC · {alert.delivery}
        </span>
      </button>
      <span className="chip chip-simulated">Simulated</span>
      <button className="button-quiet details-close-inline" aria-label="Dismiss alert" onClick={() => setAlert(null)}>×</button>
    </div>
  );
}
