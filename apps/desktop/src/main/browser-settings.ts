import type { SettingDefinition } from '@cadflow/runtime/settings';
import { searchEngines } from './address.ts';

/** The browser's own settings. Packages will add theirs, grouped by package. */
export const browserSettings: SettingDefinition[] = [
  {
    id: 'tabs.restore',
    title: 'Reopen tabs at start',
    description: 'Open the tabs you had when cadflow closed.',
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
    title: 'Hide the tabs and address bar',
    description: 'Give the page the whole window. The palette still opens with its key.',
    group: 'Window',
    type: 'boolean',
    default: false,
  },
  {
    id: 'updates.mode',
    title: 'Check for updates',
    description: 'When cadflow looks for a new version of itself and of the packages you got from GitHub. An update shows as a button in the toolbar, and downloads and installs only when you ask.',
    group: 'Updates',
    type: 'choice',
    options: [
      { value: 'automatic', label: 'Automatic' },
      { value: 'start', label: 'Check only at start' },
      { value: 'manual', label: 'Check only when asked' },
      { value: 'off', label: 'Off' },
    ],
    default: 'automatic',
  },
];
