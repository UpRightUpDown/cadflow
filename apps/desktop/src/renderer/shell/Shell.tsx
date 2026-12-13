import { Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect } from 'react';
import type { ShellState, TourAnchor, TourStep } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { Kbd } from '@cadflow/ui/components/kbd';
import { run, useShellEvent, useShellState } from '../bridge.ts';
import { ApprovalBar } from './ApprovalBar.tsx';
import { TabStrip } from './TabStrip.tsx';
import { keysOf, Toolbar } from './Toolbar.tsx';

/** The window's own page: the two rows above the tabs, and what shows when no tab is open. */
export function Shell() {
  const state = useShellState();
  useTourAnchor(state);
  useTourEscape(state);
  useSounds();
  if (!state) return <div className="h-9 bg-chrome" />;
  const tab = state.tabs.find((each) => each.active);
  const newTabKeys = keysOf(state, 'tabs.new');
  const closeTabKeys = keysOf(state, 'tabs.close');

  return (
    <div className="flex h-full flex-col bg-background" data-tour-step={state.tour ?? undefined}>
      {state.hidden ? (
        // What stays of the shell while hidden: room for the window's own buttons, and a place to move it by.
        state.platform !== 'darwin' && <div className="app-drag h-9 shrink-0 bg-chrome" />
      ) : (
        <>
          <TabStrip tabs={state.tabs} newTabKeys={newTabKeys} closeTabKeys={closeTabKeys} />
          <Toolbar state={state} tab={tab} />
        </>
      )}
      {state.approval && <ApprovalBar approval={state.approval} besideWindowButtons={state.hidden && state.platform === 'darwin'} />}
      {state.tabs.length === 0 && (
        <div className="flex flex-1 items-center justify-center">
          <Empty
            heading="No tabs are open"
            line="A tab holds one page: an Onshape document, or anything else on the web."
            action={
              <Button onClick={() => run('tabs.new')}>
                <Plus className="size-4" strokeWidth={1.75} />
                New tab
                {newTabKeys && <Kbd keys={newTabKeys} className="ml-1" />}
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}

// Tells the overlay where the control the tour's step points at sits, after each render and resize.
// Only a change is sent.
let sentAnchor = 'null';
function sendTourAnchor(step: TourStep | null): void {
  const rect = step ? document.querySelector(`[data-tour~="${step}"]`)?.getBoundingClientRect() : undefined;
  const anchor: TourAnchor | null = step && rect ? { step, x: rect.left, width: rect.width } : null;
  if (JSON.stringify(anchor) === sentAnchor) return;
  sentAnchor = JSON.stringify(anchor);
  window.cadflow.setTourAnchor(anchor);
}

function useTourAnchor(state: ShellState | null): void {
  const step = state?.tour ?? null;
  useLayoutEffect(() => sendTourAnchor(step));
  useEffect(() => {
    const onResize = () => sendTourAnchor(step);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [step]);
}

// Esc ends the tour over the page from the shell's rows too, once the focus is out of a text box,
// as after the tabs step leaves it in the address bar. The overlay's card handles its own keys.
function useTourEscape(state: ShellState | null): void {
  const touring = state !== null && state.tour !== null && state.screen === null;
  useEffect(() => {
    if (!touring) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key !== 'Escape' || event.defaultPrevented || target?.closest('input, textarea, [contenteditable]')) return;
      run('tour.end');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [touring]);
}

/** Plays the sounds packages send with their notices. One that cannot play is let go: the notice still showed. */
function useSounds(): void {
  useShellEvent(
    useCallback((event) => {
      if (event.type === 'sound') void new Audio(event.data).play().catch(() => {});
    }, []),
  );
}
