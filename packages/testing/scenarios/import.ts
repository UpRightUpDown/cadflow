// Import on the scratch document's branch. A package exports the branch's part to STEP and imports
// the file back, and the new Part Studio holds a part of the same volume. An STL cube comes in at the
// units it is given, an image becomes a file tab with no model, and a broken file is refused with
// Onshape's message. Then an Assembly exported to STEP comes back as an Assembly, or as a single Part
// Studio when asked. An outside program imports one file through functions.call.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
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
type Tab = { elementId: string; name: string; type: string };
type Imported = { file: { elementId: string; name: string }; tabs: Tab[] };
type Failed = { code: string; message: string };
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
const importing = async (file: { name: string; data: string }, options: Record<string, unknown> = {}) => (await evaluate(`return await cadflow.document.import(${JSON.stringify(file)}, ${JSON.stringify(options)});`)) as Imported & Failed;
const tabAddress = (elementId: string) => document.replace(/\/e\/[0-9a-f]{24}/, `/e/${elementId}`);
const named = (tabs: Tab[]) => tabs.map((t) => `${t.name} (${t.type})`).join(', ');
// Opens a tab of the document and answers once the package runs in it and the toolkit is ready.
const open = async (url: string) => {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
};
const volume = async (parts?: string[]) => ((await evaluate(`return await cadflow.partStudio.massProperties(${JSON.stringify(parts)});`)) as { volume: number }).volume;

// A binary STL of a cube with sides of one unit: an 80-byte header, the triangle count, 50 bytes each.
function cube(): string {
  const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const stl = Buffer.alloc(84 + 50 * faces.length);
  stl.writeUInt32LE(faces.length, 80);
  faces.forEach((face, i) => face.forEach((corner, k) => corners[corner]!.forEach((value, axis) => stl.writeFloatLE(value, 84 + 50 * i + 12 + 12 * k + 4 * axis))));
  return stl.toString('base64');
}
// A one-pixel PNG.
const dot = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

try {
  await open(document);

  // The branch's part, exported to STEP and imported back.
  const [part] = (await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  assert.ok(part, 'The Part Studio has a part.');
  const original = await volume([part.id]);
  const step = (await evaluate(`return await cadflow.partStudio.export({ format: 'step', parts: ['${part.id}'] });`)) as { name: string; data: string };
  const block = await app.record('import-step', () => importing({ name: 'Import block.step', data: step.data }));
  assert.equal(block.file.name, 'Import block.step', JSON.stringify(block));
  assert.equal(block.tabs.length, 1, JSON.stringify(block));
  assert.equal(block.tabs[0]!.type, 'partStudio');
  console.log(`  STEP: ${block.file.name} made ${named(block.tabs)}`);
  await app.screenshot('imported-tab-bar');

  // A broken file, units a STEP file does not take, and an image, while the first Part Studio is on screen.
  const broken = await importing({ name: 'broken.step', data: Buffer.from('this is not a STEP file').toString('base64') });
  assert.equal(broken.code, 'rejected', JSON.stringify(broken));
  console.log(`  a broken file: ${broken.message}`);
  const units = await importing({ name: 'bracket.step', data: step.data }, { units: 'inch' });
  assert.equal(units.code, 'invalid-args', JSON.stringify(units));
  // An outside program imports through the toolkit's function, as an agent would.
  const image = (await client.call(functionsCall, { id: 'cadflow.document.import', args: { file: { name: 'dot.png', data: dot } } })).result as Imported;
  assert.equal(image.file.name, 'dot.png', JSON.stringify(image));
  assert.deepEqual(image.tabs, []);
  console.log(`  an image from outside control: ${image.file.name}, no model`);

  const millimetres = await importing({ name: 'mm cube.stl', data: cube() });
  const inches = await importing({ name: 'inch cube.stl', data: cube() }, { units: 'inch' });
  assert.equal(millimetres.tabs.length, 1, JSON.stringify(millimetres));
  assert.equal(inches.tabs.length, 1, JSON.stringify(inches));

  await open(tabAddress(block.tabs[0]!.elementId));
  const imported = await volume();
  assert.ok(Math.abs(imported - original) < 0.001 * original, `${imported} mm³, not ${original} mm³`);
  console.log(`  the imported part: ${imported.toFixed(1)} mm³, the original ${original.toFixed(1)} mm³`);
  await app.screenshot('imported-part');
  await open(tabAddress(millimetres.tabs[0]!.elementId));
  const small = await volume();
  await open(tabAddress(inches.tabs[0]!.elementId));
  const large = await volume();
  assert.ok(Math.abs(small - 1) < 0.01, `${small} mm³`);
  assert.ok(Math.abs(large - 25.4 ** 3) < 1, `${large} mm³`);
  console.log(`  STL cube: ${small.toFixed(3)} mm³ in millimetres, ${large.toFixed(1)} mm³ in inches`);

  // An Assembly comes back as an Assembly, or combined into one Part Studio when asked. It has two
  // instances: Onshape makes the file of a one-instance assembly into a Part Studio alone.
  await open(assembly);
  const from = parseAddress(document).element;
  await evaluate(`return await cadflow.assembly.change([{ insert: { from: '${from}', part: '${part.id}' } }, { insert: { from: '${from}', part: '${part.id}', at: [100, 0, 0] } }]);`);
  const whole = (await evaluate("return await cadflow.assembly.export({ format: 'step' });")) as { name: string; data: string };
  const kept = await importing({ name: 'Import assembly.step', data: whole.data });
  assert.ok(kept.tabs?.some((t) => t.type === 'assembly'), JSON.stringify(kept));
  console.log(`  Assembly STEP: ${named(kept.tabs)}`);
  const combined = await importing({ name: 'Import combined.step', data: whole.data }, { singlePartStudio: true });
  assert.ok(combined.tabs?.length > 0 && combined.tabs.every((t) => t.type === 'partStudio'), JSON.stringify(combined));
  console.log(`  combined: ${named(combined.tabs)}`);
  console.log('import: passed');
} finally {
  await app.quit();
}
