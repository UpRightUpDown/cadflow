// A Part Studio reference on the scratch document. The run makes a second Part Studio with a
// Length list (Short, Long), a Width length, a Hollow checkbox, a Mark text and a block, and a
// Derived feature in Part Studio 1 that takes its parts at Short. A package sets the value of each
// input the reference takes, passes inputs of Part Studio 1 through to it, takes that off by setting
// values again, and is refused an input Onshape cannot match. The branch the run works on is
// deleted at the end, with everything it made.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { onOnshape } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';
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
type Entry = [kind: 'value' | 'passed through', input: string, value: string | boolean | null, passedFrom: string | null];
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
/* oxlint-disable cadflow/onshape-only-in-toolkit -- the setup does in Onshape's page what this change leaves to Onshape's own dialog */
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
// Makes a Derived feature of the parts of `given.source` at a value of each of its inputs, before
// the rollback bar, with the messages Onshape's dialog sends: an empty feature, then the Part Studio
// and parts it points at. Onshape passes no input through to a feature added whole.
const derive = `
  const tab = dc.documentModel.getElements().find((e) => e.get('elementId') === given.source);
  const namespace = 'e' + given.source + '::m' + tab.get('microversionId').theId;
  const values = () => given.values.map(([kind, parameterId, value, units]) =>
    kind === 'list' ? make('bsedit.GBTMParameterEnum', { parameterId, enumName: parameterId + '_conf', value, namespace })
    : kind === 'quantity' ? make('bsedit.GBTMParameterQuantity', { parameterId, units, expression: value })
    : make(kind === 'checkbox' ? 'bsedit.GBTMParameterBoolean' : 'bsedit.GBTMParameterString', { parameterId, value }));
  const filter = make('bsedit.GBTInsertablesFilter', { includeParts: true });
  const answer = await dc.elementConnection.callAndPromise(make('ui.document.GBTUiQueryInsertablesForConfiguration', { elementId, sourceElementId: given.source, configuration: values(), filter, allowSameElement: false }));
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
    ...values().map((newNode) => make('diff.GBTTreeEditInsertion', { location: at(reference.nodeId, 12402688), newNode })),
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
  const valueOf = (c) => (c?.getMessageName() === 'bsedit.GBTMParameterQuantity' ? c.expression : (c?.value ?? null));
  // A list or a checkbox passed through names the input; a quantity or text is an expression of it.
  const through = (c) => c.getMessageName() === 'bsedit.GBTMParameterQuantity' && c.expression.startsWith('#');
  return { failing: !!node.get('hasRegenError'), entries: reference.configuration.map((c) =>
    c.getMessageName() === 'bsedit.GBTMParameterConfigured' ? ['passed through', c.parameterId, valueOf(c.values?.[0]?.value), c.configurationParameterId]
    : through(c) ? ['passed through', c.parameterId, null, c.expression.slice(1)]
    : ['value', c.parameterId, valueOf(c), null]) };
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

  // A second Part Studio with an input of each kind and a block.
  const sourceId = await inPage<string>(document, 'return await dc.insertNewBuiltinTab(0, undefined, undefined, true);');
  const { document: documentId, workspace } = parseAddress(document);
  const sourceMark = await logMark(client);
  tab = (await client.call(tabsOpen, { url: `https://cad.onshape.com/documents/${documentId}/w/${workspace}/e/${sourceId}` })).tab.id;
  await logLine(client, 'toolkit: The self-test found everything', sourceMark);
  const made = (await change([
    { addInput: { name: 'Length', options: ['Short', 'Long'], ref: 'length' } },
    { addInput: { name: 'Width', type: 'length', default: 20, min: 5, max: 100 } },
    { addInput: { name: 'Hollow', type: 'checkbox' } },
    { addInput: { name: 'Mark', type: 'text', default: 'A' } },
    { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [0, 0], to: [20, 10] }] } },
    { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '10 mm' } } },
  ])) as { refs: Record<string, string> };
  const length = made.refs.length!;
  const options = ((await evaluate('return await cadflow.partStudio.configuration();')) as { inputs: Input[] }).inputs.find((i) => i.id === length)!.options!;
  const short = options.find((o) => o.name === 'Short')!.id;
  const long = options.find((o) => o.name === 'Long')!.id;
  console.log(`  made a Part Studio with Length ${JSON.stringify(options)}, Width, Hollow, Mark and a block`);

  // Derived 1 in Part Studio 1 takes its parts at Short and the defaults, as Onshape's dialog makes it.
  tab = partStudio;
  await client.call(tabsSwitch, { id: tab });
  const values = [['list', length, short], ['quantity', 'Width', '20 mm', 'millimeter'], ['checkbox', 'Hollow', false], ['text', 'Mark', 'A']];
  const derived = await inPage<string>(document, derive, { source: sourceId, values });
  const start: Entry[] = [['value', length, short, null], ['value', 'Width', '20 mm', null], ['value', 'Hollow', false, null], ['value', 'Mark', 'A', null]];
  assert.deepEqual((await entries(derived)).entries, start);
  console.log('  Derived 1 takes its parts at Short and the defaults');
  // cadflow's own tab hears of the feature a moment after the setup's tab makes it.
  await poll('Part Studio 1 to show the Derived feature', async () => ((await evaluate('return await cadflow.partStudio.features();')) as { id: string; state: string }[]).some((f) => f.id === derived && f.state === 'ok'), 30_000);

  // The package sets a value of each kind: Long, a width in inches, Hollow and Mark B.
  await change([{ edit: derived, parameters: { partStudio: { [length]: long, Width: '1.5 in', Hollow: true, Mark: 'B' } } }]);
  const set: Entry[] = [['value', length, long, null], ['value', 'Width', '1.5 in', null], ['value', 'Hollow', true, null], ['value', 'Mark', 'B', null]];
  assert.deepEqual(await entries(derived), { failing: false, entries: set });
  // A number is in the input's own units.
  await change([{ edit: derived, parameters: { partStudio: { Width: 30 } } }]);
  set[1] = ['value', 'Width', '30 mm', null];
  assert.deepEqual(await entries(derived), { failing: false, entries: set });
  console.log(`  set to ${JSON.stringify(set.map(([, input, value]) => [input, value]))}, and the Derived feature builds`);
  await app.screenshot('long');

  // Inputs of Part Studio 1 of each kind, of the same names, passed through to Derived 1.
  const host = ((await change([
    { addInput: { name: 'Length', options: ['Short', 'Long'], ref: 'host' } },
    { addInput: { name: 'Width', type: 'length', default: 40, min: 5, max: 100, ref: 'width' } },
    { addInput: { name: 'Hollow', type: 'checkbox', ref: 'hollow' } },
    { addInput: { name: 'Mark', type: 'text', default: 'C', ref: 'mark' } },
  ])) as { refs: Record<string, string> }).refs;
  await change(['host', 'width', 'hollow', 'mark'].map((ref) => ({ passThrough: host[ref]!, to: derived })));
  const through = await entries(derived);
  assert.equal(through.failing, false);
  assert.deepEqual(through.entries.map(([kind, input, , from]) => [kind, input, from]), [['passed through', length, host.host], ['passed through', 'Width', host.width], ['passed through', 'Hollow', host.hollow], ['passed through', 'Mark', host.mark]]);
  console.log(`  every input passed through: ${JSON.stringify(through.entries)}`);
  await app.screenshot('passed-through');

  // Setting values again takes the pass-through off; here by the other Part Studio's names.
  await change([{ edit: derived, parameters: { partStudio: { Length: 'Short', Width: '20 mm', Hollow: true, Mark: 'B' } } }]);
  assert.deepEqual(await entries(derived), { failing: false, entries: [['value', length, short, null], ['value', 'Width', '20 mm', null], set[2]!, set[3]!] });
  console.log('  set to Short, 20 mm, Hollow and B again by name, which takes the pass-through off');

  // A number out of the other Part Studio's range is refused before anything is sent.
  const far = (await attempt([{ edit: derived, parameters: { partStudio: { Width: '500 mm' } } }])) as { code: string; message: string };
  assert.equal(far.code, 'invalid-args', JSON.stringify(far));
  assert.deepEqual((await entries(derived)).entries[1], ['value', 'Width', '20 mm', null]);
  console.log(`  refused out of range: ${far.message}`);

  // A value of the wrong kind is refused before anything is sent.
  const wrong = (await attempt([{ edit: derived, parameters: { partStudio: { Hollow: 'yes' } } }])) as { code: string; message: string };
  assert.equal(wrong.code, 'invalid-args', JSON.stringify(wrong));
  console.log(`  refused: ${wrong.message}`);

  // An input whose options the other Part Studio's Length lacks is refused in Onshape's words.
  await change([{ deleteInput: host.host! }]);
  const refused = (await attempt([{ addInput: { name: 'Length', options: ['Tiny'], ref: 'odd' } }, { passThrough: 'odd', to: derived }])) as { code: string; message: string };
  assert.equal(refused.code, 'rejected', JSON.stringify(refused));
  assert.equal((await entries(derived)).entries[0]![0], 'value');
  console.log(`  refused: ${refused.message}`);
  console.log('part-studio-references: passed');
} finally {
  await app.quit();
}
