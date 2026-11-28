// A current situation snapshot from the SAOL API, refreshed by its event stream.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScenarioFeature } from '../data/types';
import * as api from './client';
import type { Incident, IncidentFields, KhersonStage, Refuge, RefugeFields } from './types';

export type ConnectionState = 'connecting' | 'online' | 'offline';

export interface ServerData {
  refuges: Refuge[];
  incidents: Incident[];
  floods: ScenarioFeature[];
  estimates: ScenarioFeature[];
  scenario: ScenarioFeature[];
  demoStage: KhersonStage | null;
  connection: ConnectionState;
  /** The last failed save or load, shown to the user. Cleared on the next success. */
  error: string | null;
  createRefuge(fields: RefugeFields): Promise<Refuge | null>;
  updateRefuge(id: string, changes: Partial<RefugeFields>): Promise<void>;
  deleteRefuge(id: string): Promise<void>;
  createIncident(fields: IncidentFields): Promise<Incident | null>;
  updateIncident(id: string, changes: Partial<IncidentFields>): Promise<void>;
  deleteIncident(id: string): Promise<void>;
  setKhersonStage(stage: KhersonStage): Promise<boolean>;
  clearError(): void;
}

export function useServerData(): ServerData {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof api.loadSnapshot>>>({
    refuges: [], incidents: [], floods: [], estimates: [], scenario: [], demoStage: null,
  });
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [error, setError] = useState<string | null>(null);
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
    const events = new EventSource(`${api.API_BASE}/events`);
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
      setError(message(e));
      return null;
    }
  };

  return {
    ...snapshot,
    connection,
    error,
    createRefuge: (fields) => save(() => api.createRefuge(fields)),
    updateRefuge: async (id, changes) => { await save(() => api.updateRefuge(id, changes)); },
    deleteRefuge: async (id) => { await save(() => api.deleteRefuge(id)); },
    createIncident: (fields) => save(() => api.createIncident(fields)),
    updateIncident: async (id, changes) => { await save(() => api.updateIncident(id, changes)); },
    deleteIncident: async (id) => { await save(() => api.deleteIncident(id)); },
    setKhersonStage: async (stage) => (await save(() => api.setKhersonStage(stage))) !== null,
    clearError: () => setError(null),
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
