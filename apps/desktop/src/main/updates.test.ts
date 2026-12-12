import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '@cadflow/contracts/shell';
import type { Log } from '@cadflow/runtime/log';
import { Updates } from './updates.ts';

// An updater whose feed offers `feed.version`. It downloads only when asked, as cadflow sets it.
function fakeUpdater(feed: { version: string | null } = { version: '0.2.0' }) {
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checks: 0,
    quitAndInstall: vi.fn<(isSilent?: boolean, isForceRunAfter?: boolean) => void>(),
    checkForUpdates: async () => {
      updater.checks++;
      return { isUpdateAvailable: feed.version !== null, updateInfo: { version: feed.version ?? '0.1.0' } };
    },
    downloadUpdate: vi.fn<() => Promise<string[]>>(async () => {
      updater.emit('download-progress', { percent: 45.2 });
      updater.emit('update-downloaded', { version: feed.version });
      return [];
    }),
  });
  return updater;
}

function setUp(options: { packaged?: boolean; platform?: string; env?: NodeJS.ProcessEnv; configDir?: string; version?: string; updater?: ReturnType<typeof fakeUpdater> } = {}) {
  const updater = options.updater ?? fakeUpdater();
  const openPage = vi.fn<(url: string) => void>();
  const written: string[] = [];
  const states: UpdateState[] = [];
  const updates: Updates = new Updates({
    log: { write: (_level: string, _source: string, message: string) => written.push(message) } as unknown as Log,
    onChange: () => states.push(updates.state),
    packaged: options.packaged ?? true,
    env: options.env ?? {},
    home: tmpdir(),
    configDir: options.configDir ?? mkdtempSync(join(tmpdir(), 'cadflow-updates-')),
    platform: options.platform ?? 'win32',
    version: options.version ?? '0.1.0',
    openPage,
    load: async () => updater as unknown as AppUpdater,
  });
  return { updates, updater, openPage, written, states };
}

