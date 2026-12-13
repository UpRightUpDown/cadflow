import { samePath, userFolder } from '@cadflow/runtime/user-folder';

/**
 * The GitHub CLI programs a run may ask for the person's GitHub sign-in, first found first, or null
 * for none. A run on folders of its own, or against a test GitHub, is a test run, and the person's
 * sign-in stays out of it unless `CADFLOW_GH` names the program to use. An app opened from the macOS
 * Finder does not get the shell's PATH, so the places Homebrew puts gh are named as well.
 */
export function ghPrograms(env: NodeJS.ProcessEnv, home: string, platform: NodeJS.Platform): string[] | null {
  if (env.CADFLOW_GH) return [env.CADFLOW_GH];
  const ownFolders = Boolean(env.CADFLOW_PROFILE_DIR) || !samePath(userFolder(env, home), userFolder({}, home));
  if (ownFolders || env.CADFLOW_GITHUB) return null;
  return platform === 'darwin' ? ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh'] : ['gh'];
}
