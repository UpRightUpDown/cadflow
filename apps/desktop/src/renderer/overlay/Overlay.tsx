import type { ShellState } from '@cadflow/contracts/shell';
import { useShellState } from '../bridge.ts';
import { KeysScreen } from './KeysScreen.tsx';
import { PackagesScreen } from './PackagesScreen.tsx';
import { Palette } from './Palette.tsx';
import { ProgramsScreen } from './ProgramsScreen.tsx';
import { SettingsScreen } from './SettingsScreen.tsx';
import { TourCoach } from './TourCoach.tsx';

/** The page above the tabs, for the palette, the keys and settings screens, and the tour. */
export function Overlay() {
  const state = useShellState();
  if (!state) return null;
  // With no screen or tour, the main process shows this view only over a tab's drop target.
  if (!state.screen && (!state.tour || state.hidden)) return <div className="h-full rounded-md border-2 border-primary bg-primary/25" />;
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
