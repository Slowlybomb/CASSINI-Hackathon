// Instructions and controls while placing a refuge or drawing an incident.

import { canFinish, drawingHint, type Draft } from '../editing/draft';

interface Props {
  draft: Draft;
  onUndo(): void;
  onFinish(): void;
  onCancel(): void;
}

export function DrawingBar({ draft, onUndo, onFinish, onCancel }: Props) {
  const multiPoint = draft.kind === 'incident' && draft.shape !== 'Point';
  return (
    <div className="drawing-bar" role="status">
      <span>{drawingHint(draft)}</span>
      {multiPoint && (
        <>
          <button className="button-quiet" disabled={draft.points.length === 0} onClick={onUndo}>Undo point</button>
          <button className="button-primary" disabled={!canFinish(draft)} onClick={onFinish}>Finish</button>
        </>
      )}
      <button className="button-quiet" onClick={onCancel}>Cancel</button>
    </div>
  );
}
