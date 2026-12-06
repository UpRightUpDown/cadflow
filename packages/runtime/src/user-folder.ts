import { join, resolve } from 'node:path';

/**
 * The user folder (PRD B20): `CADFLOW_USER_FOLDER` when a run names one, else `~/cadflow`, a
 * visible folder. `~/.cadflow` belongs to the earlier cadflow app and is never used.
 */
export function userFolder(env: NodeJS.ProcessEnv, home: string): string {
  const folder = env.CADFLOW_USER_FOLDER ? resolve(env.CADFLOW_USER_FOLDER) : join(home, 'cadflow');
  if (folder === resolve(home, '.cadflow')) {
    throw new Error(`${folder} belongs to the earlier cadflow app. Choose another user folder.`);
  }
  return folder;
}
