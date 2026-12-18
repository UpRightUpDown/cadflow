import { fork } from 'node:child_process';
import { dirname } from 'node:path';
import type { HostGrants, MainToHost } from '@cadflow/contracts/host';
import { rootsOf } from './package-hosts.ts';
import { hostLimits, type HostProcess } from './hosts.ts';

// A package's host runs as Electron's own binary in Node mode, under Node's permission model, so
// the runtime refuses what the grant does not give even to code that got out of the host runtime's
// vm context. Electron's utility process ignores the permission model, which is why it is not used.
// Node mode needs Electron's RunAsNode fuse on; scripts/check-fuses.ts keeps it on.

/**
 * Closes the ways out of a host's process that Node's permission model does not check, before any
 * package code runs. `process._linkedBinding` reaches Electron's own native code, which can write
 * shortcuts and open or trash files anywhere; `process._debugProcess` starts the inspector in
 * another Node process. Neither is used once the host has started. Self-contained, so a test can
 * run it in a process of its own.
 */
export function sealHostProcess(): void {
  for (const name of ['_linkedBinding', '_debugProcess']) {
    Object.defineProperty(process, name, {
      value: () => {
        throw new Error(`process.${name} is not available in a host.`);
      },
      writable: false,
      configurable: false,
    });
  }
}

/**
 * Node's permission flags for a grant. Files: its data folder and the folders the person chose, by
 * real path since the host runtime opens real paths, and the host runtime's own code to read.
 * Programs: any, when the grant names one, since Node cannot name them; the host runtime runs only
 * those named. The network is not limited: Node 24 has no flag for it. Addons, workers, WASI and
 * the inspector stay off.
 */
export function hostFlags(grants: HostGrants, code: string, memory = hostLimits.memory): string[] {
  // node:sqlite opens database files without asking the permission model, so it is turned off.
  const flags = new Set(['--permission', '--no-experimental-sqlite', `--allow-fs-read=${code}`, `--max-old-space-size=${Math.floor(memory / 1024 / 1024)}`]);
  const give = (path: string, write: boolean) => {
    flags.add(`--allow-fs-read=${path}`);
    if (write) flags.add(`--allow-fs-write=${path}`);
  };
  // The real path, which the host runtime opens, and the path as written, which it looks along:
  // the two differ for a short or linked name. Both lead to the same folder.
  for (const root of rootsOf(grants)) give(root.real, root.write);
  if (grants.data) give(grants.data, true);
  for (const folder of grants.folders) give(folder.path, folder.write);
  if (grants.programs.length > 0) flags.add('--allow-child-process');
  return [...flags];
}

// What a host's process sees of cadflow's environment: what Node and the programs it runs need to
// work, not whatever tokens the person keeps in theirs.
const passed = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'ComSpec',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'ProgramData',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramW6432',
  'CommonProgramFiles',
  'LANG',
  'LC_ALL',
  'TZ',
  'USER',
  'USERNAME',
  'LOGNAME',
];

export function hostEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' };
  const names = new Map(Object.keys(env).map((name) => [name.toLowerCase(), name]));
  for (const name of passed) {
    const found = names.get(name.toLowerCase());
    if (found !== undefined && env[found] !== undefined) kept[found] = env[found];
  }
  return kept;
}

/**
 * The code a host's process must read to start: the folder of its entry, or, in the packaged app,
 * the app.asar archive that holds it, since Node reads the archive's own path on the way in.
 */
export function codeOf(entry: string): string {
  const archive = /^(.*?\.asar)(?:[\\/]|$)/.exec(entry);
  return archive ? archive[1]! : dirname(entry);
}

/**
 * Starts a host's process: `entry` run by `execPath`, which is Electron's binary or the packaged
 * app's, in Node mode, talking over Node's IPC channel.
 */
export function forkHost(grants: HostGrants, options: { entry: string; execPath: string }): HostProcess {
  const child = fork(options.entry, [], {
    execPath: options.execPath,
    execArgv: hostFlags(grants, codeOf(options.entry)),
    env: hostEnv(process.env),
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    windowsHide: true,
  });
  // A process that could not start says so with an error, and may not exit; either one ends it.
  const exits: (() => void)[] = [];
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    exits.splice(0).forEach((listener) => listener());
  };
  child.on('error', end);
  child.on('exit', end);
  return {
    get pid() {
      return child.pid;
    },
    post: (message: MainToHost) => {
      // A message to a process that has gone is dropped; its exit is what the caller hears.
      if (child.connected) child.send(message, () => {});
    },
    onMessage: (listener) => child.on('message', listener),
    onExit: (listener) => (ended ? queueMicrotask(listener) : exits.push(listener)),
    kill: () => void child.kill(),
  };
}
