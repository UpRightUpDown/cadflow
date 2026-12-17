// The 3D view on the scratch document's Part Studio. A package turns the camera, draws the model
// translucent and cuts it with a plane, taking a picture of each.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { saw } from '../src/evidence.ts';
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
const evaluate = (code: string) => app.evaluate('acme.views', code).catch((error: { code: string; message: string }) => ({ code: error.code, message: error.message }));
// Two frames of the page, so what the view just drew is in the picture.
const shot = async (name: string) => {
  await app.drawn('acme.views');
  await app.screenshot(name);
};

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  // view.setCamera does not wait for Onshape to open the document, as a change does.
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const camera = { eye: [150, -250, 120], direction: [-0.45, 0.75, -0.48], up: [0, 0, 1], perspective: false, height: 200 };
  const set = (await app.untilModelDrawn('acme.views', camera)) as { height: number };
  assert.ok(Math.abs(set.height - 200) < 0.01, JSON.stringify(set));
  saw(`camera set and read back: ${JSON.stringify(await evaluate('return await cadflow.view.camera();'))}`);
  const named = (await evaluate('return await cadflow.view.namedViews();')) as string[];
  saw(`named views: ${JSON.stringify(named)}`);
  // The scratch document may have none; a view of its own would need saving, which cadflow does not do.
  if (named[0] !== undefined) {
    assert.equal(await evaluate(`return await cadflow.view.showNamedView(${JSON.stringify(named[0])});`), undefined);
    await shot('named-view');
    await evaluate(`return await cadflow.view.setCamera(${JSON.stringify(camera)});`);
  }
  await shot('camera');

  assert.equal(await evaluate("return await cadflow.view.setRenderMode('translucent');"), 'translucent');
  assert.equal(await evaluate('return await cadflow.view.renderMode();'), 'translucent');
  await shot('translucent');
  assert.equal(await evaluate("return await cadflow.view.setRenderMode('shaded');"), 'shaded');

  const parts = (await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  assert.ok(parts.length > 0, 'The scratch document has a part.');
  const part = parts[0]!;
  saw(`part ${part.name} (${part.id})`);

  assert.equal(((await evaluate("return await cadflow.view.setSection([{ point: [0, 0, 0], normal: [0, -1, 0] }]);")) as unknown[]).length, 1);
  assert.equal(((await evaluate('return await cadflow.view.section();')) as unknown[]).length, 1);
  await shot('section');
  assert.deepEqual(await evaluate('return await cadflow.view.setSection([]);'), []);

  // Onshape turns to a standard view and marks the canvas even when the camera already looks along
  // it, as after setCamera, which clears the mark.
  const front = (await evaluate('return await cadflow.view.setCamera({ eye: [0, -300, 0], direction: [0, 1, 0], up: [0, 0, 1] });')) as { direction: number[] };
  assert.deepEqual(front.direction, [0, 1, 0], JSON.stringify(front));
  assert.equal(await evaluate("return await cadflow.view.turnTo('front');"), undefined);
  saw(`front, already there: ${JSON.stringify(await evaluate('return await cadflow.view.camera();'))}`);

  console.log('view: passed');
} finally {
  await app.quit();
}
