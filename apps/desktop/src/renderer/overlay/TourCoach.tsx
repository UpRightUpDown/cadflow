import { useEffect, useState, type ReactNode } from 'react';
import type { ShellState, TourAnchor, TourStep } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Kbd } from '@cadflow/ui/components/kbd';
import { cn } from '@cadflow/ui/cn';
import { run } from '../bridge.ts';

type Pointed = Exclude<TourStep, 'welcome' | 'done'>;
const pointed: Pointed[] = ['tabs', 'palette', 'keys', 'packages'];

// What each pointed step asks, with the screen closed and with a screen open. The control it
// points at carries `data-tour` with the step's name in the shell, where the ring comes from styles.css.
const says: Record<Pointed, { title: string; body: (key: (id: string, end: string) => ReactNode) => ReactNode; inScreen?: ReactNode }> = {
  tabs: {
    title: 'Pages open in tabs',
    body: (key) => <>Keep a drawing or a reference page beside your model. Open one with New tab in the sidebar{key('tabs.new', '.')}</>,
  },
  palette: {
    title: 'Everything is in the palette',
    body: (key) => <>Every command, from cadflow and from every package, is one search away. Open it with this button{key('palette.open', '.')}</>,
  },
  keys: {
    title: 'Every key can change',
    body: () => <>Open the palette and choose Open keys to see every key and change any of them.</>,
    inScreen: <>Choose Open keys to see every key and change any of them.</>,
  },
  packages: {
    title: 'Packages add the tools',
    body: () => <>Packages add tools to Onshape, and you choose which. Open the palette and choose Open packages.</>,
    inScreen: <>Packages add tools to Onshape, and you choose which. Choose Open packages in the palette.</>,
  },
};

const popoverWidth = 300;
const edge = 12;

/**
 * The first-run tour, drawn in the overlay. With no screen open it dims the pages and points at the
 * control in the toolbar above them or the sidebar beside them; with a screen open it waits as a card
 * in the bottom corner, out of the screen's way. Every button runs the tour's commands, as a key or
 * outside control would.
 */
export function TourCoach({ state, step }: { state: ShellState; step: TourStep }) {
  const docked = state.screen !== null;
  // The key and the stop after it stay on one line.
  const key = (id: string, end: string) => {
    const keys = state.commands.find((command) => command.id === id)?.keys[0];
    if (!keys) return end;
    return (
      <span className="whitespace-nowrap">
        {' '}
        or <Kbd keys={keys} className="align-[1px]" />
        {end}
      </span>
    );
  };

  useEffect(() => {
    if (docked) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') run('tour.end');
      else if (event.key === 'ArrowRight') run('tour.next');
      else if (event.key === 'ArrowLeft' && step !== 'welcome') run('tour.back');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docked, step]);

  if (step === 'welcome' || step === 'done') {
    const card = step === 'welcome' ? <Welcome docked={docked} /> : <Done docked={docked} />;
    return docked ? <Dock>{card}</Dock> : <Scrim>{card}</Scrim>;
  }

  const content = (
    <>
      <h2 id="tour-title" className="text-md font-semibold tracking-[-0.01em] text-foreground">
        {says[step].title}
      </h2>
      <p className="mt-1.5 text-sm leading-[1.5] text-muted-foreground">{docked && says[step].inScreen ? says[step].inScreen : says[step].body(key)}</p>
      <Footer step={step} docked={docked} />
    </>
  );
  if (docked) return <Dock>{content}</Dock>;
  return (
    <div className="fixed inset-0 animate-scrim-in bg-scrim">
      {/* A new step waits for its own control's place, so its card never grows from the last one's. */}
      {state.tourAnchor?.step === step && (
        <Pointer anchor={state.tourAnchor} step={step}>
          {content}
        </Pointer>
      )}
    </div>
  );
}

function Scrim({ children }: { children: ReactNode }) {
  return (
    <div className="fixed inset-0 flex animate-scrim-in items-center justify-center bg-scrim p-4">
      <div role="dialog" aria-modal="false" aria-labelledby="tour-title" className="w-[min(400px,100%)] animate-coach-in rounded-lg raised p-5">
        {children}
      </div>
    </div>
  );
}

