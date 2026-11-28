// The SAOL live situation dashboard for authorities.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { KhersonStage, Position } from './api/types';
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
import { basemapsFor, resolveBasemap, type BasemapId } from './map/basemaps';
import { focusBounds, SituationMap, type FocusRequest, type Selection } from './map/SituationMap';
import { AlertToast } from './panels/AlertToast';
import { CreditLine } from './panels/CreditLine';
import { DetailsPanel } from './panels/DetailsPanel';
import { DrawingBar } from './panels/DrawingBar';
import { KeyPrompt } from './panels/KeyPrompt';
import { AlertDialog } from './alerts/AlertDialog';
import { messageAbout } from './alerts/alertMessage';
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
  const server = useServerData();
  const situation = useMemo(() => {
    if (feed.inHistory) return feed.situation;
    // An imported copy of the bundled survey supersedes its demo outline.
    const features = new Map([...feed.situation.features, ...server.scenario, ...server.estimates]
      .map((feature) => [feature.id, feature]));
    const floods = server.floods.map((flood) => {
      const bundled = [...features.values()].find((feature) =>
        scenario.features.has(feature.id) && feature.kind === 'flood' &&
        feature.source === flood.source && feature.observedAt?.getTime() === flood.observedAt?.getTime() &&
        JSON.stringify(feature.geometry) === JSON.stringify(flood.geometry),
      );
      if (!bundled) return flood;
      features.delete(bundled.id);
      return { ...flood, properties: { ...flood.properties,
        attribution: flood.properties.attribution ?? bundled.properties.attribution ?? scenario.manifest.dataAttribution,
      } };
    });
    return { ...feed.situation, features: [...features.values(), ...floods] };
  }, [feed.inHistory, feed.situation, scenario, server.floods, server.scenario, server.estimates]);

  const basemaps = useMemo(() => basemapsFor(scenario.manifest), [scenario]);
  const [basemap, setBasemap] = useState(() => basemaps.find((b) => b.id === 'satellite') ?? basemaps[0] ?? null);
  const [basemapError, setBasemapError] = useState<string | null>(null);
  const basemapRequest = useRef(0);
  const switchBasemap = async (id: BasemapId) => {
    const request = ++basemapRequest.current;
    setBasemapError(null);
    if (id === basemap?.id) return;
    const next = basemaps.find((b) => b.id === id);
    if (!next) return;
    try {
      const resolved = await resolveBasemap(next);
      if (request === basemapRequest.current) setBasemap(resolved);
    } catch {
      if (request === basemapRequest.current) setBasemapError(`Could not load ${next.name}. Select it to retry.`);
    }
  };

  const [selection, setSelection] = useState<Selection | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [terrain, setTerrain] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reportsOpen, setReportsOpen] = useState(false);
  const [situationOpen, setSituationOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [publishingReplay, setPublishingReplay] = useState(false);

  const focusScenario = () => setFocus({ type: 'area', bounds: scenario.manifest.bounds });

  const publishReplay = async (stage: KhersonStage) => {
    setPublishingReplay(true);
    try {
      if (await server.setKhersonStage(stage)) {
        feed.goLive();
        setSelection(null);
        if (stage === 'initial') focusScenario();
      }
    } finally {
      setPublishingReplay(false);
    }
  };

  const select = (next: Selection | null) => {
    setSelection(next);
    const bounds = next && focusBounds(situation, server.refuges, server.incidents, next);
    if (bounds) {
      setFocus({ type: 'area', bounds });
      if (window.matchMedia('(max-width: 760px)').matches) {
        setSituationOpen(false);
        setReportsOpen(false);
      }
    }
  };

  const startDraft = (next: Draft) => {
    setSelection(null);
    setDraft(next);
    setSituationOpen(false);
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

  const floodCredits = new Set<string>();
  for (const feature of situation.features) {
    if (feature.kind !== 'flood' && !feature.estimated) continue;
    if (typeof feature.properties.attribution === 'string') floodCredits.add(feature.properties.attribution);
    else if (scenario.features.get(feature.id) === feature && scenario.manifest.dataAttribution) {
      floodCredits.add(scenario.manifest.dataAttribution);
    }
  }
  const editable = server.connection === 'online' && !server.locked;

  return (
    <div className={`dashboard${reportsOpen ? ' has-field-reports' : ''}${situationOpen ? ' has-situation-panel' : ''}`}>
      <SituationMap
        scenario={scenario}
        situation={situation}
        refuges={server.refuges}
        incidents={server.incidents}
        draft={draft}
        basemap={basemap}
        terrain={terrain}
        selection={selection}
        focus={focus}
        reportsOpen={reportsOpen}
        onFocusScenario={focusScenario}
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
        basemapId={basemap?.id ?? null}
        onBasemap={switchBasemap}
      />
      <div className="segmented camera-controls" role="group" aria-label="Map view">
        <button disabled={isDrawing(draft)} onClick={() => {
          setTerrain(false);
          setFocus({ type: 'globe' });
        }}>Globe</button>
        <button onClick={focusScenario}>{scenario.manifest.title}</button>
        <button aria-pressed={terrain} className={terrain ? 'is-selected' : undefined}
          onClick={() => setTerrain((enabled) => !enabled)}>3D Terrain</button>
      </div>
      <button className="situation-tab button-quiet" aria-expanded={situationOpen} onClick={() => {
        setSituationOpen(!situationOpen);
        setReportsOpen(false);
      }}>Situation</button>
      <SituationPanel
        situation={situation}
        refuges={server.refuges}
        incidents={server.incidents}
        connection={server.connection}
        locked={server.locked}
        selection={selection}
        estimatesConfigured={estimatesConfigured || server.estimates.length > 0}
        drawing={draft !== null}
        demoStage={server.demoStage}
        publishingReplay={publishingReplay}
        onReplay={(stage) => void publishReplay(stage)}
        onSelect={select}
        onAddRefuge={() => startDraft({ kind: 'refuge', position: null })}
        onAddIncident={(shape: Shape) => startDraft({ kind: 'incident', shape, points: [], done: false })}
        onUnlock={server.openKeyPrompt}
        onSendAlert={() => setAlertOpen(true)}
      />
      <FieldReports
        reports={situation.reports}
        selection={selection}
        open={reportsOpen}
        onToggle={() => { setReportsOpen((o) => !o); setSituationOpen(false); }}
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
      {(basemapError || server.error) && (
        <div className="error-banner" role="alert">
          <span>{basemapError ?? server.error}</span>
          <button className="button-quiet details-close-inline" aria-label="Dismiss" onClick={basemapError ? () => setBasemapError(null) : server.clearError}>×</button>
        </div>
      )}
      {alertOpen && (
        <AlertDialog
          // Re-open when the key is entered, so the contacts load with it.
          key={String(server.locked)}
          initialMessage={messageAbout(
            selection?.type === 'incident' ? server.incidents.find((i) => i.id === selection.id) ?? null
              : selection?.type === 'refuge' ? server.refuges.find((r) => r.id === selection.id) ?? null
                : null,
          )}
          onNeedKey={server.openKeyPrompt}
          onClose={() => setAlertOpen(false)}
        />
      )}
      {server.keyPromptOpen && <KeyPrompt onSubmit={server.enterKey} onCancel={server.closeKeyPrompt} />}
      <CreditLine basemap={basemap?.attribution} data={[...floodCredits].join(' · ')} terrain={terrain} />
    </div>
  );
}
