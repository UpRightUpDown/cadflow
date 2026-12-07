// Every example in the api docs runs on the scratch document (PRD V12). Each ts example becomes the
// body of one command of the made-up package acme; the scenario runs it, then runs each command the
// example handed to cadflow.commands.handle, and fails on the first that throws. Then it changes a
// setting, which calls the setting.changed listeners the examples registered. npm run check:docs
// type-checks the same examples without Onshape.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { acmeManifest } from '@cadflow/contracts/package';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { examplesOf, readSources } from '../../../scripts/api-docs.ts';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const examples = examplesOf(readSources()).filter((example) => example.lang === 'ts');
const manifest = {
  ...acmeManifest,
  commands: [
    ...acmeManifest.commands,
    { id: 'acme.settle', title: 'Settle the view', places: ['partStudio'] },
    ...examples.map((example, index) => ({ id: `acme.example${index}`, title: `Example ${index}: ${example.where}`.slice(0, 80), places: ['partStudio'] })),
  ],
};
// Onshape opens a document at the view it was left at, and view.turnTo cannot tell when it is asked
// for that same view first, so the run first turns to two views, either of which may be that one.
const settle = "cadflow.commands.handle('acme.settle', async () => { for (const view of ['front', 'right']) { try { await cadflow.view.turnTo(view); } catch {} } });";
const page = [settle, ...examples.map((example, index) => `cadflow.commands.handle('acme.example${index}', async () => {\n${example.code}\n});`)].join('\n\n');

const app = await launchApp({
  profileFrom: profile,
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme"] }\n',
    'packages/acme/manifest.json': JSON.stringify(manifest, null, 2),
    'packages/acme/page.js': page,
  },
});
const { client } = app;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  await client.call(commandsRun, { id: 'acme.settle' });

  for (const [index, example] of examples.entries()) {
    const run = async (id: string) => {
      try {
        return (await client.call(commandsRun, { id })).result;
      } catch (error) {
        assert.fail(`${example.where}: ${id} failed: ${(error as Error).message}`);
      }
    };
    await run(`acme.example${index}`);
    const handled = [...example.code.matchAll(/cadflow\.commands\.handle\('([^']+)'/g)].map((m) => m[1]!);
    const answers = [];
    for (const id of handled) answers.push(`${id} answered ${JSON.stringify(await run(id))}`);
    console.log(`  ran ${example.where}${answers.length > 0 ? `; ${answers.join('; ')}` : ''}`);
  }
  // The setting.changed examples only registered listeners: a change to a setting calls them.
  const changed = await logMark(client);
  await client.call(settingsSet, { id: 'acme.view', value: 'top' });
  console.log(`  logged: ${await logLine(client, 'acme.view is now top', changed)}`);
  console.log(`  all ${examples.length} examples ran on the scratch document`);
  console.log(`  picture: ${await app.screenshot('after-examples')}`);
} finally {
  await app.quit();
}
