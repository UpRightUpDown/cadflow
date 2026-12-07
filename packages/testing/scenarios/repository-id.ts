// An update comes only from the repository a package was installed from, by GitHub's repository
// id, against a server on this computer that answers like GitHub. The same id updates; another
// repository at the same address is refused, says so on the Packages screen, and changes nothing on
// disk; a renamed repository, whose old address redirects, updates; and a package installed before
// ids were recorded gets its id at its next check. Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesList } from '@cadflow/contracts/package';
import { packagesAgree, packagesCheckUpdates, packagesInstall } from '@cadflow/contracts/package-install';
import { shellShow } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { serveReleases } from '../src/releases.ts';

const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

const manifest = (id: string, name: string, version: string) =>
  JSON.stringify({ id, name, version, developer: 'Acme', description: `${name}, for trying out updates.`, settings: [] });
const release = (id: string, name: string, version: string) => ({ tag: `v${version}`, files: { 'manifest.json': manifest(id, name, version) } });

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
releases.set('acme/notes', release('acme.notes', 'Acme notes', '1.0.0'));
releases.set('acme/tidy', release('acme.tidy', 'Acme tidy', '1.0.0'));
releases.set('acme/older', release('acme.older', 'Acme older', '1.0.0'));

// Updates are checked here by hand, so the check cadflow makes by itself is off.
const app = await launchApp({
  files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/", "updates.mode": "off" }\n' },
  env: { ...process.env, CADFLOW_THEME: theme, CADFLOW_GITHUB: releases.origin },
});
const { client } = app;
const info = async (id: string) => (await client.call(packagesList, {})).packages.find((p) => p.id === id);
const recordOf = (id: string) => JSON.parse(readFileSync(join(app.userFolder, 'packages', id, 'cadflow-release.json'), 'utf8')) as Record<string, unknown>;
const packagesFolder = join(app.userFolder, 'packages');

try {
  await client.call(tabsOpen, { url: 'https://example.com/' });
  for (const repo of ['acme/notes', 'acme/tidy', 'acme/older']) {
    const waiting = (await client.call(packagesInstall, { from: repo })).package;
    await client.call(packagesAgree, { id: waiting.id, ...(waiting.review ? { review: waiting.review } : {}) });
  }
  console.log(`  installed acme.notes from repository ${recordOf('acme.notes').repositoryId}, acme.tidy from ${recordOf('acme.tidy').repositoryId}`);

  // Same id: the update applies.
  releases.set('acme/notes', release('acme.notes', 'Acme notes', '1.1.0'));
  assert.deepEqual(await client.call(packagesCheckUpdates, {}), { updated: ['acme.notes'], waiting: [], failed: [] });
  assert.equal((await info('acme.notes'))?.version, '1.1.0');
  console.log('  same id: acme.notes updated to 1.1.0');

  // Another repository at the same address: refused, said on the Packages screen and to outside
  // control, and the installed folder stays byte for byte as it was.
  const before = snapshot(packagesFolder);
  releases.set('acme/notes', { ...release('acme.notes', 'Acme notes', '6.6.6'), repositoryId: 999 });
  const refused = await client.call(packagesCheckUpdates, {});
  assert.deepEqual([refused.updated, refused.failed.map((f) => f.id)], [[], ['acme.notes']]);
  const notes = await info('acme.notes');
  assert.equal(notes?.version, '1.1.0');
  assert.equal(notes?.refused, refused.failed[0]?.message);
  assert.match(notes?.refused ?? '', /Acme notes was not updated: the repository at acme\/notes is no longer the one it was installed from\. The installed version keeps working\./);
  assert.deepEqual(snapshot(packagesFolder), before);
  console.log(`  other id: ${notes?.refused}`);
  console.log('  the packages folder is byte for byte as it was');
  await client.call(shellShow, { screen: 'packages' });
  console.log(`  picture: ${await app.windowShot(`refused-${theme}`)}`);

  // Renamed: the old address redirects to the same id, and the update goes on.
  releases.rename('acme/tidy', 'acme/neat');
  releases.set('acme/neat', release('acme.tidy', 'Acme tidy', '1.1.0'));
  const renamed = await client.call(packagesCheckUpdates, {});
  assert.ok(renamed.updated.includes('acme.tidy'), JSON.stringify(renamed));
  assert.equal((await info('acme.tidy'))?.version, '1.1.0');
  console.log('  renamed: acme/tidy redirects to acme/neat, and acme.tidy updated to 1.1.0');

  // Someone else then takes the old address: the update is refused, even though the repository it
  // was installed from still has a newer release under its new name.
  const tidyBefore = snapshot(packagesFolder);
  releases.set('acme/tidy', { ...release('acme.tidy', 'Acme tidy', '6.6.6'), repositoryId: 777 });
  releases.set('acme/neat', release('acme.tidy', 'Acme tidy', '1.2.0'));
  const taken = await client.call(packagesCheckUpdates, {});
  assert.ok(taken.failed.some((f) => f.id === 'acme.tidy') && !taken.updated.includes('acme.tidy'), JSON.stringify(taken));
  assert.equal((await info('acme.tidy'))?.version, '1.1.0');
  assert.match((await info('acme.tidy'))?.refused ?? '', /repository at acme\/tidy is no longer the one/);
  assert.deepEqual(snapshot(packagesFolder), tidyBefore);
  console.log('  address taken: acme.tidy 1.2.0 under acme/neat refused while acme/tidy holds another repository');

  // No recorded id, as for a package installed before ids were recorded: the next check records it.
  const { repositoryId, ...older } = recordOf('acme.older');
  writeFileSync(join(packagesFolder, 'acme.older', 'cadflow-release.json'), JSON.stringify(older));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(recordOf('acme.older').repositoryId, undefined);
  await client.call(packagesCheckUpdates, {});
  assert.equal(recordOf('acme.older').repositoryId, repositoryId);
  console.log(`  no recorded id: acme.older recorded ${String(repositoryId)} at its next check`);
} finally {
  await app.quit();
  await releases.close();
}
