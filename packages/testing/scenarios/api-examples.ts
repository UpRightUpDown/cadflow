// The examples in the api docs run on the scratch document. Each ts example becomes the
// body of one command of the made-up package acme, in its page code, or in its host code for an
// example of host code; the scenario runs it, then runs each command the example handed to
// cadflow.commands.handle, and fails on the first that throws. Then it changes a setting, which
// calls the setting.changed listeners the examples registered. An example of a function that works
// only in a package's own tab runs in a tab of acme's own, moved to a window so the Part Studio
// stays on screen for the commands it runs. Examples of the Variable Studio run in one the run adds
// to its branch, and examples of the Assembly run in the scratch document's Assembly after the rest.
// acme has a parts folder, as the examples expect. An example that waits on the person, as a pick does, is skipped:
// only the person can answer it. A file dialog is the exception: the run answers it (test.picks), as
// nothing outside can click in a system dialog. npm run check:docs type-checks every example,
// these too, without Onshape.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsClose, tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { acmeManifest } from '@cadflow/contracts/package';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { examplesOf, readSources } from '../../../scripts/api-docs.ts';
import { findPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { poll } from '../src/poll.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const examples = examplesOf(readSources()).filter((example) => example.lang === 'ts');
const inAssembly = (code: string) => code.includes('cadflow.assembly.');
const inVariableStudio = (code: string) => code.includes('cadflow.variableStudio.');
const placeOf = (example: (typeof examples)[number]) =>
  example.host ? 'app' : example.tab ? 'tab' : inAssembly(example.code) ? 'assembly' : inVariableStudio(example.code) ? 'variableStudio' : 'partStudio';
const placesOf = (example: (typeof examples)[number]) => [placeOf(example)];
const stage = { app: 0, tab: 0, partStudio: 0, variableStudio: 1, assembly: 2 };
const handledBy = (code: string) => [...code.matchAll(/cadflow\.commands\.handle\('([^']+)'/g)].map((m) => m[1]!);
// The commands examples hand over that acme's manifest does not declare, such as the guides' own.
const declared = new Set<string>(acmeManifest.commands.map((c) => c.id));
const more = [...new Set(examples.flatMap((example) => handledBy(example.code)))].filter((id) => !declared.has(id));
// The names examples give the workspaces they branch.
const branchNames = [...new Set(examples.flatMap((example) => [...example.code.matchAll(/\.document\.branch\([^,]+, '([^']+)'\)/g)].map((m) => m[1]!)))];
const manifest = {
  ...acmeManifest,
  // An example deletes the workspace it branched.
  asks: { ...acmeManifest.asks, workspaces: true },
  commands: [
    ...acmeManifest.commands,
    ...more.map((id) => ({ id, title: id, places: placesOf(examples.find((example) => handledBy(example.code).includes(id))!) })),
    { id: 'acme.features', title: 'List the features', places: ['partStudio'] },
    { id: 'acme.tidy', title: 'Delete the features the run added', places: ['partStudio'] },
    { id: 'acme.addStudio', title: 'Add a Variable Studio', places: ['partStudio'] },
    { id: 'acme.studioVariables', title: 'List the variables of the Variable Studio', places: ['variableStudio'] },
    { id: 'acme.place', title: 'Say the place on screen', places: ['onshape'] },
    { id: 'acme.workspaces', title: 'List the workspaces', places: ['onshape'] },
    { id: 'acme.deleteWorkspaces', title: 'Delete the workspaces examples left', places: ['onshape'] },
    { id: 'acme.assemblyItems', title: 'List what is in the Assembly', places: ['assembly'] },
    { id: 'acme.assemblyTidy', title: 'Delete what the run added to the Assembly', places: ['assembly'] },
    ...examples.flatMap((example, index) => (example.tab ? [] : [{ id: `acme.example${index}`, title: `Example ${index}: ${example.where}`.slice(0, 80), places: placesOf(example) }])),
  ],
  tabs: [{ id: 'acme.examples', title: 'Examples', page: 'tabs/examples.html' }],
};
// Examples that change the model may leave things behind: the run takes out what it added, and
// leaves what was there before, such as the part the Assembly inserts.
const tidy = `cadflow.commands.handle('acme.features', async () => (await cadflow.partStudio.features()).map((f) => f.id));
cadflow.commands.handle('acme.tidy', async (args) => {
  const ids = (await cadflow.partStudio.features()).map((f) => f.id).filter((id) => !args.keep.includes(id));
  if (ids.length > 0) await cadflow.partStudio.change(ids.toReversed().map((id) => ({ delete: id })));
  return ids;
});
cadflow.commands.handle('acme.addStudio', async () => cadflow.document.addVariableStudio());
cadflow.commands.handle('acme.place', async () => (await cadflow.document.info()).place);
cadflow.commands.handle('acme.workspaces', async () => ({ open: (await cadflow.document.info()).workspaceId, all: await cadflow.document.workspaces() }));
// An example that stops between branching and deleting may leave the tab in its branch: the tab
// goes back to the run's own workspace first, as cadflow deletes no workspace open in it.
cadflow.commands.handle('acme.deleteWorkspaces', async (args) => {
  if (args.ids.includes((await cadflow.document.info()).workspaceId)) await cadflow.document.switchWorkspace(args.home);
  for (const id of args.ids) await cadflow.document.deleteWorkspace(id);
  return args.ids;
});
cadflow.commands.handle('acme.studioVariables', async () => (await cadflow.variableStudio.variables()).map((v) => '#' + v.name + ' = ' + v.expression));
cadflow.commands.handle('acme.assemblyItems', async () => {
  const tree = await cadflow.assembly.tree();
  return [...tree.mates, ...tree.connectors, ...tree.instances].map((item) => item.id);
});
cadflow.commands.handle('acme.assemblyTidy', async (args) => {
  const tree = await cadflow.assembly.tree();
  const ids = [...tree.mates, ...tree.connectors, ...tree.instances].map((item) => item.id).filter((id) => !args.keep.includes(id));
  if (ids.length > 0) await cadflow.assembly.change(ids.map((id) => ({ delete: id })));
  return ids;
});`;
const handler = (example: (typeof examples)[number], index: number) => `cadflow.commands.handle('acme.example${index}', async () => {\n${example.code}\n});`;
const page = [tidy, ...examples.flatMap((example, index) => (example.host || example.tab ? [] : [handler(example, index)]))].join('\n\n');
// The examples of host code run in acme's host, as commands in the app place.
const host = examples.flatMap((example, index) => (example.host ? [handler(example, index)] : [])).join('\n\n');

// acme's parts folder, as the person would choose it, and its parts.csv, which the files.pick
// example picks.
const parts = mkdtempSync(join(tmpdir(), 'cadflow-parts-'));
const picked = join(parts, 'parts.csv');
writeFileSync(picked, 'bolt,4\nnut,8\n');

const app = await launchOnshape({
  test: { picks: [picked] },
  files: {
    'packages.json': '{ "on": ["acme"] }\n',
    'packages/acme/manifest.json': JSON.stringify(manifest, null, 2),
    'packages/acme/page.js': page,
    'packages/acme/host.js': host,
    'packages/acme/tabs/examples.html': '<!doctype html><title>Examples</title>\n',
  },
});
const { document, assembly: assemblyUrl } = app;
const { client } = app;

// What was there before the run, which it leaves. Without it, the run tidies nothing.
let keep: string[] | null = null;
let keepInAssembly: string[] | null = null;
// The workspaces there before the run, and the one its tab opened in.
let workspaces: { open: string; all: { id: string; name: string }[] } | null = null;
let inStudioTab = false;
let inAssemblyTab = false;
// acme's own tab, through DevTools, once an example needs it.
let ownTab: Page | null = null;
let tidied = false;
let skipped = 0;
try {
  await client.call(settingsSet, { id: 'acme.folder', value: parts });
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  await app.untilModelDrawn('acme');
  keep = (await client.call(commandsRun, { id: 'acme.features' })).result as string[];
  workspaces = (await client.call(commandsRun, { id: 'acme.workspaces' })).result as typeof workspaces;

  // The Part Studio's examples first, then the Variable Studio's and the Assembly's in their own tabs.
  const order = [...examples.entries()].toSorted(([, a], [, b]) => stage[placeOf(a)] - stage[placeOf(b)]);
  const lastInStudio = order.findLast(([, example]) => placeOf(example) === 'variableStudio')?.[0];
  for (const [index, example] of order) {
    if (stage[placeOf(example)] > 0 && !tidied) {
      // The Part Studio is left as it was before the run moves on.
      console.log(`  took out what the examples added to the Part Studio: ${JSON.stringify((await client.call(commandsRun, { id: 'acme.tidy', args: { keep } })).result)}`);
      tidied = true;
    }
    if (placeOf(example) === 'variableStudio' && !inStudioTab) {
      // The run's branch is deleted when it quits, and the Variable Studio with it.
      const studio = (await client.call(commandsRun, { id: 'acme.addStudio' })).result as { elementId: string; name: string };
      const opened = await logMark(client);
      await client.call(tabsOpen, { url: document.replace(/\/e\/[0-9a-f]{24}/, `/e/${studio.elementId}`) });
      await logLine(client, 'acme: Started in a tab', opened);
      await logLine(client, 'toolkit: The self-test found everything', opened);
      inStudioTab = true;
      assert.equal((await client.call(commandsRun, { id: 'acme.place' })).result, 'variableStudio');
      console.log(`  opened ${studio.name}, added to the run's branch; the place on screen is a Variable Studio`);
    }
    if (placeOf(example) === 'assembly' && !inAssemblyTab) {
      const opened = await logMark(client);
      await client.call(tabsOpen, { url: assemblyUrl });
      await logLine(client, 'acme: Started in a tab', opened);
      await logLine(client, 'toolkit: The self-test found everything', opened);
      inAssemblyTab = true;
      keepInAssembly = (await client.call(commandsRun, { id: 'acme.assemblyItems' })).result as string[];
      // A command for Variable Studios is not offered in an Assembly.
      await assert.rejects(client.call(commandsRun, { id: 'acme.studioVariables' }), { code: 'not-available', message: /cannot run now/ });
    }
    if (placeOf(example) === 'tab' && !ownTab) {
      await client.call(commandsRun, { id: 'acme.examples.show' });
      await client.call(commandsRun, { id: 'tabs.toWindow' });
      const tab = await findPage(join(app.run, 'profile'), "acme's own tab", (url) => url.startsWith('cadflow-package://acme/'));
      await poll("cadflow in acme's own tab", () => tab.read<boolean>("typeof cadflow === 'object'"));
      ownTab = tab;
      console.log("  opened acme's own tab in a window of its own");
    }
    if (/screen\.(pick|ask|takeInput)\(/.test(example.code)) {
      console.log(`  skipped ${example.where}: it waits on the person`);
      skipped += 1;
      continue;
    }
    const inPlace = (place: string) =>
      poll(`the tab on screen back in a ${place} before ${example.where}`, async () => {
        try {
          return (await client.call(commandsRun, { id: 'acme.place' })).result === place;
        } catch {
          return false;
        }
      }, 30_000);
    const run = async (id: string) => {
      try {
        return (await client.call(commandsRun, { id })).result;
      } catch (error) {
        assert.fail(`${example.where}: ${id} failed: ${(error as Error).message}`);
      }
    };
    // An example such as switchWorkspace loads the tab again: wait until it is back in its place.
    // A command a tab's example runs goes to the Part Studio on screen in the main window.
    if (placeOf(example) !== 'app') await inPlace(placeOf(example) === 'tab' ? 'partStudio' : placeOf(example));
    const before = (await client.call(tabsList, {})).tabs;
    if (ownTab && placeOf(example) === 'tab') {
      try {
        await ownTab.read(`(async () => {\n${example.code}\n})().then(() => null)`);
      } catch (error) {
        assert.fail(`${example.where}: in acme's own tab: ${(error as Error).message}`);
      }
    } else await run(`acme.example${index}`);
    const handled = handledBy(example.code);
    const answers = [];
    for (const id of handled) answers.push(`${id} answered ${JSON.stringify(await run(id))}`);
    console.log(`  ran ${example.where}${answers.length > 0 ? `; ${answers.join('; ')}` : ''}`);
    // An example that opens a tab brings it in front: close it, and go back to the document.
    const opened = (await client.call(tabsList, {})).tabs.filter((tab) => !before.some((was) => was.id === tab.id));
    if (opened.length > 0) {
      for (const tab of opened) await client.call(tabsClose, { id: tab.id });
      await client.call(tabsSwitch, { id: before.find((tab) => tab.active)!.id });
    }
    // What the Variable Studio's examples left in it, as its table shows it.
    if (index === lastInStudio) saw(`the Variable Studio holds ${JSON.stringify((await client.call(commandsRun, { id: 'acme.studioVariables' })).result)}`);
  }
  // The setting.changed examples only registered listeners: a change to a setting calls them.
  const changed = await logMark(client);
  await client.call(settingsSet, { id: 'acme.view', value: 'top' });
  saw(`logged: ${await logLine(client, 'acme.view is now top', changed)}`);
  saw(`${examples.length - skipped} of ${examples.length} examples ran on the scratch document; ${skipped} wait on the person`);
  await app.screenshot('after-examples');
} finally {
  ownTab?.close();
  // An example that failed before deleting the workspace it branched leaves it, maybe with the tab
  // in it: the run deletes those first, by the names examples give them, and leaves the workspaces
  // that were there before.
  if (workspaces) {
    const before = workspaces;
    const now = (await client.call(commandsRun, { id: 'acme.workspaces' }).catch(() => null))?.result as typeof workspaces;
    const ids = (now?.all ?? []).filter((w) => branchNames.includes(w.name) && !before.all.some((was) => was.id === w.id)).map((w) => w.id);
    if (ids.length > 0) {
      const left = await client.call(commandsRun, { id: 'acme.deleteWorkspaces', args: { ids, home: before.open } }).catch((error: unknown) => ({ result: String(error) }));
      console.log(`  deleted the workspaces examples left: ${JSON.stringify(left.result)}`);
    }
  }
  // Leaves the Assembly and the Part Studio as they were.
  const cleanup = inAssemblyTab ? (keepInAssembly ? { id: 'acme.assemblyTidy', args: { keep: keepInAssembly } } : null) : tidied || !keep ? null : { id: 'acme.tidy', args: { keep } };
  if (cleanup) {
    const left = await client.call(commandsRun, cleanup).catch((error: unknown) => ({ result: String(error) }));
    console.log(`  took out what the examples added: ${JSON.stringify(left.result)}`);
  }
  await app.quit();
}
