import { useShellState } from '../bridge.ts';
import { KeysScreen } from './KeysScreen.tsx';
import { PackagesScreen } from './PackagesScreen.tsx';
import { Palette } from './Palette.tsx';
import { SettingsScreen } from './SettingsScreen.tsx';

/** The page above the tabs, for the palette and the keys and settings screens. */
export function Overlay() {
  const state = useShellState();
  if (!state) return null;
  // Each opening starts fresh, with an empty search.
  if (state.screen === 'palette') return <Palette state={state} />;
  if (state.screen === 'keys') return <KeysScreen state={state} />;
  if (state.screen === 'settings') return <SettingsScreen state={state} />;
  if (state.screen === 'packages') return <PackagesScreen state={state} />;
  return null;
}
