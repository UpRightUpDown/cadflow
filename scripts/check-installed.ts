// Installs what electron-builder packaged the way a person does, and checks that the `cadflow` command
// line is then on PATH and runs, that installing again leaves it there once, and that uninstalling on
// Windows takes it off and leaves the rest of PATH as it was. It changes the account it runs in and
// replaces an installed cadflow, so it runs only in CI, in the package workflow.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { packagedApps } from './check-fuses.ts';

async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 60_000;
  while (!holds()) {
    if (Date.now() > end) throw new Error(`Waited a minute for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const powershell = (script: string) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
const accountPath = () => powershell("[Environment]::GetEnvironmentVariable('Path', 'User')");

async function onWindows(dist: string): Promise<void> {
  const setup = readdirSync(dist).find((name) => name.endsWith('-setup.exe'));
  if (!setup) throw new Error(`No installer in ${dist}. Run electron-builder first.`);
  const before = accountPath();
  const ours = () =>
    accountPath()
      .split(';')
      .filter((entry) => existsSync(join(entry, 'cadflow.cmd')));
  for (const time of ['Installed', 'Installed over itself, as an update is']) {
    execFileSync(join(dist, setup), ['/S'], { timeout: 180_000 });
    if (ours().length !== 1) throw new Error(`${time}, cadflow is on PATH ${ours().length} times: ${accountPath()}`);
    // As a new terminal of this account finds it.
    const usage = execFileSync('cadflow --help', {
      shell: true,
      encoding: 'utf8',
      env: { ...process.env, Path: `${process.env.SystemRoot}\\System32;${accountPath()}` },
    });
    if (!usage.startsWith('Usage: cadflow')) throw new Error(`cadflow --help answered: ${usage}`);
    console.log(`${time}: a new terminal runs cadflow, from ${ours()[0]}.`);
  }
  const installed = join(ours()[0]!, '../..');
  const uninstaller = readdirSync(installed).find((name) => /^Uninstall .*\.exe$/.test(name))!;
  // The uninstaller goes on in a copy of itself after this returns.
  execFileSync(join(installed, uninstaller), ['/S']);
  await until('the uninstaller to finish', () => !existsSync(join(installed, 'cadflow.exe')));
  if (accountPath() !== before) throw new Error(`Uninstalled, PATH is ${accountPath()}, and before cadflow it was ${before}`);
  console.log('Uninstalled: PATH is as it was before cadflow.');
}

async function onMac(dist: string): Promise<void> {
  const app = '/Applications/cadflow.app';
  execFileSync('ditto', [packagedApps(dist)[0]!, app]);
  const launcher = join(app, 'Contents/Resources/bin/cadflow');
  const folder = join(process.env.RUNNER_TEMP!, 'installed-user');
  execFileSync(launcher, ['launch', '--user-folder', folder], { timeout: 120_000 });
  try {
    const links = ['/usr/local/bin/cadflow', join(homedir(), '.local/bin/cadflow')];
    await until('cadflow to link its command line', () => links.some((link) => existsSync(link)));
    const link = links.find((each) => existsSync(each))!;
    if (!execFileSync(link, ['--help'], { encoding: 'utf8' }).startsWith('Usage: cadflow')) throw new Error(`${link} --help did not answer.`);
    console.log(`Started from Applications: ${link} runs cadflow.`);
  } finally {
    execFileSync(launcher, ['quit', '--user-folder', folder], { timeout: 60_000 });
  }
}

if (!process.env.GITHUB_ACTIONS) throw new Error('This installs cadflow over the one on this computer and changes your PATH, so it runs only in CI.');
const dist = process.argv[2] ?? 'apps/desktop/dist';
await (process.platform === 'win32' ? onWindows(dist) : onMac(dist));
