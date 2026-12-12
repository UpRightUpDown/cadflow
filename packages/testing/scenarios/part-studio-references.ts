// A Part Studio reference on the scratch document. The run makes a second Part Studio with a
// Length input (Short, Long) and a block, and a Derived feature in Part Studio 1 that takes its
// parts at Short. A package sets the option the reference takes, passes an input of Part Studio 1
// through to it, takes that off by setting an option again, and is refused an input Onshape cannot
// match. The branch the run works on is deleted at the end, with everything it made.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { onOnshape } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { parseAddress } from '../src/scratch-branch.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { document, client } = app;
const profile = join(app.run, 'profile');
type Input = { id: string; name: string; options?: { id: string; name: string }[] };
type Entry = [kind: 'option' | 'passed through', input: string, value: string | null, passedFrom: string | null];
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
// The tab it runs in: the setup's tabs come and go, so the one on screen is not always the one meant.
let tab: number | undefined;
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', tab, code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
const attempt = (changes: unknown[]) => evaluate(`return await cadflow.partStudio.change(${JSON.stringify(changes)});`);
const change = async (changes: unknown[]) => {
  const answer = (await attempt(changes)) as { code?: string; message?: string };
  if (typeof answer?.code === 'string') throw new Error(`The step ${JSON.stringify(changes)} was refused: ${answer.message}`);
  return answer;
};

// Setting up and reading back go through Onshape's own page in a tab of their own: making a
// Part Studio and pointing a Derived feature at it are what this change leaves to Onshape's dialog.
/* oxlint-disable cadflow/onshape-only-in-toolkit */
const prelude = `
  const wait = async (what, read) => {
    for (const end = Date.now() + 60000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
      try { const value = read(); if (value) return value; } catch {}
    }
    throw new Error('Onshape did not show ' + what + '.');
  };
  const opened = () => window.btTs?.ui?.controller?.documentcontroller?.Controller?.getOpenDocumentController();
  const dc = await wait('the document', () => opened()?.documentModel?.getActiveElement() && opened()?.elementConnection && opened());
  let req; window.webpackChunkNewton.push([[Symbol('setup')], {}, (r) => (req = r)]);
  const id = Object.keys(req.m).find((id) => Function.prototype.toString.call(req.m[id]).includes('getMessageName(){return"ui.GBTUiAddFeatureCall"}'));
  const classes = new Map(); for (const v of Object.values(req(id))) { try { classes.set(new v().getMessageName(), v); } catch {} }
  const make = (n, f = {}) => Object.assign(new (classes.get(n))(), f);
  const element = dc.documentModel.getActiveElement();
  const elementId = element.get('elementId');
  const specs = btTs.elements.featureSpecs.FeatureSpecManager.instance;
`;
// Makes a Derived feature of the parts of `given.source` at one option of its input, before the
// rollback bar, with the messages Onshape's dialog sends: an empty feature, then the Part Studio
// and parts it points at. Onshape passes no input through to a feature added whole.
const derive = `
  const tab = dc.documentModel.getElements().find((e) => e.get('elementId') === given.source);
  const namespace = 'e' + given.source + '::m' + tab.get('microversionId').theId;
  const option = () => make('bsedit.GBTMParameterEnum', { parameterId: given.input, enumName: given.input + '_conf', value: given.option, namespace });
  const filter = make('bsedit.GBTInsertablesFilter', { includeParts: true });
  const answer = await dc.elementConnection.callAndPromise(make('ui.document.GBTUiQueryInsertablesForConfiguration', { elementId, sourceElementId: given.source, configuration: [option()], filter, allowSameElement: false }));
  const part = answer.contents.find((c) => c.partQuery);
  if (!part) throw new Error('The new Part Studio offers no part: ' + JSON.stringify(answer.contents));
  const spec = await wait('the Derived feature spec', () => specs.getFeatureSpec('importDerived', ''));
  const feature = dc.getActiveFeatureListController().createBelScriptFeature(spec);
  const reference = feature.parameters.find((p) => p.parameterId === 'partStudio');
  const insertion = make('diff.GBTTreeEditInsertion');
  element.locationBeforeNode(insertion.location, element.getRollbackBarNodeId());
  insertion.newNode = feature;
  const add = make('ui.GBTUiAddFeatureCall', { elementId, rollbackState: 1, newFeature: make('diff.GBTTreeEditList', { edits: [insertion] }) });
  add.editDescription = 'Insert feature : ';
  await dc.elementConnection.callAndPromise(add);
  // The field numbers are the dialog's: the part query's queries, the namespace, the library data
  // and the configuration.
  const at = (nodeId, childFieldIndex) => make('tree.GBTInsertionLocation', { nodeId, before: false, childFieldIndex });
  const field = (fieldIndex, newValue) => make('diff.GBTTreeEditChangeField', { node: make('tree.GBTNodeReference', { nodeId: reference.nodeId }), fieldIndex, newValue });
  const edits = [
    make('diff.GBTTreeEditInsertion', { location: at(reference.partQuery.nodeId, 606208), newNode: make('bsedit.GBTMIndividualQuery', { queryString: part.partQuery }) }),
    field(9969664, make('tree.GBTFieldValueString', { value: namespace })),
    field(9969666, make('tree.GBTFieldValueObject')),
    make('diff.GBTTreeEditInsertion', { location: at(reference.nodeId, 12402688), newNode: option() }),
  ];
  const specify = make('ui.GBTUiSpecifyFeature', { elementId, featureNodeId: feature.nodeId, featureChange: make('diff.GBTTreeEditList', { edits }) });
  specify.editDescription = 'Change selections : Part Studio';
  await dc.elementConnection.callAndPromise(specify);
  await dc.elementConnection.callAndPromise(make('ui.GBTUiCommit', { elementId, featureNodeId: feature.nodeId, editDescription: 'Insert feature : Derived (scenario setup)' }));
  return feature.featureId;
`;
// Reads the Derived feature `given`.
const read = `
  const node = await wait('the Derived feature', () => element.getNodeModelFromFeatureId(given));
  const reference = node.get('featureMsg').parameters.find((p) => p.parameterId === 'partStudio');
  return { failing: !!node.get('hasRegenError'), entries: reference.configuration.map((c) => [c.getMessageName() === 'bsedit.GBTMParameterConfigured' ? 'passed through' : 'option', c.parameterId, c.value ?? c.values?.[0]?.value?.value ?? null, c.configurationParameterId ?? null]) };
`;
/* oxlint-enable cadflow/onshape-only-in-toolkit */
const inPage = async <T>(url: string, body: string, given: unknown = null) => {
  const answer = await onOnshape(client, profile, (page) => page.read<T>(`(async (given) => { ${prelude} ${body} })(${JSON.stringify(given)})`), url);
  // Closing the setup's tab leaves another on screen.
  if (tab !== undefined) await client.call(tabsSwitch, { id: tab });
  return answer;
};
// The reference's entries as Onshape holds them, one per input of the Part Studio it points at.
const entries = (featureId: string) => inPage<{ entries: Entry[]; failing: boolean }>(document, read, featureId);

