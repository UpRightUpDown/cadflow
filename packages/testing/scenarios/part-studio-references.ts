// A Part Studio reference on the scratch document. The branch starts with Part Studio 2, which has a
// Length list (Short, Long), a Width length, a Hollow checkbox, a Mark text and a block, and Part
// Studio 3, whose Derived 1 takes Part Studio 2's parts at Short, as Onshape's Derived dialog made
// it. A package sets the value of each input the reference takes, passes inputs of Part Studio 3
// through to it, takes that off by setting values again, and is refused an input Onshape cannot
// match. The branch the run works on is deleted at the end, with everything it made.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsClose, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { elementAddress } from '@cadflow/toolkit/onshape-address';
import { onOnshape } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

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
// The tab it runs in: the scenario opens each Part Studio in a tab of its own, and reading opens another.
let tab: number | undefined;
const evaluate = (code: string) =>
  app.evaluate('acme.views', code, tab).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));
const attempt = (changes: unknown[]) => evaluate(`return await cadflow.partStudio.change(${JSON.stringify(changes)});`);
const change = async (changes: unknown[]) => {
  const answer = (await attempt(changes)) as { code?: string; message?: string };
  if (typeof answer?.code === 'string') throw new Error(`The step ${JSON.stringify(changes)} was refused: ${answer.message}`);
  return answer;
};

// The Derived feature's reference as Onshape holds it, read in Onshape's page in a tab of its own:
// no api reads a reference's values or which inputs it passes through.
// oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- no api reads a reference's values or what it passes through
const read = `
  const element = window.btTs?.ui?.controller?.documentcontroller?.Controller?.getOpenDocumentController()?.documentModel?.getActiveElement();
  const node = element?.getNodeModelFromFeatureId(given);
  if (!node) return null;
  const reference = node.get('featureMsg').parameters.find((p) => p.parameterId === 'partStudio');
  const valueOf = (c) => (c?.getMessageName() === 'bsedit.GBTMParameterQuantity' ? c.expression : (c?.value ?? null));
  // A list or a checkbox passed through names the input; a quantity or text is an expression of it.
  const through = (c) => c.getMessageName() === 'bsedit.GBTMParameterQuantity' && c.expression.startsWith('#');
  return { failing: !!node.get('hasRegenError'), entries: reference.configuration.map((c) =>
    c.getMessageName() === 'bsedit.GBTMParameterConfigured' ? ['passed through', c.parameterId, valueOf(c.values?.[0]?.value), c.configurationParameterId]
    : through(c) ? ['passed through', c.parameterId, null, c.expression.slice(1)]
    : ['value', c.parameterId, valueOf(c), null]) };
`;
// The reference's entries as Onshape holds them, one per input of the Part Studio it points at.
const entries = async (featureId: string) => {
  const answer = await onOnshape(
    client,
    profile,
    (page) =>
      poll('Onshape to show the Derived feature', () =>
        page.read<{ entries: Entry[]; failing: boolean } | null>(`((given) => { ${read} })(${JSON.stringify(featureId)})`),
      ),
    studio3,
  );
  // Closing the reading tab leaves another on screen.
  if (tab !== undefined) await client.call(tabsSwitch, { id: tab });
  return answer;
};
// The tab of the run's branch with the id `elementId`.
const at = (elementId: string) => elementAddress(document, elementId)!;
// The address of Part Studio 3, which holds Derived 1.
let studio3 = '';

