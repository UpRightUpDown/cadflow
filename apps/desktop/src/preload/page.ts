// Runs before every page in a tab, in its own world, apart from the page's code.
import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { MainToPage } from '@cadflow/contracts/page';
import { startPage, type PageHost } from '@cadflow/runtime/page-runtime';
import { watchSignIn } from '@cadflow/runtime/sign-back-in';
import type { IconNode } from '@cadflow/runtime/screen-types';
import icons from 'virtual:cadflow-icons';
import library from 'virtual:cadflow-screen-world';
import { reportTextFocus } from './editable.ts';
import { pageDom } from './page-dom.ts';

const packageTyping = reportTextFocus();
// The login the person signs in to Onshape with goes to the main process, to sign them back in later.
watchSignIn(document, (login) => ipcRenderer.send(channels.signIn, login));

// Read once, when a package first shows an icon.
let shapes: Record<string, IconNode> | undefined;
const iconShapes = () => (shapes ??= Object.assign(Object.create(null) as Record<string, IconNode>, JSON.parse(icons) as Record<string, IconNode>));

// A page that went while a step waited leaves its tab awake; the new one has nothing waiting yet.
ipcRenderer.send(channels.awake, false);

startPage({
  send: (message) => ipcRenderer.send(channels.page, message),
  onMessage: (listener) => ipcRenderer.on(channels.page, (_event, message: MainToPage) => listener(message)),
  // The toolkit runs in the page's own world, where Onshape's objects are. What it hands back is
  // reached through Electron's bridge, which copies data and passes functions as calls.
  toolkit: ((make: (options: { fail: string[] }) => unknown, fail: string[]) => contextBridge.executeInMainWorld({ func: make, args: [{ fail }] })) as PageHost['toolkit'],
  // Each package gets a world of its own. Its policy allows no requests of its own: a
  // package's page code has no network.
  world: async (id, name, api, scripts) => {
    webFrame.setIsolatedWorldInfo(id, { securityOrigin: location.origin, csp: "default-src 'none'", name: `cadflow package ${name}` });
    contextBridge.exposeInIsolatedWorld(id, '__cadflowRaw', api);
    await webFrame.executeJavaScriptInIsolatedWorld(id, scripts);
  },
  run: async (id, script) => {
    await webFrame.executeJavaScriptInIsolatedWorld(id, [script]);
  },
  awake: (on) => ipcRenderer.send(channels.awake, on),
  screen: { library, icon: (name) => iconShapes()[name] ?? null, dom: pageDom({ typing: packageTyping, holding: (on) => ipcRenderer.send(channels.holding, on) }) },
  // A Drawing's editor is a frame of Onshape's drawing app's own origin. It is the same site as the
  // page, so it shares this process and its frame is reachable here. The code answers null in any
  // other frame.
  drawing: async (code) => {
    for (let frame = webFrame.firstChild; frame; frame = frame.nextSibling) {
      const answer: unknown = await frame.executeJavaScript(code).catch(() => null);
      if (answer != null) return answer;
    }
    return null;
  },
});
