import { join } from 'node:path';
import { app, BrowserWindow, Menu, nativeTheme, session } from 'electron';
import { startControlServer, type ControlServer } from '@cadflow/control/server';
import { Log } from '@cadflow/runtime/log';
import { Operations } from '@cadflow/runtime/operations';
import { userFolder } from '@cadflow/runtime/user-folder';
import { windowBackground } from '@cadflow/ui/window';
import icon from '../../../../build/icon.png?asset';
import { registerBrowserOperations } from './operations.ts';
import { limitPermissions } from './permissions.ts';
import { profileDir } from './profile.ts';
import { Tabs } from './tabs.ts';

app.setPath('userData', profileDir(process.env, app.getPath('appData')));

// Windows stops drawing a window it thinks is covered, such as on a locked screen, and a covered
// tab then cannot be pictured. A run started from outside control asks to keep drawing, so its
// screenshots work unattended; a person's own start keeps the saving.
if (process.env.CADFLOW_DRAW_WHEN_COVERED === '1') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

const folder = userFolder(process.env, app.getPath('home'));
const log = Log.open(join(folder, 'logs'), { keepDays: 14 });
log.write('info', 'cadflow', `cadflow ${app.getVersion()} started on the user folder ${folder}.`);
process.on('uncaughtException', (error) => log.write('error', 'cadflow', error.stack ?? String(error)));

// Windows and Linux get no menu row: the shell's own top row holds the controls (PRD B6).
// macOS keeps its menu bar, where every command belongs (U5).
if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

let tabs: Tabs | null = null;

function openWindow(): Tabs {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    title: 'cadflow',
    icon,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? windowBackground.dark : windowBackground.light,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  window.once('ready-to-show', () => window.show());

  const devServer = process.env.ELECTRON_RENDERER_URL;
  if (devServer) void window.loadURL(devServer);
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'));

  const opened = new Tabs(window);
  tabs = opened;
  window.on('closed', () => {
    if (tabs === opened) tabs = null;
  });
  return opened;
}

const operations = new Operations();
registerBrowserOperations(operations, { tabs: () => tabs ?? openWindow(), log, quit: () => app.quit() });

let control: ControlServer | null = null;

void app.whenReady().then(async () => {
  limitPermissions(session.defaultSession);
  openWindow();
  try {
    control = await startControlServer({
      operations,
      userFolder: folder,
      log: (level, message) => log.write(level, 'control', message),
    });
  } catch (error) {
    // Onshape keeps working without outside control.
    log.write('error', 'control', `Outside control could not start: ${String(error)}`);
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) openWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Closes outside control and the log before the process ends, so the control file is gone and the
// last lines are on disk.
let closed = false;
app.on('will-quit', (event) => {
  if (closed) return;
  event.preventDefault();
  log.write('info', 'cadflow', 'cadflow is closing.');
  void Promise.allSettled([control?.close()]).then(async () => {
    await log.close();
    closed = true;
    app.quit();
  });
});
