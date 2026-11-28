// The SAOL live situation dashboard for authorities.

import { useEffect, useMemo, useState } from 'react';
import type { Position } from './api/types';
import { useServerData } from './api/useServerData';
import { loadEstimateFiles, loadScenario } from './data/load';
import type { SituationSource } from './data/sources';
import type { Scenario } from './data/types';
import { addPoint, finish, isDrawing, undoPoint, type Draft, type Shape } from './editing/draft';
import { LIVE_START_AFTER_MINUTES } from './feed/clock';
import { estimatesSource } from './feed/estimatesSource';
import { scenarioSource } from './feed/scenarioSource';
import { stationsSource } from './feed/stations';
import { useLiveFeed } from './feed/useLiveFeed';
import { basemapsFor, type BasemapId } from './map/basemaps';
import { focusBounds, SituationMap, type FocusRequest, type Selection } from './map/SituationMap';
import { AlertToast } from './panels/AlertToast';
import { CreditLine } from './panels/CreditLine';
import { DetailsPanel } from './panels/DetailsPanel';
import { DrawingBar } from './panels/DrawingBar';
import { FieldReports } from './panels/FieldReports';
import { SituationPanel } from './panels/SituationPanel';
import { TopBar } from './panels/TopBar';

interface Loaded {
  scenario: Scenario;
  sources: SituationSource[];
  estimatesConfigured: boolean;
  liveStart: Date;
}

function load(): Loaded | Error {
  try {
    const scenario = loadScenario();
    const estimateFiles = loadEstimateFiles();
    const estimatesConfigured = Object.keys(estimateFiles).length > 0;
    const sources = [scenarioSource(scenario), stationsSource()];
    if (estimatesConfigured) sources.push(estimatesSource(estimateFiles));
    // The live incident clock starts just after the scenario's latest update.
    const latest = scenario.stages.closure.updatedAt.getTime();
    return { scenario, sources, estimatesConfigured, liveStart: new Date(latest + LIVE_START_AFTER_MINUTES * 60_000) };
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

export function App() {
  const loaded = useMemo(load, []);
  if (loaded instanceof Error) {
    return (
      <main className="load-error">
        <h1>Could not open the scenario data</h1>
        <p>{loaded.message}</p>
      </main>
    );
  }
  return <Dashboard {...loaded} />;
}

function Dashboard({ scenario, sources, estimatesConfigured, liveStart }: Loaded) {
  const feed = useLiveFeed(sources, liveStart);
  const { situation } = feed;
  const server = useServerData();

  const basemaps = useMemo(() => basemapsFor(scenario.manifest), [scenario]);
  const [basemapId, setBasemapId] = useState<BasemapId | null>(basemaps[0]?.id ?? null);
  const basemap = basemaps.find((b) => b.id === basemapId) ?? null;

  const [selection, setSelection] = useState<Selection | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reportsOpen, setReportsOpen] = useState(false);

  // Keep the camera clear of the panels; the right side shrinks when reports are hidden.
  const padding = { top: 88, bottom: 56, left: 352, right: reportsOpen ? 352 : 72 };

  const select = (next: Selection | null) => {
    setSelection(next);
    const bounds = next && focusBounds(situation, server.refuges, server.incidents, next);
    if (bounds) setFocus({ bounds, nonce: Date.now() });
  };

  const startDraft = (next: Draft) => {
    setSelection(null);
    setDraft(next);
  };

  // Escape cancels drawing; Enter finishes a line or area.
  useEffect(() => {
    if (!draft) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isDrawing(draft)) return;
      if (event.key === 'Escape') setDraft(null);
      if (event.key === 'Enter') setDraft((d) => (d ? finish(d) : d));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft]);

  const floodVisible = situation.features.some((f) => f.kind === 'flood' && !f.estimated);
  const editable = server.connection === 'online';

  return (
    <div className="dashboard">
      <SituationMap
        scenario={scenario}
        situation={situation}
        refuges={server.refuges}
        incidents={server.incidents}
        draft={draft}
        basemap={basemap}
        selection={selection}
        focus={focus}
        padding={padding}
        onSelect={select}
        onMapClick={(position: Position) => setDraft((d) => (d ? addPoint(d, position) : d))}
        onFinishDraft={() => setDraft((d) => (d ? finish(d) : d))}
        onMoveRefuge={(id, position) => { if (editable) void server.updateRefuge(id, { position }); }}
        onMoveIncident={(id, position) => {
          if (editable) void server.updateIncident(id, { geometry: { type: 'Point', coordinates: position } });
        }}
      />
      <TopBar
        title={scenario.manifest.title}
        feed={feed}
        simulated={sources.some((s) => s.simulated)}
        basemaps={basemaps}
        basemapId={basemapId}
        onBasemap={setBasemapId}
      />
      <SituationPanel
        situation={situation}
        refuges={server.refuges}
        incidents={server.incidents}
        connection={server.connection}
        selection={selection}
        estimatesConfigured={estimatesConfigured}
        drawing={draft !== null}
        onSelect={select}
        onAddRefuge={() => startDraft({ kind: 'refuge', position: null })}
        onAddIncident={(shape: Shape) => startDraft({ kind: 'incident', shape, points: [], done: false })}
      />
      <FieldReports
        reports={situation.reports}
        selection={selection}
        open={reportsOpen}
        onToggle={() => setReportsOpen((o) => !o)}
        onSelect={select}
      />
      <AlertToast reports={situation.reports} live={!feed.inHistory} onSelect={(s) => { setReportsOpen(true); select(s); }} />
      {draft && isDrawing(draft) && (
        <DrawingBar
          draft={draft}
          onUndo={() => setDraft((d) => (d ? undoPoint(d) : d))}
          onFinish={() => setDraft((d) => (d ? finish(d) : d))}
          onCancel={() => setDraft(null)}
        />
      )}
      <DetailsPanel
        situation={situation}
        selection={selection}
        draft={draft}
        server={server}
        onClose={() => setSelection(null)}
        onDraftSaved={(saved) => { setDraft(null); setSelection(saved); }}
        onDraftCancelled={() => setDraft(null)}
      />
      {server.error && (
        <div className="error-banner" role="alert">
          <span>{server.error}</span>
          <button className="button-quiet details-close-inline" aria-label="Dismiss" onClick={server.clearError}>×</button>
        </div>
      )}
      <CreditLine basemap={basemap?.attribution} data={floodVisible ? scenario.manifest.dataAttribution : undefined} />
    </div>
  );
}
