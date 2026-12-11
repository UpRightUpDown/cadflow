// Package hosts, with no Onshape sign-in. Acme parts is installed from a folder after a review that
// names what its host asks for. Its host reads a parts list from the folder chosen in its settings,
// for its command in the app place and for an outside program, and keeps a count in its data
// folder. It runs as the app's executable in Node mode under Node's permission model, and it is
// refused a file outside its grant, an address and a program it did not name. Killing
// its process fails nothing but its own call: the app carries on, one notice names the package, and
// the next call starts it again. With nothing to do it stops by itself, and starts on the next call.
// Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall, packagesList } from '@cadflow/contracts/package';
import { packagesAgree, packagesInstall } from '@cadflow/contracts/package-install';
import { commandsRun, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { examplePackages, launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { quietStart } from '../src/onshape-session.ts';

const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';
const idleSeconds = 3;

// The package is picked from a folder of its own, and its parts list sits in another.
const source = mkdtempSync(join(tmpdir(), 'cadflow-acme-parts-'));
cpSync(join(examplePackages, 'acme.parts'), source, { recursive: true });
const parts = mkdtempSync(join(tmpdir(), 'cadflow-parts-'));
writeFileSync(join(parts, 'parts.csv'), 'bolt,4\nnut,8\nwasher,2\n');
const secret = join(mkdtempSync(join(tmpdir(), 'cadflow-secret-')), 'secret.txt');
writeFileSync(secret, 'not for Acme');

const app = await launchApp({
  files: {
    'settings.json': quietStart,
    // The person lets outside programs call Acme parts, by hand.
    'packages.json': '{ "on": [], "outside": ["acme.parts"] }\n',
  },
  env: { ...process.env, CADFLOW_THEME: theme, CADFLOW_HOST_IDLE: String(idleSeconds) },
});
const { client } = app;
const shot = async (name: string) => console.log(`  picture: ${await app.windowShot(`${name}-${theme}`)}`);
const host = async () => (await client.call(packagesList, {})).packages.find((p) => p.id === 'acme.parts')?.host;
const call = async (id: string, args: Record<string, string> = {}) => (await client.call(functionsCall, { id, args })).result;
// What a process was started with, as the system says.
const commandLine = (pid: number) =>
  process.platform === 'win32'
    ? execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf8' })
    : process.platform === 'linux'
      ? readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')
      : execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' });

try {
  await client.call(tabsOpen, { url: 'https://example.com/' });

  // The review names the host and each thing it asks for, before anything is installed.
  const review = (await client.call(packagesInstall, { from: source })).package;
  assert.deepEqual(review.reaches.slice(1).map((reach) => reach.split(/[,:]/)[0]), [
    'A process of its own on your computer',
    'Its own folder in your user folder',
    'The files in the folder you choose for Parts folder',
    'The internet',
    'The program whoami on your computer',
  ]);
  for (const reach of review.reaches) console.log(`  asks for: ${reach}`);
  await client.call(shellShow, { screen: 'packages' });
  await shot('review');
  await client.call(packagesAgree, { id: 'acme.parts' });
  assert.deepEqual(await host(), { state: 'stopped' });
  console.log('  installed: its host waits until something needs it');

  // The person chooses the folder; its app command and an outside program read it in the host.
  await client.call(settingsSet, { id: 'acme.parts.folder', value: parts });
  await client.call(shellShow, { screen: 'settings', search: 'Parts folder' });
  await shot('folder-setting');
  assert.deepEqual((await client.call(commandsRun, { id: 'acme.parts.count' })).result, { parts: 3, total: 14 });
  assert.deepEqual(await call('acme.parts.list'), [
    { name: 'bolt', count: 4 },
    { name: 'nut', count: 8 },
    { name: 'washer', count: 2 },
  ]);
  const kept = JSON.parse(readFileSync(join(app.userFolder, 'data', 'acme.parts', 'last-count.json'), 'utf8')) as { total: number };
  assert.equal(kept.total, 14);
  console.log('  the host read parts.csv from the chosen folder and kept the count in data/acme.parts');

  // What it did not ask for is refused; what it asked for works.
  const reached = async (args: Record<string, string>) => (await call('acme.parts.reach', args)) as { ok: boolean; code?: string; message?: string };
  for (const [what, args] of [
    ['a file outside its folders', { file: secret }],
    ['an address it did not name', { url: 'https://example.org/' }],
    ['a program it did not name', { program: 'hostname' }],
  ] as const) {
    const answer = await reached(args);
    assert.deepEqual([answer.ok, answer.code], [false, 'not-allowed'], JSON.stringify(answer));
    console.log(`  refused ${what}: ${answer.message}`);
  }
  assert.deepEqual(await reached({ file: join(parts, 'parts.csv') }), { ok: true, text: 'bolt,4\nnut,8\nwasher,2\n' });
  assert.equal((await reached({ program: 'whoami' })).ok, true);
  console.log('  reached the chosen folder and whoami, as asked');

  // The host is the app's own executable run as Node, under Node's permission model, given only
  // its code, its data folder, the chosen folder to read, and programs.
  const before = await host();
  assert.equal(before?.state, 'running');
  const line = commandLine(before!.pid!);
  for (const flag of ['--permission', `--allow-fs-write=${join(app.userFolder, 'data', 'acme.parts')}`, `--allow-fs-read=${parts}`, '--allow-child-process']) assert.ok(line.includes(flag), `${flag} is not in ${line}`);
  assert.ok(!line.includes(`--allow-fs-write=${parts}`) && !line.includes('--allow-addons') && !line.includes('--allow-worker'), line);
  console.log(`  its process runs under Node's permission model: ${[...new Set(line.match(/--permission|--allow-[\w-]+/g))].join(' ')}`);

  // Killing its process: the call it was on fails, the app carries on, and the next call starts it.
  let mark = await logMark(client);
  process.kill(before!.pid!);
  console.log(`  ${await logLine(client, 'Its host quit unexpectedly', mark)}`);
  await client.call(shellShow, { screen: 'packages' });
  await shot('host-stopped');
  assert.ok((await client.call(tabsList, {})).tabs.length > 0);
  assert.equal(((await call('acme.parts.list')) as unknown[]).length, 3);
  assert.notEqual((await host())?.pid, before!.pid);
  console.log('  the app carried on, and the next call started a new host');

  // With nothing to do, it stops by itself, and starts again on the next call.
  mark = await logMark(client);
  console.log(`  ${await logLine(client, 'Its host stopped: it had nothing to do', mark)}`);
  assert.deepEqual(await host(), { state: 'stopped' });
  assert.equal(((await call('acme.parts.list')) as unknown[]).length, 3);
  assert.equal((await host())?.state, 'running');
  console.log(`  stopped after ${idleSeconds} s idle, and started again on the next call`);
  assert.equal(existsSync(join(source, 'data')), false);
} finally {
  await app.quit();
}
