// The 3D view on the scratch document's Part Studio. A package turns the camera, draws the model in
// wireframe and cuts it with a plane, taking a picture of each. Then it hides a part with Onshape's
// own Hide.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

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
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  const camera = { eye: [150, -250, 120], direction: [-0.45, 0.75, -0.48], up: [0, 0, 1], perspective: false, height: 200 };
  // The self-test can finish before Onshape has drawn the model, and the view turns only once it
  // has: until then the turn fails with failed, as it tells a package to try again.
  let tried: unknown;
  const set = await poll(() => `the view to turn once Onshape draws the model: ${JSON.stringify(tried)}`, async () => {
    tried = await evaluate(`return await cadflow.view.setCamera(${JSON.stringify(camera)});`);
    if ((tried as { code?: string }).code === 'failed') return undefined;
    return tried as { height: number };
  }, 30_000);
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

  assert.equal(await evaluate("return await cadflow.view.setRenderMode('wireframe');"), 'wireframe');
  assert.equal(await evaluate('return await cadflow.view.renderMode();'), 'wireframe');
  await shot('wireframe');
  assert.equal(await evaluate("return await cadflow.view.setRenderMode('shaded');"), 'shaded');

  const parts = (await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  assert.ok(parts.length > 0, 'The scratch document has a part.');
  const part = parts[0]!;
  saw(`part ${part.name} (${part.id})`);

  assert.equal(((await evaluate("return await cadflow.view.setSection([{ point: [0, 0, 0], normal: [0, -1, 0] }]);")) as unknown[]).length, 1);
  assert.equal(((await evaluate('return await cadflow.view.section();')) as unknown[]).length, 1);
  await shot('section');
  assert.deepEqual(await evaluate('return await cadflow.view.setSection([]);'), []);

  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', hidden: true }]);`);
  const hidden = (await evaluate(`return (await cadflow.partStudio.parts()).find((p) => p.id === '${part.id}');`)) as { hidden: boolean };
  assert.equal(hidden.hidden, true, 'parts() lists the hidden part as hidden.');
  await shot('hidden');
  await evaluate(`return await cadflow.partStudio.change([{ part: '${part.id}', hidden: false }]);`);
  console.log('view: passed');
} finally {
  await app.quit();
}
