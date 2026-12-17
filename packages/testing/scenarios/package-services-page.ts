// What a package asks of cadflow itself from its page code, in a Part Studio on the scratch
// document: it flips its own switch, as a switch in its panel would, which the Settings screen
// shows and its own setting.changed handler hears; and it opens a page in a new tab.
import assert from 'node:assert/strict';
import { tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsList, shellShow } from '@cadflow/contracts/shell';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const manifest = {
  id: 'acme.helper',
  name: 'Acme helper',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  commands: [{ id: 'acme.helper.toggle', title: 'Turn Acme helper on or off', places: ['partStudio'] }],
  settings: [{ id: 'acme.helper.on', title: 'Helper on', type: 'boolean', default: false }],
};
const page = `
cadflow.events.on('setting.changed', { id: 'acme.helper.on' }, (event) => cadflow.log('heard acme.helper.on is ' + event.value));
cadflow.commands.handle('acme.helper.toggle', async () => {
  const on = await cadflow.settings.set('acme.helper.on', !cadflow.settings.get('acme.helper.on'));
  const tab = await cadflow.tabs.open('https://example.com/?helper');
  return { on, tab, now: cadflow.settings.get('acme.helper.on') };
});`;

const app = await launchOnshape({ files: { 'packages/acme.helper/manifest.json': JSON.stringify(manifest), 'packages/acme.helper/page.js': page } });
const { client, document } = app;
try {
  let mark = await logMark(client);
  const studio = (await client.call(tabsOpen, { url: document })).tab;
  await client.call(packagesTurnOn, { id: 'acme.helper' });
  await logLine(client, 'acme.helper: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  mark = await logMark(client);
  const { result } = await client.call(commandsRun, { id: 'acme.helper.toggle' });
  const answer = result as { on: boolean; tab: number; now: boolean };
  assert.equal(answer.on, true);
  assert.equal(answer.now, true, 'the page reads its new value as soon as set answers');
  saw(`${await logLine(client, 'heard acme.helper.on is true', mark)}`);
  const opened = (await client.call(tabsList, {})).tabs.find((tab) => tab.id === answer.tab);
  assert.equal(opened?.url, 'https://example.com/?helper');
  assert.equal((await client.call(settingsList, {})).settings.find((s) => s.id === 'acme.helper.on')?.value, true);
  saw(`the page code turned its switch on and opened tab ${answer.tab} at ${opened.url}`);

  await client.call(tabsSwitch, { id: studio.id });
  await client.call(shellShow, { screen: 'settings', search: 'Acme helper' });
  await app.windowShot('package-services-page-settings');
} finally {
  await app.quit();
}
