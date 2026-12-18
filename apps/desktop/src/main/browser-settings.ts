import type { SettingDefinition } from '@cadflow/runtime/settings';
import { searchEngines } from './address.ts';

/** The browser's own settings. Packages will add theirs, grouped by package. */
export const browserSettings: SettingDefinition[] = [
  {
    id: 'tabs.restore',
    title: 'Reopen tabs at start',
    description: 'Restore your spaces, panes and tabs when cadflow starts.',
    group: 'Tabs',
    type: 'boolean',
    default: true,
  },
  {
    id: 'tabs.home',
    title: 'New tab page',
    description: 'The address a new tab opens.',
    group: 'Tabs',
    type: 'text',
    default: 'https://cad.onshape.com/documents',
    check: (value) => /^https?:\/\//.test(value) && URL.canParse(value),
  },
  {
    id: 'search.engine',
    title: 'Search with',
    description: 'Where words typed in the address bar are searched for.',
    group: 'Address bar',
    type: 'choice',
    options: Object.entries(searchEngines).map(([value, { label }]) => ({ value, label })),
    default: 'google',
  },
  {
    id: 'shell.hidden',
    title: 'Hide the toolbar and sidebar',
    description: 'Give the panes the whole window. The palette still opens with its key.',
    group: 'Window',
    type: 'boolean',
    default: false,
  },
  {
    id: 'updates.automatic',
    title: 'Check for updates automatically',
    description:
      'Look for a new version of cadflow, and of the packages you got from GitHub, soon after start, every hour and when your computer wakes. A new version of cadflow downloads by itself and installs when you restart to update.',
    group: 'Updates',
    type: 'boolean',
    default: true,
  },
];
