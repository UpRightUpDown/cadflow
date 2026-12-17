// The inspection station: a separate app a person points at a running cadflow. It is a paired
// program like any other, so it holds only what pairing gives it, and nothing here reaches into
// cadflow's own code. Its window is a sandboxed page that sees what this process shows it.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, ipcMain, nativeTheme, screen } from 'electron';
import { readTestRun } from '@cadflow/contracts/test-run';
import { channels } from '../shared/channels.ts';
import { stationRequest } from '../shared/state.ts';
import { Station } from './station.ts';

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

// npm runs the station from its own folder, so a relative folder is taken from where npm was run.
const from = process.env.INIT_CWD ?? process.cwd();
const named = option('user-folder') ?? process.env.CADFLOW_USER_FOLDER;
const folder = named ? resolve(from, named) : join(homedir(), '.cadflow');
const stationFolder = option('station-folder');
if (stationFolder) app.setPath('userData', resolve(from, stationFolder));

// What a test run asks, read as cadflow reads it: a value that does not fit stops the station.
const testRun = (() => {
  try {
    return readTestRun(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
    return process.exit(1);
  }
})();
// A run a test or an agent starts keeps its window off screen and never takes the focus.
const unseen = testRun.hidden === true;
if (testRun.theme) nativeTheme.themeSource = testRun.theme;

app.setName('cadflow inspection station');

void app.whenReady().then(() => {
  if (!existsSync(folder)) {
    console.error(`There is no cadflow user folder at ${folder}. Name one with --user-folder.`);
    return app.exit(1);
  }
  const station = new Station(folder);
  const size = { width: 1120, height: 760 };
  const window = new BrowserWindow({
    ...size,
    minWidth: 390,
    minHeight: 480,
    title: 'Inspection station',
    show: false,
    // The page's --background, so the window shows no other color before it draws. Keep in step
    // with tokens.css.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1c1f' : '#f7f8fa',
    ...(unseen ? { skipTaskbar: true, focusable: false } : {}),
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.removeMenu();
  // The page is the station's own and stays the only one: it never navigates or opens another.
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const unsubscribe = station.subscribe((state) => window.webContents.send(channels.state, state));
  const fromWindow = (event: Electron.IpcMainInvokeEvent) => event.sender === window.webContents;
  ipcMain.handle(channels.state, (event) => (fromWindow(event) ? station.state : null));
  ipcMain.handle(channels.request, async (event, raw: unknown) => {
    if (!fromWindow(event)) return;
    const request = stationRequest.safeParse(raw);
    if (request.success) await station.request(request.data);
  });

  // Shown at once in its background color, as cadflow's own windows are, since a hidden page may
  // stop drawing and never be ready to show. An agent's run shows it off screen.
  if (unseen) {
    const left = Math.min(...screen.getAllDisplays().map((d) => d.bounds.x));
    window.setBounds({ x: left - size.width - 100, y: 0, ...size });
    window.showInactive();
  } else window.show();
  // Closing the window ends the connection, and with it the pairing. The station quits once the
  // connection has closed, not as the window goes.
  app.on('window-all-closed', () => {});
  window.on('closed', () => {
    unsubscribe();
    void station.close().finally(() => app.quit());
  });
  void window.loadFile(join(import.meta.dirname, '../renderer/index.html'));
});
