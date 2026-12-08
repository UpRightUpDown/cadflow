// Fails unless every app electron-builder packaged keeps its cookies encrypted. Electron writes
// cookies, the Onshape session among them, in plain text unless its EnableCookieEncryption fuse is
// on, which electron-builder.yml asks for. The package and release workflows run this after packaging.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

// electron-builder's output folder holds one folder per platform: win-unpacked/cadflow.exe,
// linux-unpacked/cadflow, and mac*/cadflow.app.
function packagedApps(dist: string): string[] {
  return readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => ['cadflow.exe', 'cadflow', 'cadflow.app'].map((name) => join(dist, entry.name, name)))
    .filter((path) => existsSync(path));
}

/** Checks each packaged app in `dist` and answers their paths, or throws naming any with the fuse off. */
export async function checkCookieEncryption(dist: string): Promise<string[]> {
  const apps = packagedApps(dist);
  if (apps.length === 0) throw new Error(`No packaged cadflow in ${dist}. Run electron-builder first.`);
  const off: string[] = [];
  for (const app of apps) {
    const wire = await getCurrentFuseWire(app);
    // '1' is a fuse that is on; @electron/fuses does not export its FuseState names.
    if (wire[FuseV1Options.EnableCookieEncryption] !== '1'.charCodeAt(0)) off.push(app);
  }
  if (off.length > 0) throw new Error(`Cookie encryption is off in ${off.join(', ')}. Set electronFuses.enableCookieEncryption in apps/desktop/electron-builder.yml.`);
  return apps;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const apps = await checkCookieEncryption(process.argv[2] ?? 'apps/desktop/dist');
    console.log(`Cookie encryption is on in ${apps.join(', ')}.`);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
