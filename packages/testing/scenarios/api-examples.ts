// The examples in the api docs run on the scratch document. Each ts example becomes the
// body of one function of the made-up package acme, in its page code, or in its host code for an
// example of host code, which acme's command for the example's place runs by its index. The
// scenario runs it, then runs each command the example handed to cadflow.commands.handle, and fails on the first that throws. Then it changes a setting, which
// calls the setting.changed listeners the examples registered. An example of a function that works
// only in a package's own tab runs in a tab of acme's own, moved to a window so the Part Studio
// stays on screen for the commands it runs. Examples of the Variable Studio and the Feature Studio
// run in ones the run adds to its branch, and examples of the Assembly run in the scratch document's Assembly after the rest.
// acme has a parts folder, as the examples expect. An example that waits on the person, as a pick
// or a file dialog does, is skipped: only the person can answer it. npm run check:docs type-checks
// every example, these too, without Onshape.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acmeManifest } from '@cadflow/api/acme.ts';
import { tabsClose, tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { elementAddress, workspaceIdOf } from '@cadflow/toolkit/onshape-address';
import { examplesOf, readSources } from '../../../scripts/api-docs.ts';
import { answerSignIn, browserStandIn } from '../src/browser.ts';
import { findPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { poll, Stop } from '../src/poll.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

// Each workspace an example branches is named for this run alone, so an example that fails partway
// leaves one the run can find and delete, and no other run's.
const runMark = randomUUID().slice(0, 8);
const branchNamed = /(\.document\.branch\([^,]+, ')([^']+)'/g;
// A ts block marked module is a package's source file, which `cadflow build` runs, not page code.
const written = examplesOf(readSources()).filter((example) => example.lang === 'ts' && example.schema !== 'module');
const named = written.flatMap((example) => [...example.code.matchAll(branchNamed)].map((m) => `${m[2]!} ${runMark}`));
assert.equal(
  named.length,
  written.flatMap((example) => [...example.code.matchAll(/\.document\.branch\(/g)]).length,
  'Every example that branches names its workspace in quotes, so the run can mark it.',
);
const branches = [...new Set(named)];
const examples = written.map((example) => ({ ...example, code: example.code.replaceAll(branchNamed, `$1$2 ${runMark}'`) }));
const inAssembly = (code: string) => code.includes('cadflow.assembly.');
const inVariableStudio = (code: string) => code.includes('cadflow.variableStudio.');
// An example that shows a Feature Studio itself starts in the Part Studio.
const inFeatureStudio = (code: string) => code.includes('cadflow.featureStudio.') && !code.includes('.document.showTab(');
const placeOf = (example: (typeof examples)[number]) =>
  example.host
    ? 'app'
    : example.tab
      ? 'tab'
      : inAssembly(example.code)
        ? 'assembly'
        : inVariableStudio(example.code)
          ? 'variableStudio'
          : inFeatureStudio(example.code)
            ? 'featureStudio'
            : 'partStudio';
const placesOf = (example: (typeof examples)[number]) => [placeOf(example)];
const stage = { app: 0, tab: 0, partStudio: 0, variableStudio: 1, featureStudio: 2, assembly: 3 };
const handledBy = (code: string) => [...code.matchAll(/cadflow\.commands\.handle\('([^']+)'/g)].map((m) => m[1]!);
// The commands examples hand over that acme's manifest does not declare, such as the guides' own.
const declared = new Set<string>(acmeManifest.commands.map((c) => c.id));
const more = [...new Set(examples.flatMap((example) => handledBy(example.code)))].filter((id) => !declared.has(id));
// The commands of acme's that an example runs and no example hands over, each named here so a
// typo in an example still fails: acme answers each with the args it was given, in the place of
// the example that runs it.
const stubs = ['acme.edges.short'].map((id) => {
  const runner = examples.find((example) => example.code.includes(`.commands.run('${id}'`));
  assert.ok(runner, `No example runs ${id} any more: take it out of the stubs.`);
  return { id, place: placeOf(runner) };
});
const examplePlaces = [...new Set(examples.filter((example) => !example.tab).map(placeOf))];
const manifest = {
  ...acmeManifest,
  // An example deletes the workspace it branched.
  asks: { ...acmeManifest.asks, workspaces: true },
  commands: [
    ...acmeManifest.commands,
    ...more.map((id) => ({ id, title: id, places: placesOf(examples.find((example) => handledBy(example.code).includes(id))!) })),
    ...stubs.map(({ id, place }) => ({ id, title: id, places: [place === 'tab' ? 'partStudio' : place] })),
    { id: 'acme.features', title: 'List the features', places: ['partStudio'] },
    { id: 'acme.tidy', title: 'Delete the features the run added', places: ['partStudio'] },
    { id: 'acme.addStudio', title: 'Add a Variable Studio', places: ['partStudio'] },
    { id: 'acme.addFeatureStudio', title: 'Add a Feature Studio', places: ['onshape'] },
    { id: 'acme.studioVariables', title: 'List the variables of the Variable Studio', places: ['variableStudio'] },
    { id: 'acme.studioStep', title: 'Undo, redo and refuse a step in the Variable Studio', places: ['variableStudio'] },
    { id: 'acme.place', title: 'Say the place on screen', places: ['onshape'] },
    { id: 'acme.workspace', title: 'Say the open workspace', places: ['onshape'] },
    { id: 'acme.goHome', title: "Go back to the run's workspace and delete what examples branched", places: ['onshape'] },
    { id: 'acme.assemblyItems', title: 'List what is in the Assembly', places: ['assembly'] },
    { id: 'acme.assemblyTidy', title: 'Delete what the run added to the Assembly', places: ['assembly'] },
    // One command per place, not one per example: a manifest holds at most 200 commands.
    ...examplePlaces.map((place) => ({ id: `acme.example.${place}`, title: `Run an example in ${place}`, places: [place] })),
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
cadflow.commands.handle('acme.addFeatureStudio', async () => cadflow.document.addFeatureStudio());
cadflow.commands.handle('acme.place', async () => (await cadflow.document.info()).place);
cadflow.commands.handle('acme.workspace', async () => (await cadflow.document.info()).workspaceId);
// An example that fails partway may leave the tab in another workspace, as Onshape opens Main when
// it cannot load the one asked for, and may leave the workspace it branched.
cadflow.commands.handle('acme.goHome', async (args) => {
  if ((await cadflow.document.info()).workspaceId !== args.home) await cadflow.document.switchWorkspace(args.home);
  const left = (await cadflow.document.workspaces()).filter((w) => args.names.includes(w.name)).map((w) => w.id);
  for (const id of left) await cadflow.document.deleteWorkspace(id);
  return { left };
});
cadflow.commands.handle('acme.studioVariables', async () => (await cadflow.variableStudio.variables()).map((v) => '#' + v.name + ' = ' + v.expression));
// One step of several table edits, which one undo takes back and one redo puts back, then steps
// Onshape takes but cannot build, which cadflow takes back: a variable set to what is not there,
// and a delete of a variable another uses. It deletes what it added.
cadflow.commands.handle('acme.studioStep', async () => {
  const read = async () => (await cadflow.variableStudio.variables()).map((v) => '#' + v.name + ' = ' + v.expression);
  const before = await read();
  const { added } = await cadflow.variableStudio.change([{ add: { name: 'roundTrip', expression: '3 deg', type: 'angle' } }, { set: 'roundTrip', expression: '4 deg' }]);
  const changed = await read();
  const { entries } = await cadflow.onshape.undo();
  const undone = await read();
  await cadflow.onshape.redo();
  const redone = await read();
  const refused = await cadflow.variableStudio.change([{ set: 'roundTrip', expression: '#noSuchVariable * 2' }]).then(() => null, (error) => error.code);
  const after = await read();
  const { added: more } = await cadflow.variableStudio.change([{ add: { name: 'base', expression: '2 mm' } }, { add: { name: 'uses', expression: '#base * 2' } }]);
  const withUse = await read();
  const deleteRefused = await cadflow.variableStudio.change([{ delete: 'base' }]).then(() => null, (error) => error.code);
  const afterDelete = await read();
  const there = new Set((await cadflow.variableStudio.variables()).map((v) => v.name));
  await cadflow.variableStudio.change([...added, ...more].toReversed().filter((name) => there.has(name)).map((name) => ({ delete: name })));
  return { before, changed, entries, undone, redone, refused, after, withUse, deleteRefused, afterDelete, left: await read() };
});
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
// The examples for page code, or for host code, each a function by its index, and a command for each
// of their places that runs the one its args names.
const handlers = (inHost: boolean) => {
  const runs = (example: (typeof examples)[number]) => (inHost ? example.host === true : !example.host && !example.tab);
  const here = (place: string) => (place === 'app') === inHost;
  return [
    `const acmeExamples = {\n${examples.flatMap((example, index) => (runs(example) ? [`${index}: async () => {\n${example.code}\n},`] : [])).join('\n')}\n};`,
    ...examplePlaces.filter(here).map((place) => `cadflow.commands.handle('acme.example.${place}', async (args) => acmeExamples[args.index]());`),
    ...stubs.filter((stub) => here(stub.place)).map((stub) => `cadflow.commands.handle('${stub.id}', async (args) => args);`),
  ].join('\n\n');
};
const page = [tidy, handlers(false)].join('\n\n');
// The examples of host code run in acme's host, as a command in the app place.
const host = handlers(true);

// acme's parts folder, as the person would choose it, and its parts.csv, which the examples read.
const parts = mkdtempSync(join(tmpdir(), 'cadflow-parts-'));
writeFileSync(join(parts, 'parts.csv'), 'bolt,4\nnut,8\n');

// The person's browser, where someone signs in to whatever asks.
const browser = await browserStandIn((asked) => (asked.searchParams.has('redirect_uri') ? answerSignIn(asked, { code: 'acme-code' }) : undefined));
const app = await launchOnshape({
  test: { browser: browser.address },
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
// The run's own workspace, once its tab is known to be there: until then the run takes nothing out.
let home: string | null = null;
let inStudioTab = false;
let inFeatureStudioTab = false;
let inAssemblyTab = false;
// acme's own tab, through DevTools, once an example needs it.
let ownTab: Page | null = null;
let tidied = false;
let skipped = 0;
// Onshape opens another workspace when it cannot load the one asked for: the examples run, and the
// run takes things out, only in its own. This answers the workspace the tab on screen is in.
const inOwnWorkspace = async () => {
  const landed = (await client.call(commandsRun, { id: 'acme.workspace' })).result as string;
  assert.equal(landed, workspaceIdOf(document), `The tab opened the workspace ${landed}, not the run's own in ${document}.`);
  return landed;
};
try {
  await client.call(settingsSet, { id: 'acme.folder', value: parts });
  await client.call(tabsOpen, { url: document });
  keep = (await client.call(commandsRun, { id: 'acme.features' })).result as string[];
  home = await inOwnWorkspace();

  // The Part Studio's examples first, then the Variable Studio's and the Assembly's in their own tabs.
  const order = [...examples.entries()].toSorted(([, a], [, b]) => stage[placeOf(a)] - stage[placeOf(b)]);
  const lastInStudio = order.findLast(([, example]) => placeOf(example) === 'variableStudio')?.[0];
  for (const [index, example] of order) {
    if (stage[placeOf(example)] > 0 && !tidied) {
      // The Part Studio is left as it was before the run moves on.
      console.log(
        `  took out what the examples added to the Part Studio: ${JSON.stringify((await client.call(commandsRun, { id: 'acme.tidy', args: { keep } })).result)}`,
      );
      tidied = true;
    }
    if (placeOf(example) === 'variableStudio' && !inStudioTab) {
      // The run's branch is deleted when it quits, and the Variable Studio with it.
      const studio = (await client.call(commandsRun, { id: 'acme.addStudio' })).result as { elementId: string; name: string };
      await client.call(tabsOpen, { url: elementAddress(document, studio.elementId)! });
      inStudioTab = true;
      await inOwnWorkspace();
      assert.equal((await client.call(commandsRun, { id: 'acme.place' })).result, 'variableStudio');
      console.log(`  opened ${studio.name}, added to the run's branch; the place on screen is a Variable Studio`);
    }
    if (placeOf(example) === 'featureStudio' && !inFeatureStudioTab) {
      const studio = (await client.call(commandsRun, { id: 'acme.addFeatureStudio' })).result as { elementId: string; name: string };
      await client.call(tabsOpen, { url: elementAddress(document, studio.elementId)! });
      inFeatureStudioTab = true;
      await inOwnWorkspace();
      console.log(`  opened ${studio.name}, added to the run's branch`);
    }
    if (placeOf(example) === 'assembly' && !inAssemblyTab) {
      await client.call(tabsOpen, { url: assemblyUrl });
      inAssemblyTab = true;
      await inOwnWorkspace();
      keepInAssembly = (await client.call(commandsRun, { id: 'acme.assemblyItems' })).result as string[];
      // A command for Variable Studios is not offered in an Assembly.
      await assert.rejects(client.call(commandsRun, { id: 'acme.studioVariables' }), { code: 'wrong-place', message: /works in Variable Studios/ });
    }
    if (placeOf(example) === 'tab' && !ownTab) {
      await client.call(commandsRun, { id: 'acme.examples.show' });
      await client.call(commandsRun, { id: 'tabs.toWindow' });
      const tab = await findPage(join(app.run, 'profile'), "acme's own tab", (url) => url.startsWith('cadflow-package://acme/'));
      await poll("cadflow in acme's own tab", () => tab.read<boolean>("typeof cadflow === 'object'"));
      ownTab = tab;
      console.log("  opened acme's own tab in a window of its own");
    }
    if (/(screen\.(pick|ask|takeInput)|files\.pick)\(/.test(example.code)) {
      console.log(`  skipped ${example.where}: it waits on the person`);
      skipped += 1;
      continue;
    }
    const inPlace = (place: string) =>
      poll(
        `the tab on screen back in a ${place} before ${example.where}`,
        async () => {
          // The command waits for Acme to start and Onshape to open the document, so not-available is
          // a fault. A tab that loads again ends the call, which is tried again.
          const answer = await client.call(commandsRun, { id: 'acme.place' }).catch((error: Error & { code?: string }) => {
            throw error.code === 'not-available' ? new Stop(error.message) : error;
          });
          return answer.result === place;
        },
        30_000,
      );
    const run = async (id: string, args?: { index: number }) => {
      try {
        return (await client.call(commandsRun, { id, args })).result;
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
    } else await run(`acme.example.${placeOf(example)}`, { index });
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
    if (index === lastInStudio) {
      saw(`the Variable Studio holds ${JSON.stringify((await client.call(commandsRun, { id: 'acme.studioVariables' })).result)}`);
      const studio = (await client.call(commandsRun, { id: 'acme.studioStep' })).result as Record<
        'before' | 'changed' | 'entries' | 'undone' | 'redone' | 'after' | 'withUse' | 'afterDelete' | 'left',
        string[]
      > & { refused: string | null; deleteRefused: string | null };
      // The row, its type and two expressions: four entries in Onshape's undo list, one Ctrl+Z.
      assert.equal(studio.entries.length, 4, JSON.stringify(studio.entries));
      assert.deepEqual(studio.changed, [...studio.before, '#roundTrip = 4 deg']);
      assert.deepEqual(studio.undone, studio.before, 'One undo took back the whole step.');
      assert.deepEqual(studio.redone, studio.changed, 'One redo put it back.');
      assert.equal(studio.refused, 'rejected');
      assert.deepEqual(studio.after, studio.changed, 'The step Onshape could not build was taken back.');
      assert.equal(studio.deleteRefused, 'rejected');
      assert.deepEqual(studio.afterDelete, studio.withUse, 'The delete of a variable another uses was taken back.');
      assert.deepEqual(studio.left, studio.before);
      saw(
        `a Variable Studio step undid as one: ${JSON.stringify(studio.entries)}; a variable it could not build, and a delete of a variable another uses, were refused and taken back`,
      );
    }
  }
  // The setting.changed examples only registered listeners: a change to a setting calls them.
  const changed = await logMark(client);
  await client.call(settingsSet, { id: 'acme.view', value: 'top' });
  saw(`logged: ${await logLine(client, 'acme.view is now top', changed)}`);
  saw(`${examples.length - skipped} of ${examples.length} examples ran on the scratch document; ${skipped} wait on the person`);
  await app.screenshot('after-examples');
} finally {
  ownTab?.close();
  // An example that failed partway may have left the tab in another workspace, even Main: the tab
  // goes back to the run's own first, and the run takes nothing out anywhere else.
  let atHome = false;
  if (home) {
    try {
      const goHome = { id: 'acme.goHome', args: { home, names: branches } };
      const { left } = await poll(
        "the tab back in the run's workspace",
        async () => (await client.call(commandsRun, goHome)).result as { left: string[] },
        30_000,
      );
      if (left.length > 0) console.log(`  deleted the workspaces examples branched and left: ${JSON.stringify(left)}`);
      atHome = true;
    } catch (error) {
      console.log(`  left the examples' workspaces and what they added: ${(error as Error).message}`);
    }
  }
  // Leaves the Assembly and the Part Studio as they were.
  const cleanup = inAssemblyTab
    ? keepInAssembly
      ? { id: 'acme.assemblyTidy', args: { keep: keepInAssembly } }
      : null
    : tidied || !keep
      ? null
      : { id: 'acme.tidy', args: { keep } };
  if (cleanup && atHome) {
    const left = await client.call(commandsRun, cleanup).catch((error: unknown) => ({ result: String(error) }));
    console.log(`  took out what the examples added: ${JSON.stringify(left.result)}`);
  }
  browser.close();
  await app.quit();
}
