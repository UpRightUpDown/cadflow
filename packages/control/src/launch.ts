import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, watch } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controlFileName, type ControlFile } from '@cadflow/contracts/control';
import { backgroundSwitch } from '@cadflow/contracts/launch';
import { checkTestRun, readTestRun, testRunVariable, type TestRun } from '@cadflow/contracts/test-run';
import { samePath } from '@cadflow/runtime/user-folder';
import { connectIfRunning, type ControlClient } from './client.ts';
import { removeControlFile } from './control-file.ts';

interface Launched {
  client: ControlClient;
  control: ControlFile;
  /** The app's process, or null when cadflow was already running on this user folder. */
  child: ChildProcess | null;
}

// Long enough for a slow first start; it only bounds a launch that will never succeed.
const longestStart = 60_000;
// How long a start that ended because another cadflow is starting waits for that one to answer.
const longestHandOver = 15_000;

// The app to start: CADFLOW_APP names an installed cadflow; otherwise this repository's built app,
// run by its Electron.
function appCommand(env: NodeJS.ProcessEnv): { command: string; args: string[] } {
  if (env.CADFLOW_APP) return { command: env.CADFLOW_APP, args: [] };
  const desktop = join(import.meta.dirname, '../../../apps/desktop');
  if (!existsSync(join(desktop, 'out/main/index.js'))) {
    throw new Error('The app is not built. Run `npm run build` first, or set CADFLOW_APP to an installed cadflow.');
  }
  const electron = createRequire(join(desktop, 'package.json'))('electron') as string;
  return { command: electron, args: [desktop] };
}

/**
 * The profile for a user folder when the caller names none: the app's own default for the default
 * user folder, else a folder in the system's temp folder kept for that user folder. A profile holds
 * the sign-in, so it never goes inside a user folder that could be copied or shared.
 */
export function profileFor(userFolder: string, defaultFolder: string): string | undefined {
  // Made first, so the comparison is of the real folder, not of how it is spelled.
  mkdirSync(userFolder, { recursive: true });
  if (samePath(userFolder, defaultFolder)) return undefined;
  const key = createHash('sha256').update(userFolder).digest('hex').slice(0, 16);
  return join(tmpdir(), 'cadflow-profiles', key);
}

/**
 * The environment the app starts in, with what `test` asks for laid over the caller's own
 * CADFLOW_TEST_RUN, the one variable the app reads for a test run. Either one that does not fit
 * throws here, before the app starts. A run from source is an agent's or a maintainer's test, so
 * its window stays off screen unless `show` asks for it; an installed cadflow (CADFLOW_APP) is one
 * a person started, and shows as it always has.
 */
export function childEnv(env: NodeJS.ProcessEnv, options: { userFolder: string; profile?: string; show?: boolean; test?: TestRun }): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = { ...env, CADFLOW_USER_FOLDER: options.userFolder };
  if (options.profile) child.CADFLOW_PROFILE_DIR = options.profile;
  const test = checkTestRun({ ...readTestRun(env), ...options.test });
  delete test.hidden;
  if (!env.CADFLOW_APP && !options.show) test.hidden = true;
  if (Object.keys(test).length > 0) child[testRunVariable] = JSON.stringify(test);
  else delete child[testRunVariable];
  // Set by Electron-based tools that run this command line; it would start Electron as plain Node.
  delete child.ELECTRON_RUN_AS_NODE;
  return child;
}

/**
 * Starts cadflow on a user folder and profile and answers once its control server does. If cadflow
 * already runs on that folder, answers with a client for it instead. `detached` lets the app
 * outlive the caller, as the command line needs. `args` go to the app after its own, such as
 * Chromium switches.
 */
export async function launch(options: {
  userFolder: string;
  profile?: string;
  detached: boolean;
  /** Shows the window of a run from source, which otherwise works off screen. */
  show?: boolean;
  /**
   * Starts cadflow for a program rather than a person, installed or not: it works off screen until a
   * person opens it, and closes once no program has used it for a while.
   */
  background?: boolean;
  /** What a test run asks of the app, such as a stand-in for GitHub. */
  test?: TestRun;
  env?: NodeJS.ProcessEnv;
  args?: string[];
}): Promise<Launched> {
  const { userFolder, detached } = options;
  const env = options.env ?? process.env;
  mkdirSync(userFolder, { recursive: true });
  const running = await connectIfRunning(userFolder);
  if (running) return { ...running, child: null };
  removeControlFile(userFolder);

  const { command, args } = appCommand(env);

  const watcher = watch(userFolder);
  try {
    return await new Promise<Launched>((resolve, reject) => {
      // Windows stops drawing a window it thinks is covered, such as on a locked screen, and a tab
      // that is not drawn cannot be pictured, so a launched app keeps drawing, shown or not.
      const own = options.background ? [`--${backgroundSwitch}`] : [];
      const child = spawn(command, [...args, ...(options.args ?? []), ...own, '--disable-features=CalculateNativeWinOcclusion'], {
        env: childEnv(env, options),
        detached,
        stdio: 'ignore',
        windowsHide: false,
      });
      const timer = setTimeout(() => {
        const message = `cadflow did not start within ${longestStart / 1000} seconds, and may still be open. See ${join(userFolder, 'logs')}.`;
        finish(() => reject(new Error(message)));
      }, longestStart);
      // After a failed start, or when the app is to outlive the caller, the caller must not wait
      // for the app to close.
      let settled = false;
      let handOver: NodeJS.Timeout | undefined;
      const finish = (outcome: () => void, started = false) => {
        settled = true;
        clearTimeout(timer);
        clearTimeout(handOver);
        child.off('exit', exited);
        if (detached || !started) child.unref();
        outcome();
      };
      const exited = (code: number | null) => {
        const failed = () => finish(() => reject(new Error(`cadflow exited (code ${code}) before it was ready. See ${join(userFolder, 'logs')}.`)));
        // Two agents may start it at once. The later start ends at once, and the first soon answers.
        if (options.background && code === 0) handOver = setTimeout(failed, longestHandOver);
        else failed();
      };
      child.once('exit', exited);
      child.once('error', (error) => finish(() => reject(error)));
      // The app writes the control file once its server listens; it is written whole, by rename.
      // A notice that comes in while a check runs gets a check of its own afterwards.
      let state: 'idle' | 'checking' | 'again' = 'idle';
      const check = () => {
        if (state !== 'idle') {
          state = 'again';
          return;
        }
        state = 'checking';
        void connectIfRunning(userFolder).then((ready) => {
          // A check still running when the launch failed must not leave its connection open.
          if (ready && settled) return void ready.client.close();
          if (ready) return finish(() => resolve({ ...ready, child }), true);
          const again = state === 'again';
          state = 'idle';
          if (again) check();
        });
      };
      watcher.on('change', (_event, name) => {
        if (name === null || name === controlFileName) check();
      });
    });
  } finally {
    watcher.close();
  }
}