try {
  const mark = await logMark(client);
  const partStudio = (await client.call(tabsOpen, { url: document })).tab.id;
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  // A second Part Studio with a Length input and a block.
  const sourceId = await inPage<string>(document, 'return await dc.insertNewBuiltinTab(0, undefined, undefined, true);');
  const { document: documentId, workspace } = parseAddress(document);
  const sourceMark = await logMark(client);
  tab = (await client.call(tabsOpen, { url: `https://cad.onshape.com/documents/${documentId}/w/${workspace}/e/${sourceId}` })).tab.id;
  await logLine(client, 'toolkit: The self-test found everything', sourceMark);
  const made = (await change([
    { addInput: { name: 'Length', options: ['Short', 'Long'], ref: 'length' } },
    { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [0, 0], to: [20, 10] }] } },
    { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '10 mm' } } },
  ])) as { refs: Record<string, string> };
  const length = made.refs.length!;
  const options = ((await evaluate('return await cadflow.partStudio.configuration();')) as { inputs: Input[] }).inputs.find((i) => i.id === length)!.options!;
  const short = options.find((o) => o.name === 'Short')!.id;
  const long = options.find((o) => o.name === 'Long')!.id;
  console.log(`  made a Part Studio with Length ${JSON.stringify(options)} and a block`);

  // Derived 1 in Part Studio 1 takes its parts at Short, as Onshape's dialog makes it.
  tab = partStudio;
  await client.call(tabsSwitch, { id: tab });
  const derived = await inPage<string>(document, derive, { source: sourceId, input: length, option: short });
  assert.deepEqual((await entries(derived)).entries, [['option', length, short, null]]);
  console.log('  Derived 1 takes its parts at Short');
  // cadflow's own tab hears of the feature a moment after the setup's tab makes it.
  for (const end = Date.now() + 30_000; ; await new Promise((resolve) => setTimeout(resolve, 250))) {
    const features = (await evaluate('return await cadflow.partStudio.features();')) as { id: string; state: string }[];
    if (features.some((f) => f.id === derived && f.state === 'ok')) break;
    if (Date.now() > end) throw new Error(`Part Studio 1 does not show the Derived feature: ${JSON.stringify(features)}.`);
  }

  // The package sets Long.
  await change([{ edit: derived, parameters: { partStudio: { [length]: long } } }]);
  const atLong = await entries(derived);
  assert.deepEqual(atLong, { failing: false, entries: [['option', length, long, null]] });
  console.log('  set to Long, and the Derived feature builds');
  await app.screenshot('long');

  // An input of Part Studio 1 named Length, passed through to Derived 1.
  const host = ((await change([{ addInput: { name: 'Length', options: ['Short', 'Long'], ref: 'host' } }])) as { refs: Record<string, string> }).refs.host!;
  await change([{ passThrough: host, to: derived }]);
  const through = await entries(derived);
  assert.equal(through.failing, false);
  assert.deepEqual(through.entries.map(([kind, input, , from]) => [kind, input, from]), [['passed through', length, host]]);
  console.log(`  Length passed through: ${JSON.stringify(through.entries)}`);
  await app.screenshot('passed-through');

  // Setting an option again takes the pass-through off.
  await change([{ edit: derived, parameters: { partStudio: { [length]: short } } }]);
  assert.deepEqual(await entries(derived), { failing: false, entries: [['option', length, short, null]] });
  console.log('  set to Short again, which takes the pass-through off');

  // An input whose options the other Part Studio's Length lacks is refused in Onshape's words.
  await change([{ deleteInput: host }]);
  const refused = (await attempt([{ addInput: { name: 'Length', options: ['Tiny'], ref: 'odd' } }, { passThrough: 'odd', to: derived }])) as { code: string; message: string };
  assert.equal(refused.code, 'rejected', JSON.stringify(refused));
  assert.deepEqual((await entries(derived)).entries, [['option', length, short, null]]);
  console.log(`  refused: ${refused.message}`);
  console.log('part-studio-references: passed');
} finally {
  await app.quit();
}
