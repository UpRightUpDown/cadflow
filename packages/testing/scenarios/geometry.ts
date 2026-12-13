// Reading geometry in the run's branch of the scratch document. A 10 mm hole goes through its block
// and a 16 mm boss stands beside it; outside control reads their faces and edges by id, as a
// package would, tells the hole from the boss, and reads the block's own flat faces and edges.
// Then it lists the block's faces by the part's name, selects its top and picks it with the pointer,
// and the three answers are the same; a face selected with a feature dialog open reads the same too.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { screenPick } from '@cadflow/contracts/outside-screen';
import { functionsCall } from '@cadflow/contracts/package';
import { openedPage, tabAt } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape();
const { client } = app;
const call = async (id: string, args: Record<string, unknown> = {}) => {
  const answer = await client.call(functionsCall, { id, args: args as never });
  if (answer.error) throw new Error(`${id}: ${answer.error.code} ${answer.error.message}`);
  return answer.result;
};
type Point = [number, number, number];
type Item = { kind: string; id: string; part?: string; feature?: string; surface?: string; curve?: string; hole?: boolean; radius?: number; axis?: Point; normal?: Point; origin?: Point; center?: Point; ends?: [Point, Point]; from?: Point; to?: Point; length?: number; point?: Point };
const geometry = async (ids: string[]) => (await call('cadflow.partStudio.geometry', { ids })) as (Item | null)[];