try {
  // Part Studio 2 of the version the branch starts from, with an input of each kind and a block,
  // and Part Studio 3, whose Derived 1 takes its parts at Short and the defaults.
  tab = (await client.call(tabsOpen, { url: document })).tab.id;
  const tabs = (await evaluate('return await cadflow.document.tabs();')) as { elementId: string; name: string }[];
  const tabNamed = (name: string) => tabs.find((each) => each.name === name)?.elementId ?? assert.fail(`The branch has no ${name}: ${JSON.stringify(tabs)}`);
  await client.call(tabsClose, { id: tab });
  tab = (await client.call(tabsOpen, { url: at(tabNamed('Part Studio 2')) })).tab.id;
  // Onshape may answer no configuration until the Part Studio has loaded it.
  const lengthInput = async () =>
    ((await evaluate('return await cadflow.partStudio.configuration();')) as { inputs?: Input[] }).inputs?.find((i) => i.name === 'Length');
  const { id: length, options } = (await poll('Part Studio 2 to show Length', lengthInput, 30_000)) as Required<Input>;
  const short = options.find((o) => o.name === 'Short')!.id;
  const long = options.find((o) => o.name === 'Long')!.id;
  saw(`Part Studio 2 has Length ${JSON.stringify(options)}, Width, Hollow and Mark`);

  studio3 = at(tabNamed('Part Studio 3'));
  await client.call(tabsClose, { id: tab });
  tab = (await client.call(tabsOpen, { url: studio3 })).tab.id;
  const features = () => evaluate('return await cadflow.partStudio.features();') as Promise<{ id: string; name: string; state: string }[]>;
  const derived = (
    await poll('Part Studio 3 to show Derived 1', async () => (await features()).find((f) => f.name === 'Derived 1' && f.state === 'ok'), 30_000)
  ).id;
  const start: Entry[] = [
    ['value', length, short, null],
    ['value', 'Width', '20 mm', null],
    ['value', 'Hollow', false, null],
    ['value', 'Mark', 'A', null],
  ];
  assert.deepEqual((await entries(derived)).entries, start);
  saw('Derived 1 takes its parts at Short and the defaults');

  // The package sets a value of each kind: Long, a width in inches, Hollow and Mark B.
  await change([{ edit: derived, parameters: { partStudio: { [length]: long, Width: '1.5 in', Hollow: true, Mark: 'B' } } }]);
  const set: Entry[] = [
    ['value', length, long, null],
    ['value', 'Width', '1.5 in', null],
    ['value', 'Hollow', true, null],
    ['value', 'Mark', 'B', null],
  ];
  assert.deepEqual(await entries(derived), { failing: false, entries: set });
  // A number is in the input's own units.
  await change([{ edit: derived, parameters: { partStudio: { Width: 30 } } }]);
  set[1] = ['value', 'Width', '30 mm', null];
  assert.deepEqual(await entries(derived), { failing: false, entries: set });
  saw(`set to ${JSON.stringify(set.map(([, input, value]) => [input, value]))}, and the Derived feature builds`);
  await app.screenshot('long');

  // Inputs of Part Studio 3 of each kind, of the same names, passed through to Derived 1.
  const host = (
    (await change([
      { addInput: { name: 'Length', options: ['Short', 'Long'], ref: 'host' } },
      { addInput: { name: 'Width', type: 'length', default: 40, min: 5, max: 100, ref: 'width' } },
      { addInput: { name: 'Hollow', type: 'checkbox', ref: 'hollow' } },
      { addInput: { name: 'Mark', type: 'text', default: 'C', ref: 'mark' } },
    ])) as { refs: Record<string, string> }
  ).refs;
  await change(['host', 'width', 'hollow', 'mark'].map((ref) => ({ passThrough: host[ref]!, to: derived })));
  const through = await entries(derived);
  assert.equal(through.failing, false);
  assert.deepEqual(
    through.entries.map(([kind, input, , from]) => [kind, input, from]),
    [
      ['passed through', length, host.host],
      ['passed through', 'Width', host.width],
      ['passed through', 'Hollow', host.hollow],
      ['passed through', 'Mark', host.mark],
    ],
  );
  saw(`every input passed through: ${JSON.stringify(through.entries)}`);
  await app.screenshot('passed-through');

  // Setting values again takes the pass-through off; here by the other Part Studio's names.
  await change([{ edit: derived, parameters: { partStudio: { Length: 'Short', Width: '20 mm', Hollow: true, Mark: 'B' } } }]);
  assert.deepEqual(await entries(derived), { failing: false, entries: [['value', length, short, null], ['value', 'Width', '20 mm', null], set[2]!, set[3]!] });
  saw('set to Short, 20 mm, Hollow and B again by name, which takes the pass-through off');

  // A variable the same step adds, first in the list, sets an input of the reference and of an insert.
  const variable = { add: { type: 'assignVariable', ref: 'w', parameters: { name: 'w', lengthValue: '25 mm' } } };
  const made = (await change([
    variable,
    { move: 'w', after: null },
    { edit: derived, parameters: { partStudio: { Width: '#w' } } },
    { insert: { from: 'Part Studio 2', configuration: { Width: '#w' }, ref: 'copy' } },
  ])) as { refs: Record<string, string> };
  for (const id of [derived, made.refs.copy!]) {
    const { failing, entries: held } = await entries(id);
    assert.equal(failing, false);
    assert.deepEqual(held[1], ['passed through', 'Width', null, 'w']);
  }
  saw('a variable added in the same step sets the Width of Derived 1 and of a new insert, and both build');
  await change([{ edit: derived, parameters: { partStudio: { Width: '20 mm' } } }, { delete: made.refs.copy! }, { delete: made.refs.w! }]);

  // A number out of the other Part Studio's range is refused before anything is sent.
  const far = (await attempt([{ edit: derived, parameters: { partStudio: { Width: '500 mm' } } }])) as { code: string; message: string };
  assert.equal(far.code, 'invalid-args', JSON.stringify(far));
  assert.deepEqual((await entries(derived)).entries[1], ['value', 'Width', '20 mm', null]);
  saw(`refused out of range: ${far.message}`);

  // A value of the wrong kind is refused before anything is sent.
  const wrong = (await attempt([{ edit: derived, parameters: { partStudio: { Hollow: 'yes' } } }])) as { code: string; message: string };
  assert.equal(wrong.code, 'invalid-args', JSON.stringify(wrong));
  saw(`refused: ${wrong.message}`);

  // An input whose options the other Part Studio's Length lacks is refused in Onshape's words.
  await change([{ deleteInput: host.host! }]);
  const refused = (await attempt([{ addInput: { name: 'Length', options: ['Tiny'], ref: 'odd' } }, { passThrough: 'odd', to: derived }])) as {
    code: string;
    message: string;
  };
  assert.equal(refused.code, 'rejected', JSON.stringify(refused));
  assert.equal((await entries(derived)).entries[0]![0], 'value');
  saw(`refused: ${refused.message}`);
  console.log('part-studio-references: passed');
} finally {
  await app.quit();
}
