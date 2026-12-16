import { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';
import type { ShellState } from '@cadflow/contracts/shell';
import { useShellEvent, useShellState } from '../bridge.ts';
import { KeysScreen } from './KeysScreen.tsx';
import { PackagesScreen } from './PackagesScreen.tsx';
import { Palette } from './Palette.tsx';
import { ProgramsScreen } from './ProgramsScreen.tsx';
import { SettingsScreen } from './SettingsScreen.tsx';
import { TourCoach } from './TourCoach.tsx';

/** The page above the tabs, for the palette, the keys and settings screens, and the tour. */
export function Overlay() {
  const state = useShellState();
  const previewing = usePreviewing();
  if (!state) return null;
  // Drawn only once the main process says so: it shows this view for a screen before the state that
  // names the screen arrives, and that first frame must not be a drop target.
  if (!state.screen && (!state.tour || state.hidden)) return previewing ? <div className="h-full rounded-md border-2 border-primary bg-primary/25" /> : null;
  return (
    <>
      {/* A screen under the docked tour scrolls its last rows clear of it (styles.css). */}
      <div className="contents" data-tour-docked={state.tour && !state.hidden ? '' : undefined}>
        <OnScreen state={state} />
      </div>
      {state.tour && !state.hidden && <TourCoach state={state} step={state.tour} />}
    </>
  );
}

function OnScreen({ state }: { state: ShellState }) {
  // Each opening starts fresh, with the search it opened with.
  const key = `${state.screen}:${state.search}`;
  if (state.screen === 'palette') return <Palette key={key} state={state} />;
  if (state.screen === 'keys') return <KeysScreen key={key} state={state} />;
  if (state.screen === 'settings') return <SettingsScreen key={key} state={state} />;
  if (state.screen === 'packages') return <PackagesScreen key={key} state={state} />;
  if (state.screen === 'programs') return <ProgramsScreen key={key} state={state} />;
  return null;
}

function usePreviewing(): boolean {
  const [on, setOn] = useState(false);
  useShellEvent(
    useCallback((event) => {
      // The preview turns off as this page hides, and a hidden page may put React's render off,
      // leaving the tint in the frame shown when the page next appears. Drawn at once instead.
      if (event.type === 'preview') flushSync(() => setOn(event.on));
    }, []),
  );
  return on;
}
