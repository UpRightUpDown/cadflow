// Runs before every page in a tab, in its own world, apart from the page's code.
import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { MainToPage } from '@cadflow/contracts/page';
import { startPage } from '@cadflow/runtime/page-runtime';
import { watchSignIn } from '@cadflow/runtime/sign-back-in';
import { iconShape } from 'virtual:cadflow-icons';
import library from 'virtual:cadflow-screen-world';
import toolkitWorld from 'virtual:cadflow-toolkit';
import { reportTextFocus } from './editable.ts';
import { pageDom } from './page-dom.ts';

const packageTyping = reportTextFocus();
// The login the person signs in to Onshape with goes to the main process, to sign them back in later.
watchSignIn(document, (login) => ipcRenderer.send(channels.signIn, login));

// A page that went while a step waited leaves its tab awake; the new one has nothing waiting yet.
ipcRenderer.send(channels.awake, false);

startPage({
  origin: location.origin,
  send: (message) => ipcRenderer.send(channels.page, message),
  onMessage: (listener) => ipcRenderer.on(channels.page, (_event, message: MainToPage) => listener(message)),
  // The toolkit runs in the page's own world, where Onshape's objects are. What it hands back is
  // reached through Electron's bridge, which copies data and passes functions as calls.
  toolkit: (fail) => contextBridge.executeInMainWorld({ func: toolkitWorld, args: [{ fail }] }),
  // Each package gets a world of its own, whose policy lets its page code reach only what its
  // manifest asks for (see world-policy.ts).
  world: async (id, name, api, scripts, policy) => {
    webFrame.setIsolatedWorldInfo(id, { securityOrigin: location.origin, csp: policy, name: `cadflow package ${name}` });
    contextBridge.exposeInIsolatedWorld(id, '__cadflowRaw', api);
    await webFrame.executeJavaScriptInIsolatedWorld(id, scripts);
  },
  run: async (id, script) => {
    await webFrame.executeJavaScriptInIsolatedWorld(id, [script]);
  },
  awake: (on) => ipcRenderer.send(channels.awake, on),
  screen: { library, icon: iconShape, dom: pageDom({ typing: packageTyping, holding: (on) => ipcRenderer.send(channels.holding, on) }) },
  // A Drawing's editor is a frame of Onshape's drawing app's own origin. It is the same site as the
  // page, so it shares this process and its frame is reachable here. The code answers null in any
  // other frame. Electron runs it in such a frame inside executeJavaScript, so every frame starts it
  // here, before this call returns, rather than one after another's answer.
  drawing: async (code, now) => {
    const answers: Promise<unknown>[] = [];
    for (let frame = webFrame.firstChild; frame && now(); frame = frame.nextSibling) answers.push(frame.executeJavaScript(code).catch(() => null));
    for (const answer of answers) {
      const found = await answer;
      if (found != null) return found;
    }
    return null;
  },
});
