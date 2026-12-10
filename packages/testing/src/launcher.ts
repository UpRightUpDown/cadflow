import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appQuit, tabsScreenshot } from '@cadflow/contracts/operations';
import { commandsList, commandsRun, windowScreenshot } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { ensureSignedIn, forgetDevtoolsPort, keepSignedIn, signInArgs, whenFree } from './onshape-sign-in.ts';

export interface LaunchedApp {
  /** A typed client: `client.call(tabsOpen, { url })`. */
  client: ControlClient;
  userFolder: string;
  /** Where screenshots go. */
  pictures: string;
  /** Saves a picture of the tab on screen, or of the tab with that id, and answers with its path. */
  screenshot(name: string, tab?: number): Promise<string>;
  /** Saves a picture of the whole window, shell and all, and answers with its path. */
  windowShot(name: string): Promise<string>;
  /** Quits cadflow by its windows and waits for its process to end. */
  quit(): Promise<void>;
}

/** The example packages in this folder, by name, to put in a user folder: `{ packages: ['acme.views'] }`. */
export const examplePackages = join(import.meta.dirname, '../packages');

/**
 * What a scenario against real Onshape needs: a copy of a signed-in profile and the scratch
 * document to work in, named by CADFLOW_SCENARIO_PROFILE and CADFLOW_SCENARIO_DOCUMENT. The profile
 * is copied for each run, so a scenario never changes it; only the sign-in check, once per run,
 * opens Onshape on it.
 */
export function onshapeScratch(): { profile: string; document: string } {
  const profile = process.env.CADFLOW_SCENARIO_PROFILE;
  const document = process.env.CADFLOW_SCENARIO_DOCUMENT;
  if (!profile || !document) {
    throw new Error('This scenario needs Onshape: set CADFLOW_SCENARIO_PROFILE to a signed-in profile to copy and CADFLOW_SCENARIO_DOCUMENT to the scratch document.');
  }
  return { profile, document };
}

// The profiles this process has opened Onshape on: a check launches cadflow for about 20 seconds,
// so a run of scenarios makes it once per profile.
const checked = new Map<string, Promise<unknown>>();

/**
 * Starts the built app on a fresh user folder and profile in the system's temp folder, never the
 * person's, and answers once outside control does. Given the `run` folder of an earlier launch, it
 * starts again on the same folders, as a restart would. `profileFrom` copies a signed-in profile
 * first, once a run of scenarios has opened Onshape on it to renew its session or sign it in again; `packages` copies example packages into the user folder and `files` writes files there.
 * A fresh user folder shows the first-run tour; it is ended at once unless `tour` is true, so
 * pictures show the shell as a person has it after the tour.
 */
export async function launchApp(
  options: { run?: string; env?: NodeJS.ProcessEnv; profileFrom?: string; packages?: string[]; files?: Record<string, string>; tour?: boolean } = {},
): Promise<LaunchedApp & { run: string }> {
  const run = options.run ?? mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
  const userFolder = join(run, 'user');
  const pictures = join(run, 'pictures');
  // Onshape renews a session only in the profile it is used in, so a copy is signed in where it
  // comes from, and a sign-in, or a refusal, lasts beyond this run. CADFLOW_SCENARIO_PROFILE_IN_PLACE=1
  // uses the profile directly instead, one run at a time.
  const inPlace = options.profileFrom !== undefined && process.env.CADFLOW_SCENARIO_PROFILE_IN_PLACE === '1';
  if (options.profileFrom && !inPlace) {
    const source = options.profileFrom;
    if (!checked.has(source)) checked.set(source, keepSignedIn(source));
    await checked.get(source);
    // Chromium holds the cookie file open while another cadflow runs on the profile.
    await whenFree(source);
    cpSync(source, join(run, 'profile'), { recursive: true });
  }
  for (const name of options.packages ?? []) cpSync(join(examplePackages, name), join(userFolder, 'packages', name), { recursive: true });
  for (const [name, text] of Object.entries(options.files ?? {})) {
    mkdirSync(join(userFolder, name, '..'), { recursive: true });
    writeFileSync(join(userFolder, name), text);
  }
  const profile = inPlace ? options.profileFrom! : join(run, 'profile');
  if (inPlace) forgetDevtoolsPort(profile);
  // The window works off screen; CADFLOW_SHOW_WINDOW=1 shows it, for a person who wants to watch.
  const show = (options.env ?? process.env).CADFLOW_SHOW_WINDOW === '1';
  const { client, child } = await launch({ userFolder, profile, detached: false, show, env: options.env, args: inPlace ? signInArgs : [] });
  if (!child) throw new Error('A fresh user folder already had a cadflow running on it.');
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  try {
    const touring = (await client.call(commandsList, {})).commands.some((command) => command.id === 'tour.end' && command.available);
    if (touring && !options.tour) await client.call(commandsRun, { id: 'tour.end' });
    // A run that finds the profile signed out signs it in again with the stored test account.
    if (inPlace) await ensureSignedIn(client, profile);
  } catch (error) {
    // The caller gets no app to quit, so this run closes its own.
    await client.call(appQuit, {}).catch(() => {});
    await exited;
    throw error;
  }

  return {
    run,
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
    async windowShot(name) {
      const { png } = await client.call(windowScreenshot, {});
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
