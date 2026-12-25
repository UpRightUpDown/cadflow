import { mkdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { HostGrants } from '@cadflow/contracts/host';
import type { Manifest } from '@cadflow/contracts/package';
import type { SettingValue } from '@cadflow/contracts/shell';
import { OperationError } from './operations.ts';

/** What no host may be given: cadflow's own folders. */
export interface Guarded {
  userFolder: string;
  /** Chromium's profile, which holds the Onshape session. */
  profileFolder?: string;
}

/** A package's own folder for its host's files, apart from its code, so an update keeps it. */
const dataFolder = (userFolder: string, id: string) => join(userFolder, 'data', id);

// The real path, through any link. For a path that does not exist yet, such as a file picked to
// save, the nearest folder of it that does is followed, and a link to what is not there yet is
// followed to where it points, so no link can hide where the path is.
const real = (path: string, depth = 0): string => {
  const rest: string[] = [];
  for (let at = resolve(path); ; at = dirname(at)) {
    try {
      return join(realpathSync.native(at), ...rest.toReversed());
    } catch {
      if (depth < 40) {
        try {
          return join(real(resolve(dirname(at), readlinkSync(at)), depth + 1), ...rest.toReversed());
        } catch {
          // Not a link: its folder is looked at next.
        }
      }
      if (dirname(at) === at) return resolve(path);
      rest.push(basename(at));
    }
  }
};

/**
 * Why a folder the person chose cannot be given to a host, or null. It may not hold the user folder,
 * where control.json gives an outside program full access, nor the profile, which holds the Onshape
 * session, nor lie inside cadflow's own package folders.
 */
export function chosenFolderProblem(path: string, guarded: Guarded): string | null {
  const chosen = real(path);
  const user = real(guarded.userFolder);
  if (within(chosen, user)) return 'It holds your user folder, where cadflow keeps its settings and the key outside programs use.';
  if (guarded.profileFolder) {
    const profile = real(guarded.profileFolder);
    if (within(chosen, profile) || within(profile, chosen)) return "It holds cadflow's browser profile, which keeps your Onshape session and package secrets.";
  }
  if (within(real(join(guarded.userFolder, 'agents')), chosen)) return 'It holds the tokens AI agents work in cadflow with.';
  if (['packages', 'data', '.staging'].some((name) => within(real(join(guarded.userFolder, name)), chosen)))
    return "It is inside cadflow's own packages or their data.";
  return null;
}

/**
 * Why a file the person picked in a host's dialog cannot be given to it, or null: the same folders a
 * chosen folder may not hold, since a host could be let write the key outside programs use.
 */
export function pickedFileProblem(path: string, guarded: Guarded): string | null {
  const picked = real(path);
  if (within(real(guarded.userFolder), picked)) return 'It is in your user folder, where cadflow keeps its settings and the key outside programs use.';
  if (guarded.profileFolder && within(real(guarded.profileFolder), picked))
    return "It is in cadflow's browser profile, which keeps your Onshape session and package secrets.";
  return null;
}

/** What a package's host may reach: what its manifest asked for, and the folders the person chose for it. */
export function grantsOf(manifest: Manifest, value: (id: string) => SettingValue, guarded: Guarded): HostGrants {
  const asks = manifest.asks ?? { data: false, network: [], onshape: false, programs: [] };
  const folders = manifest.settings.flatMap((s) => {
    if (s.type !== 'folder') return [];
    const path = value(s.id);
    // Checked again here: the folder may have become a link since the person chose it.
    if (typeof path !== 'string' || path === '' || chosenFolderProblem(path, guarded)) return [];
    return [{ setting: s.id, path, write: s.write }];
  });
  return { data: asks.data ? dataFolder(guarded.userFolder, manifest.id) : null, folders, network: asks.network, programs: asks.programs };
}

/** A folder the host may reach: its real path, so a link inside it cannot lead out. */
export interface Root {
  real: string;
  write: boolean;
}

/** The folders a grant gives, by real path. Makes the data folder if it is not there yet. */
export function rootsOf(grants: HostGrants): Root[] {
  const roots: Root[] = [];
  const add = (path: string, write: boolean) => {
    try {
      roots.push({ real: realpathSync.native(path), write });
    } catch {
      // A chosen folder that is gone gives nothing.
    }
  };
  if (grants.data) {
    mkdirSync(grants.data, { recursive: true });
    add(grants.data, true);
  }
  for (const folder of grants.folders) add(folder.path, folder.write);
  return roots;
}

/** Whether `path` is `root` or inside it. */
export const within = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * Where each program a grant names was found. The main process looks, since the host may not read
 * the PATH's folders; a program not found is left out, and the host says it is not installed.
 */
export function programPathsOf(grants: HostGrants): Record<string, string> {
  const roots = rootsOf(grants);
  return Object.fromEntries(
    grants.programs.flatMap((name) => {
      const path = findProgram(name, roots);
      return path ? [[name, path]] : [];
    }),
  );
}

/**
 * Finds a program by name in the folders the PATH names, never the current folder, and never a
 * folder the host can write to, so the host cannot run a program of its own under a granted name.
 */
function findProgram(name: string, roots: Root[]): string | null {
  const windows = process.platform === 'win32';
  // A batch file runs only through a shell, which would read its arguments as commands.
  const names = windows && extname(name) === '' ? [`${name}.exe`, `${name}.com`] : [name];
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    for (const each of names) {
      const path = join(dir, each);
      try {
        if (!statSync(path).isFile()) continue;
        const real = realpathSync.native(path);
        if (roots.some((root) => root.write && within(root.real, real))) continue;
        return path;
      } catch {
        // Not here.
      }
    }
  }
  return null;
}

// Node skips what is not base64 and keeps going, which would send or write other bytes than meant.
export function bytesOf(text: string, encoding: 'utf8' | 'base64'): Buffer {
  if (encoding === 'base64' && (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text))) throw new OperationError('invalid-args', 'That is not base64.');
  return Buffer.from(text, encoding);
}
