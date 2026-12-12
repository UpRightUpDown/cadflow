import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import { z } from 'zod';
import type { UpdateState } from '@cadflow/contracts/shell';
import type { Log } from '@cadflow/runtime/log';
import { samePath, userFolder } from '@cadflow/runtime/user-folder';

// CADFLOW_UPDATE_FEED points a test run at an update feed on this computer. Only a loopback
// address is taken, and an update from it is never installed.
const loopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;
const releases = 'https://github.com/UpRightUpDown/cadflow/releases';
// Written just before installing, so the next start can tell whether the install happened.
const installRecord = z.object({ to: z.string() });

/** What a check found: an update, none, nothing because it failed, or nothing because this copy cannot update itself. */
export type CheckResult = 'found' | 'current' | 'failed' | 'unavailable';

// Whether version a comes before version b, by their numbers. Enough for cadflow's x.y.z versions.
const older = (a: string, b: string) => {
  const parts = (v: string) => v.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
};

const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim() ?? '';

/**
 * App updates from GitHub Releases, as T3 Code does them. A check offers an update; it downloads
 * when someone asks, checked against the SHA-512 in the release's manifest, and installs silently
 * on restart. cadflow looks at the feed again before downloading and before installing, so it never
 * puts in a version that is already old. macOS installs only a signed update and cadflow's macOS
 * builds are unsigned (electron-builder.yml), so there an update opens its release page instead.
 * A check that fails on its own schedule is only logged.
 */
export class Updates {
  state: UpdateState = { state: 'idle' };
  readonly #log: Log;
  readonly #onChange: () => void;
  readonly #packaged: boolean;
  readonly #testFeed: string | null;
  readonly #staysClosed: boolean;
  readonly #configDir: string;
  readonly #installsItself: boolean;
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
    env: NodeJS.ProcessEnv;
    home: string;
    configDir: string;
    platform: string;
    /** The version running now. */
    version: string;
    openPage: (url: string) => void;
    load?: () => Promise<AppUpdater>;
  }) {
    this.#installsItself = options.platform !== 'darwin';
    this.#openPage = options.openPage;
    this.#loadUpdater = options.load ?? (async () => (await import('electron-updater')).default.autoUpdater);
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#packaged = options.packaged;
    const feed = options.env.CADFLOW_UPDATE_FEED;
    this.#testFeed = feed && loopback.test(feed) ? feed : null;
    this.#configDir = options.configDir;
    // Windows' one-click installer starts cadflow again without this run's environment, so on the
    // default user folder and profile. A run on folders of its own installs and stays closed.
    const ownFolders = Boolean(options.env.CADFLOW_PROFILE_DIR) || !samePath(userFolder(options.env, options.home), userFolder({}, options.home));
    this.#staysClosed = options.platform === 'win32' && ownFolders;
    this.#readInstallRecord(options.version);
  }

  /** Looks for an update. One already on offer stays, and a check that fails says so only when `asked`. */
  check({ asked = false }: { asked?: boolean } = {}): Promise<CheckResult> {
    const { state, failed } = this.state;
    if (state === 'available' || state === 'downloading' || state === 'ready' || (state === 'failed' && failed !== 'check')) return Promise.resolve('found');
    this.#checking ??= this.#check(asked).finally(() => (this.#checking = null));
    return this.#checking;
  }

  /** Downloads the update on offer, or opens its release page where cadflow cannot install it. */
  download(): Promise<void> {
    return this.#act(() => this.#download());
  }

  /** Quits and installs the downloaded update, unless the feed has a newer one, which downloads instead. */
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
    if (updater) await this.#fetch(updater, version);
  }

  async #restart(): Promise<void> {
    const { state, version } = this.state;
    if (state !== 'ready' || !version) return;
    const updater = await this.#load();
    if (!updater) return;
    // A feed out of reach leaves the downloaded update to install; one that no longer offers it does not.
    const newest = await this.#look(updater).catch(() => version);
    if (!newest) {
      this.#log.write('info', 'updates', `The feed no longer offers cadflow ${version}, so it is not installed.`);
      return this.#set({ state: 'idle' });
    }
    if (newest !== version) return this.#fetch(updater, newest);
    if (this.#testFeed) {
      this.#log.write('info', 'updates', 'An update from a test feed is never installed.');
      return;
    }
    writeFileSync(this.#recordPath(), JSON.stringify({ to: version }));
    if (this.#staysClosed) this.#log.write('info', 'updates', 'cadflow installs the update and stays closed, as it runs on a user folder of its own.');
    this.#installing = true;
    updater.quitAndInstall(true, !this.#staysClosed);
  }

  async #check(asked: boolean): Promise<CheckResult> {
    const updater = await this.#load();
    if (!updater) return 'unavailable';
    this.#set({ state: 'checking' });
    try {
      const version = await this.#look(updater);
      if (version === undefined) {
        this.#log.write('info', 'updates', 'This copy of cadflow does not update itself.');
        this.#set({ state: 'idle' });
        return 'unavailable';
      }
      if (!version) {
        this.#set({ state: 'idle' });
        return 'current';
      }
      this.#log.write('info', 'updates', `cadflow ${version} is out.${this.#installsItself ? '' : ' Its release page has the download.'}`);
      this.#set({ state: 'available', version, install: this.#installsItself ? 'restart' : 'download' });
      return 'found';
    } catch (error) {
      this.#log.write('warn', 'updates', `The update check failed: ${firstLine(error)}`);
      this.#set(asked ? { state: 'failed', failed: 'check' } : { state: 'idle' });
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

  async #fetch(updater: AppUpdater, known: string): Promise<void> {
    let version = known;
    this.#set({ state: 'downloading', version, percent: 0 });
    const progress = ({ percent }: { percent: number }) => {
      const whole = Math.min(100, Math.floor(percent));
      if (this.state.state === 'downloading' && this.state.percent !== whole) this.#set({ ...this.state, percent: whole });
    };
    updater.on('download-progress', progress);
    try {
      const newest = await this.#look(updater);
      if (!newest) return this.#set({ state: 'idle' });
      version = newest;
      this.#set({ state: 'downloading', version, percent: 0 });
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

  #readInstallRecord(running: string): void {
    const path = this.#recordPath();
    try {
      const { to } = installRecord.parse(JSON.parse(readFileSync(path, 'utf8')));
      if (!older(running, to)) return;
      this.#log.write('warn', 'updates', `cadflow ${to} did not install. cadflow ${running} is still running.`);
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
      // An update installs only from restart(), which looks at the feed first and keeps the record.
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
