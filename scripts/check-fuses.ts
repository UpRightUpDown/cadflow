// Fails unless every app electron-builder packaged has each of Electron's fuses in the state
// cadflow wants. The package and release workflows run this after packaging. An Electron with a
// fuse this list does not name fails too, so an upgrade decides the new fuse rather than taking
// its default.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getCurrentFuseWire } from '@electron/fuses';

// In the order of Electron's fuse wire. `setting` is the electronFuses key in
// apps/desktop/electron-builder.yml, which explains each choice.
const fuses = [
  { name: 'Running as Node', on: true, setting: 'runAsNode' },
  { name: 'Cookie encryption', on: true, setting: 'enableCookieEncryption' },
  { name: 'The NODE_OPTIONS variable', on: false, setting: 'enableNodeOptionsEnvironmentVariable' },
  { name: 'The --inspect family of flags', on: false, setting: 'enableNodeCliInspectArguments' },
  { name: 'Asar integrity validation', on: true, setting: 'enableEmbeddedAsarIntegrityValidation' },
  { name: 'Loading the app only from app.asar', on: true, setting: 'onlyLoadAppFromAsar' },
  { name: 'The browser-process V8 snapshot', on: false, setting: 'loadBrowserProcessSpecificV8Snapshot' },
  { name: 'Giving file:// pages extra privileges', on: false, setting: 'grantFileProtocolExtraPrivileges' },
  // Electron's default; electron-builder has no setting for it.
  { name: 'WebAssembly trap handling', on: true, setting: null },
];

// electron-builder's output folder holds one folder per platform: win-unpacked/cadflow.exe,
// linux-unpacked/cadflow, and mac*/cadflow.app.
export function packagedApps(dist: string): string[] {
  return readdirSync(dist, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => ['cadflow.exe', 'cadflow', 'cadflow.app'].map((name) => join(dist, entry.name, name)))
    .filter((path) => existsSync(path));
}

/** Checks each packaged app in `dist` and answers their paths, or throws naming each fuse that is wrong and where. */
export async function checkFuses(dist: string): Promise<string[]> {
  const apps = packagedApps(dist);
  if (apps.length === 0) throw new Error(`No packaged cadflow in ${dist}. Run electron-builder first.`);
  const problems: string[] = [];
  for (const app of apps) {
    const wire = (await getCurrentFuseWire(app)) as unknown as Record<string, number>;
    const length = Object.keys(wire).filter((key) => key !== 'version').length;
    fuses.forEach(({ name, on, setting }, index) => {
      // '1' is a fuse that is on, '0' off; @electron/fuses does not export its FuseState names.
      const state = wire[index];
      if (state === undefined) problems.push(`${name} is missing from ${app}: this Electron is older than the check.`);
      else if (state !== (on ? '1' : '0').charCodeAt(0)) {
        const fix = setting ? `Set electronFuses.${setting}: ${on} in apps/desktop/electron-builder.yml.` : "It is Electron's default.";
        problems.push(`${name} is ${on ? 'off' : 'on'} in ${app}. ${fix}`);
      }
    });
    for (let index = fuses.length; index < length; index++) {
      problems.push(`Electron's fuse ${index}, counting from 0, is not known to scripts/check-fuses.ts. Read Electron's fuse docs, decide it, and add it.`);
    }
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));
  return apps;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const apps = await checkFuses(process.argv[2] ?? 'apps/desktop/dist');
    console.log(`Every fuse is as cadflow wants it in ${apps.join(', ')}.`);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
