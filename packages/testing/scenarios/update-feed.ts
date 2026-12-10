// The update check runs 30 seconds after start against a feed on this computer, downloads the
// update, checks its SHA-512, and the shell offers "Restart to update". A test feed's update is
// never installed. Takes about 35 seconds.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { logLine } from '../src/logs.ts';
import { serveSite } from '../src/site.ts';

const installer = randomBytes(64 * 1024);
const sha512 = createHash('sha512').update(installer).digest('base64');
const name = 'cadflow-9.9.9-setup.exe';
const manifest = `version: 9.9.9
files:
  - url: ${name}
    sha512: ${sha512}
    size: ${installer.length}
path: ${name}
sha512: ${sha512}
releaseDate: '2026-12-06T00:00:00.000Z'
`;
const site = await serveSite({
  '/latest.yml': (_request, response) => response.writeHead(200, { 'content-type': 'text/yaml' }).end(manifest),
  '/latest-mac.yml': (_request, response) => response.writeHead(200, { 'content-type': 'text/yaml' }).end(manifest),
  '/latest-linux.yml': (_request, response) => response.writeHead(200, { 'content-type': 'text/yaml' }).end(manifest),
  [`/${name}`]: (_request, response) => response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(installer),
});

const run = mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
// The updater keeps downloads in the system's cache folder; this run gets its own.
const cache = join(run, 'cache');
const app = await launchApp({
  run,
  env: { ...process.env, CADFLOW_UPDATE_FEED: `${site.origin}/`, LOCALAPPDATA: cache, XDG_CACHE_HOME: cache },
});
try {
  await app.client.call(tabsOpen, { url: 'https://example.com' });
  const started = Date.now();
  console.log(`  ${await logLine(app.client, 'Downloading cadflow', -1)}`);
  console.log(`  ${await logLine(app.client, 'is ready', -1)} (${Math.round((Date.now() - started) / 1000)} s after the tab opened)`);
  const restart = (await app.client.call(commandsList, {})).commands.find((c) => c.id === 'updates.restart');
  assert.equal(restart?.available, true);
  console.log(`  picture: ${await app.windowShot('restart-to-update')}`);
  await app.client.call(commandsRun, { id: 'updates.restart' });
  console.log(`  ${await logLine(app.client, 'never installed', -1)}`);
} finally {
  await app.quit();
  await site.close();
}
