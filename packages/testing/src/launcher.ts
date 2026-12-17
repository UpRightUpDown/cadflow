import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { appQuit, tabsClose, tabsScreenshot } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsList, commandsRun, windowScreenshot } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { readTestRun, type TestRun } from '@cadflow/contracts/test-run';
import { documentIdOf, elementIdOf, inWorkspace, workspaceIdOf } from '@cadflow/toolkit/onshape-address';
import { startWithDevtools } from './devtools.ts';
import { evidenceFolder, keepPicture, keepRecording } from './evidence.ts';
import { encodeGif, readPng } from './gif.ts';
import { startSignedIn } from './onshape-session.ts';
import { poll, Stop } from './poll.ts';
import { claimRun, deleteBranch, makeBranch, startVersion } from './scratch-branch.ts';

// The scratch document's addresses name tabs in a workspace: deleting the run's branch works from them.
const workspaceTab = (url: string) => workspaceIdOf(url) !== null && elementIdOf(url) !== null;

interface LaunchedApp {
  /** A typed client: `client.call(tabsOpen, { url })`. */
  client: ControlClient;
  userFolder: string;
  /** Runs a command, as its key or the palette would, and answers what it gave back: `app.runCommand('tabs.new')`. */
  runCommand(id: string, args?: Record<string, unknown>): Promise<unknown>;
  /** Runs code in package `id`'s world in a tab, or the tab on screen, as `packages.eval` does: answers what it returns, and throws what it throws, with its code. */
  evaluate(id: string, code: string, tab?: number): Promise<unknown>;
  /** Calls a function, a package's or the toolkit's, as `functions.call` does, and throws its own error with its code, as a failed call does. */
  call(id: string, args?: Record<string, unknown>): Promise<unknown>;
  /** Waits for two frames of the page, read in package `id`'s world, so what was just drawn is in the next picture. */
  drawn(id: string): Promise<void>;
  /**
   * Sets the camera with package `id`, trying until Onshape has drawn the model in the tab on
   * screen, and answers the camera it shows. Use it before a scenario's first view turn.
   */
  untilModelDrawn(id: string, camera?: Record<string, unknown>): Promise<unknown>;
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
 * starts again on the same folders, as a restart would. `onshape`, the address of an Onshape
 * document, signs it in on the shared test session and checks it there (see onshape-session.ts).
 * DevTools is on from source, for what outside control does not offer (see devtools.ts). `packages`
 * copies example packages into the user folder and `files` writes files there. `test` is what the
 * run asks of the app, such as a stand-in for GitHub (see @cadflow/contracts/test-run). `env` adds
 * to this process's environment, and `args` go to the app. The shell is pictured in `theme`, else
 * the theme the test run names, else dark. A fresh user folder shows the first-run tour; it is
 * ended at once unless `tour` is true, so pictures show the shell as a person has it after the tour.
 */
export async function launchApp(
  options: { run?: string; theme?: 'light' | 'dark'; test?: TestRun; env?: NodeJS.ProcessEnv; args?: string[]; onshape?: string; packages?: string[]; files?: Record<string, string>; tour?: boolean } = {},
): Promise<LaunchedApp & { run: string }> {
  const run = options.run ?? mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
  const userFolder = join(run, 'user');
  const pictures = join(run, 'pictures');
  for (const name of options.packages ?? []) cpSync(join(examplePackages, name), join(userFolder, 'packages', name), { recursive: true });
  for (const [name, text] of Object.entries(options.files ?? {})) {
    mkdirSync(join(userFolder, name, '..'), { recursive: true });
    writeFileSync(join(userFolder, name), text);
  }
  const env = { ...process.env, ...options.env };
  const theme = options.theme ?? options.test?.theme ?? readTestRun(env).theme ?? 'dark';
  const start = { userFolder, profile: join(run, 'profile'), test: { ...options.test, theme }, env, args: options.args };
  const { client, exited, quit, tab: checked } = options.onshape ? await startSignedIn(start, options.onshape) : { ...(await startWithDevtools(start)), tab: undefined };
  try {
    // The tab the session was checked in: a scenario opens the tabs it works in.
    if (checked !== undefined) await client.call(tabsClose, { id: checked });
    const touring = (await client.call(commandsList, {})).commands.some((command) => command.id === 'tour.end' && command.available);
    if (touring && !options.tour) await client.call(commandsRun, { id: 'tour.end' });
  } catch (error) {
    // The caller gets no app to quit, so this run closes its own.
    await quit();
    throw error;
  }

  const save = (name: string, png: string) => {
    mkdirSync(pictures, { recursive: true });
    const file = join(pictures, `${name}-${theme}.png`);
    writeFileSync(file, Buffer.from(png, 'base64'));
    console.log(`  picture: ${file}`);
    keepPicture(file);
  };

  const evaluate: LaunchedApp['evaluate'] = async (id, code, tab) => {
    const answer = await client.call(packagesEval, { id, code, ...(tab === undefined ? {} : { tab }) });
    if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
    return answer.result;
  };

  return {
    run,
    client,
    userFolder,
    // z.json() records type their values as JSON, which a scenario's own objects are not to TypeScript.
    async runCommand(id, args) {
      return (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
    },
    evaluate,
    async call(id, args = {}) {
      const answer = await client.call(functionsCall, { id, args: args as Record<string, never> });
      if (answer.error) throw Object.assign(new Error(`${id}: ${answer.error.message}`), { code: answer.error.code });
      return answer.result;
    },
    async drawn(id) {
      await client.call(packagesEval, { id, code: 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;' });
    },
    async untilModelDrawn(id, camera = { eye: [150, -250, 120], direction: [-0.45, 0.75, -0.48], up: [0, 0, 1], perspective: false, height: 200 }) {
      // The self-test can finish before Onshape has drawn the model, and the view turns only once it
      // has: until then a turn fails with failed, as it tells a package to try again.
      const code = `return await cadflow.view.setCamera(${JSON.stringify(camera)});`;
      return poll('the view to turn once Onshape draws the model', () =>
        evaluate(id, code).catch((error: Error & { code?: string }) => {
          throw error.code === 'failed' ? error : new Stop(error.message);
        }),
      30_000);
    },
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
 * The scratch document's tabs are named by CADFLOW_SCENARIO_DOCUMENT and CADFLOW_SCENARIO_ASSEMBLY.
 * Quitting deletes the branch, and throws when it cannot, after cadflow has closed.
 */
export async function launchOnshape(
  options: Omit<Parameters<typeof launchApp>[0] & {}, 'onshape'> = {},
): Promise<LaunchedApp & { run: string; document: string; assembly: string; startVersion: string }> {
  const document = process.env.CADFLOW_SCENARIO_DOCUMENT;
  const assembly = process.env.CADFLOW_SCENARIO_ASSEMBLY;
  if (!document || !assembly) throw new Error('This scenario needs the scratch document: set CADFLOW_SCENARIO_DOCUMENT and CADFLOW_SCENARIO_ASSEMBLY to the addresses of its Part Studio and Assembly.');
  if (!workspaceTab(document) || !workspaceTab(assembly) || documentIdOf(document) !== documentIdOf(assembly)) {
    throw new Error(`CADFLOW_SCENARIO_DOCUMENT (${document}) and CADFLOW_SCENARIO_ASSEMBLY (${assembly}) must be the addresses of two tabs in a workspace of the same Onshape document: https://cad.onshape.com/documents/<document>/w/<workspace>/e/<tab>.`);
  }
  const app = await launchApp({ ...options, onshape: document });
  const name = `scenario ${basename(app.run)}`;
  // Said when a branch may outlive its run: a later run deletes it, as it does a killed run's.
  const kept = (stays: string, why: Error) => `This run's branch ${name} ${stays} in the scratch document, as deleting it failed: ${why.message} The next run on this computer deletes it.`;
  let branch: string;
  try {
    claimRun(app.run);
    branch = await makeBranch(app.client, document, name);
  } catch (error) {
    // The branch may be made and only its opening failed: its name is the run's alone. A branch
    // that was never made is not-found.
    const left = await deleteBranch(app.client, document, name).then(
      () => null,
      (why: Error & { code?: string }) => (why.code === 'not-found' ? null : why),
    );
    await app.quit().catch(() => undefined);
    throw left ? new Error(`${(error as Error).message} ${kept('may stay', left)}`, { cause: error }) : error;
  }
  return {
    ...app,
    document: inWorkspace(document, branch)!,
    assembly: inWorkspace(assembly, branch)!,
    startVersion,
    async quit() {
      const left = await deleteBranch(app.client, document, branch).then(
        () => null,
        (why: Error) => why,
      );
      // Said now as well, as quitting a cadflow that has gone throws too.
      if (left) console.error(`  ${kept('stays', left)}`);
      await app.quit();
      if (left) throw new Error(kept('stays', left), { cause: left });
    },
  };
}
