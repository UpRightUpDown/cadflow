// Export on the scratch document's branch. A package makes a block and exports it to STL, made at
// once, and to STEP, made by Onshape's translation, and gets each file back; a part that is not
// there is refused with Onshape's message. Then it puts the part in the Assembly and exports that to STEP and STL.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { parseAddress } from '../src/scratch-branch.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { client, document, assembly } = app;
type Exported = { name: string; data?: string };
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = (code: string) => app.evaluate('acme.views', code).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));
const bytes = (file: Exported) => Buffer.from(file.data ?? '', 'base64');

try {
  let mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  // A block of the scenario's own to export. Part 1 is the same block in the same place, and Onshape
  // makes an extrude over a part Add unless told otherwise, so this one is New.
  const before = new Set(((await evaluate('return await cadflow.partStudio.parts();')) as { id: string }[]).map((p) => p.id));
  const made = await evaluate(`return await cadflow.partStudio.change([
    { sketch: { on: { plane: 'top' }, ref: 'sketch', entities: [{ rectangle: 'r', from: [0, 0], to: [40, 20] }] } },
    { add: { type: 'extrude', name: 'Export block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm', operationType: 'NEW' } } },
  ]);`);
  const parts = (await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  const part = parts.find((p) => !before.has(p.id));
  assert.ok(part, `The block is a part: ${JSON.stringify({ made, parts })}`);

  const stl = (await evaluate(`return await cadflow.partStudio.export({ format: 'stl', parts: ['${part.id}'] });`)) as Exported;
  assert.ok(stl.name.endsWith('.stl'), JSON.stringify(stl).slice(0, 300));
  // A binary STL: an 80-byte header, the number of triangles, and 50 bytes for each.
  const triangles = bytes(stl).readUInt32LE(80);
  assert.equal(bytes(stl).length, 84 + 50 * triangles);
  assert.ok(triangles >= 12, `${triangles} triangles`);
  console.log(`  STL: ${stl.name}, ${bytes(stl).length} bytes, ${triangles} triangles`);

  const step = (await evaluate(`return await cadflow.partStudio.export({ format: 'step', parts: ['${part.id}'] });`)) as Exported;
  assert.ok(bytes(step).toString('latin1').startsWith('ISO-10303-21;'), JSON.stringify(step).slice(0, 300));
  console.log(`  STEP: ${step.name}, ${bytes(step).length} bytes`);

  const missing = (await evaluate("return await cadflow.partStudio.export({ format: 'step', parts: ['nope'] });")) as { code: string; message: string };
  assert.equal(missing.code, 'rejected', JSON.stringify(missing));
  console.log(`  a part that is not there: ${missing.message}`);

  mark = await logMark(client);
  await client.call(tabsOpen, { url: assembly });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const source = parseAddress(document).element;
  await evaluate(`return await cadflow.assembly.change([{ insert: { from: '${source}', part: '${part.id}' } }]);`);
  const whole = (await evaluate("return await cadflow.assembly.export({ format: 'step' });")) as Exported;
  assert.ok(bytes(whole).toString('latin1').startsWith('ISO-10303-21;'), JSON.stringify(whole).slice(0, 300));
  console.log(`  Assembly STEP: ${whole.name}, ${bytes(whole).length} bytes`);
  const mesh = (await evaluate("return await cadflow.assembly.export({ format: 'stl' });")) as Exported;
  const meshTriangles = bytes(mesh).readUInt32LE(80);
  assert.equal(bytes(mesh).length, 84 + 50 * meshTriangles, JSON.stringify(mesh).slice(0, 300));
  assert.ok(meshTriangles >= 12, `${meshTriangles} triangles`);
  console.log(`  Assembly STL: ${mesh.name}, ${meshTriangles} triangles`);
  console.log('export: passed');
} finally {
  await app.quit();
}
