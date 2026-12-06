import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';
import type { Log } from '@cadflow/runtime/log';
import { Updates } from './updates.ts';

// An updater that finds version 9.9.9 when asked, and has it downloaded if it may download.
function fakeUpdater() {
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    quitAndInstall: vi.fn<() => void>(),
    checkForUpdates: async () => {
      updater.emit('update-available', { version: '9.9.9' });
      if (updater.autoDownload) updater.emit('update-downloaded', { version: '9.9.9' });
      return null;
    },
  });
  return updater;
}

function updatesOn(platform: string) {
  const updater = fakeUpdater();
  const openPage = vi.fn<(url: string) => void>();
  const updates = new Updates({
    log: { write: () => {} } as unknown as Log,
    onChange: () => {},
    packaged: true,
    env: {},
    configDir: tmpdir(),
    platform,
    openPage,
    load: async () => updater as unknown as AppUpdater,
  });
  return { updates, updater, openPage };
}

describe('Updates', () => {
  it('downloads an update and installs it on restart on Windows', async () => {
    const { updates, updater, openPage } = updatesOn('win32');
    await updates.check();
    expect(updates.state).toEqual({ state: 'ready', version: '9.9.9', install: 'restart' });
    await updates.apply();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
    expect(openPage).not.toHaveBeenCalled();
  });

  it('opens the release page on macOS, where an unsigned build cannot install an update', async () => {
    const { updates, updater, openPage } = updatesOn('darwin');
    await updates.check();
    expect(updater.autoDownload).toBe(false);
    expect(updates.state).toEqual({ state: 'ready', version: '9.9.9', install: 'download' });
    await updates.apply();
    expect(openPage).toHaveBeenCalledWith('https://github.com/UpRightUpDown/cadflow/releases/tag/v9.9.9');
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });
});
