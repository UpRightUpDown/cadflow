import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poll } from './poll.ts';

// A key from the keyboard reaches cadflow's main process before the page; the DevTools protocol's
// key events skip that step, so they cannot press a binding. This probe runs in the app's main
// process and sends a key through Electron's own input path, as the keyboard does, to the shell's page or a tab's.
const probe = `if (process.type === 'browser') setImmediate(() => {
  const { app, BrowserWindow, webContents } = require('electron');
  const { createServer } = require('node:http');
  const { writeFileSync } = require('node:fs');
  app.whenReady().then(() => {
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (part) => (body += part));
      request.on('end', () => {
        try {
          const { keyCode, modifiers, tab } = JSON.parse(body);
          const page = tab ? webContents.getAllWebContents().find((one) => one.getURL().startsWith(tab)) : BrowserWindow.getAllWindows()[0].webContents;
          for (const type of ['keyDown', 'keyUp']) page.sendInputEvent({ type, keyCode, modifiers });
          response.end('pressed');
        } catch (error) {
          response.end(String(error));
        }
      });
    });
    server.listen(0, '127.0.0.1', () => writeFileSync(process.env.CADFLOW_SCENARIO_KEYBOARD, String(server.address().port)));
  });
});
`;

/** Keys as a binding is pressed: a letter, or a key such as Enter, with Ctrl, Alt or Shift. */
export interface Press {
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
}

/**
 * A keyboard for one launch of the app: `env` goes to launchApp, and `press` sends a key as the
 * person's keyboard does, so a binding runs. With `tab`, the start of an address, it goes to the tab
 * that shows it, where the focus decides whether a binding runs.
 */
export function keyboard(): { env: NodeJS.ProcessEnv; press: (keys: Press, tab?: string) => Promise<void> } {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-keyboard-'));
  const file = join(folder, 'keyboard.cjs');
  const portFile = join(folder, 'port');
  // Loaded before Electron's own module is, so the probe waits a turn for it.
  writeFileSync(file, probe);
  return {
    env: { NODE_OPTIONS: `--require "${file.replaceAll('\\', '/')}"`, CADFLOW_SCENARIO_KEYBOARD: portFile },
    press: async (keys, tab) => {
      const port = await poll('the keyboard', async () => (existsSync(portFile) ? readFileSync(portFile, 'utf8') : null));
      const modifiers = [...(keys.ctrl ? ['control'] : []), ...(keys.alt ? ['alt'] : []), ...(keys.shift ? ['shift'] : [])];
      const answer = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: JSON.stringify({ keyCode: keys.key.toUpperCase(), modifiers, tab }) });
      const said = await answer.text();
      if (said !== 'pressed') throw new Error(`The keyboard could not press ${keys.key}: ${said}`);
    },
  };
}
