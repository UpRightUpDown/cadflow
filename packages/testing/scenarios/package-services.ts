// What a package asks of cadflow itself, from its host code with no Onshape tab: it turns its own
// switch on, which the Settings screen shows, but not a folder setting; it opens a page in a new
// tab; and its notice plays a sound from its folder, which the shell starts, and asks for the
// computer's notification, which an unseen run logs instead of showing. An outside program
// notifies the same way.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsList, shellNotify, shellShow } from '@cadflow/contracts/shell';
import { findPage } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const manifest = {
  id: 'acme.breaks',
  name: 'Acme breaks',
  version: '1.0.0',
  developer: 'Acme',
  host: 'host.js',
  commands: [{ id: 'acme.breaks.remind', title: 'Remind me to take a break', places: ['app'] }],
  settings: [
    { id: 'acme.breaks.on', title: 'Break reminders', description: 'A chime and a notification every hour.', type: 'boolean', default: false },
    { id: 'acme.breaks.log', title: 'Log folder', type: 'folder' },
  ],
};
const host = `
cadflow.commands.handle('acme.breaks.remind', async () => {
  const on = await cadflow.settings.set('acme.breaks.on', true);
  let folder;
  try { await cadflow.settings.set('acme.breaks.log', 'C:/'); } catch (e) { folder = e.code; }
  const tab = await cadflow.tabs.open('https://example.com/?stretch');
  cadflow.notify('Time for a break.', { system: true, sound: 'chime.wav' });
  return { on, folder, tab };
});`;

// A fifth of a second of a 660 Hz tone, as an 8-bit mono WAV file.
function chime(): Buffer {
  const rate = 8000;
  const samples = Buffer.from(Array.from({ length: rate / 5 }, (_, i) => 128 + Math.round(60 * Math.sin((2 * Math.PI * 660 * i) / rate))));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples.length, 40);
  return Buffer.concat([head, samples]);
}

// A run someone watches shows the computer's notification instead of logging it.
const unseen = !process.env.CADFLOW_APP && process.env.CADFLOW_SHOW_WINDOW !== '1';
const app = await launchApp({ devtools: true, files: { 'packages/acme.breaks/manifest.json': JSON.stringify(manifest), 'packages/acme.breaks/host.js': host } });
const { client } = app;
try {
  writeFileSync(join(app.userFolder, 'packages', 'acme.breaks', 'chime.wav'), chime());
  await client.call(tabsOpen, { url: 'https://example.com/' });
  await client.call(packagesTurnOn, { id: 'acme.breaks' });

  // The shell's own page: what it starts playing is noted, since an unseen run is muted.
  const shellPage = await findPage(join(app.run, 'profile'), 'the shell page', (url) => url.startsWith('file:') && !url.endsWith('#overlay'));
  await shellPage.read(`(() => {
    window.__played = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const started = play.call(this);
      started.then(() => window.__played.push('playing'), (error) => window.__played.push('refused: ' + error.name));
      return started;
    };
  })()`);

  const mark = await logMark(client);
  const tabsBefore = (await client.call(tabsList, {})).tabs.length;
  const { result } = await client.call(commandsRun, { id: 'acme.breaks.remind' });
  const answer = result as { on: boolean; folder: string; tab: number };
  assert.equal(answer.on, true);
  assert.equal(answer.folder, 'not-allowed');

  const tabs = (await client.call(tabsList, {})).tabs;
  assert.equal(tabs.length, tabsBefore + 1);
  const opened = tabs.find((tab) => tab.id === answer.tab);
  assert.equal(opened?.url, 'https://example.com/?stretch');
  assert.equal(opened?.active, true);
  console.log(`  the host opened tab ${answer.tab} at ${opened.url}, and it is on screen`);

  const settings = (await client.call(settingsList, {})).settings;
  assert.equal(settings.find((s) => s.id === 'acme.breaks.on')?.value, true);
  assert.equal(settings.find((s) => s.id === 'acme.breaks.log')?.value, '');
  console.log('  the host turned its own switch on; its folder setting was refused and stays unchosen');

  if (unseen) console.log(`  ${await logLine(client, 'Acme breaks: Time for a break.', mark)}`);
  const played = await poll('the shell to play the sound', async () => {
    const got = await shellPage.read<string[]>('window.__played');
    return got.length > 0 && got;
  }, 10_000);
  assert.deepEqual(played, ['playing']);
  console.log('  the shell started playing chime.wav');
  await app.windowShot('package-services-notice');

  await client.call(shellNotify, { text: 'The agent needs you.', system: true });
  if (unseen) console.log(`  ${await logLine(client, 'cadflow: The agent needs you.', mark)}`);
  await app.windowShot('package-services-outside-notice');

  await client.call(shellShow, { screen: 'settings', search: 'Acme breaks' });
  await app.windowShot('package-services-settings');
  shellPage.close();
} finally {
  await app.quit();
}
