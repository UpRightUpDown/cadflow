import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import { z } from 'zod';
import type { UpdateState } from '@cadflow/contracts/shell';
import type { Log } from '@cadflow/runtime/log';
import { afterAnswer } from '@cadflow/runtime/operations';

const releases = 'https://github.com/UpRightUpDown/cadflow/releases';
// Written just before installing, so the next start can tell whether the install happened.
const installRecord = z.object({ from: z.string(), to: z.string() });

/** What a check found: an update, none, nothing because it failed, or nothing because this copy cannot update itself. */
export type CheckResult = 'found' | 'current' | 'failed' | 'unavailable';

const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim() ?? '';

/**
 * App updates from GitHub Releases, as T3 Code does them. A check of cadflow's own downloads what it
 * finds, checked against the SHA-512 in the release's manifest; a check someone asked for offers it.
 * The update installs silently when someone restarts to update. macOS installs only a signed update
 * and cadflow's macOS builds are unsigned (electron-builder.yml), so there an update opens its
 * release page instead. A check that fails on its own schedule is only logged.
 */
export class Updates {
  state: UpdateState = { state: 'idle' };
  readonly #log: Log;
  readonly #onChange: () => void;
  readonly #packaged: boolean;
  readonly #testFeed: string | null;
  readonly #configDir: string;
  readonly #installsItself: boolean;
  readonly #version: string;
  readonly #openPage: (url: string) => void;
  readonly #loadUpdater: () => Promise<AppUpdater>;
  #updater: Promise<AppUpdater> | null = null;
  #checking: Promise<CheckResult> | null = null;
  // One download or install at a time; once installing, nothing more.
  #acting: Promise<void> | null = null;
  #installing = false;

  constructor(options: {
    log: Log;
    onChange: () => void;
    packaged: boolean;
    /** A test run's update feed: an update from it downloads and is checked, but is never installed. */
    testFeed: string | null;
    configDir: string;
    platform: string;
    /** The version running now. */
    version: string;
    openPage: (url: string) => void;
    load?: () => Promise<AppUpdater>;
  }) {
    this.#installsItself = options.platform !== 'darwin';
    this.#version = options.version;
    this.#openPage = options.openPage;
    this.#loadUpdater = options.load ?? (async () => (await import('electron-updater')).default.autoUpdater);
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#packaged = options.packaged;
    this.#testFeed = options.testFeed;
    this.#configDir = options.configDir;
    this.#readInstallRecord();
  }

  /**
   * Looks for an update. A check someone `asked` for offers what it finds and says when it fails; any
   * other downloads it, unless it is the update that did not install. An update on offer stays on
   * screen while cadflow looks again.
   */
  check({ asked = false }: { asked?: boolean } = {}): Promise<CheckResult> {
    if (this.state.state === 'downloading' || this.#installing) return Promise.resolve('found');
    this.#checking ??= this.#check(asked).finally(() => (this.#checking = null));
    return this.#checking;
  }

  /** Downloads the update on offer, or opens its release page where cadflow cannot install it. */
  download(): Promise<void> {
    return this.#act(() => this.#download());
  }

  /** Quits and installs the downloaded update. */
  restart(): Promise<void> {
    return this.#act(() => this.#restart());
  }

  #act(action: () => Promise<void>): Promise<void> {
    if (this.#installing) return Promise.resolve();
    this.#acting ??= action().finally(() => (this.#acting = null));
    return this.#acting;
  }

  async #download(): Promise<void> {
    const { state, version, failed } = this.state;
    if (!version || !(state === 'available' || (state === 'failed' && failed !== 'check'))) return;
    if (!this.#installsItself) return this.#openPage(`${releases}/tag/v${version}`);
    const updater = await this.#load();
    if (!updater) return;
    // The button shows the download from the click on, while the feed is looked at.
    this.#set({ state: 'downloading', version, percent: 0 });
    // electron-updater downloads what its last check found, which can be hours old. A feed out of
    // reach leaves that to download.
    const newest = await this.#look(updater).catch(() => version);
    if (!newest) return this.#set({ state: 'idle' });
    await this.#fetch(updater, newest);
  }

  async #restart(): Promise<void> {
    const { state, version } = this.state;
    if (state !== 'ready' || !version) return;
    const updater = await this.#load();
    if (!updater) return;
    if (this.#testFeed) {
      this.#log.write('info', 'updates', 'An update from a test feed is never installed.');
      return;
    }
    writeFileSync(this.#recordPath(), JSON.stringify({ from: this.#version, to: version }));
    this.#installing = true;
    afterAnswer(() => updater.quitAndInstall(true, true));
  }

  async #check(asked: boolean): Promise<CheckResult> {
    const updater = await this.#load();
    if (!updater) return 'unavailable';
    const before = this.state;
    // An update on offer stays on screen while cadflow looks again.
    const offered = before.version !== undefined;
    if (!offered) this.#set({ state: 'checking' });
    try {
      const version = await this.#look(updater);
      if (version === undefined) {
        this.#log.write('info', 'updates', 'This copy of cadflow does not update itself.');
        this.#set({ state: 'idle' });
        return 'unavailable';
      }
      // A downloaded update stays when the feed has nothing newer.
      if (!version) {
        if (before.state === 'ready') return 'found';
        this.#set({ state: 'idle' });
        return 'current';
      }
      if (!offered || before.version !== version) {
        this.#log.write('info', 'updates', `cadflow ${version} is out.${this.#installsItself ? '' : ' Its release page has the download.'}`);
        this.#set({ state: 'available', version, install: this.#installsItself ? 'restart' : 'download' });
      }
      // A check of cadflow's own downloads what is on offer, but not an update that did not install.
      const { state, failed } = this.state;
      if (!asked && this.#installsItself && (state === 'available' || failed === 'download')) await this.#act(() => this.#fetch(updater, version));
      return 'found';
    } catch (error) {
      this.#log.write('warn', 'updates', `The update check failed: ${firstLine(error)}`);
      if (this.state.state === 'checking') this.#set(asked ? { state: 'failed', failed: 'check' } : before);
      return 'failed';
    }
  }

  // Asks the feed for its newest version: the version, null when the running one is the newest, or
  // undefined when electron-updater cannot update this copy, such as an unpacked Linux build.
  async #look(updater: AppUpdater): Promise<string | null | undefined> {
    const result = await updater.checkForUpdates();
    if (!result) return undefined;
    return result.isUpdateAvailable ? result.updateInfo.version : null;
  }

