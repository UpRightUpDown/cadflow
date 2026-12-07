import { Plus } from 'lucide-react';
import { Button } from '@cadflow/ui/components/button';
import { run, useShellState } from '../bridge.ts';
import { TabStrip } from './TabStrip.tsx';
import { Toolbar } from './Toolbar.tsx';
import { TourRow } from './TourRow.tsx';

/** The window's own page: the two rows above the tabs, and what shows when no tab is open. */
export function Shell() {
  const state = useShellState();
  if (!state) return <div className="h-9 bg-chrome" />;
  const tab = state.tabs.find((each) => each.active);
  const newTabKeys = state.commands.find((command) => command.id === 'tabs.new')?.keys[0];

  return (
    <div className="flex h-full flex-col bg-background" data-tour-step={state.tour ?? undefined}>
      {state.hidden ? (
        // What stays of the shell while hidden: room for the window's own buttons, and a place to move it by.
        state.platform !== 'darwin' && <div className="app-drag h-9 shrink-0 bg-chrome" />
      ) : (
        <>
          <TabStrip tabs={state.tabs} newTabKeys={newTabKeys} />
          <Toolbar state={state} tab={tab} />
          {state.tour && <TourRow state={state} step={state.tour} />}
        </>
      )}
      {state.tabs.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <p className="text-md text-foreground">No tabs are open</p>
          <p className="max-w-[44ch] text-sm text-muted-foreground">A tab holds one page: an Onshape document, or anything else on the web.</p>
          <Button onClick={() => run('tabs.new')} className="mt-1">
            <Plus className="size-4" strokeWidth={1.75} />
            New tab
            {newTabKeys && <span className="ml-1 text-xs opacity-75">{newTabKeys}</span>}
          </Button>
        </div>
      )}
    </div>
  );
}
