// Mates and mate connectors anywhere Onshape's own dialogs put them, on the run's branch of the
// scratch document. Its Assembly must start empty, and its Part Studio must have Part 1, a block 40
// by 20 by 25 mm. The run cuts a hole down through the block and a bore across it, chamfers the
// bore's back rim, stands a boss beside it as a second part with a mate connector of its own, lays
// a tab with a square hole and one rounded corner as a third part, and then, through outside control as a package would: mates a bolt to the center of the hole's rim
// and edits the block, and the bolt follows; seats a bearing in the side bore; turns a motor on a
// connector to line up with a bolt circle; makes pin slot, ball, tangent and width mates and
// limits; reads back what it set; refuses a turn Onshape would leave failing; puts mates in a
// folder of the mate list; and stacks a connector on a connector, and puts parts on the chamfer's
// tip, on the corner the tab's rounding cut off and on the center of its square hole.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { findPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape();
const { client, call } = app;
const refused = (id: string, args: Record<string, unknown>) =>
  call(id, args).then(
    () => assert.fail(`${id} was meant to be refused.`),
    (error: { code: string; message: string }) => error,
  );
type Point = [number, number, number];
type Item = { kind: string; id: string; surface?: string; curve?: string; radius?: number; axis?: Point; normal?: Point; origin?: Point; center?: Point; from?: Point; to?: Point };
type Tree = {
  instances: { id: string; name: string; position: Point }[];
  mates: { id: string; name: string; type: string; state: string; message?: string; folder: string | null; hidden: boolean }[];
  connectors: { id: string; name: string; instance: string | null; state: string }[];
  mateFolders: { id: string; name: string; holds: string[] }[];
};
const near = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-3);
const change = async (changes: unknown[]) => (await call('cadflow.assembly.change', { changes })) as { added: string[]; refs: Record<string, string> };
const tree = async () => (await call('cadflow.assembly.tree')) as Tree;
// Pictures show the whole Assembly, so the parts that moved are in them. The fit turns the camera
// over the next moment, and the 3D view places what moved after the tree shows it, so the picture
// waits for a fit that leaves the camera where the last one did, to within near's tolerance.
const numbers = (value: unknown): number[] => (typeof value === 'number' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(numbers) : []);
const picture = async (name: string) => {
  let last: number[] = [];
  await poll('the view to settle', async () => {
    await call('cadflow.view.fit');
    const camera = numbers(await call('cadflow.view.camera'));
    const settled = camera.length > 0 && near(camera, last);
    last = camera;
    return settled;
  }, 20_000);
  await app.screenshot(name);
};
const mate = async (id: string) => (await tree()).mates.find((m) => m.id === id)!;

