import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The user folder (PRD B20): `CADFLOW_USER_FOLDER` when a run names one, else `~/cadflow`, a
 * visible folder. `~/.cadflow` belongs to the earlier cadflow app and is never used.
 */
export function userFolder(env: NodeJS.ProcessEnv, home: string): string {
  const folder = env.CADFLOW_USER_FOLDER ? resolve(env.CADFLOW_USER_FOLDER) : join(home, 'cadflow');
  if (samePath(folder, resolve(home, '.cadflow'))) {
    throw new Error(`${folder} belongs to the earlier cadflow app. Choose another user folder.`);
  }
  return folder;
}

/**
 * Whether two resolved paths name the same place: through links and other spellings where the place
 * exists, and ignoring case where the file system does.
 */
export function samePath(a: string, b: string): boolean {
  const [x, y] = [canonical(a), canonical(b)];
  const folds = process.platform === 'win32' || process.platform === 'darwin';
  return folds ? x.toLowerCase() === y.toLowerCase() : x === y;
}

function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    // Not there yet: compare the spelling.
  }
  if (process.platform !== 'win32') return path;
  // A folder that does not exist yet: `\\?\C:\a.` is taken literally, while Win32 opens `\\.\C:\a`
  // and `C:\a. ` as `C:\a`. Node's own fs takes `C:\a.` literally too, so this errs towards
  // treating such a spelling as the folder: right for refusing the earlier app's folders. A
  // caller that must not merge them makes the folder first (see profileFor).
  if (path.startsWith('\\\\?\\')) return path.slice(4);
  return path
    .replace(/^\\\\\.\\/, '')
    .split('\\')
    .map((segment) => segment.replace(/[. ]+$/, '') || segment)
    .join('\\');
}
