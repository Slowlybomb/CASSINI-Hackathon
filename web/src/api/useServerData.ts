// Refuges and incidents from the SAOL API, kept up to date.
//
// The hook loads both lists, then listens to the server's event stream and
// reloads whenever anything changes, so every open dashboard stays in sync.

import { useCallback, useEffect, useState } from 'react';
import * as api from './client';
import type { Incident, IncidentFields, Refuge, RefugeFields } from './types';

export type ConnectionState = 'connecting' | 'online' | 'offline';

export interface ServerData {
  refuges: Refuge[];
  incidents: Incident[];
  connection: ConnectionState;
  /** The last failed save or load, shown to the user. Cleared on the next success. */
  error: string | null;
  createRefuge(fields: RefugeFields): Promise<Refuge | null>;
  updateRefuge(id: string, changes: Partial<RefugeFields>): Promise<void>;
  deleteRefuge(id: string): Promise<void>;
  createIncident(fields: IncidentFields): Promise<Incident | null>;
  updateIncident(id: string, changes: Partial<IncidentFields>): Promise<void>;
  deleteIncident(id: string): Promise<void>;
  clearError(): void;
}

export function useServerData(): ServerData {
  const [refuges, setRefuges] = useState<Refuge[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [r, i] = await Promise.all([api.listRefuges(), api.listIncidents()]);
      setRefuges(r);
      setIncidents(i);
      setConnection('online');
    } catch (e) {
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
    return () => events.close();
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
    refuges,
    incidents,
    connection,
    error,
    createRefuge: (fields) => save(() => api.createRefuge(fields)),
    updateRefuge: async (id, changes) => { await save(() => api.updateRefuge(id, changes)); },
    deleteRefuge: async (id) => { await save(() => api.deleteRefuge(id)); },
    createIncident: (fields) => save(() => api.createIncident(fields)),
    updateIncident: async (id, changes) => { await save(() => api.updateIncident(id, changes)); },
    deleteIncident: async (id) => { await save(() => api.deleteIncident(id)); },
    clearError: () => setError(null),
  };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
