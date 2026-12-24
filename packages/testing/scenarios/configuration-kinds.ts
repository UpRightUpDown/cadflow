// Every kind of configuration input, on the scratch document. A package adds a length, a count, a
// checkbox and text to Part Studio 1 and shows the Part Studio in values of each; is refused a length
// out of its range or written as Onshape cannot read it, and takes expressions; inserts Part 1 into Assembly 1 in values of each, by the inputs' names; and
// sets the instance's configuration again. The branch the run works on is deleted at the end.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { document, assembly, client } = app;
type Configuration = {
  inputs: { id: string; name: string; type: string; units?: string; min?: number; max?: number; default: string | boolean }[];
  values: Record<string, string | boolean>;
};
// Runs code in Acme views' world, in the tab given, and answers what it returns, or the code of the
// error it threw.
const evaluate = (tab: number, code: string) =>
  app.evaluate('acme.views', code, tab).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));
const done = <T>(answer: unknown) => {
  const refused = answer as { code?: unknown; message?: unknown } | null;
  if (typeof refused?.code === 'string') throw new Error(`Refused: ${String(refused.message)}`);
  return answer as T;
};

try {
  const studio = (await client.call(tabsOpen, { url: document })).tab.id;
  const read = async () => done<Configuration>(await evaluate(studio, 'return await cadflow.partStudio.configuration();'));
  const change = async (changes: unknown[]) => evaluate(studio, `return await cadflow.partStudio.change(${JSON.stringify(changes)});`);

  // An input of each kind, as one step. Count starts at 0, which Onshape may leave out of what it sends.
  done(
    await change([
      { addInput: { name: 'Shaft length', type: 'length', default: 4, min: 0.5, max: 48, units: 'inch' } },
      { addInput: { name: 'Count', type: 'integer', default: 0, min: 0, max: 10 } },
      { addInput: { name: 'Chamfered', type: 'checkbox' } },
      { addInput: { name: 'Label', type: 'text', default: 'A' } },
    ]),
  );
  const added = (await read()).inputs.filter((i) => i.type !== 'list');
  assert.deepEqual(added, [
    { id: 'Shaft_length', name: 'Shaft length', type: 'length', units: 'inch', min: 0.5, max: 48, default: '4 in' },
    { id: 'Count', name: 'Count', type: 'integer', units: '', min: 0, max: 10, default: '0' },
    { id: 'Chamfered', name: 'Chamfered', type: 'checkbox', default: false },
    { id: 'Label', name: 'Label', type: 'text', default: 'A' },
  ]);
  saw(`added ${added.map((i) => `${i.name} (${i.type}${i.units ? `, ${i.units}` : ''})`).join(', ')}`);

  // The Part Studio shown in values of each, a length in other units and then as a plain number, by name and by id.
  done(await change([{ configuration: { 'Shaft length': '150 mm', Count: 3, Chamfered: true, Label: 'B' } }]));
  assert.deepEqual((await read()).values, { List_cadflowSize: 'Default', Shaft_length: '150 mm', Count: '3', Chamfered: true, Label: 'B' });
  // As expressions: arithmetic, which Onshape shows as it was given, and a function, which it shows
  // worked out. Set again, it changes nothing.
  for (const [length, shows] of [
    ['3/2 in + 3 in', '3/2 in + 3 in'],
    ['max(1 in, 7 in)', '7 in'],
    ['max(1 in, 7 in)', '7 in'],
    ['sqrt(16 in^2)', '4 in'],
    // One whose digits do not end.
    ['sqrt(2 in^2)', /^1\.41421\d* in$/],
  ] as const) {
    done(await change([{ configuration: { Shaft_length: length } }]));
    const { Shaft_length: held } = (await read()).values;
    if (typeof shows === 'string') assert.equal(held, shows);
    else assert.match(String(held), shows);
    saw(`${length} shows as ${String(held)}`);
  }
  done(await change([{ configuration: { Shaft_length: 6 } }]));
  const shown = (await read()).values;
  assert.equal(shown.Shaft_length, '6 in');
  saw(`shown in ${JSON.stringify(shown)}`);
  await app.screenshot('part-studio-configured');

  // A length out of range, and a checkbox given text, are refused before anything is sent.
  const tooLong = (await change([{ configuration: { Shaft_length: '100 in' } }])) as { code: string; message: string };
  assert.equal(tooLong.code, 'invalid-args', JSON.stringify(tooLong));
  const unreadable = (await change([{ configuration: { Shaft_length: '1 1/2 in' } }])) as { code: string; message: string };
  assert.equal(unreadable.code, 'invalid-args', JSON.stringify(unreadable));
  const notBoolean = (await change([{ configuration: { Chamfered: 'yes' } }])) as { code: string; message: string };
  assert.equal(notBoolean.code, 'invalid-args', JSON.stringify(notBoolean));
  assert.deepEqual((await read()).values, shown);
  saw(`refused: ${tooLong.message} ${unreadable.message} ${notBoolean.message}`);

  // Part 1 into Assembly 1 in values of each kind, by the inputs' names.
  const tab = (await client.call(tabsOpen, { url: assembly })).tab.id;
  const configurationOf = async (instance: string) =>
    done<Configuration>(await evaluate(tab, `return await cadflow.assembly.configuration(${JSON.stringify(instance)});`)).values;
  const insertion = done<{ refs: Record<string, string> }>(
    await evaluate(
      tab,
      `return await cadflow.assembly.change([{ insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'shaft', configuration: { 'Shaft length': '150 mm', Count: 3, Chamfered: true, Label: 'C', Size: 'Large' } } }]);`,
    ),
  );
  const shaft = insertion.refs.shaft!;
  // Onshape keeps an instance's length in meters, read back in the input's own units.
  const inserted = await configurationOf(shaft);
  assert.deepEqual(inserted, { List_cadflowSize: 'Large', Shaft_length: '5.90551181102 in', Count: '3', Chamfered: true, Label: 'C' });
  saw(`inserted in ${JSON.stringify(inserted)}`);

  // The instance set to other values of each kind; the input left out keeps its value.
  done(
    await evaluate(
      tab,
      `return await cadflow.assembly.change([{ configure: ${JSON.stringify(shaft)}, values: { Shaft_length: 5, Count: '4', Chamfered: false, Label: 'D' } }]);`,
    ),
  );
  const configured = await configurationOf(shaft);
  assert.deepEqual(configured, { List_cadflowSize: 'Large', Shaft_length: '5 in', Count: '4', Chamfered: false, Label: 'D' });
  saw(`configured to ${JSON.stringify(configured)}`);
  // An instance holds what an expression comes to.
  for (const [length, comes] of [
    ['3/2 in + 3 in', '4.5 in'],
    ['max(1 in, 7 in)', '7 in'],
    ['sqrt(2 in^2)', '1.41421356237 in'],
  ]) {
    done(await evaluate(tab, `return await cadflow.assembly.change([{ configure: ${JSON.stringify(shaft)}, values: { Shaft_length: '${length}' } }]);`));
    assert.equal((await configurationOf(shaft)).Shaft_length, comes);
  }
  saw('configured by expressions');
  await app.screenshot('instance-configured');
  console.log('configuration-kinds: passed');
} finally {
  await app.quit();
}
