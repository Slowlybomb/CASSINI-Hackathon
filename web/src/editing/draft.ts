// A refuge or incident being placed or drawn on the map, before it's saved.

import type { IncidentGeometry, Position } from '../api/types';

export type Shape = 'Point' | 'LineString' | 'Polygon';

export const SHAPE_LABELS: Record<Shape, string> = {
  Point: 'Point',
  LineString: 'Road / line',
  Polygon: 'Area',
};

export type Draft =
  /** A new refuge. `position` is null until the map is clicked. */
  | { kind: 'refuge'; position: Position | null }
  /** A new incident. Points are added by clicking; `done` once the shape is finished. */
  | { kind: 'incident'; shape: Shape; points: Position[]; done: boolean };

/** Whether the draft still needs map clicks. */
export function isDrawing(draft: Draft | null): boolean {
  if (!draft) return false;
  return draft.kind === 'refuge' ? draft.position === null : !draft.done;
}

/** Adds a clicked position. A point incident or refuge is finished by its first click. */
export function addPoint(draft: Draft, position: Position): Draft {
  if (draft.kind === 'refuge') return { ...draft, position };
  if (draft.done) return draft;
  const points = [...draft.points, position];
  return { ...draft, points, done: draft.shape === 'Point' };
}

export function undoPoint(draft: Draft): Draft {
  if (draft.kind !== 'incident' || draft.done) return draft;
  return { ...draft, points: draft.points.slice(0, -1) };
}

/** Whether a line or area has enough points to finish. */
export function canFinish(draft: Draft): boolean {
  if (draft.kind !== 'incident' || draft.done) return false;
  return draft.points.length >= minimumPoints(draft.shape);
}

export function finish(draft: Draft): Draft {
  return canFinish(draft) && draft.kind === 'incident' ? { ...draft, done: true } : draft;
}

export function minimumPoints(shape: Shape): number {
  return shape === 'Point' ? 1 : shape === 'LineString' ? 2 : 3;
}

/** The incident geometry so far, or null when there aren't enough points to draw it. */
export function draftGeometry(draft: Draft): IncidentGeometry | null {
  if (draft.kind !== 'incident' || draft.points.length === 0) return null;
  const points = draft.points;
  switch (draft.shape) {
    case 'Point':
      return { type: 'Point', coordinates: points[0] };
    case 'LineString':
      return points.length >= 2 ? { type: 'LineString', coordinates: points } : null;
    case 'Polygon':
      // Closed ring: repeat the first corner at the end.
      return points.length >= 3 ? { type: 'Polygon', coordinates: [[...points, points[0]]] } : null;
  }
}

/** Instructions shown while drawing. */
export function drawingHint(draft: Draft): string {
  if (draft.kind === 'refuge') return 'Click the map where the refuge is.';
  if (draft.shape === 'Point') return 'Click the map where the incident is.';
  const needed = minimumPoints(draft.shape) - draft.points.length;
  const noun = draft.shape === 'LineString' ? 'the road or line' : 'the area';
  return needed > 0
    ? `Click along ${noun}: ${needed} more point${needed === 1 ? '' : 's'} needed.`
    : `Keep clicking to add points, then double-click or press Finish.`;
}
