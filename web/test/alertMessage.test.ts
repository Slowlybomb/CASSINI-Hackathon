import { describe, expect, it } from 'vitest';
import { messageAbout, SMS_LIMIT } from '../src/alerts/alertMessage';
import type { Incident, Refuge } from '../src/api/types';

const incident: Incident = {
  id: 'i1', type: 'bridge_closed', severity: 'critical', status: 'active', title: 'Pankrativskyi Bridge closed',
  description: 'Use Traktorna Street.', geometry: { type: 'Point', coordinates: [32.6, 46.64] },
  reportedAt: '2026-11-28T14:00:00Z', updatedAt: '2026-11-28T14:00:00Z',
};
const refuge: Refuge = { id: 'r1', name: 'School No. 12', position: [32.61, 46.64], capacity: 400, status: 'open', updatedAt: '' };

describe('alert message', () => {
  it('summarises an incident', () => {
    expect(messageAbout(incident)).toBe('Critical: Pankrativskyi Bridge closed (Bridge closed). Use Traktorna Street.');
  });

  it('summarises a refuge', () => {
    expect(messageAbout(refuge)).toBe('Refuge School No. 12 is open, capacity 400.');
  });

  it('is empty without a selection, and never longer than one SMS allows', () => {
    expect(messageAbout(null)).toBe('');
    expect(messageAbout({ ...incident, description: 'x'.repeat(500) }).length).toBe(SMS_LIMIT);
  });
});
