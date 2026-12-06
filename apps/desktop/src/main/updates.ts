import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import type { UpdateState } from '@cadflow/contracts/shell';
import type { Log } from '@cadflow/runtime/log';

// CADFLOW_UPDATE_FEED points a test run at an update feed on this computer. Only a loopback
// address is taken, and an update from it is never installed.
const loopback = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;

/**
 * App updates from GitHub Releases (PRD B26 to B29): a found update downloads in the background,
 * checked against the SHA-512 in the release's manifest (X3), and installs when cadflow next quits.
 * A failed check is logged and changes nothing on screen.
 */
export class Updates {
  state: UpdateState = { state: 'idle' };
  readonly #log: Log;
  readonly #onChange: () => void;
  readonly #packaged: boolean;
  readonly #testFeed: string | null;
  readonly #configDir: string;
  #updater: Promise<AppUpdater> | null = null;

  constructor(options: { log: Log; onChange: () => void; packaged: boolean; env: NodeJS.ProcessEnv; configDir: string }) {
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#packaged = options.packaged;
    const feed = options.env.CADFLOW_UPDATE_FEED;
    this.#testFeed = feed && loopback.test(feed) ? feed : null;
    this.#configDir = options.configDir;
  }

  async check(): Promise<void> {
    if (this.state.state !== 'idle') return;
    try {
      const updater = await this.#load();
      if (!updater) return;
      await updater.checkForUpdates();
    } catch (error) {
      this.#failed(error);
    }
  }

  /** Quits and installs the downloaded update. */
  async restart(): Promise<void> {
    if (this.state.state !== 'ready' || !this.#updater) return;
    const updater = await this.#updater;
    if (this.#testFeed) {
      this.#log.write('info', 'updates', 'An update from a test feed is never installed.');
      return;
    }
    updater.quitAndInstall(false, true);
  }

  #set(state: UpdateState): void {
    this.state = state;
    this.#onChange();
  }

  #failed(error: unknown): void {
    // Expected while the repository is private: GitHub answers 404 to a check without a token.
    const message = (error instanceof Error ? error.message : String(error)).split('\n')[0]?.trim() ?? '';
    const why = message === '404' ? 'GitHub answered 404. Its releases cannot be read while the repository is private.' : message;
    this.#log.write('warn', 'updates', `The update check failed: ${why}`);
    this.#set({ state: 'idle' });
  }

  // electron-updater loads at the first check, 30 seconds in, never on the startup path.
  #load(): Promise<AppUpdater | null> {
    if (!this.#packaged && !this.#testFeed) {
      this.#log.write('info', 'updates', 'A cadflow run from source does not update itself.');
      return Promise.resolve(null);
    }
    this.#updater ??= import('electron-updater').then(({ default: { autoUpdater } }) => {
      autoUpdater.logger = null;
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = this.#testFeed === null;
      autoUpdater.allowDowngrade = false;
      if (this.#testFeed) {
        const config = join(this.#configDir, 'test-update.yml');
        writeFileSync(config, `provider: generic\nurl: ${this.#testFeed}\nupdaterCacheDirName: cadflow-desktop-updater\n`);
        autoUpdater.updateConfigPath = config;
        autoUpdater.forceDevUpdateConfig = true;
      }
      autoUpdater.on('checking-for-update', () => this.#set({ state: 'checking' }));
      autoUpdater.on('update-not-available', () => this.#set({ state: 'idle' }));
      autoUpdater.on('update-available', ({ version }) => {
        this.#log.write('info', 'updates', `Downloading cadflow ${version}.`);
        this.#set({ state: 'downloading', version });
      });
      autoUpdater.on('update-downloaded', ({ version }) => {
        this.#log.write('info', 'updates', `cadflow ${version} is ready and installs when cadflow restarts.`);
        this.#set({ state: 'ready', version });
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
