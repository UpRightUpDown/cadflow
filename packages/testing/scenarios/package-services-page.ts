// What a package asks of cadflow itself from its page code, in a Part Studio on the scratch
// document: it flips its own switch, as a switch in its panel would, which the Settings screen
// shows and its own setting.changed handler hears; it opens a page in a new tab; and its notice
// plays a sound from its folder and asks for the computer's notification.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsList, shellShow } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const manifest = {
  id: 'acme.breaks',
  name: 'Acme breaks',
  version: '1.0.0',
  developer: 'Acme',
  page: 'page.js',
  commands: [{ id: 'acme.breaks.toggle', title: 'Turn break reminders on or off', places: ['partStudio'] }],
  settings: [{ id: 'acme.breaks.on', title: 'Break reminders', description: 'A chime and a notification every hour.', type: 'boolean', default: false }],
};
const page = `
cadflow.events.on('setting.changed', { id: 'acme.breaks.on' }, (event) => cadflow.log('heard acme.breaks.on is ' + event.value));
cadflow.commands.handle('acme.breaks.toggle', async () => {
  const on = await cadflow.settings.set('acme.breaks.on', !cadflow.settings.get('acme.breaks.on'));
  const tab = await cadflow.tabs.open('https://example.com/?stretch');
  cadflow.notify(on ? 'Break reminders are on.' : 'Break reminders are off.', { system: true, sound: 'chime.wav' });
  return { on, tab, now: cadflow.settings.get('acme.breaks.on') };
});`;

const app = await launchOnshape({ files: { 'packages/acme.breaks/manifest.json': JSON.stringify(manifest), 'packages/acme.breaks/page.js': page } });
const { client, document } = app;
try {
  // Not a real sound: the shell is muted in an unseen run, and the main process only reads the file.
  writeFileSync(join(app.userFolder, 'packages', 'acme.breaks', 'chime.wav'), 'RIFF....WAVE');
  let mark = await logMark(client);
  const studio = (await client.call(tabsOpen, { url: document })).tab;
  await client.call(packagesTurnOn, { id: 'acme.breaks' });
  await logLine(client, 'acme.breaks: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  mark = await logMark(client);
  const { result } = await client.call(commandsRun, { id: 'acme.breaks.toggle' });
  const answer = result as { on: boolean; tab: number; now: boolean };
  assert.equal(answer.on, true);
  assert.equal(answer.now, true, 'the page reads its new value as soon as set answers');
  console.log(`  ${await logLine(client, 'heard acme.breaks.on is true', mark)}`);
  // A run someone watches shows the computer's notification instead of logging it.
  if (!process.env.CADFLOW_APP && process.env.CADFLOW_SHOW_WINDOW !== '1') console.log(`  ${await logLine(client, 'Acme breaks: Break reminders are on.', mark)}`);
  const opened = (await client.call(tabsList, {})).tabs.find((tab) => tab.id === answer.tab);
  assert.equal(opened?.url, 'https://example.com/?stretch');
  assert.equal((await client.call(settingsList, {})).settings.find((s) => s.id === 'acme.breaks.on')?.value, true);
  console.log(`  the page code turned its switch on and opened tab ${answer.tab} at ${opened.url}`);

  await client.call(tabsSwitch, { id: studio.id });
  await client.call(shellShow, { screen: 'settings', search: 'Acme breaks' });
  await app.windowShot('package-services-page-settings');
} finally {
  await app.quit();
}
