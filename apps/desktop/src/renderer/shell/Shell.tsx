import { Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { currentSpace } from '@cadflow/contracts/layout';
import type { ShellState, TourAnchor, TourStep } from '@cadflow/contracts/shell';
import { Button } from '@cadflow/ui/components/button';
import { Empty } from '@cadflow/ui/components/empty';
import { Kbd } from '@cadflow/ui/components/kbd';
import { pageLayout } from '@cadflow/ui/layout';
import { pageTop, shellHeight, tabRowHeight } from '@cadflow/ui/window';
import { run, useShellEvent, useShellState } from '../bridge.ts';
import { ApprovalBar } from './ApprovalBar.tsx';
import { Seams } from './Seams.tsx';
import { Sidebar } from './Sidebar.tsx';
import { keysOf, Toolbar } from './Toolbar.tsx';

/**
 * The window's own page: the toolbar, the sidebar, the gaps between panes, and what shows in a
 * space with no tab. The pages lie over the rest, where the main process puts them by the same
 * geometry this draws around.
 */
export function Shell() {
  const state = useShellState();
  const size = useWindowSize();
  const top = state ? pageTop(state.platform, state.hidden, state.approval !== null) : 0;
  const arranged = state ? pageLayout(state.layout, { ...size, top, hidden: state.hidden }) : null;
  useTourAnchor(state?.tour ?? null, { x: arranged?.left ?? 0, y: top });
  useTourEscape(state);
  // The space whose name is being typed, in the sidebar's header. Kept here, since Rename the space
  // from the palette can bring the sidebar back in the same moment.
  const [renaming, setRenaming] = useState<number | null>(null);
  const current = state?.layout.current;
  useShellEvent(
    useCallback(
      (event) => {
        if (event.type === 'rename-space' && current !== undefined) setRenaming(current);
      },
      [current, setRenaming],
    ),
  );
  if (!state || !arranged) return <div className="border-b border-border bg-toolbar" style={{ height: shellHeight }} />;
  const space = currentSpace(state.layout);
  const tab = state.tabs.find((each) => each.active);
  const focused = arranged.panes.find((pane) => pane.id === space.focus)?.bounds;
  const newTabKeys = keysOf(state, 'tabs.new');

  return (
    <div className="relative flex h-full flex-col bg-chrome" data-tour-step={state.tour ?? undefined}>
      {state.hidden ? (
        // What stays of the shell while hidden: room for the window's own buttons, and a place to move it by.
        state.platform !== 'darwin' && <div className="app-drag shrink-0 bg-toolbar" style={{ height: tabRowHeight }} />
      ) : (
        <Toolbar state={state} space={space} tab={tab} left={arranged.left} focused={focused} />
      )}
      {state.approval && <ApprovalBar approval={state.approval} besideWindowButtons={state.hidden && state.platform === 'darwin'} />}
      {/* Behind each page, for the moment before it first draws. */}
      {arranged.panes.map(({ id, bounds }) => (
        <div key={id} aria-hidden className="absolute bg-background" style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }} />
      ))}
      {arranged.left > 0 && <Sidebar state={state} space={space} arranged={arranged} top={top} renaming={renaming} setRenaming={setRenaming} />}
      <Seams seams={arranged.seams} />
      {/* With more than one pane on screen, a line along its top marks the focused one, under the toolbar's controls for it, or along the window's top edge while the toolbar is hidden. On macOS a hidden toolbar leaves no room above the pages, so it does not show there. */}
      {focused && arranged.panes.length > 1 && (
        <div aria-hidden className="pointer-events-none absolute h-0.5 bg-primary" style={{ left: focused.x, top: focused.y - 2, width: focused.width }} />
      )}
      {space.root === null && (
        <div className="absolute flex items-center justify-center bg-background p-4" style={{ left: arranged.left, top, right: 0, bottom: 0 }}>
          <Empty
            heading={state.tabs.length === 0 ? 'No tabs are open' : 'No tabs in this space'}
            line={
              state.tabs.length === 0
                ? 'A tab holds one page: an Onshape document, or anything else on the web.'
                : 'Each space keeps its own tabs and panes. Open a page here, or move a tab in from another space.'
            }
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

function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

// Tells the overlay where the control the tour's step points at sits, measured from the top left of
// the pages, where the overlay starts while the tour shows over them. Sent after each render, which
// a resize brings too; only a change is sent.
let sentAnchor = 'null';
function useTourAnchor(step: TourStep | null, pages: { x: number; y: number }): void {
  useLayoutEffect(() => {
    const rect = step ? document.querySelector(`[data-tour~="${step}"]`)?.getBoundingClientRect() : undefined;
    const anchor: TourAnchor | null = step && rect ? { step, x: rect.left - pages.x, y: rect.top - pages.y, width: rect.width, height: rect.height } : null;
    if (JSON.stringify(anchor) === sentAnchor) return;
    sentAnchor = JSON.stringify(anchor);
    window.cadflow.setTourAnchor(anchor);
  });
}

// Esc ends the tour over the page from the shell too, once the focus is out of a text box, as after
// the tabs step leaves it in the address bar. The overlay's card handles its own keys.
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
