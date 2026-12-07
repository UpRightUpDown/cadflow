// Runs before every page in a tab, in its own world, apart from the page's code.
import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { MainToPage } from '@cadflow/contracts/page';
import { startPage, type PageHost } from '@cadflow/runtime/page-runtime';
import { reportTextFocus } from './editable.ts';

reportTextFocus();

startPage({
  send: (message) => ipcRenderer.send(channels.page, message),
  onMessage: (listener) => ipcRenderer.on(channels.page, (_event, message: MainToPage) => listener(message)),
  // The toolkit runs in the page's own world, where Onshape's objects are. What it hands back is
  // reached through Electron's bridge, which copies data and passes functions as calls.
  toolkit: ((make: (options: { fail: string[] }) => unknown, fail: string[]) => contextBridge.executeInMainWorld({ func: make, args: [{ fail }] })) as PageHost['toolkit'],
  // Each package gets a world of its own (PRD X4). Its policy allows no requests of its own: a
  // package's page code has no network (X5).
  world: async (id, name, api, scripts) => {
    webFrame.setIsolatedWorldInfo(id, { securityOrigin: location.origin, csp: "default-src 'none'", name: `cadflow package ${name}` });
    contextBridge.exposeInIsolatedWorld(id, '__cadflowRaw', api);
    await webFrame.executeJavaScriptInIsolatedWorld(id, scripts);
  },
  run: async (id, script) => {
    await webFrame.executeJavaScriptInIsolatedWorld(id, [script]);
  },
});
