import type { Commands } from '@cadflow/runtime/commands';
import { OperationError } from '@cadflow/runtime/operations';
import type { Settings } from '@cadflow/runtime/settings';
import type { ShellWindow } from './shell-window.ts';
import type { Updates } from './updates.ts';

export interface Browser {
  shell: () => ShellWindow;
  settings: Settings;
  updates: Updates;
  quit: () => void;
}

const mac = process.platform === 'darwin';

/**
 * Every action the browser offers, as a named command (PRD "Every action has a name"), with the
 * keys a browser uses for it. None of them acts on a model.
 */
export function registerBrowserCommands(commands: Commands, browser: Browser): void {
  const { shell, settings, updates } = browser;
  const tabs = () => shell().tabs;
  const hasTab = () => tabs().activeContents() !== null;
  const page = () => tabs().list().find((tab) => tab.active);
  const index = () => tabs().list().findIndex((tab) => tab.active);
  const add = commands.register.bind(commands);

  add({ id: 'tabs.new', title: 'New tab', keys: ['Mod+T'], run: () => tabs().open(String(settings.get('tabs.home'))).then(() => shell().focusAddress()) });
  add({
    id: 'tabs.close',
    title: 'Close tab',
    keys: ['Mod+W'],
    available: hasTab,
    // The tab on screen when the person asked, even if another is on screen once its chain is done.
    capture: () => tabs().activeId,
    run: (_args, id) => {
      if (typeof id !== 'number' || !tabs().list().some((tab) => tab.id === id)) throw new OperationError('not-available', 'That tab has already closed.');
      return tabs().close(id);
    },
  });
  add({ id: 'tabs.reopen', title: 'Reopen closed tab', keys: ['Mod+Shift+T'], available: () => tabs().canReopen, run: () => tabs().reopen() });
  add({ id: 'tabs.next', title: 'Next tab', keys: ['Ctrl+Tab'], available: () => tabs().count > 1, run: () => tabs().step(1) });
  add({ id: 'tabs.previous', title: 'Previous tab', keys: ['Ctrl+Shift+Tab'], available: () => tabs().count > 1, run: () => tabs().step(-1) });
  add({
    id: 'tabs.moveLeft',
    title: 'Move tab left',
    keys: ['Ctrl+Shift+PageUp'],
    available: () => index() > 0,
    run: () => tabs().move(tabs().activeId!, index() - 1),
  });
  add({
    id: 'tabs.moveRight',
    title: 'Move tab right',
    keys: ['Ctrl+Shift+PageDown'],
    available: () => index() >= 0 && index() < tabs().count - 1,
    run: () => tabs().move(tabs().activeId!, index() + 1),
  });
  add({ id: 'page.back', title: 'Back', keys: [mac ? 'Cmd+[' : 'Alt+Left'], available: () => page()?.canGoBack ?? false, run: () => tabs().back() });
  add({ id: 'page.forward', title: 'Forward', keys: [mac ? 'Cmd+]' : 'Alt+Right'], available: () => page()?.canGoForward ?? false, run: () => tabs().forward() });
  add({ id: 'page.reload', title: 'Reload page', keys: ['Mod+R', 'F5'], available: hasTab, run: () => tabs().reload() });
  add({ id: 'page.stop', title: 'Stop loading', available: () => page()?.loading ?? false, run: () => tabs().stop() });
  add({ id: 'address.focus', title: 'Go to an address or search', keys: ['Mod+L'], available: () => !shell().hidden, run: () => shell().focusAddress() });
  add({ id: 'palette.open', title: 'Show all commands', keys: ['Mod+Shift+P'], run: () => shell().setScreen('palette') });
  add({ id: 'keys.open', title: 'Open keys', run: () => shell().setScreen('keys') });
  add({ id: 'settings.open', title: 'Open settings', keys: ['Mod+,'], run: () => shell().setScreen('settings') });
  add({ id: 'packages.open', title: 'Open packages', run: () => shell().setScreen('packages') });
  add({ id: 'shell.hide', title: 'Hide the tabs and address bar', available: () => !shell().hidden, run: () => settings.set('shell.hidden', true) });
  add({ id: 'shell.show', title: 'Show the tabs and address bar', available: () => shell().hidden, run: () => settings.set('shell.hidden', false) });
  add({
    id: 'updates.check',
    title: 'Check for updates',
    available: () => settings.get('updates.mode') !== 'off' && updates.state.state === 'idle',
    run: () => updates.check(),
  });
  const ready = (install: 'restart' | 'download') => updates.state.state === 'ready' && updates.state.install === install;
  add({ id: 'updates.restart', title: 'Restart to update', available: () => ready('restart'), run: () => updates.apply() });
  add({ id: 'updates.download', title: 'Download the update', available: () => ready('download'), run: () => updates.apply() });
  add({ id: 'app.quit', title: 'Quit cadflow', keys: mac ? ['Cmd+Q'] : [], run: browser.quit });
}
