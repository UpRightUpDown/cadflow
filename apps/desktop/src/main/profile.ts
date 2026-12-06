import { join, resolve } from 'node:path';
import { samePath } from '@cadflow/runtime/user-folder';

// Where Chromium keeps the browser profile: cookies, so the Onshape sign-in, and caches.
// It is named cadflow-desktop so it never shares a folder with the earlier cadflow app's profile.
// CADFLOW_PROFILE_DIR points a test run at its own profile.
export function profileDir(env: NodeJS.ProcessEnv, appData: string): string {
  const dir = env.CADFLOW_PROFILE_DIR ? resolve(env.CADFLOW_PROFILE_DIR) : join(appData, 'cadflow-desktop');
  if (samePath(dir, resolve(appData, 'cadflow'))) throw new Error(`${dir} belongs to the earlier cadflow app.`);
  return dir;
}