try {
  await client.call(tabsOpen, { url: app.document });
  // The feature list fills in a moment after the tab opens.
  await poll('the feature list', async () => {
    const answer = await client.call(functionsCall, { id: 'cadflow.partStudio.features' }).catch(() => null);
    return answer && !answer.error && Array.isArray(answer.result) && answer.result.length > 0;
  }, 20_000);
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
  const page = await openedPage(join(app.run, 'profile'), app.document.split('/e/')[0]!);
  const made = (feature: string) =>
    poll(`the 3D view to show what ${feature} made`, async () => {
      const ids = await page.read<string[]>(
        // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- no api lists the faces and edges a feature made, so the check reads the view
        `Object.entries(btTs.graphics.viewer.getActiveViewer().getModelViewManagers().getManager().displayedPartStudio.bodyComponent.idToMetaData).filter(([, m]) => m.featureIds?.includes(${JSON.stringify(feature)})).map(([id]) => id)`,
      );
      return ids.length > 0 ? ids : undefined;
    }, 10_000);
  const holeItems = (await geometry(await made(refs.hole!))).filter((item) => item !== null);
  const bossItems = (await geometry(await made(refs.boss!))).filter((item) => item !== null);
  page.close();

  const hole = holeItems.find((item) => item.surface === 'cylinder');
  assert.ok(hole, `The hole has a round face: ${JSON.stringify(holeItems)}`);
  assert.deepEqual([hole.hole, hole.radius, hole.axis?.map(Math.abs)], [true, 5, [0, 0, 1]]);
  assert.deepEqual(hole.ends!.map((end) => end.slice(0, 2)), [[20, 10], [20, 10]]);
  assert.deepEqual(hole.ends!.map((end) => end[2]).toSorted((a, b) => a - b), [0, 25]);
  console.log(`  the hole: ${JSON.stringify(hole)}`);
  const rims = holeItems.filter((item) => item.curve === 'circle');
  assert.deepEqual(rims.map((rim) => [rim.center, rim.radius, rim.axis]).toSorted(), [[[20, 10, 0], 5, [0, 0, 1]], [[20, 10, 25], 5, [0, 0, 1]]]);

  const boss = bossItems.find((item) => item.surface === 'cylinder');
  assert.ok(boss, `The boss has a round face: ${JSON.stringify(bossItems)}`);
  assert.deepEqual([boss.hole, boss.radius, boss.ends!.map((end) => end[2]).toSorted((a, b) => a - b)], [false, 8, [0, 30]]);
  console.log(`  the boss: ${JSON.stringify(boss)}`);
  const bossTop = bossItems.find((item) => item.surface === 'plane' && item.origin?.[2] === 30);
  assert.deepEqual(bossTop?.normal, [0, 0, 1], 'The top of the boss faces up.');

  // An id that is not a part's face, edge or vertex answers null, and a list is needed.
  assert.deepEqual(await geometry(['JZZZZ']), [null]);
  await assert.rejects(client.call(functionsCall, { id: 'cadflow.partStudio.geometry', args: { ids: 'JZZZZ' } as never }), { code: 'invalid-args' });
  await app.screenshot('hole-and-boss');

  // The block's faces by its part's name, and its top: the one flat face facing up at 25 mm.
  const parts = (await call('cadflow.partStudio.parts')) as { id: string; name: string }[];
  const block = parts.find((part) => part.id === hole.part)!;
  const { faces } = (await call('cadflow.partStudio.partGeometry', { part: block.name })) as { faces: (Item & { loops: unknown[] })[] };
  const { loops, ...top } = faces.find((face) => face.surface === 'plane' && face.normal?.[2] === 1 && face.origin?.[2] === 25)!;
  assert.equal(loops.length, 2, 'The top has its outline and the hole.');
  console.log(`  ${block.name}'s top, by its name: ${JSON.stringify(top)}`);
  // Selected by its id, it reads the same.
  await call('cadflow.selection.set', { ids: [top.id] });
  assert.deepEqual(await call('cadflow.selection.items'), [top]);
  await call('cadflow.selection.set', { ids: [] });
  console.log('  selected, the same');
  // With a feature's dialog open, the view shows its preview, never the model as it is: the selection
  // still reads what the view draws, at once: the hole's rim as a circle, with its centre and radius.
  assert.equal(((await call('cadflow.onshape.run', { id: 'fillet' })) as { dialog: boolean }).dialog, true);
  await call('cadflow.selection.set', { ids: [rims[0]!.id] });
  assert.deepEqual(await call('cadflow.selection.items'), [rims[0]]);
  await call('cadflow.onshape.closeDialog');
  console.log('  selected in an open dialog, the rim as it reads by id');

  // Picked with the pointer, from above, at a point of the top beside the hole.
  await call('cadflow.view.turnTo', { view: 'top' });
  await call('cadflow.view.fit');
  const tab = await tabAt(join(app.run, 'profile'), app.document.split('/e/')[0]!);
  // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- outside control has no way to say where a point of the model is on screen
  const [x, y] = await tab.read<[number, number]>(`(() => { const viewer = btTs.graphics.viewer.getActiveViewer(); const at = viewer.getCamera().projectWorldPointToCanvas([0.008, 0.01, 0.025]); const box = document.querySelector('canvas#canvas').getBoundingClientRect(); const ratio = viewer.getEffectiveDevicePixelRatio(); return [box.left + at[0] / ratio, box.top + at[1] / ratio]; })()`);
  const picking = client.call(screenPick, { kind: 'face', prompt: 'Pick the top of the block' });
  picking.catch(() => {});
  const mouse = (type: string, extra: Record<string, unknown> = {}) => tab.send('Input.dispatchMouseEvent', { type, x, y, ...extra });
  await mouse('mouseMoved', { x: x + 1 });
  await mouse('mouseMoved');
  // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- outside control does not say what Onshape shows under the pointer
  await poll('Onshape to show the top under the pointer', () => tab.read<boolean>(`btTs.selectionMgr.getPreselectionList().models[0]?.selectionId === ${JSON.stringify(top.id)}`), 10_000);
  // A click while pick still reads the face picks nothing, so it clicks until the pick answers.
  let chosen: unknown[] | undefined;
  let refused: { error: unknown } | undefined;
  // A pick that ends without a face answers null: the scenario fails there, as on an error.
  void picking.then(
    (answer) => (answer.picked ? (chosen = answer.picked) : (refused = { error: new Error('The pick ended without a face.') })),
    (error: unknown) => (refused = { error }),
  );
  const picked = await poll('the pick to take the top', async () => {
    if (refused) throw refused.error;
    if (chosen) return chosen;
    await mouse('mousePressed', { button: 'left', clickCount: 1 });
    await mouse('mouseReleased', { button: 'left', clickCount: 1 });
    return chosen;
  }, 20_000);
  tab.close();
  const [{ at, ...item }] = picked as [Item & { at: Point | null }];
  assert.deepEqual(item, top, 'Picked, the top reads as it did by name.');
  assert.ok(at && Math.abs(at[2] - 25) < 1e-6, `The pick is on the top: ${JSON.stringify(at)}`);
  console.log(`  picked at ${JSON.stringify(at)}, the same`);

  // In an Assembly, the read says it works only in a Part Studio.
  await client.call(tabsOpen, { url: app.assembly });
  // The Assembly takes a moment to show; until then the Part Studio may still answer.
  const code = await poll('the Assembly to answer wrong-place', async () => {
    const answered = await client.call(functionsCall, { id: 'cadflow.partStudio.geometry', args: { ids: [] } as never }).then(
      (answer) => answer.error?.code,
      (error: unknown) => (error as { code?: unknown }).code,
    );
    return answered === 'wrong-place' ? answered : undefined;
  }, 20_000);
  assert.equal(code, 'wrong-place');
  console.log('  in an Assembly: wrong-place');
} finally {
  await app.quit();
}
