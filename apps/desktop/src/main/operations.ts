import {
  appQuit,
  logsRead,
  tabsClose,
  tabsList,
  tabsOpen,
  tabsScreenshot,
  tabsSwitch,
} from '@cadflow/contracts/operations';
import type { Log } from '@cadflow/runtime/log';
import type { Operations } from '@cadflow/runtime/operations';
import type { Tabs } from './tabs.ts';

// The browser's operations. The shell's screens will call these same ones (PRD C2).
export function registerBrowserOperations(
  operations: Operations,
  browser: { tabs: () => Tabs; log: Log; quit: () => void },
): void {
  const { tabs, log, quit } = browser;
  const open = (url: string) => tabs().open(url, (opened) => void open(opened));
  operations.handle(tabsList, () => ({ tabs: tabs().list() }));
  operations.handle(tabsOpen, async ({ url }) => ({ tab: await open(url) }));
  operations.handle(tabsSwitch, ({ id }) => ({ tab: tabs().switch(id) }));
  operations.handle(tabsClose, ({ id }) => {
    tabs().close(id);
    return {};
  });
  operations.handle(tabsScreenshot, ({ id }) => tabs().capture(id));
  operations.handle(logsRead, (args) => log.read(args));
  operations.handle(appQuit, () => {
    // After the answer is on its way.
    setImmediate(quit);
    return {};
  });
}