try {
  await client.call(tabsOpen, { url: app.document });
  const features = await poll('the feature list', async () => {
    const listed = await call('cadflow.partStudio.features').catch(() => null);
    return Array.isArray(listed) && listed.length > 0 ? (listed as { id: string; type: string }[]) : undefined;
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
      { sketch: { ref: 'tabSketch', on: { plane: 'top' }, entities: [{ rectangle: 'tab', from: [60, 30], to: [80, 40] }] } },
      { add: { type: 'extrude', ref: 'tab', parameters: { entities: [{ sketchRegions: 'tabSketch' }], depth: '5 mm' } } },
      { sketch: { ref: 'squareSketch', on: { plane: 'top' }, entities: [{ rectangle: 'square', from: [67, 33], to: [73, 37] }] } },
      { add: { type: 'extrude', ref: 'square', parameters: { entities: [{ sketchRegions: 'squareSketch' }], depth: '5 mm' } } },
    ],
  })) as { refs: Record<string, string> };
  await call('cadflow.partStudio.change', {
    changes: [
      { edit: refs.hole, parameters: { operationType: 'REMOVE', endBound: 'THROUGH_ALL' } },
      { edit: refs.bore, parameters: { operationType: 'REMOVE', oppositeDirection: true, endBound: 'THROUGH_ALL' } },
      { edit: refs.square, parameters: { operationType: 'REMOVE', endBound: 'THROUGH_ALL' } },
    ],
  });

  // The faces and edges a feature made, or every one, from Onshape's own page: nothing in the api
  // lists them. The view can still show the model from before the last change, so each is waited
  // for until it is there.
  const page = await findPage(join(app.run, 'profile'), 'the document', (url) => url.startsWith(app.document.split('/e/')[0]!));
  const find = (what: string, test: (item: Item) => boolean, feature?: string) =>
    poll(`the 3D view to show ${what}`, async () => {
      const ids = await page.read<string[]>(
        // oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- no api lists the faces and edges a feature made, so the check reads the view
        `Object.entries(btTs.graphics.viewer.getActiveViewer()?.getModelViewManagers()?.getManager()?.displayedPartStudio?.bodyComponent?.idToMetaData ?? {}).filter(([, m]) => ${feature === undefined ? 'true' : `m.featureIds?.includes(${JSON.stringify(feature)})`}).map(([id]) => id)`,
      );
      const items = ids.length > 0 ? ((await call('cadflow.partStudio.geometry', { ids })) as (Item | null)[]) : [];
      return items.find((item): item is Item => item !== null && test(item));
    }, 10_000);
  const rimAt = (z: number) => (i: Item) => i.curve === 'circle' && near([i.center![2]], [z]);
  // A 1 mm chamfer on the bore's back rim makes a conical face with a tip, and a 3 mm round on one
  // corner of the tab leaves the corner it cut off as Onshape's virtual sharp.
  const backRim = await find("the bore's back rim", (i) => i.curve === 'circle' && near([i.center![1]], [20]), refs.bore);
  const corner = await find("the tab's upright edge at 80, 40", (i) => i.curve === 'line' && near([...i.from!.slice(0, 2), ...i.to!.slice(0, 2)], [80, 40, 80, 40]), refs.tab);
  const rounded = (await call('cadflow.partStudio.change', {
    changes: [
      { add: { type: 'chamfer', ref: 'chamfer', parameters: { entities: [{ id: backRim.id }], width: '1 mm' } } },
      { add: { type: 'fillet', ref: 'round', parameters: { entities: [{ id: corner.id }], radius: '3 mm' } } },
    ],
  })) as { refs: Record<string, string> };
  const cone = await find("the chamfer's cone", (i) => i.surface === 'cone', rounded.refs.chamfer);
  const roundedEdge = await find("the round's top edge", rimAt(5), rounded.refs.round);
  const squareEdge = await find("an edge of the square hole's top", (i) => i.curve === 'line' && near([i.from![2], i.to![2]], [5, 5]), refs.square);
  // The round gives the tab's top a new id, and no feature in particular, so it is found among everything.
  const tabTop = await find("the tab's top", (i) => i.surface === 'plane' && near(i.normal!, [0, 0, 1]) && near([i.origin![2]], [5]) && i.origin![0]! > 55);
  const topRim = await find("the hole's top rim", rimAt(25), refs.hole);
  const bossFoot = await find("the boss's foot", rimAt(0), refs.boss);
  const bossTop = await find("the boss's top rim", rimAt(30), refs.boss);
  const boreFace = await find("the bore's face", (i) => i.surface === 'cylinder', refs.bore);
  const bossFace = await find("the boss's face", (i) => i.surface === 'cylinder', refs.boss);
  const side = (y: number) => (i: Item) => i.surface === 'plane' && near(i.normal!.map(Math.abs), [0, 1, 0]) && near([i.origin![1]], [y]);
  const front = await find("the block's front", side(0), block.id);
  const back = await find("the block's back", side(20), block.id);
  const top = await find("the block's top", (i) => i.surface === 'plane' && near(i.normal!.map(Math.abs), [0, 0, 1]) && near([i.origin![2]], [25]), block.id);
  page.close();
  console.log(`  geometry: rim ${topRim.id}, bore ${boreFace.id}, boss ${bossFace.id}, front ${front.id}, back ${back.id}`);

  // A mate connector of the boss's own, at the center of its top.
  const own = (await call('cadflow.partStudio.change', { changes: [{ add: { type: 'mateConnector', ref: 'own', parameters: { originQuery: [{ id: bossTop.id }], entityInferenceType: 'CENTER' } } }] })) as { refs: Record<string, string> };
  const partConnector = own.refs.own!;

  await client.call(tabsOpen, { url: app.assembly });
  await poll('the Assembly to answer', async () => call('cadflow.assembly.tree').catch(() => null), 20_000);
  assert.deepEqual((await tree()).instances, [], 'The scratch Assembly must start empty.');

  // A bolt mated to the center of the hole's rim, its foot on the rim.
  const made = await change([
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'plate' } },
    { fix: 'plate' },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'bolt', at: [0, 60, 0] } },
    { mate: { type: 'fastened', between: [{ instance: 'bolt', id: bossFoot.id, at: 'center' }, { instance: 'plate', id: topRim.id, at: 'center' }], ref: 'onRim', name: 'Bolt on rim' } },
  ]);
  const { plate, bolt } = made.refs as Record<string, string>;
  assert.equal((await mate(made.refs.onRim!)).state, 'ok');
  const boltAt = () => tree().then((t) => t.instances.find((i) => i.id === bolt)!.position);
  // The boss sits at 100, 0 in its Part Studio, so the bolt's origin is 100 mm back from the rim's center.
  assert.ok(near(await boltAt(), [-80, 10, 25]), `The bolt is at ${JSON.stringify(await boltAt())}.`);
  console.log(`  bolt on the rim's center: ${JSON.stringify(await boltAt())}`);
  await picture('bolt-on-rim');

  // The block grows 10 mm taller in its Part Studio; the hole goes through it all, and the bolt follows its rim up.
  await client.call(tabsOpen, { url: app.document });
  // The feature list answers before the Part Studio's edits are ready, which say not-available until then.
  let said = '';
  await poll('the Part Studio to take the edit', async () => {
    const answer = await call('cadflow.partStudio.change', { changes: [{ edit: block.id, parameters: { depth: '35 mm' } }] }).then(
      () => ({ error: undefined }),
      (error: { code?: string; message: string }) => ({ error: { code: error.code ?? 'failed', message: error.message } }),
    );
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
    { mate: { type: 'width', tab: [{ instance: 'second', id: front.id, at: 'centroid' }, { instance: 'second', id: back.id, at: 'centroid' }], width: [{ instance: plate, id: front.id, at: 'centroid' }, { instance: plate, id: back.id, at: 'centroid' }], ref: 'centered' } },
  ]);
  const states = await Promise.all(['slot', 'joint', 'rail', 'touch', 'centered'].map(async (ref) => [ref, (await mate(kinds.refs[ref]!)).type, (await mate(kinds.refs[ref]!)).state]));
  console.log(`  other kinds: ${JSON.stringify(states)}`);
  assert.deepEqual(states, [['slot', 'pinSlot', 'ok'], ['joint', 'ball', 'ok'], ['rail', 'slider', 'ok'], ['touch', 'tangent', 'ok'], ['centered', 'width', 'ok']]);
  // Onshape makes a mate hidden. The eye on a tangent and a width mate's rows shows and hides each.
  const tangentAndWidth = [kinds.refs.touch!, kinds.refs.centered!];
  const hiddenNow = async () => Promise.all(tangentAndWidth.map(async (id) => (await mate(id)).hidden));
  assert.deepEqual(await hiddenNow(), [true, true]);
  await change(tangentAndWidth.map((id) => ({ hide: id })));
  assert.deepEqual(await hiddenNow(), [true, true]);
  await change(tangentAndWidth.map((id) => ({ show: id })));
  assert.deepEqual(await hiddenNow(), [false, false]);
  await change(tangentAndWidth.map((id) => ({ hide: id })));
  assert.deepEqual(await hiddenNow(), [true, true]);
  console.log('  tangent and width mates: made hidden, shown, hidden again');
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
  // Limits taken away, then turned on again with one end: the end taken away stays away, and an
  // end given alone is checked against the one it keeps.
  const railLimits = async () => ((await call('cadflow.assembly.mate', { mate: kinds.refs.rail })) as { limits: unknown }).limits;
  await change([{ edit: kinds.refs.rail, settings: { limits: null } }]);
  assert.equal(await railLimits(), null);
  await change([{ edit: kinds.refs.rail, settings: { limits: { z: { min: 2 } } } }]);
  assert.deepEqual(await railLimits(), { z: { min: 2, max: null } });
  assert.equal((await refused('cadflow.assembly.change', { changes: [{ edit: kinds.refs.rail, settings: { limits: { z: { max: 1 } } } }] })).code, 'invalid-args');
  console.log(`  slider limits taken away, then a min alone: ${JSON.stringify(await railLimits())}`);

  // A turn about the axis a revolute turns freely about is refused before anything is sent.
  const turn = await refused('cadflow.assembly.change', { changes: [{ edit: seated.refs.inBore, settings: { rotation: { axis: 'z', angle: 30 } } }] });
  assert.equal(turn.code, 'invalid-args');
  console.log(`  refused: ${turn.message}`);
  await change([{ edit: seated.refs.inBore, settings: { rotation: { axis: 'x', angle: 30 }, limits: { angle: { min: -90, max: 90 } } } }]);
  assert.equal((await mate(seated.refs.inBore!)).state, 'ok');
  const hinge = (await call('cadflow.assembly.mate', { mate: seated.refs.inBore })) as { rotation: unknown; limits: unknown };
  assert.deepEqual([hinge.rotation, hinge.limits], [{ axis: 'x', angle: 30 }, { angle: { min: -90, max: 90 } }]);

  // Mates in a folder of the mate list, one moved in after, the folder renamed and unpacked.
  const filed = await change([{ folder: { name: 'Joints', holds: [kinds.refs.slot, kinds.refs.joint], ref: 'joints' } }, { move: kinds.refs.rail, into: 'joints' }, { rename: 'joints', name: 'Moving joints' }]);
  const folder = filed.refs.joints!;
  const filedTree = await tree();
  // In the mate list's order: the two it was made with as they were, then the one moved into it, last.
  assert.deepEqual(filedTree.mateFolders.map((f) => [f.name, f.holds]), [['Moving joints', [kinds.refs.slot, kinds.refs.joint, kinds.refs.rail]]]);
  assert.deepEqual(filedTree.mates.filter((m) => m.folder === folder).map((m) => m.state), ['ok', 'ok', 'ok']);
  console.log(`  mate folder: ${JSON.stringify(filedTree.mateFolders)}`);
  await picture('mate-folder');
  // A mate Onshape takes but leaves failing, a second fastening of the bolt to the plate, made and
  // moved into the folder in one step: the step is refused and taken back whole.
  const clash = await refused('cadflow.assembly.change', { changes: [{ mate: { type: 'fastened', between: [{ origin: bolt }, { origin: plate }], ref: 'clash' } }, { move: 'clash', into: folder }] });
  assert.equal(clash.code, 'rejected', clash.message);
  const afterClash = await tree();
  assert.deepEqual([afterClash.mates.map((m) => [m.id, m.state, m.folder]), afterClash.mateFolders], [filedTree.mates.map((m) => [m.id, m.state, m.folder]), filedTree.mateFolders]);
  console.log(`  a failing mate moved into the folder: ${clash.message}`);
  await change([{ move: kinds.refs.rail, after: seated.refs.inBore }, { unpack: folder }]);
  const unpacked = await tree();
  assert.deepEqual(unpacked.mateFolders, []);
  assert.ok(unpacked.mates.every((m) => m.folder === null));

  // A connector 20 mm above the bolt circle's, with a cap on it, a part on the tip of the chamfer's
  // cone, one on the corner the tab's round cut off, and one on the center of the tab's square hole.
  const placed = await change([
    { connector: { on: { connector: motor.refs.circle }, offset: [0, 0, 20], ref: 'above', name: 'Above the bolt circle' } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'cap', at: [0, 200, 0] } },
    { mate: { type: 'fastened', between: [{ origin: 'cap' }, { connector: 'above' }], ref: 'capped' } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'sharp', at: [0, -200, 0] } },
    { mate: { type: 'fastened', between: [{ origin: 'sharp' }, { instance: plate, id: cone.id, at: 'point' }], ref: 'onTip' } },
    { insert: { from: 'Part Studio 1', part: 'Part 3', ref: 'tab' } },
    { mate: { type: 'fastened', between: [{ origin: 'tab' }, { origin: plate }], ref: 'tabbed' } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'pointer', at: [0, -250, 0] } },
    { mate: { type: 'fastened', between: [{ origin: 'pointer' }, { instance: 'tab', id: tabTop.id, at: 'virtualSharp', second: roundedEdge.id }], ref: 'onCorner' } },
    { insert: { from: 'Part Studio 1', part: 'Part 2', ref: 'ringed', at: [0, -300, 0] } },
    { mate: { type: 'fastened', between: [{ origin: 'ringed' }, { instance: 'tab', id: tabTop.id, at: 'loopCenter', second: squareEdge.id }], ref: 'onLoop' } },
  ]);
  assert.deepEqual(await Promise.all(['capped', 'onTip', 'tabbed', 'onCorner', 'onLoop'].map(async (ref) => (await mate(placed.refs[ref]!)).state)), ['ok', 'ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(((await call('cadflow.assembly.connector', { connector: placed.refs.above })) as { on: unknown }).on, { connector: motor.refs.circle });
  // The cone runs from the bore's 4 mm radius at 19 mm to 5 mm at the back face, so its sides meet
  // 4 mm in front of where it starts, on the bore's axis.
  const placedAt = (ref: string) => tree().then((t) => t.instances.find((i) => i.id === placed.refs[ref])!.position);
  const sharpAt = await placedAt('sharp');
  assert.ok(near(sharpAt, [30, 15, 12.5]), `The part on the cone's tip is at ${JSON.stringify(sharpAt)}.`);
  // The tab sits where its Part Studio made it, origin on the block's, so the corner it lost is at
  // 80, 40 on its 5 mm top.
  const pointerAt = await placedAt('pointer');
  assert.ok(near(pointerAt, [80, 40, 5]), `The part on the tab's virtual sharp is at ${JSON.stringify(pointerAt)}.`);
  const ringedAt = await placedAt('ringed');
  assert.ok(near(ringedAt, [70, 35, 5]), `The part on the square hole's center is at ${JSON.stringify(ringedAt)}.`);
  const onCorner = (await call('cadflow.assembly.mate', { mate: placed.refs.onCorner })) as { between: unknown };
  assert.deepEqual(onCorner.between, [{ origin: placed.refs.pointer }, { instance: placed.refs.tab, at: 'virtualSharp' }]);
  console.log(`  a connector on a connector, and parts on the cone's tip at ${JSON.stringify(sharpAt)}, the virtual sharp at ${JSON.stringify(pointerAt)} and the square hole's center at ${JSON.stringify(ringedAt)}`);
  await picture('connector-on-connector-and-inferred-points');
} finally {
  await app.quit();
}
