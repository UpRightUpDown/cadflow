// Changing the model by the names Onshape shows, on the scratch document: its Part Studio has
// Part 1, and its Assembly starts empty. A package adds a block, then edits, renames, suppresses,
// colours, hides and reads it by name only. In the Assembly it inserts Part 1 twice by the Part
// Studio's tab name and the part's name, mates them, then renames, edits, suppresses, fixes and hides
// the instances, mate and connector by name, and changes the Part Studio from there by its tab's
// name. A name nothing has, or two things have, is refused with not-found and what is there.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { document, assembly } = app;
const { client } = app;
// Runs code in Acme views' world and answers what it returns, or the code and message of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
const change = async (place: 'partStudio' | 'assembly', changes: unknown[], options?: unknown) => evaluate(`await cadflow.${place}.change(${JSON.stringify(changes)}${options ? `, ${JSON.stringify(options)}` : ''}); return 'done';`);
const open = async (url: string) => {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
};
type Feature = { id: string; name: string; state: string };
type Part = { id: string; name: string; color: string | null; hidden: boolean };
type Named = { id: string; name: string; hidden: boolean };
type Tree = { instances: (Named & { fixed: boolean; suppressed: boolean })[]; mates: (Named & { type: string; state: string })[]; connectors: (Named & { state: string })[] };
const features = async () => (await evaluate('return await cadflow.partStudio.features();')) as Feature[];
const parts = async () => (await evaluate('return await cadflow.partStudio.parts();')) as Part[];
const tree = async () => (await evaluate('return await cadflow.assembly.tree();')) as Tree;
const named = <T extends { name: string }>(list: T[], name: string) => list.find((item) => item.name === name) ?? assert.fail(`Nothing is named ${name}: ${list.map((item) => item.name).join(', ')}`);