// Grows from the control it points at, with its arrow on the control's middle: below a control in the
// toolbar, or beside one in the sidebar. The anchor is measured from the overlay's own top left.
function Pointer({ anchor, step, children }: { anchor: TourAnchor; step: TourStep; children: ReactNode }) {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const card = { role: 'dialog', 'aria-labelledby': 'tour-title', className: 'absolute animate-coach-in rounded-lg raised p-4' } as const;
  const tip = 'absolute size-[11px] rotate-45 border-border bg-surface';
  if (anchor.x + anchor.width <= 0) {
    const middle = anchor.y + anchor.height / 2;
    const top = Math.max(edge, middle - 24);
    return (
      <div key={step} {...card} style={{ left: edge, top, width: popoverWidth, transformOrigin: `-6px ${middle - top}px` }}>
        <span aria-hidden className={cn(tip, '-left-[6px] -translate-y-1/2 border-b border-l')} style={{ top: middle - top }} />
        {children}
      </div>
    );
  }
  const center = anchor.x + anchor.width / 2;
  const left = Math.min(Math.max(edge, center - popoverWidth / 2), width - edge - popoverWidth);
  const arrow = Math.min(Math.max(16, center - left), popoverWidth - 16);
  return (
    <div key={step} {...card} style={{ left, top: 10, width: popoverWidth, transformOrigin: `${arrow}px -6px` }}>
      <span aria-hidden className={cn(tip, '-top-[6px] -translate-x-1/2 border-t border-l')} style={{ left: arrow }} />
      {children}
    </div>
  );
}

// A button pressed here hands the focus back to the screen's search, so Esc and typing reach the
// screen as before.
const refocusScreen = () =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>('[cmdk-input], [data-screen-column] input')?.focus({ preventScroll: true }));

function Dock({ children }: { children: ReactNode }) {
  return (
    <div
      onClickCapture={refocusScreen}
      role="dialog"
      aria-labelledby="tour-title"
      // In the corner, beside the palette and the screens, which sit in the middle.
      className="fixed right-4 bottom-4 w-[min(340px,calc(100%-32px))] animate-dock-in rounded-lg raised p-4"
    >
      {children}
    </div>
  );
}

function Welcome({ docked }: { docked: boolean }) {
  return (
    <>
      <h2 id="tour-title" className="text-lg font-semibold tracking-[-0.02em] text-foreground">
        Welcome to cadflow
      </h2>
      <p className="mt-2 text-sm leading-[1.5] text-muted-foreground">
        cadflow is Onshape in a browser of its own, with the tools you choose added to it. Four quick steps show you around; you do each one yourself.
      </p>
      <div className="mt-5 flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={() => run('tour.end')}>
          Not now
        </Button>
        <Button autoFocus={!docked} onClick={() => run('tour.next')}>
          Show me around
        </Button>
      </div>
    </>
  );
}

function Done({ docked }: { docked: boolean }) {
  return (
    <>
      <h2 id="tour-title" className="text-md font-semibold tracking-[-0.01em] text-foreground">
        You're set
      </h2>
      <p className="mt-1.5 text-sm leading-[1.5] text-muted-foreground">To take this tour again, choose Take the tour in the palette.</p>
      <div className="mt-4 flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={() => run('tour.back')}>
          Back
        </Button>
        <Button autoFocus={!docked} onClick={() => run('tour.end')}>
          Finish tour
        </Button>
      </div>
    </>
  );
}

function Footer({ step, docked }: { step: Pointed; docked: boolean }) {
  const at = pointed.indexOf(step);
  return (
    <div className="mt-4 flex items-center gap-1.5">
      <span className="sr-only">
        Step {at + 1} of {pointed.length}
      </span>
      <span aria-hidden className="flex items-center gap-1">
        {pointed.map((each, i) => (
          <span
            key={each}
            className={cn(
              'h-1.5 rounded-full transition-[width,background-color] duration-200 ease-out',
              i === at ? 'w-4 bg-primary' : 'w-1.5',
              i < at ? 'bg-muted-foreground/50' : i > at ? 'bg-border' : '',
            )}
          />
        ))}
      </span>
      <span className="flex-1" />
      <Button variant="ghost" onClick={() => run('tour.end')}>
        Skip tour
      </Button>
      <Button variant="outline" onClick={() => run('tour.back')}>
        Back
      </Button>
      {/* With a screen open the focus stays in it. */}
      <Button autoFocus={!docked} onClick={() => run('tour.next')}>
        Next
      </Button>
    </div>
  );
}
