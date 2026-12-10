// A Part Studio's configuration and the kinds of value beyond plain ones, on the scratch document.
// A package lists what the Part Studio offers; adds a Size input with two options, adds a third and
// shows it, as one step; renames and deletes it; and mirrors a block of its own by a feature list.
// The run leaves the Part Studio as it found it.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.views'],
  files: {
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { client } = app;
type Input = { id: string; name: string; options?: { id: string; name: string }[] };
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
const inputs = async () => ((await evaluate('return await cadflow.partStudio.configuration();')) as { inputs: Input[] }).inputs;
let input: string | null = null;
let made: string[] = [];

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const types = (await evaluate('return await cadflow.partStudio.featureTypes();')) as { type: string; parameters: { id: string; kind: string }[] }[];
  const kinds = (type: string) => Object.fromEntries(types.find((t) => t.type === type)!.parameters.map((p) => [p.id, p.kind]));
  assert.equal(kinds('mirror').instanceFunction, 'features');
  assert.equal(kinds('hole').ansiHoleTableEx, 'lookup');
  assert.equal(kinds('fillet').pointOnEdgeSettings, 'list');
  console.log(`  ${types.length} kinds of feature, among them mirror's feature list, hole's lookup table and fillet's array`);

  const before = await inputs();
  const step = (await evaluate(
    "return await cadflow.partStudio.change([{ addInput: { name: 'Size', options: ['Small', 'Extra large'], ref: 'size' } }, { addOption: 'size', name: 'Huge' }, { configuration: { size: 'Huge' } }]);",
  )) as { refs: Record<string, string> };
  input = step.refs.size!;
  const size = (await inputs()).find((i) => i.id === input);
  assert.deepEqual(size?.options?.map((o) => o.name), ['Small', 'Extra large', 'Huge']);
  const { values } = (await evaluate('return await cadflow.partStudio.configuration();')) as { values: Record<string, string> };
  assert.equal(values[input], 'Huge');
  console.log(`  Size added with ${JSON.stringify(size?.options)}, showing Huge`);
  await evaluate(`return await cadflow.partStudio.change([{ renameInput: '${input}', name: 'Length' }]);`);
  assert.equal((await inputs()).find((i) => i.id === input)?.name, 'Length');
  await evaluate(`return await cadflow.partStudio.change([{ deleteInput: '${input}' }]);`);
  assert.deepEqual(await inputs(), before);
  input = null;
  console.log('  renamed to Length, then deleted');

  const mirrored = (await evaluate(
    "return await cadflow.partStudio.change([{ sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [60, 60], to: [80, 75] }] } }, { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '10 mm' } } }, { add: { type: 'mirror', ref: 'mirror', parameters: { patternType: 'FEATURE', instanceFunction: [{ feature: 'block' }], mirrorPlane: [{ plane: 'right' }] } } }]);",
  )) as { added: string[]; refs: Record<string, string> };
  made = mirrored.added;
  const features = (await evaluate('return await cadflow.partStudio.features();')) as { id: string; state: string }[];
  assert.equal(features.find((f) => f.id === mirrored.refs.mirror)?.state, 'ok', 'The mirror builds from its feature list.');
  console.log('  a block mirrored by a feature list builds');
  console.log('part-studio-configurations: passed');
} finally {
  if (input) await evaluate(`return await cadflow.partStudio.change([{ deleteInput: '${input}' }]);`).catch(() => {});
  if (made.length > 0) await evaluate(`return await cadflow.partStudio.change(${JSON.stringify(made.toReversed().map((id) => ({ delete: id })))});`).catch(() => {});
  await app.quit();
}
