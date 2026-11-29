// The SAOL live situation dashboard for authorities.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { KhersonStage, Position, ReplayHazard, ReplayStep } from './api/types';
import { loadPrediction, loadReference } from './api/client';
import { useServerData } from './api/useServerData';
import { visibleFeatures, type LegendLayer } from './feed/replay';
import { Legend } from './map/Legend';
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
  // The flood and fire replays share one step (see server/README.md).
  const step = server.floodReplay.step ?? server.fireReplay.step;
  const stepFrame = step ? (server.floodReplay.frames.length >= server.fireReplay.frames.length
    ? server.floodReplay : server.fireReplay).frames.find((f) => f.frame === step.frame) : undefined;

  // Legend layers hidden on this dashboard only; phones keep their view.
  const [hidden, setHidden] = useState<ReadonlySet<LegendLayer>>(new Set());
  const toggleLayer = (layer: LegendLayer) => setHidden((current) => {
    const next = new Set(current);
    if (!next.delete(layer)) next.add(layer);
    return next;
  });
  // With the observed flood or burnt land hidden, the whole forecast for the step replaces the cut one.
  const floodPrediction = usePrediction('flood', hidden.has('flood') ? step?.frame ?? null : null);
  const firePrediction = usePrediction('fire', hidden.has('burnt') ? step?.frame ?? null : null);

  // The EFFIS outline of the fire, for comparison.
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
    if (!fireInfo) return [];
    // Fire starts known by the step's time (all of them outside the replay).
    const starts = (fireInfo.starts.length ? fireInfo.starts : fireInfo.origin
      ? [{ position: fireInfo.origin, at: fireInfo.startedAt, label: 'Reported ignition' }] : [])
      .filter((start) => !stepFrame || start.at <= stepFrame.at);
    const extras: ScenarioFeature[] = starts.map((start, index) => ({
      id: `fire-start-${index}`, kind: 'ignition', label: `Fire start: ${start.label}`,
      source: 'Reported ignition; first satellite detection (EFFIS)', observedAt: start.at,
      simulated: null, estimated: false, distanceM: null, durationS: null,
      geometry: { type: 'Point', coordinates: start.position },
      properties: { id: `fire-start-${index}`, kind: 'ignition', label: start.label, source: 'Reported ignition' },
    }));
    if (reference?.feature && reference.label === fireInfo.reference?.label) extras.push(reference.feature);
    return extras;
  }, [fireInfo, reference, stepFrame]);

  const situation = useMemo(() => {
    // Flood areas come from the server. While the replay runs, the server sends the
    // flood replay's water and forecast in their place, and the fire's in `fires`.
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
    return { ...feedSituation, updatedAt, features: [...features.values(), ...floods, ...fireExtras] };
  }, [feedSituation, server.floods, server.scenario, server.estimates, server.fires, fireExtras]);
  // What the map draws: the situation without the hidden legend layers.
  const mapSituation = useMemo(() => ({
    ...situation,
    features: visibleFeatures(situation.features, hidden, { flood: floodPrediction, fire: firePrediction }),
  }), [situation, hidden, floodPrediction, firePrediction]);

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
  const [callOpen, setCallOpen] = useState(false);
  // The call dialog starts from a message about the selected incident or refuge.
  const selectedMessage = messageAbout(
    selection?.type === 'incident' ? server.incidents.find((i) => i.id === selection.id) ?? null
      : selection?.type === 'refuge' ? server.refuges.find((r) => r.id === selection.id) ?? null
        : null,
  );
  const [publishingReplay, setPublishingReplay] = useState(false);
  const [stepping, setStepping] = useState(false);

  // The panels and legend sit below the top bar, which grows when it wraps: keep
  // --top-bar-height at its real height.
  const dashboardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dashboard = dashboardRef.current;
    const bar = dashboard?.querySelector<HTMLElement>('.top-bar');
    if (!dashboard || !bar) return;
    const observer = new ResizeObserver(() => dashboard.style.setProperty('--top-bar-height', `${bar.offsetHeight}px`));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  const stepReplay = async (next: ReplayStep | null) => {
    setStepping(true);
    try {
      if (await server.setReplayStep('flood', next) && selection?.type === 'feature') setSelection(null);
    } finally {
      setStepping(false);
    }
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
    <div ref={dashboardRef} className={`dashboard${situationOpen ? ' has-situation-panel' : ''}`}>
      <SituationMap
        scenario={scenario}
        situation={mapSituation}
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
        flood={server.floodReplay}
        fire={server.fireReplay}
        stepping={stepping}
        online={server.connection === 'online'}
        onStep={(next) => void stepReplay(next)}
        basemaps={basemaps}
        basemapId={basemap?.id ?? null}
        onBasemap={switchBasemap}
      />
      <Legend features={situation.features} hidden={hidden} onToggle={toggleLayer}
        comparison={server.fireReplay.info?.comparison ?? null} />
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
      {callOpen && (
        <CallDialog initialMessage={selectedMessage} onNeedKey={server.openKeyPrompt} onClose={() => setCallOpen(false)} />
      )}
      {server.keyPromptOpen && <KeyPrompt onSubmit={server.enterKey} onCancel={server.closeKeyPrompt} />}
      <CreditLine basemap={basemap?.attribution} data={[...floodCredits].join(' · ')} terrain={terrain} />
    </div>
  );
}

/** The whole AI forecast of a hazard for a frame, loaded while `frame` is set; null otherwise. */
function usePrediction(hazard: ReplayHazard, frame: number | null): ScenarioFeature | null {
  const [loaded, setLoaded] = useState<{ frame: number; feature: ScenarioFeature | null } | null>(null);
  useEffect(() => {
    if (frame === null || loaded?.frame === frame) return;
    let current = true;
    loadPrediction(frame, hazard).then(
      (feature) => { if (current) setLoaded({ frame, feature }); },
      () => {},  // keep the cut forecast if it can't be loaded
    );
    return () => { current = false; };
  }, [hazard, frame, loaded]);
  return frame !== null && loaded?.frame === frame ? loaded.feature : null;
}
