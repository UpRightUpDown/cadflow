// Getting and updating packages, with no Onshape sign-in, against a server on this computer that
// answers like GitHub: install from a repository after a review, from the command line and from a
// folder; an update that asks for nothing new applies by itself on the schedule and keeps a renamed
// setting's value; one that asks for more waits; a broken release changes nothing; removing keeps
// the settings or clears them. Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesList } from '@cadflow/contracts/package';
import { packagesAgree, packagesCheckUpdates, packagesInstall, packagesRemove, packagesSearch } from '@cadflow/contracts/package-install';
import { settingsSet, shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { serveReleases } from '../src/releases.ts';

const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

const notes = (version: string, settings: object[], extra: object = {}) =>
  JSON.stringify({
    id: 'acme.notes',
    name: 'Acme notes',
    version,
    developer: 'Acme',
    description: 'Pins a note to the Part Studio on screen.',
    page: 'page.js',
    commands: [
      { id: 'acme.notes.add', title: 'Add a note', places: ['partStudio'], keys: ['Alt+Shift+N'] },
      { id: 'acme.notes.clear', title: 'Clear the notes', places: ['partStudio'] },
    ],
    settings,
    ...extra,
  });
const side = (id: string, was?: string) => ({
  id,
  ...(was ? { was } : {}),
  title: 'Side for notes',
  type: 'choice',
  options: [
    { value: 'left', label: 'Left' },
    { value: 'right', label: 'Right' },
  ],
  default: 'left',
});
const page = 'cadflow.commands.handle("acme.notes.add", () => cadflow.notify("A note"));\ncadflow.commands.handle("acme.notes.clear", () => 0);\n';
const tidy = (version: string, extra: object = {}) =>
  JSON.stringify({ id: 'acme.tidy', name: 'Acme tidy', version, developer: 'Acme', description: 'Tidies names.', settings: [{ id: 'acme.tidy.prefix', title: 'Prefix', type: 'text', default: 'Part' }], ...extra });

// Every file under a folder with its bytes' hash, to show it is exactly as it was.
function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(dir, path)] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  };
  walk(dir);
  return files;
}

const releases = await serveReleases();
releases.set('acme/notes', { tag: 'v1.0.0', files: { 'manifest.json': notes('1.0.0', [side('acme.notes.side')]), 'page.js': page } });
releases.set('acme/tidy', { tag: 'v1.0.0', files: { 'manifest.json': tidy('1.0.0') } });
releases.set('acme/broken', { tag: 'v1.0.0', files: { 'manifest.json': tidy('1.0.0', { id: 'acme.broken', settings: [] }) }, fault: 'hash' });

const app = await launchApp({
  files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n' },
  env: { ...process.env, CADFLOW_THEME: theme, CADFLOW_GITHUB: releases.origin },
});
const started = Date.now();
const { client } = app;
const shot = async (name: string) => console.log(`  picture: ${await app.windowShot(`${name}-${theme}`)}`);
const info = async (id: string) => (await client.call(packagesList, {})).packages.find((p) => p.id === id);
const packagesFolder = join(app.userFolder, 'packages');

