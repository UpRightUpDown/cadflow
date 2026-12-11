import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';
import type { Log } from '@cadflow/runtime/log';
import { Updates } from './updates.ts';

// An updater that finds version 9.9.9 when asked, and has it downloaded if it may download.
function fakeUpdater() {
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    quitAndInstall: vi.fn<(isSilent?: boolean, isForceRunAfter?: boolean) => void>(),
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
    home: tmpdir(),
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
    home: tmpdir(),
      configDir: tmpdir(),
      platform: 'win32',
      openPage: () => {},
      load: async () => updater as unknown as AppUpdater,
    });
    await updates.check();
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', count);
    expect(unhandled).toBe(0);
    expect(written.filter((m) => m.includes('connection reset'))).toHaveLength(1);
    expect(updates.state).toEqual({ state: 'idle' });
  });

  it('installs silently and stays closed on Windows when it runs on a user folder or profile of its own', async () => {
    const home = tmpdir();
    const cases: [string, NodeJS.ProcessEnv, boolean][] = [
      ['win32', { CADFLOW_USER_FOLDER: join(home, 'test-folder') }, true],
      ['win32', { CADFLOW_PROFILE_DIR: join(home, 'test-profile') }, true],
      // `cadflow launch` names the default folder too.
      ['win32', { CADFLOW_USER_FOLDER: join(home, '.cadflow') }, false],
      ['win32', {}, false],
      // The AppImage updater starts cadflow again with this run's environment.
      ['linux', { CADFLOW_USER_FOLDER: join(home, 'test-folder') }, false],
    ];
    for (const [platform, env, silent] of cases) {
      const updater = fakeUpdater();
      const updates = new Updates({
        log: { write: () => {} } as unknown as Log,
        onChange: () => {},
        packaged: true,
        env,
        home,
        configDir: tmpdir(),
        platform,
        openPage: () => {},
        load: async () => updater as unknown as AppUpdater,
      });
      await updates.check();
      await updates.apply();
      expect(updater.quitAndInstall, `${platform} ${JSON.stringify(env)}`).toHaveBeenCalledWith(silent, !silent);
    }
  });

  it('logs a failed check in the updater’s own words', async () => {
    const updater = fakeUpdater();
    const written: string[] = [];
    updater.checkForUpdates = async () => {
      throw new Error('404\nmethod: GET url: https://github.com/UpRightUpDown/cadflow/releases/download/v9.9.9/latest.yml');
    };
    const updates = new Updates({
      log: { write: (_level: string, _source: string, message: string) => written.push(message) } as unknown as Log,
      onChange: () => {},
      packaged: true,
      env: {},
    home: tmpdir(),
      configDir: tmpdir(),
      platform: 'win32',
      openPage: () => {},
      load: async () => updater as unknown as AppUpdater,
    });
    await updates.check();
    expect(written).toEqual(['The update check failed: 404']);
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
