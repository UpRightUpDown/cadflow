// Mates and mate connectors anywhere Onshape's own dialogs put them, on the run's branch of the
// scratch document. Its Assembly must start empty, and its Part Studio must have Part 1, a block 40
// by 20 by 25 mm. The run cuts a hole down through the block and a bore across it, stands a boss
// beside it as a second part with a mate connector of its own, and then, through outside control
// as a package would: mates a bolt to the centre of the hole's rim and edits the block, and the
// bolt follows; seats a bearing in the side bore; turns a motor on a connector to line up with a
// bolt circle; makes pin slot, ball, tangent and width mates and limits; reads back what it set;
// refuses a turn Onshape would leave failing; and puts mates in a folder of the mate list.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { openedPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape();
const { client } = app;
const call = async (id: string, args: Record<string, unknown> = {}) => {
  const answer = await client.call(functionsCall, { id, args: args as never });
  if (answer.error) throw new Error(`${id}: ${answer.error.code} ${answer.error.message}`);
  return answer.result;
};
const refused = async (id: string, args: Record<string, unknown>) => {
  const error = await client.call(functionsCall, { id, args: args as never }).then(
    (answer) => answer.error,
    (thrown: { code: string; message: string }) => ({ code: thrown.code, message: thrown.message }),
  );
  assert.ok(error, `${id} was meant to be refused.`);
  return error;
};
type Point = [number, number, number];
type Item = { kind: string; id: string; surface?: string; curve?: string; radius?: number; axis?: Point; normal?: Point; origin?: Point; center?: Point; ends?: [Point, Point] };
type Tree = {
  instances: { id: string; name: string; position: Point }[];
  mates: { id: string; name: string; type: string; state: string; message?: string; folder: string | null }[];
  connectors: { id: string; name: string; instance: string | null; state: string }[];
  mateFolders: { id: string; name: string; holds: string[] }[];
};
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-3);
const change = async (changes: unknown[]) => (await call('cadflow.assembly.change', { changes })) as { added: string[]; refs: Record<string, string> };
const tree = async () => (await call('cadflow.assembly.tree')) as Tree;
// Pictures show the whole Assembly, so the parts that moved are in them.
const picture = async (name: string) => {
  await call('cadflow.view.fit');
  await app.screenshot(name);
};
const mate = async (id: string) => (await tree()).mates.find((m) => m.id === id)!;

