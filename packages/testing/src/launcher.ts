import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { appQuit, tabsScreenshot } from '@cadflow/contracts/operations';
import { commandsList, commandsRun, windowScreenshot } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { devtoolsArgs, forgetDevtoolsPort } from './devtools.ts';
import { evidenceFolder, keepPicture, keepRecording } from './evidence.ts';
import { encodeGif, readPng } from './gif.ts';
import { joinSession, quietStart } from './onshape-session.ts';
import { deleteBranch, inWorkspace, makeBranch, parseAddress } from './scratch-branch.ts';

interface LaunchedApp {
  /** A typed client: `client.call(tabsOpen, { url })`. */
  client: ControlClient;
  userFolder: string;
  /** Saves a picture of the tab on screen, or of the tab with that id, named for the theme, and prints its path. */
  screenshot(name: string, tab?: number): Promise<void>;
  /** Saves a picture of the whole window, shell and all, named for the theme, and prints its path. */
  windowShot(name: string): Promise<void>;
  /**
   * Runs a step and, when the run is proving, records the window as an animated GIF from the step's
   * start until the window stops moving after it, and prints its path. Answers what the step answers.
   */
  record<T>(name: string, step: () => Promise<T>): Promise<T>;
  /** Quits cadflow by its windows and waits for its process to end. */
  quit(): Promise<void>;
}

/** The example packages in this folder, by name, to put in a user folder: `{ packages: ['acme.views'] }`. */
export const examplePackages = join(import.meta.dirname, '../packages');

/**
 * Starts the built app on a fresh user folder and profile in the system's temp folder, never the
 * person's, and answers once outside control does. Given the `run` folder of an earlier launch, it
 * starts again on the same folders, as a restart would. `onshape` signs it in on the shared test
 * session (see onshape-session.ts). `packages` copies example packages into the user folder and
 * `files` writes files there. `env` adds to this process's environment, and `args` go to the app. The shell is pictured in
 * dark, or in light when CADFLOW_THEME is light, unless `env` names a theme.
 * A fresh user folder shows the first-run tour; it is ended at once unless `tour` is true, so
 * pictures show the shell as a person has it after the tour.
 */
