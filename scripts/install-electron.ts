// npm install does not fetch Electron's binary on its own any more; this does, after install.
// CI sets ELECTRON_SKIP_BINARY_DOWNLOAD because it only builds, and electron-builder fetches its own.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

if (!process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) {
  const install = join(import.meta.dirname, '..', 'node_modules', 'electron', 'install.js');
  const result = spawnSync(process.execPath, [install], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
}
