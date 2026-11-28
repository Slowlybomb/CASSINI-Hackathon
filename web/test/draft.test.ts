import { describe, expect, it } from 'vitest';
import { addPoint, canFinish, draftGeometry, finish, isDrawing, undoPoint, type Draft } from '../src/editing/draft';

const start = (shape: 'Point' | 'LineString' | 'Polygon'): Draft => ({ kind: 'incident', shape, points: [], done: false });

describe('drawing drafts', () => {
  it('finishes a point incident on the first click', () => {
    const draft = addPoint(start('Point'), [32.6, 46.64]);
    expect(isDrawing(draft)).toBe(false);
    expect(draftGeometry(draft)).toEqual({ type: 'Point', coordinates: [32.6, 46.64] });
  });

  it('places a refuge on the first click', () => {
    const draft = addPoint({ kind: 'refuge', position: null }, [32.61, 46.64]);
    expect(draft).toEqual({ kind: 'refuge', position: [32.61, 46.64] });
    expect(isDrawing(draft)).toBe(false);
  });

  it('needs two points for a line', () => {
    let draft = addPoint(start('LineString'), [32.6, 46.63]);
    expect(canFinish(draft)).toBe(false);
    expect(finish(draft)).toEqual(draft);
    draft = addPoint(draft, [32.61, 46.635]);
    expect(canFinish(draft)).toBe(true);
    expect(isDrawing(finish(draft))).toBe(false);
  });

  it('closes an area ring', () => {
    let draft = start('Polygon');
    for (const p of [[32.58, 46.61], [32.6, 46.61], [32.6, 46.62]] as [number, number][]) draft = addPoint(draft, p);
    const geometry = draftGeometry(finish(draft));
    expect(geometry?.type).toBe('Polygon');
    const ring = geometry?.type === 'Polygon' ? geometry.coordinates[0] : [];
    expect(ring).toHaveLength(4);
    expect(ring[0]).toEqual(ring[3]);
  });

  it('undoes the last point', () => {
    const draft = addPoint(addPoint(start('LineString'), [32.6, 46.63]), [32.61, 46.635]);
    expect(draft.kind === 'incident' && undoPoint(draft).kind === 'incident' ? (undoPoint(draft) as { points: unknown[] }).points : []).toHaveLength(1);
  });
});
