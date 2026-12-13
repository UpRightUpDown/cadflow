// The 3D view on the scratch document's Part Studio. A package turns the camera, draws the model in
// wireframe, cuts it with a plane, widens its edges and colours a part in the view alone, taking a
// picture of each. The part keeps its look when Onshape draws it again after a change to the model,
// and gets its own back when the package lets go. Then it hides the part with Onshape's own Hide.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.views'],
  files: {
    'packages.json': '{ "on": ["acme.views"] }\n',
  },
});
const { document, client } = app;
// Runs code in Acme views' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.views', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
// Two frames of the page, so what the view just drew is in the picture.
const shot = async (name: string) => {
  await evaluate('await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');
  await app.screenshot(name);
};
const saved = "return localStorage.getItem('bt.graphics.apperanceconstants');";

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const camera = { eye: [150, -250, 120], direction: [-0.45, 0.75, -0.48], up: [0, 0, 1], perspective: false, height: 200 };
  const set = (await evaluate(`return await cadflow.view.setCamera(${JSON.stringify(camera)});`)) as { height: number };
  assert.ok(Math.abs(set.height - 200) < 0.01, JSON.stringify(set));
  console.log(`  camera set and read back: ${JSON.stringify(await evaluate('return await cadflow.view.camera();'))}`);
  const named = (await evaluate('return await cadflow.view.namedViews();')) as string[];
  console.log(`  named views: ${JSON.stringify(named)}`);
  // The scratch document may have none; a view of its own would need saving, which cadflow does not do.
  if (named[0] !== undefined) {
    assert.deepEqual(await evaluate(`return await cadflow.view.showNamedView(${JSON.stringify(named[0])});`), { name: named[0] });
    await shot('named-view');
    await evaluate(`return await cadflow.view.setCamera(${JSON.stringify(camera)});`);
  }
  await shot('camera');

  assert.deepEqual(await evaluate("return await cadflow.view.setRenderMode('wireframe');"), { mode: 'wireframe' });
  assert.deepEqual(await evaluate('return await cadflow.view.renderMode();'), { mode: 'wireframe' });
  await shot('wireframe');
  assert.deepEqual(await evaluate("return await cadflow.view.setRenderMode('shaded');"), { mode: 'shaded' });

  const parts = (await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  assert.ok(parts.length > 0, 'The scratch document has a part.');
  const part = parts[0]!;
  console.log(`  part ${part.name} (${part.id})`);

  await evaluate("return await cadflow.view.setSection([{ point: [0, 0, 0], normal: [0, -1, 0] }]);");
  assert.equal(((await evaluate('return await cadflow.view.section();')) as { planes: unknown[] }).planes.length, 1);
  await shot('section');
  assert.deepEqual(await evaluate('return await cadflow.view.setSection([]);'), { planes: [] });

  const before = await evaluate(saved);
  const graphics = (await evaluate('return await cadflow.view.setGraphics({ lineWidth: 3, shininess: 60 });')) as { lineWidth: number };
  assert.equal(graphics.lineWidth, 3, JSON.stringify(graphics));
  assert.equal(await evaluate(saved), before, 'Graphics values are not saved to the person’s settings.');
  await shot('graphics');
  assert.equal(((await evaluate('return await cadflow.view.setGraphics(null);')) as { lineWidth: number }).lineWidth, (await evaluate('return (await cadflow.view.graphics()).lineWidth;')) as number);

  assert.deepEqual(await evaluate(`return await cadflow.view.setPartLook('${part.id}', { color: '#e63c3c', opacity: 0.4 });`), {});
  await shot('look');
  // A change to the model makes Onshape draw the part again from what the server sends.
  const { color } = (await evaluate(`return (await cadflow.partStudio.parts()).find((p) => p.id === '${part.id}');`)) as { color: string };
  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', color: '#3c64e6' }]);`);
  await shot('look-after-change');
  assert.deepEqual(await evaluate(`return await cadflow.view.setPartLook('${part.id}', null);`), {});
  await shot('look-let-go');
  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', color: '${color}' }]);`);
  assert.equal(((await evaluate("return await cadflow.view.setPartLook('nope', { hidden: true });")) as { code: string }).code, 'not-found');

  // Hidden in the view alone: the parts list still shows the part as shown.
  assert.deepEqual(await evaluate(`return await cadflow.view.setPartLook('${part.id}', { hidden: true });`), {});
  assert.equal(((await evaluate(`return (await cadflow.partStudio.parts()).find((p) => p.id === '${part.id}');`)) as { hidden: boolean }).hidden, false);
  await shot('look-hidden');
  assert.deepEqual(await evaluate(`return await cadflow.view.setPartLook('${part.id}', null);`), {});

  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', hidden: true }]);`);
  const hidden = (await evaluate(`return (await cadflow.partStudio.parts()).find((p) => p.id === '${part.id}');`)) as { hidden: boolean };
  assert.equal(hidden.hidden, true, 'parts() lists the hidden part as hidden.');
  await shot('hidden');
  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', hidden: false }]);`);
  console.log('view: passed');
} finally {
  await app.quit();
}