export async function launchApp(
  options: { run?: string; env?: NodeJS.ProcessEnv; args?: string[]; onshape?: boolean; devtools?: boolean; packages?: string[]; files?: Record<string, string>; tour?: boolean } = {},
): Promise<LaunchedApp & { run: string }> {
  const run = options.run ?? mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
  const userFolder = join(run, 'user');
  const pictures = join(run, 'pictures');
  for (const name of options.packages ?? []) cpSync(join(examplePackages, name), join(userFolder, 'packages', name), { recursive: true });
  // Nothing opens Onshape before the run has the session's cookies.
  const files = options.onshape ? { 'settings.json': quietStart, ...options.files } : options.files;
  for (const [name, text] of Object.entries(files ?? {})) {
    mkdirSync(join(userFolder, name, '..'), { recursive: true });
    writeFileSync(join(userFolder, name), text);
  }
  const theme = (options.env?.CADFLOW_THEME ?? process.env.CADFLOW_THEME) === 'light' ? 'light' : 'dark';
  const env: NodeJS.ProcessEnv = { ...process.env, ...options.env, CADFLOW_THEME: theme };
  // The window works off screen; CADFLOW_SHOW_WINDOW=1 shows it, for a person who wants to watch.
  const show = env.CADFLOW_SHOW_WINDOW === '1';
  const profile = join(run, 'profile');
  // A restart on the same run must read the port this start writes, not the last one's.
  const devtools = options.onshape || options.devtools;
  if (devtools) forgetDevtoolsPort(profile);
  const { client, child } = await launch({ userFolder, profile, detached: false, show, env, args: [...(devtools ? devtoolsArgs : []), ...(options.args ?? [])] });
  if (!child) throw new Error('A fresh user folder already had a cadflow running on it.');
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  try {
    const touring = (await client.call(commandsList, {})).commands.some((command) => command.id === 'tour.end' && command.available);
    if (touring && !options.tour) await client.call(commandsRun, { id: 'tour.end' });
    if (options.onshape) await joinSession(client, profile);
  } catch (error) {
    // The caller gets no app to quit, so this run closes its own.
    await client.call(appQuit, {}).catch(() => undefined);
    await exited;
    throw error;
  }

  const save = (name: string, png: string) => {
    mkdirSync(pictures, { recursive: true });
    const file = join(pictures, `${name}-${theme}.png`);
    writeFileSync(file, Buffer.from(png, 'base64'));
    console.log(`  picture: ${file}`);
    keepPicture(file);
  };

  return {
    run,
    client,
    userFolder,
    async screenshot(name, tab) {
      save(name, (await client.call(tabsScreenshot, tab === undefined ? {} : { id: tab })).png);
    },
    async windowShot(name) {
      save(name, (await client.call(windowScreenshot, {})).png);
    },
    async record(name, step) {
      if (!evidenceFolder()) return step();
      // Pictures as fast as the window gives them: the first before the step starts, then on until
      // two in a row taken after it ended match the one before, or for at most 5 s after it.
      const frames: { png: string; at: number }[] = [];
      const shoot = async () => {
        const started = Date.now();
        const { png } = await client.call(windowScreenshot, {});
        frames.push({ png, at: Date.now() });
        return started;
      };
      // An object, as the step's end is set from outside the loop that reads it.
      const watch = { ended: 0 };
      // A window that cannot be pictured stops the recording below, with a note, not the step.
      await shoot().catch(() => 0);
      const capturing = (async () => {
        for (let same = 0; !watch.ended || (same < 2 && Date.now() - watch.ended < 5000); ) {
          const started = await shoot();
          same = watch.ended && started >= watch.ended && frames.at(-1)!.png === frames.at(-2)?.png ? same + 1 : 0;
        }
      })().catch((error: unknown) => console.log(`  the recording stopped: ${String(error)}`));
      try {
        return await step();
      } finally {
        watch.ended = Date.now();
        await capturing;
        // A return here would replace what the step answered or threw.
        if (frames.length > 0) {
          const shots = frames.map((frame, i) => ({ ...readPng(Buffer.from(frame.png, 'base64')), delay: (frames[i + 1]?.at ?? frame.at + 1000) - frame.at }));
          console.log(`  recording: ${keepRecording(`${name}-${theme}`, encodeGif(shots))}`);
        }
      }
    },
    async quit() {
      await client.call(appQuit, {});
      const code = await exited;
      if (code !== 0) throw new Error(`cadflow exited with code ${code}. See ${join(userFolder, 'logs')}.`);
    },
  };
}

/**
 * Starts the built app signed in to Onshape, as launchApp does, with a branch of the scratch
 * document of its own to change: the addresses of its Part Studio and its Assembly in that branch,
 * and the id of the version the branch was made from, which a scenario can insert from.
 * The scratch document's tabs are named by CADFLOW_SCENARIO_DOCUMENT and CADFLOW_SCENARIO_ASSEMBLY,
 * and quitting deletes the branch.
 */
export async function launchOnshape(
  options: Omit<Parameters<typeof launchApp>[0] & {}, 'onshape'> = {},
): Promise<LaunchedApp & { run: string; document: string; assembly: string; startVersion: string }> {
  const document = process.env.CADFLOW_SCENARIO_DOCUMENT;
  const assembly = process.env.CADFLOW_SCENARIO_ASSEMBLY;
  if (!document || !assembly) throw new Error('This scenario needs the scratch document: set CADFLOW_SCENARIO_DOCUMENT and CADFLOW_SCENARIO_ASSEMBLY to the addresses of its Part Studio and Assembly.');
  if (parseAddress(document).document !== parseAddress(assembly).document) throw new Error('CADFLOW_SCENARIO_DOCUMENT and CADFLOW_SCENARIO_ASSEMBLY must be tabs of the same document.');
  const app = await launchApp({ ...options, onshape: true });
  const profile = join(app.run, 'profile');
  let branch: string;
  let startVersion: string;
  try {
    ({ workspace: branch, version: startVersion } = await makeBranch(app.client, profile, document, `scenario ${basename(app.run)}`));
  } catch (error) {
    await app.quit().catch(() => undefined);
    throw error;
  }
  return {
    ...app,
    document: inWorkspace(document, branch),
    assembly: inWorkspace(assembly, branch),
    startVersion,
    async quit() {
      try {
        await deleteBranch(app.client, profile, document, branch);
      } finally {
        await app.quit();
      }
    },
  };
}
