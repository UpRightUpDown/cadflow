// Measuring and mass properties on the scratch document, whose Part 1 is a 40 x 20 x 25 mm box at
// the origin with no material. An outside program measures two of its faces and reads its mass
// properties, a package gives it a material and reads its mass, and both do the same with two
// instances of it in the Assembly, 100 mm apart.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { document, assembly } = app;
const { client } = app;
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
const outside = async (id: string, args: Record<string, unknown> = {}) => (await client.call(functionsCall, { id, args: args as never })).result;
const open = async (url: string) => {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
};

try {
  await open(document);
  // Asked for at once: mass properties wait for the Part Studio's parts, which come a moment after the tab.
  const bare = (await outside('cadflow.partStudio.massProperties')) as { withoutMaterial: string[] };
  const [part] = (await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  assert.equal(part?.name, 'Part 1');
  assert.deepEqual(bare, { mass: null, volume: 20000, area: 4600, centroid: [20, 10, 12.5], inertia: null, withoutMaterial: [part.id] });

  // Part 1's faces at x = 0 and x = 40 mm, by the ids Onshape gives them.
  const measured = (await outside('cadflow.partStudio.measure', { ids: ['JIW', 'JIO'] })) as { type: string; value: number; from?: number[]; to?: number[] }[];
  assert.deepEqual(measured.find((m) => m.type === 'minDistance'), { type: 'minDistance', value: 40, from: [0, 10, 12.5], to: [40, 10, 12.5] });
  const square = (await evaluate("return await cadflow.partStudio.measure(['JIW', 'JIC']);")) as { type: string; value: number }[];
  assert.deepEqual(square.find((m) => m.type === 'perpendicularPlaneAngle'), { type: 'perpendicularPlaneAngle', value: 90 });
  assert.equal(((await evaluate(`return await cadflow.partStudio.measure(['${part.id}']);`)) as { code: string }).code, 'rejected');
  console.log(`  measured: ${measured.map((m) => `${m.type} ${m.value}`).join(', ')}; a whole part refused`);

  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', material: { name: 'Test steel', density: 7850 } }]);`);
  const steel = (await evaluate('return await cadflow.partStudio.massProperties();')) as { mass: number; inertia: number[][]; withoutMaterial: string[] };
  assert.equal(steel.mass, 0.157);
  assert.deepEqual(steel.withoutMaterial, []);
  assert.ok(steel.inertia[0]![0]! > 13.4 && steel.inertia[0]![0]! < 13.42, `Ixx of the steel box is about 13.41 kg·mm², not ${steel.inertia[0]![0]}`);
  console.log(`  mass properties: ${JSON.stringify(bare)}; in steel ${steel.mass} kg`);

  await open(assembly);
  // Just opened and empty: answered at once as nothing, not waited on.
  assert.equal(((await evaluate('return await cadflow.assembly.massProperties();')) as { mass: number }).mass, 0, 'An empty Assembly weighs nothing.');
  await evaluate("return await cadflow.assembly.change([{ insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'a' } }, { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'b', at: [100, 0, 0] } }]);");
  const [a, b] = ((await evaluate('return (await cadflow.assembly.tree()).instances;')) as { id: string }[]).map((i) => i.id);
  const apart = (await outside('cadflow.assembly.measure', { entities: [{ instance: a, id: 'JIO' }, { instance: b, id: 'JIW' }] })) as { type: string; value: number }[];
  assert.equal(apart.find((m) => m.type === 'minDistance')?.value, 60);
  const whole = (await outside('cadflow.assembly.massProperties')) as { mass: number; volume: number; centroid: number[] };
  assert.deepEqual([whole.mass, whole.volume, whole.centroid], [0.314, 40000, [70, 10, 12.5]]);
  const one = (await evaluate(`return await cadflow.assembly.massProperties(['${b}']);`)) as { mass: number; centroid: number[] };
  assert.deepEqual([one.mass, one.centroid], [0.157, [120, 10, 12.5]]);
  await evaluate(`return await cadflow.assembly.change([{ suppress: '${b}' }]);`);
  assert.equal(((await evaluate('return await cadflow.assembly.massProperties();')) as { mass: number }).mass, 0.157, 'A suppressed instance counts for nothing.');
  assert.match(String(await evaluate(`try { return await cadflow.assembly.massProperties(['${b}']); } catch (e) { return String(e); }`)), /suppressed instance is not shown/, 'Asking for a suppressed instance says why it is not there.');
  console.log(`  in the Assembly: ${apart.find((m) => m.type === 'minDistance')?.value} mm apart, ${whole.mass} kg; suppressed, one part's mass`);
  await app.screenshot('measured');
  console.log('measuring: passed');
} finally {
  await app.quit();
}
