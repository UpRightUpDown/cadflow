// Fails unless every app electron-builder packaged has the fuses cadflow depends on in the state it
// needs. The package and release workflows run this after packaging.
//
// - EnableCookieEncryption on: Electron writes cookies, the Onshape session among them, in plain
//   text unless it is, which electron-builder.yml asks for.
// - RunAsNode on: each package's host is the app's own executable run as Node, under Node's
//   permission model, and the `cadflow` command line's launchers run it the same way.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const needed = [
  { fuse: FuseV1Options.EnableCookieEncryption, name: 'Cookie encryption', setting: 'enableCookieEncryption' },
  { fuse: FuseV1Options.RunAsNode, name: 'Running as Node', setting: 'runAsNode' },
];

// electron-builder's output folder holds one folder per platform: win-unpacked/cadflow.exe,
// linux-unpacked/cadflow, and mac*/cadflow.app.
function packagedApps(dist: string): string[] {
  return readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => ['cadflow.exe', 'cadflow', 'cadflow.app'].map((name) => join(dist, entry.name, name)))
    .filter((path) => existsSync(path));
}

/** Checks each packaged app in `dist` and answers their paths, or throws naming each fuse that is off and where. */
export async function checkFuses(dist: string): Promise<string[]> {
  const apps = packagedApps(dist);
  if (apps.length === 0) throw new Error(`No packaged cadflow in ${dist}. Run electron-builder first.`);
  const problems: string[] = [];
  for (const app of apps) {
    const wire = await getCurrentFuseWire(app);
    // '1' is a fuse that is on; @electron/fuses does not export its FuseState names.
    for (const { fuse, name, setting } of needed) {
      if (wire[fuse] !== '1'.charCodeAt(0)) problems.push(`${name} is off in ${app}. Set electronFuses.${setting} in apps/desktop/electron-builder.yml.`);
    }
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return apps;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const apps = await checkFuses(process.argv[2] ?? 'apps/desktop/dist');
    console.log(`Cookie encryption and running as Node are on in ${apps.join(', ')}.`);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
