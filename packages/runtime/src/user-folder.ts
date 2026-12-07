import { readdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * The user folder (PRD B20): `CADFLOW_USER_FOLDER` when a run names one, else `~/.cadflow`.
 */
export function userFolder(env: NodeJS.ProcessEnv, home: string): string {
  return env.CADFLOW_USER_FOLDER ? resolve(env.CADFLOW_USER_FOLDER) : join(home, '.cadflow');
}

/**
 * Whether a user folder is new: missing or empty. cadflow writes its logs there on its first start,
 * so this holds only until then.
 */
export function isNew(folder: string): boolean {
  try {
    return readdirSync(folder).length === 0;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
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
  // treating such a spelling as the folder. A
  // caller that must not merge them makes the folder first (see profileFor).
  if (path.startsWith('\\\\?\\')) return path.slice(4);
  return path
    .replace(/^\\\\\.\\/, '')
    .split('\\')
    .map((segment) => segment.replace(/[. ]+$/, '') || segment)
    .join('\\');
}
