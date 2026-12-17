// A package draws in the 3D view of the scratch document's branch: a see-through bolt through the
// part, moved and recolored, and a see-through copy of the part beside it that a click passes
// through. Outside control draws a line the same way. Turning the package off takes its shapes
// away, nothing joins the parts or the features, shapes end when their tab moves to the Assembly,
// and in the Assembly a copy of an instance draws beside it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesReload } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { findPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({
  packages: ['acme.measure', 'globex.panel'],
  files: { 'packages.json': '{ "on": ["acme.measure", "globex.panel"] }\n' },
});
const { client, document, assembly } = app;
const evaluate = async (id: string, code: string) => (await client.call(packagesEval, { id, code })).result;
const drawn = (id: string) => evaluate(id, 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');
const elementOf = (address: string) => /\/e\/([0-9a-f]+)/.exec(address)![1]!;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.measure: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document.split('?')[0]!));
  // What cadflow has put in Onshape's scene: interface elements, those holding cadflow's meshes,
  // and its copies' nodes. Read
  // from the view on screen, or with `kept` from the one read last, after another tab shows.
  const scene = (kept = false) =>
    page.read<{ elements: number; ours: number; copies: string[] }>(
      // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- no api lists what a package drew, so the check reads the view
      `((viewer) => ({ elements: Object.keys(viewer.uiElements ?? {}).length, ours: Object.values(viewer.uiElements ?? {}).filter((e) => Object.keys(e.nameToMeshIncrement ?? {}).some((n) => /^shape\\d+-/.test(n))).length, copies: (viewer.getModelViewManagers().getManager().getSharedBodyNode().children ?? []).map((n) => String(n.id)).filter((id) => id.startsWith('cadflow-shapes-')) }))(${kept ? 'globalThis.scenarioViewer' : '(globalThis.scenarioViewer = btTs.graphics.viewer.getActiveViewer())'})`,
    );
  const click = async (at: { x: number; y: number }) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  };
  // Where a model point is on the page: where cadflow pins a point label to it. Point labels are the
  // first slot of the view's layer, and a label's host has no size until it has drawn inside its
  // closed shadow root. A point label stands centered above its point, its dot's foot 4 pixels below.
  const label = '[data-cadflow-screens] > :nth-child(2) > :nth-child(1) > [data-cadflow-screen]';
  const onPage = async (point: number[]) =>
    (await evaluate(
      'acme.measure',
      `const shown = cadflow.screen.show({ place: 'point', at: ${JSON.stringify(point)} }, 'here');
      const host = await new Promise((done) => { const sized = new ResizeObserver(() => look()); const look = () => { const e = document.querySelector(${JSON.stringify(label)}); if (e) sized.observe(e); if (e && e.getBoundingClientRect().width > 0) { sized.disconnect(); watcher.disconnect(); done(e); } }; const watcher = new MutationObserver(look); watcher.observe(document.documentElement, { childList: true, subtree: true, attributes: true }); look(); });
      const box = host.getBoundingClientRect(); shown.close();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.bottom - 4) };`,
    )) as { x: number; y: number };

  for (const view of ['front', 'isometric']) await evaluate('acme.measure', `try { await cadflow.view.turnTo('${view}'); } catch {} return null;`);
  const parts = (await evaluate('acme.measure', 'return await cadflow.partStudio.parts();')) as { id: string; name: string }[];
  const features = (await evaluate('acme.measure', 'return (await cadflow.partStudio.features()).length;')) as number;
  assert.ok(parts.length > 0, 'The scratch document has no part.');
  const part = parts[0]!;
  const mass = (await evaluate('acme.measure', `return await cadflow.partStudio.massProperties([${JSON.stringify(part.id)}]);`)) as { centroid: number[]; volume: number };
  const [cx, cy, cz] = mass.centroid as [number, number, number];
  const size = Math.cbrt(mass.volume);
  const before = await scene();
  console.log(`  ${part.name}: centroid ${mass.centroid.map((n) => n.toFixed(1)).join(', ')} mm, about ${size.toFixed(0)} mm across`);

  // 1. A see-through bolt through the part, in the part's middle: a line for its shaft and a
  // triangle for its head.
  const head = size / 5;
  const bolt = `[
    { line: { from: [0, 0, ${-size}], to: [0, 0, ${size * 1.2}] }, width: 6, opacity: 0.7 },
    { triangles: [[${-head}, ${-head}, ${size * 1.2}], [${head}, ${-head}, ${size * 1.2}], [0, ${head}, ${size * 1.2}]], opacity: 0.7 },
  ]`;
  await evaluate('acme.measure', `({ id: globalThis.bolt } = await cadflow.view.addShapes(${bolt}, { frame: { origin: [${cx}, ${cy}, ${cz}] } })); return globalThis.bolt;`);
  await evaluate('acme.measure', 'await cadflow.view.fit(); return null;');
  await drawn('acme.measure');
  await app.screenshot('bolt');
  assert.equal((await scene()).ours, before.ours + 1, 'The bolt is one interface element in the scene.');

  // 2. Moving it places it again without drawing its shapes again, and an update recolors it.
  await evaluate('acme.measure', `await cadflow.view.moveShapes(globalThis.bolt, { origin: [${cx + size / 3}, ${cy}, ${cz}] }); return null;`);
  await drawn('acme.measure');
  await app.screenshot('bolt-moved');
  await evaluate('acme.measure', `await cadflow.view.updateShapes(globalThis.bolt, ${bolt}.map((shape) => ({ ...shape, color: '#22c55e' }))); return null;`);
  await drawn('acme.measure');
  await app.screenshot('bolt-green');

  // 3. A see-through copy of the part beside it. A click on the copy picks nothing; one on the part does.
  const beside = [cx + size * 2, cy, cz];
  await evaluate('acme.measure', `({ id: globalThis.copy } = await cadflow.view.addShapes({ copy: ${JSON.stringify(part.id)}, opacity: 0.4 }, { frame: { origin: [${size * 2}, 0, 0] } })); return null;`);
  await evaluate('acme.measure', 'await cadflow.view.fit(); return null;');
  await drawn('acme.measure');
  await app.screenshot('copy');
  const copies = (await scene()).copies;
  assert.equal(copies.length, 1, 'The copy is one node in the scene.');
  // A preview drawn again at each move of the mouse: each time at the same occurrence.
  await evaluate('acme.measure', `for (let i = 0; i < 5; i++) await cadflow.view.updateShapes(globalThis.copy, { copy: ${JSON.stringify(part.id)}, opacity: 0.4 }); return null;`);
  assert.deepEqual((await scene()).copies, copies, 'Drawing a copy again makes no new occurrence.');
  await evaluate('acme.measure', 'await cadflow.view.removeShapes(globalThis.bolt); await cadflow.selection.set([]); return null;');
  // Behind the copy is only Onshape's own planes, which a click through it may pick.
  const planes = new Set(['Top', 'Front', 'Right', 'Origin']);
  // What a click picked, once Onshape has picked something.
  const selected = () =>
    poll('a click to pick', async () => {
      const items = (await evaluate('acme.measure', 'return await cadflow.selection.items();')) as { feature?: string }[];
      return items.length > 0 ? items : undefined;
    }, 10_000);
  await click(await onPage(beside));
  // The plane behind the copy is picked, so the click went through the copy.
  const throughCopy = await selected();
  assert.ok(throughCopy.every((item) => item.feature && planes.has(item.feature)), `A click on the copy picked the model: ${JSON.stringify(throughCopy)}`);
  await evaluate('acme.measure', 'await cadflow.selection.set([]); return null;');
  await click(await onPage([cx, cy, cz]));
  const onPart = await selected();
  assert.ok(onPart.some((item) => !item.feature || !planes.has(item.feature)), 'A click on the part itself picked nothing of it, so the click above proves nothing.');
  await evaluate('acme.measure', 'await cadflow.selection.set([]); return null;');
  console.log(`  a click on the copy picked ${JSON.stringify(throughCopy.map((item) => item.feature))}; one on the part picked ${JSON.stringify(onPart.map((item) => item.feature))}`);

  // 4. Outside control draws the same way, under its own name.
  const outside = (await app.call('cadflow.view.addShapes', { shapes: [{ line: { from: [cx, cy, cz + size], to: [cx, cy, cz + size * 2] }, color: '#ef4444', width: 4 }] })) as { id: string };
  await app.call('cadflow.view.moveShapes', { id: outside.id, frame: { origin: [size / 2, 0, 0] } });
  await drawn('acme.measure');
  await app.screenshot('outside');
  await app.call('cadflow.view.removeShapes', { id: outside.id });

  // 5. Nothing joined the model.
  assert.equal(((await evaluate('acme.measure', 'return await cadflow.partStudio.parts();')) as unknown[]).length, parts.length);
  assert.equal(await evaluate('acme.measure', 'return (await cadflow.partStudio.features()).length;'), features);

  // 6. A package that stops takes its shapes with it. A reload stops it and starts it again in
  // place, with the document open; turning it off would load the whole tab again.
  const off = await logMark(client);
  await client.call(packagesReload, { id: 'acme.measure' });
  await logLine(client, 'acme.measure: Started in a tab', off);
  const left = await poll('the shapes gone', async () => {
    const now = await scene().catch(() => undefined);
    return now && now.copies.length === 0 && now.ours === 0 ? now : undefined;
  }, 30_000);
  console.log(`  after the package stopped: ${JSON.stringify(left)}`);
  await app.screenshot('package-stopped');

  // 7. Shapes end when their tab moves to the Assembly: moving it then finds nothing.
  const draw = `for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 250))) {
    try { ({ id: globalThis.mark } = await cadflow.view.addShapes({ points: [[${cx}, ${cy}, ${cz + size}]], width: 8 })); return 'drawn'; }
    catch (error) { if (error.code !== 'wrong-place' || Date.now() > until) return error.code + ': ' + error.message; }
  }`;
  assert.equal(await evaluate('globex.panel', draw), 'drawn');
  const withMark = await scene();
  // The person clicks the Assembly's tab at the foot of the page, once the point is on it: the
  // strip of tabs may still be laying itself out.
  const tabAtFoot = await poll(
    "Onshape's tab for the Assembly under the pointer",
    () =>
      page.read<{ x: number; y: number } | null>(`(() => {
        const id = ${JSON.stringify(elementOf(assembly))};
        const tab = [...document.querySelectorAll('*')].find((e) => [...e.attributes].some((a) => a.value === id) && e.getBoundingClientRect().width > 0);
        if (!tab) return null;
        const box = tab.getBoundingClientRect();
        const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        return tab.contains(document.elementFromPoint(at.x, at.y)) ? at : null;
      })()`),
    30_000,
  );
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...tabAtFoot });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...tabAtFoot, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...tabAtFoot, button: 'left', clickCount: 1 });
  // Off the tab again, so its hover card is not in the picture.
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tabAtFoot.x, y: 300 });
  await poll('the Assembly on screen', async () => (await page.read<string>('location.href')).includes(elementOf(assembly)), 30_000);
  // The page runtime takes it away by itself, before anything asks for it again.
  await poll('the shapes gone from the view it was drawn in', async () => ((await scene(true)).ours < withMark.ours ? true : undefined), 30_000);
  const ended = await poll('the shapes ended', async () => {
    const answer = (await evaluate('globex.panel', 'try { await cadflow.view.moveShapes(globalThis.mark, { origin: [0, 0, 0] }); return \'moved\'; } catch (e) { return e.code; }')) as string;
    return answer === 'not-found' ? answer : undefined;
  }, 30_000);
  console.log(`  after the tab moved to the Assembly, moving the shapes: ${ended}`);

  // 8. In the Assembly, a copy of an instance draws beside it. Its edits say not-available until
  // the Assembly has loaded.
  const inserted = (await evaluate(
    'globex.panel',
    `for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 500))) {
      try { return (await cadflow.assembly.change([{ insert: { from: 'Part Studio 1', part: ${JSON.stringify(part.name)}, ref: 'a' } }])).refs.a; }
      catch (error) { if (!['wrong-place', 'not-available'].includes(error.code) || Date.now() > until) throw error; }
    }`,
  )) as string;
  // The view draws the instance a moment after the change answers: until then it is not-found.
  await evaluate(
    'globex.panel',
    `for (const until = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 250))) {
      try { ({ id: globalThis.copy } = await cadflow.view.addShapes({ copy: ${JSON.stringify(inserted)}, opacity: 0.5, color: '#f5a524' }, { frame: { origin: [${size * 2}, 0, 0] } })); break; }
      catch (error) { if (!['not-found', 'not-available'].includes(error.code) || Date.now() > until) throw error; }
    }
    await cadflow.view.fit();
    return null;`,
  );
  await drawn('globex.panel');
  await app.screenshot('assembly-copy');
  assert.equal((await scene()).copies.length, 1, 'The instance copy is one node in the scene.');
  await evaluate('globex.panel', 'await cadflow.view.removeShapes(globalThis.copy); return null;');
  assert.equal((await scene()).copies.length, 0);
  page.close();
  console.log('shapes: passed');
} finally {
  await app.quit();
}