describe('Updates', () => {
  it('offers an update it finds and downloads it only when asked', async () => {
    const { updates, updater } = setUp();
    expect(await updates.check()).toBe('found');
    expect(updater.autoDownload).toBe(false);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updates.state).toEqual({ state: 'available', version: '0.2.0', install: 'restart' });
  });

  it('shows the download in whole percents and then offers to restart', async () => {
    const { updates, states } = setUp();
    await updates.check();
    await updates.download();
    expect(states).toContainEqual({ state: 'downloading', version: '0.2.0', percent: 45 });
    expect(updates.state).toEqual({ state: 'ready', version: '0.2.0', install: 'restart' });
  });

  it('looks again before downloading, and downloads the newest version', async () => {
    const feed = { version: '0.2.0' };
    const { updates, updater } = setUp({ updater: fakeUpdater(feed) });
    await updates.check();
    feed.version = '0.3.0';
    await updates.download();
    expect(updater.checks).toBe(2);
    expect(updates.state).toEqual({ state: 'ready', version: '0.3.0', install: 'restart' });
  });

  it('installs silently and starts cadflow again on restart, after looking once more', async () => {
    const { updates, updater } = setUp();
    await updates.check();
    await updates.download();
    await updates.restart();
    expect(updater.checks).toBe(3);
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('downloads a newer version found at restart instead of installing the older one', async () => {
    const feed = { version: '0.2.0' };
    const { updates, updater } = setUp({ updater: fakeUpdater(feed) });
    await updates.check();
    await updates.download();
    feed.version = '0.3.0';
    await updates.restart();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(updates.state).toEqual({ state: 'ready', version: '0.3.0', install: 'restart' });
  });

  it('installs and stays closed on Windows when it runs on a user folder or profile of its own', async () => {
    const home = tmpdir();
    const cases: [string, NodeJS.ProcessEnv, boolean][] = [
      ['win32', { CADFLOW_USER_FOLDER: join(home, 'test-folder') }, false],
      ['win32', { CADFLOW_PROFILE_DIR: join(home, 'test-profile') }, false],
      // `cadflow launch` names the default folder too.
      ['win32', { CADFLOW_USER_FOLDER: join(home, '.cadflow') }, true],
      ['win32', {}, true],
      // The AppImage updater starts cadflow again with this run's environment.
      ['linux', { CADFLOW_USER_FOLDER: join(home, 'test-folder') }, true],
    ];
    for (const [platform, env, startsAgain] of cases) {
      const { updates, updater } = setUp({ platform, env });
      await updates.check();
      await updates.download();
      await updates.restart();
      expect(updater.quitAndInstall, `${platform} ${JSON.stringify(env)}`).toHaveBeenCalledWith(true, startsAgain);
    }
  });

  it('runs one download or install at a time, however often it is asked', async () => {
    const { updates, updater } = setUp();
    await updates.check();
    await Promise.all([updates.download(), updates.download()]);
    expect(updater.downloadUpdate).toHaveBeenCalledOnce();
    await Promise.all([updates.restart(), updates.restart()]);
    await updates.restart();
    expect(updater.quitAndInstall).toHaveBeenCalledOnce();
  });

  it('installs only when asked, never just because cadflow quits', async () => {
    const { updates, updater } = setUp();
    await updates.check();
    expect(updater.autoInstallOnAppQuit).toBe(false);
  });

  it('installs nothing at restart when the feed no longer offers the downloaded version', async () => {
    const feed: { version: string | null } = { version: '0.2.0' };
    const { updates, updater } = setUp({ updater: fakeUpdater(feed) });
    await updates.check();
    await updates.download();
    feed.version = null;
    await updates.restart();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(updates.state).toEqual({ state: 'idle' });
  });

  it('answers unavailable, not current, when this copy cannot update itself', async () => {
    expect(await setUp({ packaged: false }).updates.check({ asked: true })).toBe('unavailable');
    // electron-updater answers null where it cannot update this copy, such as an unpacked Linux build.
    const updater = fakeUpdater();
    updater.checkForUpdates = async () => null as never;
    const { updates } = setUp({ updater });
    expect(await updates.check({ asked: true })).toBe('unavailable');
    expect(updates.state).toEqual({ state: 'idle' });
  });

  it('says on the next start that an update did not install, and offers it again', async () => {
    const configDir = mkdtempSync(join(tmpdir(), 'cadflow-updates-'));
    const first = setUp({ configDir });
    await first.updates.check();
    await first.updates.download();
    await first.updates.restart();
    // The installer did not run: cadflow starts again at the old version.
    const second = setUp({ configDir });
    expect(second.updates.state).toEqual({ state: 'failed', version: '0.2.0', failed: 'install' });
    expect(second.written).toContain('cadflow 0.2.0 did not install. cadflow 0.1.0 is still running.');
    await second.updates.download();
    expect(second.updates.state).toEqual({ state: 'ready', version: '0.2.0', install: 'restart' });
    // After an install that worked, cadflow starts at the new version and says nothing.
    const record = join(configDir, 'update-install.json');
    writeFileSync(record, JSON.stringify({ to: '0.2.0' }));
    const third = setUp({ configDir, version: '0.2.0' });
    expect(third.updates.state).toEqual({ state: 'idle' });
    expect(existsSync(record)).toBe(false);
    // A folder that stayed closed after its install, and starts later on a newer version, says nothing either.
    writeFileSync(record, JSON.stringify({ to: '0.2.0' }));
    expect(setUp({ configDir, version: '0.10.0' }).updates.state).toEqual({ state: 'idle' });
  });

  it('offers the download again after it fails, and leaves no promise unhandled', async () => {
    const updater = fakeUpdater();
    updater.downloadUpdate.mockImplementationOnce(async () => {
      // electron-updater emits error, then rejects the download.
      updater.emit('error', new Error('connection reset'));
      throw new Error('connection reset');
    });
    const { updates, written } = setUp({ updater });
    await updates.check();
    await updates.download();
    expect(updates.state).toEqual({ state: 'failed', version: '0.2.0', failed: 'download' });
    expect(written.filter((m) => m.includes('connection reset'))).toHaveLength(1);
    await updates.download();
    expect(updates.state).toEqual({ state: 'ready', version: '0.2.0', install: 'restart' });
  });

  it('shows a failed check only when someone asked for it, and logs it in the updater’s words', async () => {
    const updater = fakeUpdater();
    updater.checkForUpdates = async () => {
      throw new Error('404\nmethod: GET url: https://github.com/UpRightUpDown/cadflow/releases/download/v9.9.9/latest.yml');
    };
    const { updates, written } = setUp({ updater });
    expect(await updates.check()).toBe('failed');
    expect(updates.state).toEqual({ state: 'idle' });
    expect(written).toEqual(['The update check failed: 404']);
    expect(await updates.check({ asked: true })).toBe('failed');
    expect(updates.state).toEqual({ state: 'failed', failed: 'check' });
  });

  it('answers current when there is no update', async () => {
    const { updates } = setUp({ updater: fakeUpdater({ version: null }) });
    expect(await updates.check({ asked: true })).toBe('current');
    expect(updates.state).toEqual({ state: 'idle' });
  });

  it('keeps an update on offer through later checks', async () => {
    const { updates, updater } = setUp();
    await updates.check();
    expect(await updates.check()).toBe('found');
    expect(updater.checks).toBe(1);
    expect(updates.state.state).toBe('available');
  });

  it('opens the release page on macOS, where an unsigned build cannot install an update', async () => {
    const { updates, updater, openPage } = setUp({ platform: 'darwin' });
    await updates.check();
    expect(updates.state).toEqual({ state: 'available', version: '0.2.0', install: 'download' });
    await updates.download();
    expect(openPage).toHaveBeenCalledWith('https://github.com/UpRightUpDown/cadflow/releases/tag/v0.2.0');
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('downloads from a test feed but never installs from it', async () => {
    const { updates, updater, written } = setUp({ env: { CADFLOW_UPDATE_FEED: 'http://127.0.0.1:9/' } });
    await updates.check();
    await updates.download();
    await updates.restart();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(written).toContain('An update from a test feed is never installed.');
  });
});
