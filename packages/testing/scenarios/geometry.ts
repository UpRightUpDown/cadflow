// Reading geometry in the run's branch of the scratch document. A 10 mm hole goes through its block
// and a 16 mm boss stands beside it; outside control reads their faces and edges by id, as a
// package would, tells the hole from the boss, and reads the block's own flat faces and edges.
// Then it lists the block's faces by the part's name, selects its top and has Acme views pick it with the pointer,
// and the three answers are the same; a face selected with a feature dialog open reads the same too.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { workspaceIdOf } from '@cadflow/toolkit/onshape-address';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { move, press } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll, Stop } from '../src/poll.ts';
import { whileRunning } from '../src/running.ts';

const app = await launchOnshape({ packages: ['acme.views'], files: { 'packages.json': '{ "on": ["acme.views"] }\n' } });
const { client, call } = app;
type Point = [number, number, number];
type Item = {
  kind: string;
  id: string;
  part?: string;
  feature?: string;
  surface?: string;
  box?: number[][];
  curve?: string;
  hole?: boolean;
  radius?: number;
  axis?: Point;
  normal?: Point;
  origin?: Point;
  center?: Point;
  ends?: [Point, Point];
  from?: Point;
  to?: Point;
  length?: number;
  point?: Point;
};
const geometry = async (ids: string[]) => (await call('cadflow.partStudio.geometry', { ids })) as (Item | null)[];