try {
  await open(document);
  // A Part Studio's feature list is empty for a moment after its tab opens.
  await poll(() => 'the Part Studio showing its features', async () => (await features()).length > 0, 15_000);
  const { elementName: studio } = (await evaluate('return await cadflow.document.info();')) as { elementName: string };

  // A block, which the step names by the refs it gives; from here on, only names.
  assert.equal(
    await change('partStudio', [
      { sketch: { on: { plane: 'top' }, ref: 'outline', name: 'Names outline', entities: [{ rectangle: 'r', from: [60, 0], to: [80, 20] }] } },
      { add: { type: 'extrude', name: 'Names block', parameters: { entities: [{ sketchRegions: 'outline' }], depth: '10 mm' } } },
    ]),
    'done',
  );
  const block = (await parts()).find((part) => part.name !== 'Part 1')!.name;

  // Edited, renamed and coloured by the names the feature list and the parts list show.
  assert.equal(
    await change('partStudio', [
      { edit: 'Names block', parameters: { depth: '15 mm', endBound: 'Blind' } },
      { rename: 'Names block', name: 'Names tall block' },
      { part: block, name: 'Names part', color: '#e63c3c' },
    ]),
    'done',
  );
  const tall = (await evaluate("return await cadflow.partStudio.feature('Names tall block');")) as { parameters: Record<string, unknown> };
  assert.equal(tall.parameters.depth, '15 mm');
  assert.equal(named(await parts(), 'Names part').color, '#e63c3c');
  // Mass properties take the part by name too: the block is 20 by 20 by 15 mm.
  assert.equal(((await evaluate("return await cadflow.partStudio.massProperties(['Names part']);")) as { volume: number }).volume, 6000);
  console.log(`  ${block} became Names part, and Names block became Names tall block, 15 mm deep`);

  // Suppressed and back, and the part hidden for everyone and in the view alone, by name.
  assert.equal(await change('partStudio', [{ suppress: 'Names tall block' }]), 'done');
  assert.equal(named(await features(), 'Names tall block').state, 'suppressed');
  await app.screenshot('part-studio-suppressed-by-name');
  // Names are read when a step starts, so the part the unsuppressed block makes is named in the next.
  assert.equal(await change('partStudio', [{ unsuppress: 'Names tall block' }]), 'done');
  assert.notEqual(named(await features(), 'Names tall block').state, 'suppressed');
  assert.equal(await change('partStudio', [{ part: 'Names part', hidden: true }]), 'done');
  assert.equal(named(await parts(), 'Names part').hidden, true);
  assert.equal(await change('partStudio', [{ part: 'Names part', hidden: false }]), 'done');
  assert.equal(await evaluate("return (await cadflow.view.setPartLook('Names part', { opacity: 0.3 })) ?? null;"), null);
  await app.screenshot('part-studio-look-by-name');
  assert.equal(await evaluate("return (await cadflow.view.setPartLook('Names part', null)) ?? null;"), null);

  // A name nothing has, and one two features have, are refused with what is there, and nothing is sent.
  const nothing = (await change('partStudio', [{ suppress: 'Names nothing' }])) as { code: string; message: string };
  assert.equal(nothing.code, 'not-found');
  assert.match(nothing.message, /no feature or folder named Names nothing\. Its features and folders are .*Names tall block/);
  assert.equal(await change('partStudio', [{ rename: 'Names outline', name: 'Names tall block' }]), 'done');
  const twice = (await change('partStudio', [{ suppress: 'Names tall block' }])) as { code: string; message: string };
  assert.equal(twice.code, 'not-found');
  assert.match(twice.message, /has 2 features and folders named Names tall block: give its id, one of/);
  assert.equal((await features()).filter((feature) => feature.state === 'suppressed').length, 0);
  console.log(`  refused: ${nothing.message} / ${twice.message}`);

  await open(assembly);
  assert.deepEqual((await tree()).instances, [], 'The scratch Assembly must start empty.');
  // Part 1 twice from the Part Studio by its tab's name, fastened, and a connector on the base.
  assert.equal(
    await change('assembly', [
      { insert: { from: studio, part: 'Part 1', ref: 'base' } },
      { insert: { from: studio, part: 'Part 1', ref: 'top', at: [0, 0, 60] } },
      { mate: { type: 'fastened', between: [{ origin: 'top' }, { origin: 'base' }], name: 'Names mate' } },
      { connector: { on: 'base', name: 'Names connector', offset: [0, 0, 25] } },
    ]),
    'done',
  );
  const [base, top] = (await tree()).instances.map((instance) => instance.name);
  assert.deepEqual([base, top], ['Part 1 <1>', 'Part 1 <2>']);

  // Renamed, turned into a revolute, fixed, hidden and suppressed, by the names the tree shows.
  assert.equal(
    await change('assembly', [
      { rename: 'Names mate', name: 'Names hinge' },
      { edit: 'Names mate', settings: { type: 'revolute' } },
      { fix: base },
      { hide: top },
      { hide: 'Names connector' },
      // The name the mate had when the step started.
      { hide: 'Names mate' },
    ]),
    'done',
  );
  let now = await tree();
  assert.deepEqual([named(now.instances, base!).fixed, named(now.instances, top!).hidden, named(now.connectors, 'Names connector').hidden, named(now.mates, 'Names hinge').hidden], [true, true, true, true]);
  assert.equal(((await evaluate("return await cadflow.assembly.mate('Names hinge');")) as { type: string }).type, 'revolute');
  await app.screenshot('assembly-hidden-by-name');
  assert.equal(await change('assembly', [{ show: top }, { show: 'Names connector' }, { show: 'Names hinge' }, { suppress: 'Names hinge' }, { suppress: 'Names connector' }]), 'done');
  now = await tree();
  await app.screenshot('assembly-suppressed-by-name');
  assert.deepEqual([named(now.instances, top!).hidden, named(now.connectors, 'Names connector').hidden, named(now.mates, 'Names hinge').state, named(now.connectors, 'Names connector').state], [false, false, 'suppressed', 'suppressed']);
  assert.equal(((await evaluate("return await cadflow.assembly.mateValues('Names hinge');")) as { code: string }).code, 'rejected');
  assert.equal(await change('assembly', [{ unsuppress: 'Names hinge' }, { unsuppress: 'Names connector' }, { unfix: base }]), 'done');
  now = await tree();
  assert.notEqual(named(now.mates, 'Names hinge').state, 'suppressed');
  assert.notEqual(named(now.connectors, 'Names connector').state, 'suppressed');
  console.log(`  ${base}, ${top}, Names hinge and Names connector changed by name`);

  // The view takes them by name too. A name it could not take would come back as the error.
  assert.equal(await evaluate("return (await cadflow.view.setPartLook('Names connector', { hidden: true })) ?? null;"), null);
  await app.screenshot('assembly-look-by-name');
  assert.equal(await evaluate("return (await cadflow.view.setPartLook('Names connector', null)) ?? null;"), null);
  assert.equal(await evaluate(`return (await cadflow.view.highlight([${JSON.stringify(top)}])) ?? null;`), null);
  await app.screenshot('assembly-highlight-by-name');
  await evaluate('await cadflow.view.highlight([]); return null;');

  // An instance that is not there is refused with the ones that are.
  const missing = (await change('assembly', [{ hide: 'Part 1 <3>' }])) as { code: string; message: string };
  assert.equal(missing.code, 'not-found');
  assert.match(missing.message, /no instance, mate or mate connector named Part 1 <3>\. Its .* are Part 1 <1>, Part 1 <2>/);

  // The tabs by name and kind, and where each instance comes from: Part 1 of this workspace, named by
  // its tab, and Part 1 of the version the branch was made from, whose ids differ only in the
  // version. The Bill of Materials tells them apart the same way.
  const tabs = (await evaluate('return await cadflow.document.tabs();')) as { elementId: string; name: string; type: string }[];
  const studioTab = named(tabs, studio);
  assert.deepEqual([studioTab.type, named(tabs, ((await evaluate('return await cadflow.document.info();')) as { elementName: string }).elementName).type], ['partStudio', 'assembly']);
  const documentId = /\/documents\/(\w+)/.exec(assembly)![1]!;
  const from = { documentId, versionId: app.startVersion, elementId: studioTab.elementId };
  assert.equal(await change('assembly', [{ insert: { from, part: 'Part 1', configuration: { List_cadflowSize: 'Large' }, ref: 'old', at: [0, 0, 120] } }]), 'done');
  type Source = { documentId: string; versionId: string; elementId: string; tab: string | null; partId: string };
  const sources = ((await evaluate('return (await cadflow.assembly.tree()).instances;')) as { name: string; source: Source }[]).map((instance) => instance.source);
  const here = sources[0]!;
  assert.ok(here.partId);
  assert.deepEqual(here, { documentId, versionId: '', elementId: studioTab.elementId, tab: studio, partId: here.partId });
  const old = { ...here, versionId: app.startVersion, tab: null };
  assert.deepEqual(sources, [here, here, old]);
  const rows = (await evaluate('return await cadflow.assembly.billOfMaterials();')) as { source: Source & { configuration: string } }[];
  // JSON leaves the configuration out, so a row reads as an instance's source.
  const listed = rows.map(({ source }) => JSON.stringify({ ...source, configuration: undefined })).toSorted();
  assert.deepEqual(listed, [JSON.stringify(here), JSON.stringify(old)].toSorted());
  console.log(`  ${tabs.map((tab) => `${tab.name} (${tab.type})`).join(', ')}; instances from ${JSON.stringify(here)} and ${JSON.stringify(old)}, as the Bill of Materials says`);

  // The Part Studio changed from the Assembly, by its tab's name.
  assert.equal(await change('partStudio', [{ part: 'Names part', name: 'Names part from afar' }], { tab: studio }), 'done');
  await open(document);
  named(await parts(), 'Names part from afar');
  console.log(`  ${studio} changed from the Assembly by its tab's name`);
} finally {
  await app.quit();
}
