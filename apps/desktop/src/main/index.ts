import { join } from 'node:path';
import { app, BrowserWindow, Menu, nativeTheme } from 'electron';
import { windowBackground } from '@cadflow/ui/window';
import icon from '../../../../build/icon.png?asset';
import { profileDir } from './profile.ts';

app.setPath('userData', profileDir(process.env, app.getPath('appData')));

// Windows and Linux get no menu row: the shell's own top row holds the controls (PRD B6).
// macOS keeps its menu bar, where every command belongs (U5).
if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

function openWindow(): void {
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
}

void app.whenReady().then(openWindow);

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) openWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
