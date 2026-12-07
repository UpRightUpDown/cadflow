import { useShellState } from '../bridge.ts';
import { KeysScreen } from './KeysScreen.tsx';
import { PackagesScreen } from './PackagesScreen.tsx';
import { Palette } from './Palette.tsx';
import { SettingsScreen } from './SettingsScreen.tsx';

/** The page above the tabs, for the palette and the keys and settings screens. */
export function Overlay() {
  const state = useShellState();
  if (!state) return null;
  // Each opening starts fresh, with the search it opened with.
  const key = `${state.screen}:${state.search}`;
  if (state.screen === 'palette') return <Palette key={key} state={state} />;
  if (state.screen === 'keys') return <KeysScreen key={key} state={state} />;
  if (state.screen === 'settings') return <SettingsScreen key={key} state={state} />;
  if (state.screen === 'packages') return <PackagesScreen key={key} state={state} />;
  return null;
}
