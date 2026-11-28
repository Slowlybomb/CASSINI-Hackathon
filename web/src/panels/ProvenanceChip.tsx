// The Observed / Simulated / Estimate chip, as in the phone app.

import type { Provenance } from '../data/types';

export function ProvenanceChip({ provenance }: { provenance: Provenance | null }) {
  if (!provenance) return null;
  return <span className={`chip chip-${provenance.toLowerCase()}`}>{provenance}</span>;
}