try {
  await client.call(tabsOpen, { url: app.document });
  // The branch's block runs 0 to 40 mm in x, 0 to 20 in y and 0 to 25 in z. Onshape makes a new
  // extrude on the top plane add outwards, so the hole is turned into a cut through the block after.
  const { refs } = (await call('cadflow.partStudio.change', {
    changes: [
      { sketch: { ref: 'holeSketch', on: { plane: 'top' }, entities: [{ circle: 'hole', center: [20, 10], radius: 5 }] } },
      { add: { type: 'extrude', ref: 'hole', parameters: { entities: [{ sketchRegions: 'holeSketch' }], depth: '25 mm' } } },
      { sketch: { ref: 'bossSketch', on: { plane: 'top' }, entities: [{ circle: 'boss', center: [100, 0], radius: 8 }] } },
      { add: { type: 'extrude', ref: 'boss', parameters: { entities: [{ sketchRegions: 'bossSketch' }], depth: '30 mm' } } },
    ],
  })) as { refs: Record<string, string> };
  await call('cadflow.partStudio.change', { changes: [{ edit: refs.hole, parameters: { operationType: 'REMOVE', oppositeDirection: false } }] });

  // Which faces and edges each extrude made, from Onshape's own page: nothing in the api lists them.
  const page = await findPage(join(app.run, 'profile'), 'the document', (url) => workspaceIdOf(url) === workspaceIdOf(app.document));
  const made = (feature: string) =>
    poll(
      `the 3D view to show what ${feature} made`,
      async () => {
        const ids = await page.read<string[]>(
          // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- no api lists the faces and edges a feature made, so the check reads the view
          `Object.entries(btTs.graphics.viewer.getActiveViewer().getModelViewManagers().getManager().displayedPartStudio.bodyComponent.idToMetaData).filter(([, m]) => m.featureIds?.includes(${JSON.stringify(feature)})).map(([id]) => id)`,
        );
        return ids.length > 0 ? ids : undefined;
      },
      10_000,
    );
  const holeItems = (await geometry(await made(refs.hole!))).filter((item) => item !== null);
  const bossItems = (await geometry(await made(refs.boss!))).filter((item) => item !== null);
  page.close();

  const hole = holeItems.find((item) => item.surface === 'cylinder');
  assert.ok(hole, `The hole has a round face: ${JSON.stringify(holeItems)}`);
  assert.deepEqual([hole.hole, hole.radius, hole.axis?.map(Math.abs)], [true, 5, [0, 0, 1]]);
  assert.deepEqual(
    hole.ends!.map((end) => end.slice(0, 2)),
    [
      [20, 10],
      [20, 10],
    ],
  );
  assert.deepEqual(
    hole.ends!.map((end) => end[2]).toSorted((a, b) => a - b),
    [0, 25],
  );
  saw(`the hole: ${JSON.stringify(hole)}`);
  const rims = holeItems.filter((item) => item.curve === 'circle');
  assert.deepEqual(rims.map((rim) => [rim.center, rim.radius, rim.axis]).toSorted(), [
    [[20, 10, 0], 5, [0, 0, 1]],
    [[20, 10, 25], 5, [0, 0, 1]],
  ]);

  const boss = bossItems.find((item) => item.surface === 'cylinder');
  assert.ok(boss, `The boss has a round face: ${JSON.stringify(bossItems)}`);
  assert.deepEqual([boss.hole, boss.radius, boss.ends!.map((end) => end[2]).toSorted((a, b) => a - b)], [false, 8, [0, 30]]);
  saw(`the boss: ${JSON.stringify(boss)}`);
  const bossTop = bossItems.find((item) => item.surface === 'plane' && item.origin?.[2] === 30);
  assert.deepEqual(bossTop?.normal, [0, 0, 1], 'The top of the boss faces up.');

  // An id that is not a part's face, edge or vertex answers null, and a list is needed.
  assert.deepEqual(await geometry(['JZZZZ']), [null]);
  await assert.rejects(call('cadflow.partStudio.geometry', { ids: 'JZZZZ' }), { code: 'invalid-args' });
  await app.screenshot('hole-and-boss');

  // The block's faces by its part's name, and its top: the one flat face facing up at 25 mm.
  const parts = (await call('cadflow.partStudio.parts')) as { id: string; name: string }[];
  const block = parts.find((part) => part.id === hole.part)!;
  const { faces } = (await call('cadflow.partStudio.partGeometry', { part: block.name })) as { faces: (Item & { loops: unknown[] })[] };
  const { loops, ...top } = faces.find((face) => face.surface === 'plane' && face.normal?.[2] === 1 && face.origin?.[2] === 25)!;
  assert.equal(loops.length, 2, 'The top has its outline and the hole.');
  assert.deepEqual(top.box, [
    [0, 0, 25],
    [40, 20, 25],
  ]);
  saw(`${block.name}'s top, by its name: ${JSON.stringify(top)}`);
  // Selected by its id, it reads the same.
  await call('cadflow.selection.set', { ids: [top.id] });
  assert.deepEqual(await call('cadflow.selection.items'), [top]);
  await call('cadflow.selection.set', { ids: [] });
  saw('selected, the same');
  // With a feature's dialog open, the view shows its preview, never the model as it is: the selection
  // still reads what the view draws, at once: the hole's rim as a circle, with its center and radius.
  assert.equal(((await call('cadflow.onshape.run', { id: 'fillet' })) as { dialog: boolean }).dialog, true);
  await call('cadflow.selection.set', { ids: [rims[0]!.id] });
  assert.deepEqual(await call('cadflow.selection.items'), [rims[0]]);
  await call('cadflow.onshape.closeDialog');
  saw('selected in an open dialog, the rim as it reads by id');

  // Picked with the pointer, from above, at a point of the top beside the hole.
  await call('cadflow.view.turnTo', { view: 'top' });
  await call('cadflow.view.fit');
  const tab = await findPage(join(app.run, 'profile'), 'the document', (url) => workspaceIdOf(url) === workspaceIdOf(app.document));
  const [x, y, ...corner] = await tab.read<[number, number, number, number]>(
    // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- outside control has no way to say where a point of the model is on screen
    `(() => { const viewer = btTs.graphics.viewer.getActiveViewer(); const at = viewer.getCamera().projectWorldPointToCanvas([0.008, 0.01, 0.025]); const box = document.querySelector('canvas#canvas').getBoundingClientRect(); const ratio = viewer.getEffectiveDevicePixelRatio(); return [box.left + at[0] / ratio, box.top + at[1] / ratio, box.left + 40, box.bottom - 40]; })()`,
  );
  // The pointer rests on the top before the pick starts: the pick hears what is under it as it begins.
  await move(tab, { x: x + 1, y });
  await move(tab, { x, y });
  await poll(
    'Onshape to show the top under the pointer',
    // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- outside control does not say what Onshape shows under the pointer
    () => tab.read<boolean>(`btTs.selectionMgr.getPreselectionList().models[0]?.selectionId === ${JSON.stringify(top.id)}`),
    10_000,
  );
  // The line of sight through the pointer runs through the point under it, and is there over empty space too.
  type Pointer = { item: Item | null; at: Point | null; ray: { from: Point; direction: Point } | null };
  const over = (await call('cadflow.selection.pointer')) as Pointer;
  assert.ok(over.at && over.ray, `The pointer is over the top: ${JSON.stringify(over)}`);
  assert.deepEqual(over.ray.direction.map(Math.round), [0, 0, -1], 'From above, the line of sight runs down.');
  const down = (at: number) => over.ray!.from.map((n, i) => n + over.ray!.direction[i]! * at);
  const met = down(over.ray.from[2] - over.at[2]);
  assert.ok(Math.hypot(...met.map((n, i) => n - over.at![i]!)) < 0.01, `The ray meets the point: ${JSON.stringify(over)}`);
  await move(tab, { x: corner[0], y: corner[1] });
  const beside = (await call('cadflow.selection.pointer')) as Pointer;
  assert.deepEqual([beside.item, beside.at, beside.ray?.direction.map(Math.round)], [null, null, [0, 0, -1]]);
  saw(`the line of sight over the top and over empty space: ${JSON.stringify([over.ray, beside.ray])}`);
  await move(tab, { x: x + 1, y });
  await move(tab, { x, y });
  // Acme views picks, as any package's page code would, with a filter slow enough that the click
  // comes before it has answered for the face under the pointer. Once it holds the pointer it is
  // listening, and one click takes the top. The pointer leaves straight after: the pick keeps the
  // face and the point the click was on.
  const held = await logMark(client);
  const picking = app.evaluate(
    'acme.views',
    // oxlint-disable-next-line cadflow/no-wait-in-tests -- the slow filter is what this step checks, not a wait for Onshape
    "return await cadflow.screen.pick({ kind: 'face', prompt: 'Pick the top of the block', filter: () => new Promise((yes) => setTimeout(() => yes(true), 500)) });",
  ) as Promise<(Item & { at: Point | null }) | null>;
  let answered: { picked: (Item & { at: Point | null }) | null } | undefined;
  let failed: unknown;
  picking.then(
    (picked) => (answered = { picked }),
    (error: unknown) => (failed = error ?? new Error('The pick failed.')),
  );
  await whileRunning(logLine(client, 'Acme views took the keyboard and pointer', held), picking, 'Acme views took the keyboard and pointer');
  await press(tab, { x, y });
  await move(tab, { x: 5, y: 5 });
  // A pick that fails fails here; one that never answers gives up, so the run still cleans up.
  const { picked } = await poll(
    'the pick to answer',
    async () => {
      if (failed) throw new Stop(failed instanceof Error ? failed.message : String(failed), { cause: failed });
      return answered;
    },
    20_000,
  );
  assert.ok(picked, 'The pick ended without a face.');
  tab.close();
  const { at, ...item } = picked;
  assert.deepEqual(item, top, 'Picked, the top reads as it did by name.');
  assert.ok(at && Math.abs(at[2] - 25) < 1e-6, `The pick is on the top: ${JSON.stringify(at)}`);
  saw(`picked at ${JSON.stringify(at)}, the same`);

  // In an Assembly, the read says it works only in a Part Studio.
  assert.equal((await client.call(tabsOpen, { url: app.assembly })).place, 'assembly');
  const code = await call('cadflow.partStudio.geometry', { ids: [] }).then(
    () => undefined,
    (error: { code?: unknown }) => error.code,
  );
  assert.equal(code, 'wrong-place');
  saw('in an Assembly: wrong-place');
} finally {
  await app.quit();
}
