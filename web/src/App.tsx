// The SAOL live situation dashboard for authorities.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { KhersonStage, Position, ReplayHazard, ReplayStep } from './api/types';
import { loadPrediction, loadReference } from './api/client';
import { useServerData } from './api/useServerData';
import { withoutObserved } from './feed/replay';
import { loadEstimateFiles, loadScenario } from './data/load';
import { REGION } from './data/region';
import { mergeEvents, situationAt, type SituationSource } from './data/sources';
import type { Scenario, ScenarioFeature } from './data/types';
import { addPoint, finish, isDrawing, undoPoint, type Draft, type Shape } from './editing/draft';
import { estimatesSource } from './feed/estimatesSource';
import { basemapsFor, resolveBasemap, type BasemapId } from './map/basemaps';
import { focusBounds, SituationMap, type FocusRequest, type Selection } from './map/SituationMap';
import { CreditLine } from './panels/CreditLine';
import { DetailsPanel } from './panels/DetailsPanel';
import { DrawingBar } from './panels/DrawingBar';
import { KeyPrompt } from './panels/KeyPrompt';
import { AlertDialog } from './alerts/AlertDialog';
import { CallDialog } from './alerts/CallDialog';
import { messageAbout } from './alerts/alertMessage';
import { SituationPanel } from './panels/SituationPanel';
import { TopBar } from './panels/TopBar';

const KAKHOVKA_SURVEY = 'ICEYE_20230607_FloodExtent_KhersonskaOblast_UKR';

interface Loaded {
  scenario: Scenario;
  sources: SituationSource[];
  estimatesConfigured: boolean;
}

/** Later than any event, so every bundled estimate file is shown. */
const ALL_TIME = new Date(8.64e15);

