import { join, resolve } from 'node:path';

// Where Chromium keeps the browser profile: cookies, so the Onshape sign-in, and caches.
// CADFLOW_PROFILE_DIR points a test run at its own profile.
export function profileDir(env: NodeJS.ProcessEnv, appData: string): string {
  return env.CADFLOW_PROFILE_DIR ? resolve(env.CADFLOW_PROFILE_DIR) : join(appData, 'cadflow');
}
