// Starts each app electron-builder packaged through its own `cadflow` launcher, on a fresh user
// folder, runs a package host in it, and closes it by its window. The package and release workflows run this
// after check-fuses.ts: a fuse can be as wanted and still stop the app from starting on one
// system, such as asar integrity on macOS, which reading the fuses cannot show. The app's window
// shows while it runs.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { packagedApps } from './check-fuses.ts';

// The launcher electron-builder put in resources/bin, beside the app's archive.
function launcherOf(app: string): string {
  if (app.endsWith('.app')) return join(app, 'Contents/Resources/bin/cadflow');
  return join(dirname(app), 'resources/bin', app.endsWith('.exe') ? 'cadflow.cmd' : 'cadflow');
}

function cadflow(launcher: string, userFolder: string, args: string[]): string {
  const all = [...args, '--user-folder', userFolder];
  // Longer than `launch` waits for a slow first start, so a hang fails here rather than at the job's limit.
  const options = { encoding: 'utf8', timeout: 120_000 } as const;
  // Windows runs a .cmd only through its shell, which takes one command line.
  if (launcher.endsWith('.cmd'))
    return execFileSync(`"${launcher}" ${all.map((arg) => `"${arg.replaceAll('"', '\\"')}"`).join(' ')}`, { ...options, shell: true });
  return execFileSync(launcher, all, options);
}

/** Starts the app, runs a host command through outside control and quits, for each packaged app in `dist`; throws on the first that fails. */
function startPackaged(dist: string): string[] {
  const apps = packagedApps(dist);
  if (apps.length === 0) throw new Error(`No packaged cadflow in ${dist}. Run electron-builder first.`);
  for (const app of apps) {
    const run = mkdtempSync(join(tmpdir(), 'cadflow-packaged-'));
    const userFolder = join(run, 'user');
    mkdirSync(userFolder);
    writeFileSync(join(userFolder, 'settings.json'), '{ "tabs.restore": false, "updates.automatic": false }\n');
    // A package whose host answers one command: the host is the app's executable run as Node,
    // reading its code from app.asar.
    const hello = join(run, 'hello');
    mkdirSync(hello);
    writeFileSync(
      join(hello, 'manifest.json'),
      JSON.stringify({
        id: 'smoke.hello',
        name: 'Hello',
        version: '1.0.0',
        developer: 'cadflow',
        description: 'Answers from its host.',
        host: 'host.js',
        commands: [{ id: 'smoke.hello.say', title: 'Say hello', places: ['app'] }],
      }),
    );
    writeFileSync(join(hello, 'host.js'), "cadflow.commands.handle('smoke.hello.say', async () => 'hello from the host');\n");
    const launcher = launcherOf(app);
    console.log(cadflow(launcher, userFolder, ['launch']).trim());
    try {
      cadflow(launcher, userFolder, ['dev', hello]);
      const said = cadflow(launcher, userFolder, ['call', 'commands.run', '{"id":"smoke.hello.say"}']);
      if (!said.includes('hello from the host')) throw new Error(`The host in ${app} did not answer: ${said}`);
      console.log(`${app}: the app started, and a package host answered.`);
    } finally {
      // A quit that fails must not hide why the run failed.
      try {
        cadflow(launcher, userFolder, ['quit']);
      } catch (error) {
        console.error(`cadflow did not quit: ${(error as Error).message}`);
      }
    }
  }
  return apps;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    startPackaged(process.argv[2] ?? 'apps/desktop/dist');
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