function load(): Loaded | Error {
  try {
    const scenario = loadScenario();
    const estimateFiles = loadEstimateFiles();
    const estimatesConfigured = Object.keys(estimateFiles).length > 0;
    // The flood, refuges and incidents come from the SAOL server; this feed only
    // replays AI estimate files bundled in web/data/estimates/.
    const sources = estimatesConfigured ? [estimatesSource(estimateFiles)] : [];
    return { scenario, sources, estimatesConfigured };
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

function Dashboard({ scenario, sources, estimatesConfigured }: Loaded) {
  const feedSituation = useMemo(() => situationAt(mergeEvents(sources, ALL_TIME), ALL_TIME), [sources]);
  const server = useServerData();
  // Which forecast replay the timeline shows. A replay running on the server wins,
  // so every dashboard follows the one that phones see.
  const [chosenHazard, setChosenHazard] = useState<ReplayHazard>('flood');
  const running: ReplayHazard | null = server.fireReplay.step ? 'fire' : server.floodReplay.step ? 'flood' : null;
  const hazard = running ?? chosenHazard;
  const replay = hazard === 'fire' ? server.fireReplay : server.floodReplay;
  const hazards: ReplayHazard[] = server.fireReplay.frames.length > 0 ? ['flood', 'fire'] : ['flood'];

  // Real (observed) layer off: compare the whole AI forecast with nothing observed
  // drawn over it. Only this dashboard changes; phones keep their view.
  const [showReal, setShowReal] = useState(true);
  const predictionKey = showReal || !replay.step ? null : `${hazard}:${replay.step.frame}`;
  const [prediction, setPrediction] = useState<{ key: string; feature: ScenarioFeature | null } | null>(null);
  useEffect(() => {
    if (predictionKey === null || prediction?.key === predictionKey || !replay.step) return;
    let current = true;
    loadPrediction(replay.step.frame, hazard).then(
      (feature) => { if (current) setPrediction({ key: predictionKey, feature }); },
      () => {},  // keep the cut forecast if it can't be loaded
    );
    return () => { current = false; };
  }, [predictionKey, prediction, replay.step, hazard]);
  const shownPrediction = prediction && prediction.key === predictionKey ? prediction.feature : null;

  // The fire replay's independent outline (EFFIS), drawn while the fire timeline is shown.
  const [showReference, setShowReference] = useState(true);
  const referenceLabel = server.fireReplay.info?.reference?.label ?? null;
  const [reference, setReference] = useState<{ label: string; feature: ScenarioFeature | null } | null>(null);
  useEffect(() => {
    if (!referenceLabel || reference?.label === referenceLabel) return;
    let current = true;
    loadReference('fire').then((feature) => { if (current) setReference({ label: referenceLabel, feature }); }, () => {});
    return () => { current = false; };
  }, [referenceLabel, reference]);
  const fireInfo = server.fireReplay.info;
  const fireExtras = useMemo((): ScenarioFeature[] => {
    if (hazard !== 'fire' || !fireInfo) return [];
    const extras: ScenarioFeature[] = [];
    if (fireInfo.origin) {
      extras.push({
        id: 'fire-ignition', kind: 'ignition', label: 'Fire start (reported ignition)',
        source: 'Reported ignition point; first satellite detection (EFFIS)', observedAt: fireInfo.startedAt,
        simulated: null, estimated: false, distanceM: null, durationS: null,
        geometry: { type: 'Point', coordinates: fireInfo.origin },
        properties: { id: 'fire-ignition', kind: 'ignition', label: 'Fire start (reported ignition)', source: 'Reported ignition point' },
      });
    }
    if (showReference && reference?.feature && reference.label === fireInfo.reference?.label) extras.push(reference.feature);
    return extras;
  }, [hazard, fireInfo, showReference, reference]);

  const situation = useMemo(() => {
    // Flood areas come from the server. While the flood replay runs, the server
    // sends the replay's water and forecast in their place; while the fire replay
    // runs, its burnt land and forecast come in `fires`.
    const floods = server.floods;
    // "Data as of": the latest of the feed and the flood observations.
    const updatedAt = [feedSituation.updatedAt, ...floods.map((flood) => flood.observedAt)]
      .reduce<Date | null>((latest, time) => (time && (!latest || time > latest) ? time : latest), null);
    // The regional import and the exercise's Kherson extract can contain the same survey.
    const regionalSurvey = floods.find((flood) => flood.source.includes(KAKHOVKA_SURVEY));
    const exerciseFeatures = server.scenario.filter((feature) => !(
      regionalSurvey && feature.kind === 'flood' && feature.source.includes(KAKHOVKA_SURVEY) &&
      feature.observedAt?.getTime() === regionalSurvey.observedAt?.getTime()
    ));
    const features = new Map([...feedSituation.features, ...exerciseFeatures, ...server.estimates, ...server.fires]
      .map((feature) => [feature.id, feature]));
    const all = [...features.values(), ...floods, ...fireExtras];
    return { ...feedSituation, updatedAt, features: showReal ? all : withoutObserved(all, shownPrediction, hazard) };
  }, [feedSituation, server.floods, server.scenario, server.estimates, server.fires, fireExtras, showReal, shownPrediction, hazard]);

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
  const [situationOpen, setSituationOpen] = useState(false);
  const situationButton = useRef<HTMLButtonElement>(null);
  const mapViewButton = useRef<HTMLButtonElement>(null);
  const selectionTrigger = useRef<HTMLElement | null>(null);
  const [alertOpen, setAlertOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  // Both dialogs start from a message about the selected incident or refuge.
  const selectedMessage = messageAbout(
    selection?.type === 'incident' ? server.incidents.find((i) => i.id === selection.id) ?? null
      : selection?.type === 'refuge' ? server.refuges.find((r) => r.id === selection.id) ?? null
        : null,
  );
  const [publishingReplay, setPublishingReplay] = useState(false);
  const [stepping, setStepping] = useState(false);

  const stepReplay = async (step: ReplayStep | null) => {
    setStepping(true);
    try {
      if (await server.setReplayStep(hazard, step) && selection?.type === 'feature') setSelection(null);
      // Starting the fire replay: bring its area into view.
      if (hazard === 'fire' && step && !replay.step && fireInfo?.origin) {
        const [lon, lat] = fireInfo.origin;
        setFocus({ type: 'area', bounds: [lon - 0.07, lat - 0.05, lon + 0.05, lat + 0.04] });
      }
    } finally {
      setStepping(false);
    }
  };

  const switchHazard = (next: ReplayHazard) => {
    setChosenHazard(next);
    setShowReal(true);
    // Another replay is running: end it, so the timeline shown is the one phones follow.
    if (running && running !== next) void server.setReplayStep(running, null);
  };

  const focusScenario = () => setFocus({ type: 'area', bounds: REGION.bounds });

  const publishReplay = async (stage: KhersonStage) => {
    setPublishingReplay(true);
    try {
      if (await server.setKhersonStage(stage)) {
        setSelection(null);
        if (stage === 'initial') setFocus({ type: 'area', bounds: scenario.manifest.bounds });
      }
    } finally {
      setPublishingReplay(false);
    }
  };

  const select = (next: Selection | null) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !active.closest('.details')) selectionTrigger.current = active;
    setSelection(next);
    const bounds = next && focusBounds(situation, server.refuges, server.incidents, next);
    if (bounds) {
      setFocus({ type: 'selection', bounds });
      if (window.matchMedia('(max-width: 760px)').matches) {
        setSituationOpen(false);
      }
    }
  };

  const closeDetails = () => {
    setSelection(null);
    const trigger = selectionTrigger.current;
    const fallback = situationButton.current?.getClientRects().length ? situationButton.current : mapViewButton.current;
    (trigger?.getClientRects().length && trigger !== document.body ? trigger : fallback)?.focus({ preventScroll: true });
    selectionTrigger.current = null;
  };

  const startDraft = (next: Draft) => {
    setSelection(null);
    selectionTrigger.current = null;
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
    if (feature.kind !== 'flood' && feature.kind !== 'fire' && !feature.estimated) continue;
    if (typeof feature.properties.attribution === 'string') floodCredits.add(feature.properties.attribution);
  }
  const editable = server.connection === 'online' && !server.locked;

  return (
    <div className={`dashboard${situationOpen ? ' has-situation-panel' : ''}`}>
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
        title={REGION.name}
        updatedAt={situation.updatedAt}
        simulated={sources.some((s) => s.simulated)}
        hazard={hazard}
        hazards={hazards}
        onHazard={switchHazard}
        replay={replay}
        stepping={stepping}
        online={server.connection === 'online'}
        onStep={(step) => void stepReplay(step)}
        showReal={showReal}
        onToggleReal={() => setShowReal((shown) => !shown)}
        showReference={showReference}
        onToggleReference={() => setShowReference((shown) => !shown)}
        basemaps={basemaps}
        basemapId={basemap?.id ?? null}
        onBasemap={switchBasemap}
      />
      <div className="segmented camera-controls" role="group" aria-label="Map view">
        <button disabled={isDrawing(draft)} onClick={() => {
          setTerrain(false);
          setFocus({ type: 'globe' });
        }}>Globe</button>
        <button ref={mapViewButton} onClick={focusScenario}>{REGION.name}</button>
        <button aria-pressed={terrain} className={terrain ? 'is-selected' : undefined}
          onClick={() => setTerrain((enabled) => !enabled)}>3D Terrain</button>
      </div>
      <button ref={situationButton} className="situation-tab button-quiet" aria-expanded={situationOpen} onClick={() => {
        setSituationOpen(!situationOpen);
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
        onRingPhones={() => setCallOpen(true)}
        onConfirmProposal={(id) => void server.updateIncident(id, { status: 'active' })}
        onDismissProposal={(id) => { setSelection(null); void server.updateIncident(id, { status: 'dismissed' }); }}
      />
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
        onClose={closeDetails}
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
          initialMessage={selectedMessage}
          onNeedKey={server.openKeyPrompt}
          onClose={() => setAlertOpen(false)}
        />
      )}
      {callOpen && (
        <CallDialog initialMessage={selectedMessage} onNeedKey={server.openKeyPrompt} onClose={() => setCallOpen(false)} />
      )}
      {server.keyPromptOpen && <KeyPrompt onSubmit={server.enterKey} onCancel={server.closeKeyPrompt} />}
      <CreditLine basemap={basemap?.attribution} data={[...floodCredits].join(' · ')} terrain={terrain} />
    </div>
  );
}