try {
  await client.call(tabsOpen, { url: 'https://example.com/' });

  // From the command line: the review waits on the Packages screen, and nothing is installed yet.
  const printed: string[] = [];
  const code = await main(['install', 'acme/notes', '--user-folder', app.userFolder], { out: (t) => printed.push(t), err: (t) => printed.push(t) });
  assert.equal(code, 0, printed.join(''));
  console.log(printed.join('').replace(/^/gm, '  | '));
  const listed = await client.call(packagesList, {});
  assert.deepEqual(listed.packages, []);
  assert.deepEqual(listed.installs.map((p) => [p.id, p.version, p.reaches.length]), [['acme.notes', '1.0.0', 1]]);
  assert.equal(existsSync(join(packagesFolder, 'acme.notes')), false);
  await shot('review');

  // Agreeing installs it whole and turns it on.
  await client.call(packagesAgree, { id: 'acme.notes' });
  assert.deepEqual([(await info('acme.notes'))?.state, (await info('acme.notes'))?.source], ['on', { type: 'github', repo: 'acme/notes', tag: 'v1.0.0' }]);
  await client.call(settingsSet, { id: 'acme.notes.side', value: 'right' });
  console.log('  installed acme.notes 1.0.0 and set acme.notes.side to right');

  // By address, a package that asks for nothing: it adds a setting only.
  await client.call(packagesInstall, { from: 'https://github.com/acme/tidy' });
  await client.call(packagesAgree, { id: 'acme.tidy' });

  // A release that renames the setting and asks for nothing new applies by itself, at the check
  // cadflow makes 30 seconds after it starts, and the value follows the rename.
  releases.set('acme/notes', { tag: 'v1.1.0', files: { 'manifest.json': notes('1.1.0', [side('acme.notes.edge', 'acme.notes.side')]), 'page.js': page } });
  assert.ok(Date.now() - started < 25_000, 'The install took so long that the check at start may have passed.');
  const mark = await logMark(client);
  console.log(`  ${await logLine(client, 'Updated Acme notes to 1.1.0', mark)} (${Math.round((Date.now() - started) / 1000)} s after start)`);
  assert.equal((await info('acme.notes'))?.version, '1.1.0');
  const settingsText = readFileSync(join(app.userFolder, 'settings.json'), 'utf8');
  assert.match(settingsText, /"acme\.notes\.edge": "right"/);
  assert.doesNotMatch(settingsText, /acme\.notes\.side/);
  console.log('  acme.notes.edge is right after the update');

  // A release that asks for more waits, and the Packages screen says so.
  releases.set('acme/tidy', { tag: 'v2.0.0', files: { 'manifest.json': tidy('2.0.0', { page: 'page.js' }), 'page.js': 'cadflow.log("tidy");\n' } });
  assert.deepEqual(await client.call(packagesCheckUpdates, {}), { updated: [], waiting: ['acme.tidy'], failed: [] });
  assert.equal((await info('acme.tidy'))?.update?.version, '2.0.0');
  await client.call(shellShow, { screen: 'packages' });
  await shot('update-waits');
  await client.call(packagesAgree, { id: 'acme.tidy' });
  assert.deepEqual([(await info('acme.tidy'))?.version, (await info('acme.tidy'))?.update], ['2.0.0', undefined]);
  console.log('  acme.tidy 2.0.0 waited, then applied when agreed');

  // A broken release changes nothing, byte for byte; a broken first release installs nothing.
  for (const fault of ['hash', 'truncated', 'no-archive'] as const) {
    const before = snapshot(packagesFolder);
    releases.set('acme/notes', { tag: `v1.2.0-${fault}`, files: { 'manifest.json': notes('1.2.0', [side('acme.notes.edge')]), 'page.js': page }, fault });
    const result = await client.call(packagesCheckUpdates, {});
    assert.deepEqual([result.updated, result.failed.map((f) => f.id)], [[], ['acme.notes']]);
    assert.deepEqual(snapshot(packagesFolder), before);
    console.log(`  ${fault}: ${result.failed[0]?.message}`);
  }
  await assert.rejects(client.call(packagesInstall, { from: 'acme/broken' }), /SHA-512/);

  // From a folder: loaded where it is, and never updated.
  const mine = mkdtempSync(join(tmpdir(), 'cadflow-globex-'));
  writeFileSync(join(mine, 'manifest.json'), JSON.stringify({ id: 'globex.local', name: 'Globex local', version: '0.1.0', developer: 'Globex', settings: [] }));
  await client.call(packagesInstall, { from: mine });
  await client.call(packagesAgree, { id: 'globex.local' });
  assert.deepEqual((await info('globex.local'))?.source, { type: 'folder', path: mine });
  assert.equal(existsSync(join(packagesFolder, 'globex.local')), false);
  console.log(`  globex.local loads in place from ${mine}`);

  // Search answers from the server.
  const found = await client.call(packagesSearch, { words: 'notes' });
  assert.deepEqual(found.results.map((r) => [r.repo, r.installed]), [['acme/notes', true], ['acme/tidy', true], ['acme/broken', false]]);

  // Removing keeps the settings, or with the second choice clears them.
  await client.call(packagesRemove, { id: 'acme.notes', settings: false });
  assert.equal(existsSync(join(packagesFolder, 'acme.notes')), false);
  assert.match(readFileSync(join(app.userFolder, 'settings.json'), 'utf8'), /"acme\.notes\.edge": "right"/);
  await client.call(packagesRemove, { id: 'globex.local', settings: true });
  assert.equal(existsSync(join(mine, 'manifest.json')), true);
  await client.call(settingsSet, { id: 'acme.tidy.prefix', value: 'Bracket' });
  await client.call(packagesRemove, { id: 'acme.tidy', settings: true });
  assert.doesNotMatch(readFileSync(join(app.userFolder, 'settings.json'), 'utf8'), /acme\.tidy/);
  console.log('  removed: acme.notes kept its setting, acme.tidy took its own, globex.local left its folder');
  await shot('after-remove');
} finally {
  await app.quit();
  await releases.close();
}
