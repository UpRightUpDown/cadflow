import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appQuit, tabsScreenshot } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';

export interface LaunchedApp {
  /** A typed client: `client.call(tabsOpen, { url })`. */
  client: ControlClient;
  userFolder: string;
  /** Where screenshots go. */
  pictures: string;
  /** Saves a picture of the tab on screen, or of the tab with that id, and answers with its path. */
  screenshot(name: string, tab?: number): Promise<string>;
  /** Quits cadflow by its windows and waits for its process to end. */
  quit(): Promise<void>;
}

/**
 * Starts the built app on a fresh user folder and profile in the system's temp folder, never the
 * person's, and answers once outside control does.
 */
export async function launchApp(): Promise<LaunchedApp> {
  const run = mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
  const userFolder = join(run, 'user');
  const pictures = join(run, 'pictures');
  const { client, child } = await launch({ userFolder, profile: join(run, 'profile'), detached: false });
  if (!child) throw new Error('A fresh user folder already had a cadflow running on it.');
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));

  return {
    client,
    userFolder,
    pictures,
    async screenshot(name, tab) {
      const { png } = await client.call(tabsScreenshot, tab === undefined ? {} : { id: tab });
      mkdirSync(pictures, { recursive: true });
      const file = join(pictures, `${name}.png`);
      writeFileSync(file, Buffer.from(png, 'base64'));
      return file;
    },
    async quit() {
      await client.call(appQuit, {});
      const code = await exited;
      if (code !== 0) throw new Error(`cadflow exited with code ${code}. See ${join(userFolder, 'logs')}.`);
    },
  };
}
