import {
  appQuit,
  logsRead,
  tabsClose,
  tabsList,
  tabsMove,
  tabsNavigate,
  tabsOpen,
  tabsReopen,
  tabsScreenshot,
  tabsSwitch,
} from '@cadflow/contracts/operations';
import {
  commandsList,
  commandsRun,
  keysAdd,
  keysChange,
  keysList,
  keysRemove,
  settingsList,
  settingsReset,
  settingsSet,
  shellShow,
  windowScreenshot,
} from '@cadflow/contracts/shell';
import type { Commands } from '@cadflow/runtime/commands';
import type { Keymap } from '@cadflow/runtime/keymap';
import type { Log } from '@cadflow/runtime/log';
import type { Operations } from '@cadflow/runtime/operations';
import type { Settings } from '@cadflow/runtime/settings';
import { addressFor, type SearchEngine } from './address.ts';
import { windowPicture } from './screenshot.ts';
import type { ShellWindow } from './shell-window.ts';

// The browser's operations. The shell's screens call these same ones over IPC (PRD C2).
export function registerBrowserOperations(
  operations: Operations,
  browser: { shell: () => ShellWindow; log: Log; quit: () => void; commands: Commands; settings: Settings; keymap: Keymap },
): void {
  const { shell, log, quit, commands, settings, keymap } = browser;
  const tabs = () => shell().tabs;
  operations.handle(tabsList, () => ({ tabs: tabs().list() }));
  operations.handle(tabsOpen, async ({ url }) => ({ tab: await tabs().open(url, { wait: true }) }));
  operations.handle(tabsSwitch, ({ id }) => ({ tab: tabs().switch(id) }));
  operations.handle(tabsClose, ({ id }) => {
    tabs().close(id);
    return {};
  });
  operations.handle(tabsMove, ({ id, index }) => ({ tabs: tabs().move(id, index) }));
  operations.handle(tabsReopen, async () => ({ tab: await tabs().reopen() }));
  operations.handle(tabsNavigate, ({ id, to }) => ({
    tab: tabs().navigate(id, addressFor(to, settings.get('search.engine') as SearchEngine)),
  }));
  operations.handle(tabsScreenshot, ({ id }) => tabs().capture(id));
  operations.handle(windowScreenshot, () => windowPicture(shell()));
  operations.handle(logsRead, (args) => log.read(args));
  operations.handle(appQuit, () => {
    // After the answer is on its way.
    setImmediate(quit);
    return {};
  });

  operations.handle(commandsList, () => ({ commands: commands.list(keymap.bindings) }));
  operations.handle(commandsRun, async ({ id }) => {
    await commands.run(id);
    return {};
  });
  operations.handle(settingsList, () => ({ settings: settings.list(), problems: settings.problems }));
  operations.handle(settingsSet, ({ id, value }) => ({ setting: settings.set(id, value) }));
  operations.handle(settingsReset, ({ id }) => ({ setting: settings.reset(id) }));
  operations.handle(keysList, () => ({ bindings: keymap.bindings, problems: keymap.problems }));
  operations.handle(keysAdd, ({ keys, command, inText }) => {
    keymap.add(keys, command, inText);
    return {};
  });
  operations.handle(keysChange, ({ command, from, to, source, entry, inText }) => {
    keymap.change(command, from, to, source, entry, inText);
    return {};
  });
  operations.handle(keysRemove, ({ keys, command, source, entry, inText }) => {
    keymap.remove(keys, command, source, entry, inText);
    return {};
  });
  operations.handle(shellShow, ({ screen }) => {
    shell().setScreen(screen);
    return {};
  });
}