  async #fetch(updater: AppUpdater, version: string): Promise<void> {
    this.#set({ state: 'downloading', version, percent: 0 });
    const progress = ({ percent }: { percent: number }) => {
      const whole = Math.min(100, Math.floor(percent));
      if (this.state.state === 'downloading' && this.state.percent !== whole) this.#set({ ...this.state, percent: whole });
    };
    updater.on('download-progress', progress);
    try {
      this.#log.write('info', 'updates', `Downloading cadflow ${version}.`);
      await updater.downloadUpdate();
      this.#log.write('info', 'updates', `cadflow ${version} is downloaded and installs when cadflow restarts.`);
      this.#set({ state: 'ready', version, install: 'restart' });
    } catch (error) {
      this.#log.write('warn', 'updates', `The download of cadflow ${version} failed: ${firstLine(error)}`);
      this.#set({ state: 'failed', version, failed: 'download' });
    } finally {
      updater.off('download-progress', progress);
    }
  }

  #recordPath(): string {
    return join(this.#configDir, 'update-install.json');
  }

  #readInstallRecord(): void {
    const path = this.#recordPath();
    try {
      const { from, to } = installRecord.parse(JSON.parse(readFileSync(path, 'utf8')));
      if (from !== this.#version) return;
      this.#log.write('warn', 'updates', `cadflow ${to} did not install. cadflow ${from} is still running.`);
      this.state = { state: 'failed', version: to, failed: 'install' };
    } catch {
      // No record: cadflow did not just install an update.
    } finally {
      rmSync(path, { force: true });
    }
  }

  #set(state: UpdateState): void {
    this.state = state;
    this.#onChange();
  }

  // electron-updater loads at the first check, never on the startup path.
  #load(): Promise<AppUpdater | null> {
    if (!this.#packaged && !this.#testFeed) {
      this.#log.write('info', 'updates', 'A cadflow run from source does not update itself.');
      return Promise.resolve(null);
    }
    this.#updater ??= this.#loadUpdater().then((autoUpdater) => {
      autoUpdater.logger = null;
      autoUpdater.autoDownload = false;
      // An update installs only from restart(), which keeps the record.
      autoUpdater.autoInstallOnAppQuit = false;
      autoUpdater.allowDowngrade = false;
      if (this.#testFeed) {
        const config = join(this.#configDir, 'test-update.yml');
        writeFileSync(config, `provider: generic\nurl: ${this.#testFeed}\nupdaterCacheDirName: cadflow-test-updater\n`);
        autoUpdater.updateConfigPath = config;
        autoUpdater.forceDevUpdateConfig = true;
      }
      // Checks and downloads report failures through their promises. A failed install has only this.
      autoUpdater.on('error', (error) => {
        if (!this.#installing) return;
        this.#installing = false;
        rmSync(this.#recordPath(), { force: true });
        this.#log.write('warn', 'updates', `cadflow ${this.state.version ?? ''} did not install: ${firstLine(error)}`);
        this.#set({ state: 'failed', version: this.state.version, failed: 'install' });
      });
      return autoUpdater;
    });
    return this.#updater;
  }
}
