import type { ReactNode } from 'react';
import { tourSteps, type ShellState, type TourStep } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Kbd } from '@cadflow/ui/components/kbd';
import { run } from '../bridge.ts';

// What each step asks the person to do. A step's control carries `data-tour` with the step's name,
// and the ring on it comes from styles.css.
const says: Record<TourStep, (key: (id: string) => ReactNode) => ReactNode> = {
  tabs: (key) => <>Pages open in tabs along the top. Open a new tab with the + button{key('tabs.new')}.</>,
  palette: (key) => <>Everything cadflow does is in the palette. Open it with the menu button{key('palette.open')}.</>,
  keys: () => <>In the palette, choose Open keys to see every key and change any of them.</>,
  packages: () => <>Packages add tools to Onshape. In the palette, choose Open packages.</>,
  done: () => <>That's the tour. To take it again, choose Take the tour in the palette.</>,
};

/**
 * The first-run tour (PRD B25): one row under the toolbar that says what to do next, while the
 * person does it in the real interface. The page sits below it, so it never covers Onshape.
 */
export function TourRow({ state, step }: { state: ShellState; step: TourStep }) {
  const key = (id: string) => {
    const keys = state.commands.find((command) => command.id === id)?.keys[0];
    return keys ? <> or <Kbd keys={keys} className="align-middle" /></> : null;
  };
  const steps = tourSteps.length - 1;
  const done = step === 'done';
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 border-b border-border bg-toolbar pr-2 pl-3">
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{done ? 'Tour' : `Tour ${tourSteps.indexOf(step) + 1} of ${steps}`}</span>
      <p role="status" className="min-w-0 flex-1 truncate text-sm text-foreground">
        {says[step](key)}
      </p>
      <Button variant="ghost" size="sm" onClick={() => run('tour.end')}>
        {done ? 'Done' : 'Skip tour'}
      </Button>
    </div>
  );
}
