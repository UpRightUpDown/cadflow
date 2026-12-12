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

  it('reports a failed download once, and leaves no promise unhandled', async () => {
    const updater = fakeUpdater();
    const written: string[] = [];
    let unhandled = 0;
    const count = () => unhandled++;
    process.on('unhandledRejection', count);
    updater.checkForUpdates = async () => {
      updater.emit('update-available', { version: '9.9.9' });
      // electron-updater emits error, then rejects the download promise it handed back.
      const downloadPromise = Promise.reject(new Error('connection reset'));
      updater.emit('error', new Error('connection reset'));
      return { downloadPromise } as never;
    };
    const updates = new Updates({
      log: { write: (_level: string, _source: string, message: string) => written.push(message) } as unknown as Log,
      onChange: () => {},
      packaged: true,
      env: {},
      configDir: tmpdir(),
      platform: 'win32',
      openPage: () => {},
      load: async () => updater as unknown as AppUpdater,
    });
    await updates.check();
    await vi.waitFor(() => expect(written.filter((m) => m.includes('connection reset'))).not.toEqual([]));
    // Node reports a rejection as unhandled once the turn that made it is over.
    await new Promise((resolve) => setImmediate(resolve));
    process.off('unhandledRejection', count);
    expect(unhandled).toBe(0);
    expect(written.filter((m) => m.includes('connection reset'))).toHaveLength(1);
    expect(updates.state).toEqual({ state: 'idle' });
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
