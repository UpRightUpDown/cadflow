// Reading geometry in the run's branch of the scratch document. A 10 mm hole goes through its block
// and a 16 mm boss stands beside it; outside control reads their faces and edges by id, as a
// package would, tells the hole from the boss, and reads the block's own flat faces and edges.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { openedPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';

const app = await launchOnshape();
const { client } = app;
const call = async (id: string, args: Record<string, unknown> = {}) => {
  const answer = await client.call(functionsCall, { id, args: args as never });
  if (answer.error) throw new Error(`${id}: ${answer.error.code} ${answer.error.message}`);
  return answer.result;
};
type Point = [number, number, number];
type Item = { kind: string; id: string; surface?: string; curve?: string; hole?: boolean; radius?: number; axis?: Point; normal?: Point; origin?: Point; center?: Point; ends?: [Point, Point]; from?: Point; to?: Point; length?: number; point?: Point };
const geometry = async (ids: string[]) => (await call('cadflow.partStudio.geometry', { ids })) as (Item | null)[];

try {
  await client.call(tabsOpen, { url: app.document });
  // The feature list fills in a moment after the tab opens.
  for (let tries = 0; tries < 80; tries++) {
    const answer = await client.call(functionsCall, { id: 'cadflow.partStudio.features' }).catch(() => null);
    if (answer && !answer.error && Array.isArray(answer.result) && answer.result.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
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
  const made = async (feature: string) => {
    for (let tries = 0; tries < 40; tries++) {
      const ids = await page.read<string[]>(
        // oxlint-disable-next-line cadflow/onshape-only-in-toolkit
        `Object.entries(btTs.graphics.viewer.getActiveViewer().getModelViewManagers().getManager().displayedPartStudio.bodyComponent.idToMetaData).filter(([, m]) => m.featureIds?.includes(${JSON.stringify(feature)})).map(([id]) => id)`,
      );
      if (ids.length > 0) return ids;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`The 3D view never showed what ${feature} made.`);
  };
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
  const top = bossItems.find((item) => item.surface === 'plane' && item.origin?.[2] === 30);
  assert.deepEqual(top?.normal, [0, 0, 1], 'The top of the boss faces up.');

  // An id that is not a part's face, edge or vertex answers null, and a list is needed.
  assert.deepEqual(await geometry(['JZZZZ']), [null]);
  await assert.rejects(client.call(functionsCall, { id: 'cadflow.partStudio.geometry', args: { ids: 'JZZZZ' } as never }), { code: 'invalid-args' });
  await app.screenshot('hole-and-boss');

  // In an Assembly, the read says it works only in a Part Studio.
  await client.call(tabsOpen, { url: app.assembly });
  // The Assembly takes a moment to show; until then the Part Studio may still answer.
  let code: unknown;
  for (let tries = 0; tries < 80 && code !== 'wrong-place'; tries++) {
    code = await client.call(functionsCall, { id: 'cadflow.partStudio.geometry', args: { ids: [] } as never }).then(
      (answer) => answer.error?.code,
      (error: unknown) => (error as { code?: unknown }).code,
    );
    if (code !== 'wrong-place') await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal(code, 'wrong-place');
  console.log('  in an Assembly: wrong-place');
} finally {
  await app.quit();
}
