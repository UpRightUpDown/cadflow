// Reading a feature's parameters and a sketch's entities, on a branch of the scratch document. A
// sketch drawn 10 mm square and dimensioned 40 by 20 reads where Onshape solved it to, with its
// constraints and dimensions; a sketch on the Front plane reads in its own plane. The first
// extrude's parameters read as a change sets them, and setting them back changes nothing. A
// suppressed sketch says plainly that Onshape has not built it.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.views'], files: { 'packages.json': '{ "on": ["acme.views"] }\n' } });
const { client, document } = app;
// Runs code in Acme views' world and answers what it returns, or the code and message of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result as Record<string, unknown>;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const { refs } = (await evaluate(`return await cadflow.partStudio.change([
    { sketch: { on: { plane: 'top' }, ref: 'block', name: 'Block', entities: [{ rectangle: 'r', from: [0, 0], to: [10, 10] }, { circle: 'hole', center: [30, 5], radius: 4 }],
      constraints: [{ length: 'r.bottom', value: '40 mm' }, { length: 'r.left', value: '20 mm' }, { diameter: 'hole', value: '6 mm' }, { distance: ['r.bottom.start', 'hole.center'], value: '50 mm', direction: 'horizontal' }] } },
    { sketch: { on: { plane: 'front' }, ref: 'side', name: 'Side', entities: [{ line: 'a', from: [10, 0], to: [20, 5], construction: true }] } },
  ]);`)) as { refs: Record<string, string> };

  const block = await evaluate(`return await cadflow.partStudio.sketch(${JSON.stringify(refs.block)});`);
  assert.deepEqual(block.entities, [
    { line: 'r.bottom', from: [0, 0], to: [40, 0], construction: false },
    { line: 'r.right', from: [40, 0], to: [40, 20], construction: false },
    { line: 'r.top', from: [40, 20], to: [0, 20], construction: false },
    { line: 'r.left', from: [0, 20], to: [0, 0], construction: false },
    { circle: 'hole', center: [50, 5], radius: 3, construction: false },
  ]);
  const dimensions = (block.constraints as { type: string; value?: string }[]).filter((c) => c.value !== undefined).map((c) => `${c.type} ${c.value}`);
  assert.deepEqual(dimensions, ['length 40 mm', 'length 20 mm', 'diameter 6 mm', 'distance 50 mm']);
  console.log(`  Block reads solved: ${JSON.stringify(block.entities)}`);
  console.log(`  and its dimensions: ${dimensions.join(', ')}`);

  const side = await evaluate(`return await cadflow.partStudio.sketch(${JSON.stringify(refs.side)});`);
  assert.deepEqual(side.plane, { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 0, 1] });
  assert.deepEqual(side.entities, [{ line: 'a', from: [10, 0], to: [20, 5], construction: true }]);
  console.log(`  Side reads in the Front plane: ${JSON.stringify(side)}`);
  await app.screenshot('sketches');

  // The branch starts with Extrude 1; its parameters go back into a change as they were read.
  const extrude = (await evaluate(`return (await cadflow.partStudio.features()).find((f) => f.type === 'extrude');`)) as { id: string };
  const read = async () => evaluate(`return await cadflow.partStudio.feature(${JSON.stringify(extrude.id)});`);
  const before = await read();
  const parameters = before.parameters as Record<string, unknown>;
  assert.equal(typeof parameters.depth, 'string');
  console.log(`  Extrude 1 reads depth ${String(parameters.depth)}, endBound ${String(parameters.endBound)}, entities ${JSON.stringify(parameters.entities)}`);
  const edited = await evaluate(`return await cadflow.partStudio.change([{ edit: ${JSON.stringify(extrude.id)}, parameters: ${JSON.stringify({ depth: parameters.depth, endBound: parameters.endBound, entities: parameters.entities })} }]);`);
  assert.equal(edited.code, undefined, `Setting Extrude 1's parameters back as read failed: ${JSON.stringify(edited)}`);
  assert.deepEqual(await read(), before);
  console.log('  setting them back as read leaves Extrude 1 as it was');

  await evaluate(`return await cadflow.partStudio.change([{ suppress: ${JSON.stringify(refs.side)} }]);`);
  const suppressed = await evaluate(`return await cadflow.partStudio.sketch(${JSON.stringify(refs.side)});`);
  assert.equal(suppressed.code, 'failed');
  console.log(`  a suppressed sketch: ${String(suppressed.message)}`);
  const notSketch = await evaluate(`return await cadflow.partStudio.sketch(${JSON.stringify(extrude.id)});`);
  assert.equal(notSketch.code, 'invalid-args');
} finally {
  await app.quit();
}
