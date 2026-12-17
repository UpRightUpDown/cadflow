// What a package asks of cadflow itself, from its host code with no Onshape tab: it turns its own
// switch on, which the Settings screen shows, but not a folder setting; it opens a page in a new
// tab; and its notice shows in the shell. An outside program notifies the same way.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsList, shellNotify, shellShow } from '@cadflow/contracts/shell';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const manifest = {
  id: 'acme.helper',
  name: 'Acme helper',
  version: '1.0.0',
  developer: 'Acme',
  host: 'host.js',
  commands: [{ id: 'acme.helper.run', title: 'Run Acme helper', places: ['app'] }],
  settings: [
    { id: 'acme.helper.on', title: 'Helper on', type: 'boolean', default: false },
    { id: 'acme.helper.log', title: 'Log folder', type: 'folder' },
  ],
};
const host = `
cadflow.commands.handle('acme.helper.run', async () => {
  const on = await cadflow.settings.set('acme.helper.on', true);
  let folder;
  try { await cadflow.settings.set('acme.helper.log', 'C:/'); } catch (e) { folder = e.code; }
  const tab = await cadflow.tabs.open('https://example.com/?helper');
  cadflow.notify('The helper ran.');
  return { on, folder, tab };
});`;

const app = await launchApp({ files: { 'packages/acme.helper/manifest.json': JSON.stringify(manifest), 'packages/acme.helper/host.js': host } });
const { client } = app;
try {
  await client.call(tabsOpen, { url: 'https://example.com/' });
  await client.call(packagesTurnOn, { id: 'acme.helper' });
  // The shell's own page, to read the notice it shows. It may still be loading when first read.
  const shellPage = await findPage(join(app.run, 'profile'), 'the shell page', (url) => url.startsWith('file:') && !url.endsWith('#overlay'));
  const shows = (text: string) => poll(`the shell to show "${text}"`, () => shellPage.read<boolean>(`document.body?.innerText.includes(${JSON.stringify(text)}) === true`), 10_000);

  const tabsBefore = (await client.call(tabsList, {})).tabs.length;
  const { result } = await client.call(commandsRun, { id: 'acme.helper.run' });
  const answer = result as { on: boolean; folder: string; tab: number };
  assert.equal(answer.on, true);
  assert.equal(answer.folder, 'not-allowed');

  const tabs = (await client.call(tabsList, {})).tabs;
  assert.equal(tabs.length, tabsBefore + 1);
  const opened = tabs.find((tab) => tab.id === answer.tab);
  assert.equal(opened?.url, 'https://example.com/?helper');
  assert.equal(opened?.active, true);
  saw(`the host opened tab ${answer.tab} at ${opened.url}, and it is on screen`);

  const settings = (await client.call(settingsList, {})).settings;
  assert.equal(settings.find((s) => s.id === 'acme.helper.on')?.value, true);
  assert.equal(settings.find((s) => s.id === 'acme.helper.log')?.value, '');
  saw('the host turned its own switch on; its folder setting was refused and stays unchosen');

  await shows('Acme helper: The helper ran.');
  saw('the shell shows "Acme helper: The helper ran."');
  await app.windowShot('package-services-notice');

  await client.call(shellNotify, { text: 'The agent needs you.' });
  await shows('An outside program: The agent needs you.');
  saw('the shell shows "An outside program: The agent needs you."');
  await app.windowShot('package-services-outside-notice');

  await client.call(shellShow, { screen: 'settings', search: 'Acme helper' });
  await app.windowShot('package-services-settings');
  shellPage.close();
} finally {
  await app.quit();
}
