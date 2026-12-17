// The update check runs 30 seconds after start against a feed on this computer and the toolbar
// offers the update. The feed fails the first download, and cadflow offers it again; the second
// arrives slowly, so the button's progress shows. cadflow checks its SHA-512 and offers "Restart to
// update". A test feed's update is never installed. Takes about 40 seconds.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { logLine } from '../src/logs.ts';
import { poll } from '../src/poll.ts';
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
let downloads = 0;
// How much of the slow download the feed has sent.
let served = 0;
const site = await serveSite({
  '/latest.yml': (_request, response) => response.writeHead(200, { 'content-type': 'text/yaml' }).end(manifest),
  '/latest-mac.yml': (_request, response) => response.writeHead(200, { 'content-type': 'text/yaml' }).end(manifest),
  '/latest-linux.yml': (_request, response) => response.writeHead(200, { 'content-type': 'text/yaml' }).end(manifest),
  [`/${name}`]: (_request, response) => {
    if (++downloads === 1) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(installer.length) });
    const chunk = installer.length / 8;
    let sent = 0;
    const next = () => {
      response.write(installer.subarray(sent, sent + chunk));
      sent += chunk;
      served = sent;
      if (sent >= installer.length) response.end();
      else setTimeout(next, 400);
    };
    next();
  },
});

const run = mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
// The updater keeps downloads in the system's cache folder; this run gets its own.
const cache = join(run, 'cache');
const app = await launchApp({
  run,
  test: { updateFeed: `${site.origin}/` },
  env: { LOCALAPPDATA: cache, XDG_CACHE_HOME: cache },
});
try {
  await app.client.call(tabsOpen, { url: 'https://example.com' });
  const started = Date.now();
  saw(`${await logLine(app.client, 'cadflow 9.9.9 is out', -1)} (${Math.round((Date.now() - started) / 1000)} s after the tab opened)`);
  const available = async (id: string) => (await app.client.call(commandsList, {})).commands.find((c) => c.id === id)?.available;
  assert.equal(await available('updates.download'), true);
  await app.windowShot('update-found');
  await app.client.call(commandsRun, { id: 'updates.download' });
  saw(`${await logLine(app.client, 'download of cadflow 9.9.9 failed', -1)}`);
  assert.equal(await available('updates.download'), true);
  await app.windowShot('download-failed');
  const downloading = app.client.call(commandsRun, { id: 'updates.download' });
  await logLine(app.client, 'Downloading cadflow', -1);
  // Part of the way through, so the button shows progress.
  await poll('part of the download', async () => served >= installer.length / 2, 10_000);
  await app.windowShot('downloading');
  await downloading;
  saw(`${await logLine(app.client, 'is downloaded', -1)}`);
  assert.equal(await available('updates.restart'), true);
  await app.windowShot('restart-to-update');
  await app.client.call(commandsRun, { id: 'updates.restart' });
  saw(`${await logLine(app.client, 'never installed', -1)}`);
} finally {
  await app.quit();
  await site.close();
}