try {
  await client.call(tabsOpen, { url: app.document });
  const features = await poll('the feature list', async () => {
    const answer = await client.call(functionsCall, { id: 'cadflow.partStudio.features' }).catch(() => null);
    return answer && !answer.error && Array.isArray(answer.result) && answer.result.length > 0 ? (answer.result as { id: string; type: string }[]) : undefined;
  }, 20_000);
  const block = features.find((f) => f.type === 'extrude');
  assert.ok(block, 'The scratch Part Studio makes its block with an extrude.');

  // A hole down through the block, a bore across it from the front, and a boss beside it, which
  // is a part of its own. Onshape makes a new extrude add, so both cuts are turned into cuts after. The top plane's
  // normal points up into the block and the front plane's out of it, so only the bore is flipped.
  const { refs } = (await call('cadflow.partStudio.change', {
    changes: [
      { sketch: { ref: 'holeSketch', on: { plane: 'top' }, entities: [{ circle: 'hole', center: [20, 10], radius: 5 }] } },
      { add: { type: 'extrude', ref: 'hole', parameters: { entities: [{ sketchRegions: 'holeSketch' }], depth: '25 mm' } } },
      { sketch: { ref: 'boreSketch', on: { plane: 'front' }, entities: [{ circle: 'bore', center: [30, 12.5], radius: 4 }] } },
      { add: { type: 'extrude', ref: 'bore', parameters: { entities: [{ sketchRegions: 'boreSketch' }], depth: '20 mm' } } },
      { sketch: { ref: 'bossSketch', on: { plane: 'top' }, entities: [{ circle: 'boss', center: [100, 0], radius: 5 }] } },
      { add: { type: 'extrude', ref: 'boss', parameters: { entities: [{ sketchRegions: 'bossSketch' }], depth: '30 mm' } } },
    ],
  })) as { refs: Record<string, string> };
  await call('cadflow.partStudio.change', {
    changes: [
      { edit: refs.hole, parameters: { operationType: 'REMOVE', endBound: 'THROUGH_ALL' } },
      { edit: refs.bore, parameters: { operationType: 'REMOVE', oppositeDirection: true, endBound: 'THROUGH_ALL' } },
    ],
  });

  // Which faces and edges each feature made, from Onshape's own page: nothing in the api lists them.
  const page = await openedPage(join(app.run, 'profile'), app.document.split('/e/')[0]!);
  const madeBy = (feature: string) =>
    poll(`the 3D view to show what ${feature} made`, async () => {
      const ids = await page.read<string[]>(
        // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- no api lists the faces and edges a feature made, so the check reads the view
        `Object.entries(btTs.graphics.viewer.getActiveViewer().getModelViewManagers().getManager().displayedPartStudio.bodyComponent.idToMetaData).filter(([, m]) => m.featureIds?.includes(${JSON.stringify(feature)})).map(([id]) => id)`,
      );
      return ids.length > 0 ? ids : undefined;
    }, 10_000);
  const items = async (feature: string) => ((await call('cadflow.partStudio.geometry', { ids: await madeBy(feature) })) as (Item | null)[]).filter((item): item is Item => item !== null);
  const hole = await items(refs.hole!);
  const bore = await items(refs.bore!);
  const boss = await items(refs.boss!);
  const blockItems = await items(block.id);
  page.close();
  const rimAt = (list: Item[], z: number) => list.find((i) => i.curve === 'circle' && near([i.center![2]], [z]))!;
  const topRim = rimAt(hole, 25);
  const bossFoot = rimAt(boss, 0);
  const bossTop = rimAt(boss, 30);
  const boreFace = bore.find((i) => i.surface === 'cylinder')!;
  const bossFace = boss.find((i) => i.surface === 'cylinder')!;
  const front = blockItems.find((i) => i.surface === 'plane' && near(i.normal!.map(Math.abs), [0, 1, 0]) && near([i.origin![1]], [0]))!;
  const back = blockItems.find((i) => i.surface === 'plane' && near(i.normal!.map(Math.abs), [0, 1, 0]) && near([i.origin![1]], [20]))!;
  const top = blockItems.find((i) => i.surface === 'plane' && near(i.normal!.map(Math.abs), [0, 0, 1]) && near([i.origin![2]], [25]))!;
  for (const [what, found] of Object.entries({ topRim, bossFoot, bossTop, boreFace, bossFace, front, back, top })) assert.ok(found, `The Part Studio has no ${what}: ${JSON.stringify({ hole, bore, boss })}`);
  console.log(`  geometry: rim ${topRim.id}, bore ${boreFace.id}, boss ${bossFace.id}, front ${front.id}, back ${back.id}`);

  // A mate connector of the boss's own, at the centre of its top.
  const own = (await call('cadflow.partStudio.change', { changes: [{ add: { type: 'mateConnector', ref: 'own', parameters: { originQuery: [{ id: bossTop.id }], entityInferenceType: 'CENTER' } } }] })) as { refs: Record<string, string> };
  const partConnector = own.refs.own!;

  await client.call(tabsOpen, { url: app.assembly });
  await poll('the Assembly to answer', async () => (await client.call(functionsCall, { id: 'cadflow.assembly.tree' }).catch(() => null))?.result, 20_000);
  assert.deepEqual((await tree()).instances, [], 'The scratch Assembly must start empty.');

  // A bolt mated to the centre of the hole's rim, its foot on the rim.
  const made = await change([
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'plate' } },
    { fix: 'plate' },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'bolt', at: [0, 60, 0] } },
    { mate: { type: 'fastened', between: [{ instance: 'bolt', id: bossFoot.id, at: 'center' }, { instance: 'plate', id: topRim.id, at: 'center' }], ref: 'onRim', name: 'Bolt on rim' } },
  ]);
  const { plate, bolt } = made.refs as Record<string, string>;
  assert.equal((await mate(made.refs.onRim!)).state, 'ok');
  const boltAt = () => tree().then((t) => t.instances.find((i) => i.id === bolt)!.position);
  // The boss sits at 100, 0 in its Part Studio, so the bolt's origin is 100 mm back from the rim's centre.
  assert.ok(near(await boltAt(), [-80, 10, 25]), `The bolt is at ${JSON.stringify(await boltAt())}.`);
  console.log(`  bolt on the rim's centre: ${JSON.stringify(await boltAt())}`);
  await picture('bolt-on-rim');

  // The block grows 10 mm taller in its Part Studio; the hole goes through it all, and the bolt follows its rim up.
  await client.call(tabsOpen, { url: app.document });
  // The feature list answers before the Part Studio's edits are ready, which say not-available until then.
  let said = '';
  await poll('the Part Studio to take the edit', async () => {
    const answer = await client
      .call(functionsCall, { id: 'cadflow.partStudio.change', args: { changes: [{ edit: block.id, parameters: { depth: '35 mm' } }] } as never })
      .catch((error: { code?: string; message: string }) => ({ error: { code: error.code ?? 'failed', message: error.message } }));
    if (answer.error && answer.error.code !== 'not-available' && answer.error.code !== 'wrong-place') throw new Error(`${answer.error.code} ${answer.error.message}`);
    if (answer.error && answer.error.message !== said) console.log(`  waiting: ${(said = answer.error.message)}`);
    return answer.error ? undefined : true;
  }, 30_000);
  await client.call(tabsOpen, { url: app.assembly });
  const followed = await poll('the bolt to follow the rim', async () => {
    const at = await boltAt().catch(() => null);
    return at && near(at, [-80, 10, 35]) ? at : undefined;
  }, 30_000);
  console.log(`  the block grew; the bolt followed to ${JSON.stringify(followed)}`);
  await picture('bolt-followed');

  // A bearing seated in the side bore, by the middle of each axis, free to turn.
  const seated = await change([
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'bearing', at: [0, -60, 0] } },
    { mate: { type: 'revolute', between: [{ instance: 'bearing', id: bossFace.id, at: 'axisMiddle' }, { instance: plate, id: boreFace.id, at: 'axisMiddle' }], ref: 'inBore', name: 'Bearing in bore' } },
  ]);
  assert.equal((await mate(seated.refs.inBore!)).state, 'ok');
  // An offset along the axis it turns on, which leaves Onshape's own turn type, about z, with no turn.
  await change([{ edit: seated.refs.inBore, settings: { offset: [0, 0, 5] } }]);
  assert.equal((await mate(seated.refs.inBore!)).state, 'ok');
  console.log(`  bearing in the side bore: ${JSON.stringify(await mate(seated.refs.inBore!))}`);
  await picture('bearing-in-bore');

  // A motor on a connector at the hole's rim, turned 45 degrees to line up with a bolt circle,
  // onto the boss's own connector.
  const motor = await change([
    { connector: { on: { instance: plate, id: topRim.id, at: 'center' }, rotation: { axis: 'z', angle: 45 }, offset: [0, 0, 10], ref: 'circle', name: 'Bolt circle' } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'motor', at: [0, 120, 0] } },
    { mate: { type: 'fastened', between: [{ instance: 'motor', partConnector }, { connector: 'circle' }], ref: 'mount', name: 'Motor mount' } },
  ]);
  assert.equal((await mate(motor.refs.mount!)).state, 'ok');
  assert.deepEqual(await call('cadflow.assembly.connector', { connector: motor.refs.circle }), {
    id: motor.refs.circle,
    name: 'Bolt circle',
    on: { instance: plate, at: 'center' },
    offset: [0, 0, 10],
    rotation: { axis: 'z', angle: 45 },
    flip: false,
    reorient: '+x',
    align: null,
    between: null,
  });
  console.log(`  motor turned onto the bolt circle: ${JSON.stringify(await mate(motor.refs.mount!))}`);
  await picture('motor-on-bolt-circle');

  // Every other kind of mate, and limits, read back as they were set.
  const kinds = await change([
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'pin', at: [150, 0, 0] } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'ball', at: [200, 0, 0] } },
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'second', at: [0, 0, 100] } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'rider', at: [250, 0, 0] } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'roller', at: [0, -150, 0] } },
    { mate: { type: 'pinSlot', between: [{ origin: 'pin' }, { instance: plate, id: top.id, at: 'centroid' }], limits: { x: { min: -5, max: 5 } }, ref: 'slot' } },
    { mate: { type: 'ball', between: [{ origin: 'ball' }, { assemblyOrigin: 'z' }], limits: { cone: 30 }, ref: 'joint' } },
    { mate: { type: 'slider', between: [{ origin: 'rider' }, { instance: plate, id: top.id, at: 'centroid' }], limits: { z: { min: 0, max: 50 } }, ref: 'rail' } },
    { mate: { type: 'tangent', between: [{ instance: 'roller', id: bossFace.id }, { instance: plate, id: front.id }], ref: 'touch' } },
    { mate: { type: 'width', tab: [{ instance: 'second', id: front.id, at: 'centroid' }, { instance: 'second', id: back.id, at: 'centroid' }], width: [{ instance: plate, id: front.id, at: 'centroid' }, { instance: plate, id: back.id, at: 'centroid' }], ref: 'centred' } },
  ]);
  const states = await Promise.all(['slot', 'joint', 'rail', 'touch', 'centred'].map(async (ref) => [ref, (await mate(kinds.refs[ref]!)).type, (await mate(kinds.refs[ref]!)).state]));
  console.log(`  other kinds: ${JSON.stringify(states)}`);
  assert.deepEqual(states, [['slot', 'pinSlot', 'ok'], ['joint', 'ball', 'ok'], ['rail', 'slider', 'ok'], ['touch', 'tangent', 'ok'], ['centred', 'width', 'ok']]);
  assert.deepEqual(await call('cadflow.assembly.mate', { mate: kinds.refs.rail }), {
    id: kinds.refs.rail,
    name: (await mate(kinds.refs.rail!)).name,
    type: 'slider',
    between: [{ origin: kinds.refs.rider }, { instance: plate, at: 'centroid' }],
    flip: false,
    reorient: '+x',
    offset: [0, 0, 0],
    rotation: null,
    limits: { z: { min: 0, max: 50 } },
  });
  const joint = (await call('cadflow.assembly.mate', { mate: kinds.refs.joint })) as { between: unknown; limits: unknown };
  assert.deepEqual([joint.between, joint.limits], [[{ origin: kinds.refs.ball }, { assemblyOrigin: 'z' }], { cone: 30 }]);
  await picture('every-kind');

  // A turn about the axis a revolute turns freely about is refused before anything is sent.
  const turn = await refused('cadflow.assembly.change', { changes: [{ edit: seated.refs.inBore, settings: { rotation: { axis: 'z', angle: 30 } } }] });
  assert.equal(turn.code, 'invalid-args');
  console.log(`  refused: ${turn.message}`);
  await change([{ edit: seated.refs.inBore, settings: { rotation: { axis: 'x', angle: 30 }, limits: { angle: { min: -90, max: 90 } } } }]);
  assert.equal((await mate(seated.refs.inBore!)).state, 'ok');

  // Mates in a folder of the mate list, one moved in after, the folder renamed and unpacked.
  const filed = await change([{ folder: { name: 'Joints', holds: [kinds.refs.slot, kinds.refs.joint], ref: 'joints' } }, { move: kinds.refs.rail, into: 'joints' }, { rename: 'joints', name: 'Moving joints' }]);
  const folder = filed.refs.joints!;
  const filedTree = await tree();
  assert.deepEqual(filedTree.mateFolders.map((f) => [f.name, f.holds.toSorted()]), [['Moving joints', [kinds.refs.slot, kinds.refs.joint, kinds.refs.rail].toSorted()]]);
  assert.deepEqual(filedTree.mates.filter((m) => m.folder === folder).map((m) => m.state), ['ok', 'ok', 'ok']);
  console.log(`  mate folder: ${JSON.stringify(filedTree.mateFolders)}`);
  await picture('mate-folder');
  await change([{ move: kinds.refs.rail, after: seated.refs.inBore }, { unpack: folder }]);
  const unpacked = await tree();
  assert.deepEqual(unpacked.mateFolders, []);
  assert.ok(unpacked.mates.every((m) => m.folder === null));
} finally {
  await app.quit();
}
