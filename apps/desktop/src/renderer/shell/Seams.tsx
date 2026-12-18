import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cn } from '@cadflow/ui/cn';
import type { pageLayout } from '@cadflow/ui/layout';
import { run } from '../bridge.ts';
import { clampRatio, seamRatio } from './panes.ts';

type Seam = ReturnType<typeof pageLayout>['seams'][number];

/**
 * The dividers in the gaps the pages leave between panes. Drag one, or focus it and press the arrow
 * keys, Home or End; double-click one to share its split evenly.
 */
export function Seams({ seams }: { seams: Seam[] }) {
  return seams.map((seam) => <Divider key={seam.id} seam={seam} />);
}

// What an arrow key moves a divider by, as a share of its split's room, and with Shift.
const step = 0.02;
const bigStep = 0.1;

function Divider({ seam }: { seam: Seam }) {
  const { axis, bounds } = seam;
  // Where in the divider the pointer took hold of it, so the divider does not jump to the pointer.
  const [grab, setGrab] = useState<{ pointer: number; offset: number } | null>(null);
  // One resize goes to the main process at a time and only the newest waits, so a fast drag never
  // queues sizes it has already passed. `wanted` is where the divider is going, for the next key.
  const sending = useRef({ busy: false, next: null as number | null, wanted: seam.ratio });
  useEffect(() => {
    if (!sending.current.busy) sending.current.wanted = seam.ratio;
  }, [seam.ratio]);
  const resize = (ratio: number) => {
    const queue = sending.current;
    queue.wanted = ratio;
    if (queue.busy) {
      queue.next = ratio;
      return;
    }
    queue.busy = true;
    void run('layout.resize', { split: seam.id, ratio }).finally(() => {
      queue.busy = false;
      const next = queue.next;
      queue.next = null;
      if (next !== null && next !== ratio) resize(next);
    });
  };
  const along = (event: PointerEvent) => (axis === 'x' ? event.clientX : event.clientY);
  const release = () => setGrab(null);

  return (
    <div
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={axis === 'x' ? 'Resize the panes on either side' : 'Resize the panes above and below'}
      aria-valuemin={10}
      aria-valuemax={90}
      aria-valuenow={Math.round(seam.ratio * 100)}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setGrab({ pointer: event.pointerId, offset: along(event) - bounds[axis] });
      }}
      onPointerMove={(event) => {
        if (grab?.pointer !== event.pointerId) return;
        const ratio = seamRatio(seam, along(event) - grab.offset);
        if (ratio !== sending.current.wanted) resize(ratio);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onDoubleClick={() => resize(0.5)}
      onKeyDown={(event) => {
        const by = event.shiftKey ? bigStep : step;
        const now = sending.current.wanted;
        const keys: Record<string, number> = axis === 'x' ? { ArrowLeft: now - by, ArrowRight: now + by } : { ArrowUp: now - by, ArrowDown: now + by };
        const next = keys[event.key] ?? (event.key === 'Home' ? 0.1 : event.key === 'End' ? 0.9 : undefined);
        if (next === undefined) return;
        event.preventDefault();
        if (clampRatio(next) !== now) resize(clampRatio(next));
      }}
      // The pages cover all but the gap, so focus shows inside it, as a line down its middle.
      className={cn(
        'group absolute touch-none outline-none hover-fade hover:bg-pressed',
        axis === 'x' ? 'cursor-col-resize' : 'cursor-row-resize',
        grab && 'bg-pressed',
      )}
      style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
    >
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute rounded-full bg-ring opacity-0 group-focus-visible:opacity-100',
          axis === 'x' ? 'inset-y-1 left-1/2 w-0.5 -translate-x-1/2' : 'inset-x-1 top-1/2 h-0.5 -translate-y-1/2',
          grab && 'opacity-100',
        )}
      />
    </div>
  );
}
