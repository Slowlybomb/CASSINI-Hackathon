// A current situation snapshot from the SAOL API, refreshed by its event stream.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScenarioFeature } from '../data/types';
import { clearAuthorityKey, getAuthorityKey, setAuthorityKey } from './authorityKey';
import * as api from './client';
import type { FloodReplay, Incident, IncidentFields, KhersonStage, Refuge, RefugeFields, ReplayHazard, ReplayStep } from './types';

export type ConnectionState = 'connecting' | 'online' | 'offline';

export interface ServerData {
  refuges: Refuge[];
  incidents: Incident[];
  floods: ScenarioFeature[];
  estimates: ScenarioFeature[];
  scenario: ScenarioFeature[];
  /** The fire replay's burnt land and forecast while it runs. */
  fires: ScenarioFeature[];
  demoStage: KhersonStage | null;
  /** The flood forecast replay's frames and the step on show. */
  floodReplay: FloodReplay;
  /** The fire forecast replay's frames, the step on show and its info. */
  fireReplay: FloodReplay;
  connection: ConnectionState;
  /** The last failed save or load, shown to the user. Cleared on the next success. */
  error: string | null;
  /** The server needs the authority key for changes and none is entered. */
  locked: boolean;
  /** Whether the "Authority key" dialog is open. */
  keyPromptOpen: boolean;
  openKeyPrompt(): void;
  closeKeyPrompt(): void;
  /** Stores the key for this tab and unlocks editing. */
  enterKey(key: string): void;
  /** Forgets the key. */
  forgetKey(): void;
  createRefuge(fields: RefugeFields): Promise<Refuge | null>;
  updateRefuge(id: string, changes: Partial<RefugeFields>): Promise<void>;
  deleteRefuge(id: string): Promise<void>;
  createIncident(fields: IncidentFields): Promise<Incident | null>;
  updateIncident(id: string, changes: Partial<IncidentFields>): Promise<Incident | null>;
  deleteIncident(id: string): Promise<void>;
  setKhersonStage(stage: KhersonStage): Promise<boolean>;
  setFloodReplayStep(step: ReplayStep | null): Promise<boolean>;
  setReplayStep(hazard: ReplayHazard, step: ReplayStep | null): Promise<boolean>;
  clearError(): void;
}

export function useServerData(): ServerData {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof api.loadSnapshot>>>({
    refuges: [], incidents: [], floods: [], estimates: [], scenario: [], fires: [], demoStage: null,
    floodReplay: { step: null, frames: [], info: null },
    fireReplay: { step: null, frames: [], info: null },
  });
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [writeProtected, setWriteProtected] = useState(false);
  const [hasKey, setHasKey] = useState(() => getAuthorityKey() !== null);
  const [keyPromptOpen, setKeyPromptOpen] = useState(false);
  const latestRequest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const data = await api.loadSnapshot();
      if (request !== latestRequest.current) return;
      setSnapshot(data);
      setConnection('online');
    } catch (e) {
      if (request !== latestRequest.current) return;
      setConnection('offline');
      setError(message(e));
    }
  }, []);

  // Load once, then reload on every change the server announces.
  useEffect(() => {
    void reload();
    api.isWriteProtected().then(setWriteProtected, () => {});
    // Named as a dashboard, so the server doesn't count it as a phone when ringing.
    const events = new EventSource(`${api.API_BASE}/events?client=dashboard`);
    events.addEventListener('hello', () => void reload());
    events.addEventListener('change', () => void reload());
    events.onerror = () => setConnection('offline');  // EventSource retries by itself
    return () => {
      latestRequest.current++;
      events.close();
    };
  }, [reload]);

  /** Runs a save; on success reloads, on failure records the error. */
  const save = async <T>(action: () => Promise<T>): Promise<T | null> => {
    try {
      const result = await action();
      setError(null);
      await reload();
      return result;
    } catch (e) {
      if (e instanceof api.KeyRequiredError) {
        // Missing or wrong key: forget it and ask again.
        clearAuthorityKey();
        setHasKey(false);
        setWriteProtected(true);
        setKeyPromptOpen(true);
        setError('Enter the authority key, then save again.');
      } else {
        setError(message(e));
      }
      return null;
    }
  };

  return {
    ...snapshot,
    connection,
    error,
    locked: writeProtected && !hasKey,
    keyPromptOpen,
    openKeyPrompt: () => setKeyPromptOpen(true),
    closeKeyPrompt: () => setKeyPromptOpen(false),
    enterKey: (key) => {
      setAuthorityKey(key);
      setHasKey(true);
      setKeyPromptOpen(false);
      setError(null);
    },
    forgetKey: () => {
      clearAuthorityKey();
      setHasKey(false);
    },
    createRefuge: (fields) => save(() => api.createRefuge(fields)),
    updateRefuge: async (id, changes) => { await save(() => api.updateRefuge(id, changes)); },
    deleteRefuge: async (id) => { await save(() => api.deleteRefuge(id)); },
    createIncident: (fields) => save(() => api.createIncident(fields)),
    updateIncident: (id, changes) => save(() => api.updateIncident(id, changes)),
    deleteIncident: async (id) => { await save(() => api.deleteIncident(id)); },
    setKhersonStage: async (stage) => (await save(() => api.setKhersonStage(stage))) !== null,
    setFloodReplayStep: async (step) => (await save(() => api.setFloodReplayStep(step))) !== null,
    setReplayStep: async (hazard, step) => (await save(() => api.setReplayStep(hazard, step))) !== null,
    clearError: () => setError(null),
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
