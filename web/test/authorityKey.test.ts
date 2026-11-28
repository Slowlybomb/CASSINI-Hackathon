import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAuthorityKey } from '../src/api/authorityKey';
import { deleteRefuge, isWriteProtected, KeyRequiredError, loadSnapshot } from '../src/api/client';

// A minimal sessionStorage for the Node test environment.
const memory = new Map<string, string>();
const storage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
};

let requests: { url: string; init: RequestInit }[] = [];
const reply = (status: number, body: unknown) =>
  vi.fn(async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  });

beforeEach(() => {
  memory.clear();
  requests = [];
  vi.stubGlobal('sessionStorage', storage);
});
afterEach(() => vi.unstubAllGlobals());

const header = (name: string) => (requests[0].init.headers as Record<string, string>)[name];

describe('authority key in requests', () => {
  it('is sent with changes', async () => {
    setAuthorityKey('secret-key');
    vi.stubGlobal('fetch', reply(204, undefined));
    await deleteRefuge('r1');
    expect(header('Authorization')).toBe('Bearer secret-key');
  });

  it('is not sent with reads', async () => {
    setAuthorityKey('secret-key');
    vi.stubGlobal('fetch', reply(200, { refuges: { type: 'FeatureCollection', features: [] }, incidents: { type: 'FeatureCollection', features: [] } }));
    await loadSnapshot();
    expect(header('Authorization')).toBeUndefined();
  });

  it('turns a refusal into KeyRequiredError', async () => {
    vi.stubGlobal('fetch', reply(401, { error: 'Authority key required' }));
    await expect(deleteRefuge('r1')).rejects.toBeInstanceOf(KeyRequiredError);
  });

  it('skips the ngrok warning page', async () => {
    vi.stubGlobal('fetch', reply(200, { ok: true, revision: 0, writeProtected: true }));
    expect(await isWriteProtected()).toBe(true);
    expect(header('ngrok-skip-browser-warning')).toBe('1');
  });
});
