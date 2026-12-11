import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import type { UpdateState } from '@cadflow/contracts/shell';
import type { Log } from '@cadflow/runtime/log';
import { samePath, userFolder } from '@cadflow/runtime/user-folder';

// CADFLOW_UPDATE_FEED points a test run at an update feed on this computer. Only a loopback
// address is taken, and an update from it is never installed.
const loopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;
const releases = 'https://github.com/UpRightUpDown/cadflow/releases';

/**
 * App updates from GitHub Releases: a found update downloads in the background,
 * checked against the SHA-512 in the release's manifest, and installs when cadflow next quits.
 * macOS installs only a signed update and cadflow's macOS builds are unsigned (electron-builder.yml),
 * so there cadflow says an update is out and opens its release page instead. A failed check is
 * logged and changes nothing on screen.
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

  constructor(options: {
    log: Log;
    onChange: () => void;
    packaged: boolean;
    env: NodeJS.ProcessEnv;
    home: string;
    configDir: string;
    platform: string;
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
    // Windows' one-click installer starts cadflow again after any install that is not silent, and
    // without this run's environment, so on the default user folder and profile. A run on folders of
    // its own installs silently and stays closed.
    const ownFolders = Boolean(options.env.CADFLOW_PROFILE_DIR) || !samePath(userFolder(options.env, options.home), userFolder({}, options.home));
    this.#staysClosed = options.platform === 'win32' && ownFolders;
  }

  async check(): Promise<void> {
    if (this.state.state !== 'idle') return;
    try {
      const updater = await this.#load();
      if (!updater) return;
      const result = await updater.checkForUpdates();
      // A failed download is reported by the error event; its promise is settled here, so it is not
      // also an unhandled rejection.
      result?.downloadPromise?.catch(() => {});
    } catch (error) {
      this.#failed(error);
    }
  }

  /** Quits and installs the downloaded update, or opens the release page where cadflow cannot install it. */
  async apply(): Promise<void> {
    if (this.state.state !== 'ready' || !this.#updater) return;
    if (this.state.install === 'download') return this.#openPage(`${releases}/tag/v${this.state.version ?? ''}`);
    const updater = await this.#updater;
    if (this.#testFeed) {
      this.#log.write('info', 'updates', 'An update from a test feed is never installed.');
      return;
    }
    if (this.#staysClosed) this.#log.write('info', 'updates', 'cadflow installs the update and stays closed, as it runs on a user folder of its own.');
    updater.quitAndInstall(this.#staysClosed, !this.#staysClosed);
  }

  #set(state: UpdateState): void {
    this.state = state;
    this.#onChange();
  }

  #failed(error: unknown): void {
    const message = (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim() ?? '';
    this.#log.write('warn', 'updates', `The update check failed: ${message}`);
    this.#set({ state: 'idle' });
  }

  // electron-updater loads at the first check, 30 seconds in, never on the startup path.
  #load(): Promise<AppUpdater | null> {
    if (!this.#packaged && !this.#testFeed) {
      this.#log.write('info', 'updates', 'A cadflow run from source does not update itself.');
      return Promise.resolve(null);
    }
    this.#updater ??= this.#loadUpdater().then((autoUpdater) => {
      autoUpdater.logger = null;
      autoUpdater.autoDownload = this.#installsItself;
      autoUpdater.autoInstallOnAppQuit = this.#installsItself && this.#testFeed === null;
      autoUpdater.allowDowngrade = false;
      if (this.#testFeed) {
        const config = join(this.#configDir, 'test-update.yml');
        writeFileSync(config, `provider: generic\nurl: ${this.#testFeed}\nupdaterCacheDirName: cadflow-test-updater\n`);
        autoUpdater.updateConfigPath = config;
        autoUpdater.forceDevUpdateConfig = true;
      }
      autoUpdater.on('checking-for-update', () => this.#set({ state: 'checking' }));
      autoUpdater.on('update-not-available', () => this.#set({ state: 'idle' }));
      autoUpdater.on('update-available', ({ version }) => {
        if (!this.#installsItself) {
          this.#log.write('info', 'updates', `cadflow ${version} is out. Its release page has the download.`);
          return this.#set({ state: 'ready', version, install: 'download' });
        }
        this.#log.write('info', 'updates', `Downloading cadflow ${version}.`);
        this.#set({ state: 'downloading', version });
      });
      autoUpdater.on('update-downloaded', ({ version }) => {
        this.#log.write('info', 'updates', `cadflow ${version} is ready and installs when cadflow restarts.`);
        this.#set({ state: 'ready', version, install: 'restart' });
      });
      // A failed check also rejects checkForUpdates, which check() reports; this is for downloads.
      autoUpdater.on('error', (error) => {
        if (this.state.state === 'downloading') this.#failed(error);
      });
      return autoUpdater;
    });
    return this.#updater;
  }
}
