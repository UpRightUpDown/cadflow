import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appQuit, tabsScreenshot } from '@cadflow/contracts/operations';
import { commandsList, commandsRun, windowScreenshot } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { ensureSignedIn, forgetDevtoolsPort, keepSignedIn, signInArgs } from './onshape-sign-in.ts';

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
 * is copied for each run, so a run never changes it.
 */
export function onshapeScratch(): { profile: string; document: string } {
  const profile = process.env.CADFLOW_SCENARIO_PROFILE;
  const document = process.env.CADFLOW_SCENARIO_DOCUMENT;
  if (!profile || !document) {
    throw new Error('This scenario needs Onshape: set CADFLOW_SCENARIO_PROFILE to a signed-in profile to copy and CADFLOW_SCENARIO_DOCUMENT to the scratch document.');
  }
  return { profile, document };
}

/**
 * Starts the built app on a fresh user folder and profile in the system's temp folder, never the
 * person's, and answers once outside control does. Given the `run` folder of an earlier launch, it
 * starts again on the same folders, as a restart would. `profileFrom` copies a signed-in profile
 * first, and the run signs it in again if Onshape has signed it out; `packages` copies example packages into the user folder and `files` writes files there.
 * A fresh user folder shows the first-run tour; it is ended at once unless `tour` is true, so
 * pictures show the shell as a person has it after the tour.
 */
export async function launchApp(
  options: { run?: string; env?: NodeJS.ProcessEnv; profileFrom?: string; packages?: string[]; files?: Record<string, string>; tour?: boolean } = {},
): Promise<LaunchedApp & { run: string }> {
  const run = options.run ?? mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
  const userFolder = join(run, 'user');
  const pictures = join(run, 'pictures');
  // A copy keeps the run from changing the profile, but Onshape renews its session only in the
  // profile it is used in, so a profile only ever copied signs out four idle hours after its last
  // direct use. CADFLOW_SCENARIO_PROFILE_IN_PLACE=1 uses it directly, one run at a time.
  const inPlace = options.profileFrom !== undefined && process.env.CADFLOW_SCENARIO_PROFILE_IN_PLACE === '1';
  // A copy is signed in where it comes from, so a sign-in, or a refusal, lasts beyond this run.
  if (options.profileFrom && !inPlace) await keepSignedIn(options.profileFrom);
  if (options.profileFrom && !inPlace) cpSync(options.profileFrom, join(run, 'profile'), { recursive: true });
  for (const name of options.packages ?? []) cpSync(join(examplePackages, name), join(userFolder, 'packages', name), { recursive: true });
  for (const [name, text] of Object.entries(options.files ?? {})) {
    mkdirSync(join(userFolder, name, '..'), { recursive: true });
    writeFileSync(join(userFolder, name), text);
  }
  const profile = inPlace ? options.profileFrom! : join(run, 'profile');
  if (inPlace) forgetDevtoolsPort(profile);
  const { client, child } = await launch({ userFolder, profile, detached: false, env: options.env, args: inPlace ? signInArgs : [] });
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
