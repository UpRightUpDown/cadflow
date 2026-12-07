import { join, resolve } from 'node:path';

// Where Chromium keeps the browser profile: cookies, so the Onshape sign-in, and caches.
// CADFLOW_PROFILE_DIR points a test run at its own profile. A run from source gets a profile of its
// own: it cannot read the cookies an installed cadflow encrypts, and Chromium then deletes that site's cookies.
export function profileDir(env: NodeJS.ProcessEnv, appData: string, packaged: boolean): string {
  if (env.CADFLOW_PROFILE_DIR) return resolve(env.CADFLOW_PROFILE_DIR);
  return join(appData, packaged ? 'cadflow' : 'cadflow-dev');
}
