// Reading geometry in the run's branch of the scratch document, as a package would through outside
// control. A 10 mm hole goes through its block. In the Part Studio, the block's top lists its outline
// and then the hole's rim, and a rod down the hole meets the hole's face along its length. In the
// Assembly, the block goes in twice, one 60 mm above the other: each instance reads where it is put,
// and a rod down both holes finds each and the gap between them.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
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
type Loop = { edges: string[]; vertices: string[] };
type Face = { id: string; surface: string; origin?: Point; normal?: Point; hole?: boolean; ends?: [Point, Point]; loops: Loop[]; path?: string[] };
type PartGeometry = { faces: Face[]; edges: { id: string; curve: string; faces: string[] }[]; vertices: { id: string; point: Point }[] };
type Hit = { face: string; part: string; path?: string[]; from: number; to: number };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

try {
  await client.call(tabsOpen, { url: app.document });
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
    ],
  })) as { refs: Record<string, string> };
  await call('cadflow.partStudio.change', { changes: [{ edit: refs.hole, parameters: { operationType: 'REMOVE', oppositeDirection: false } }] });

  // The block's top: its outline first, anticlockwise from above, then the rim of the hole.
  const part = ((await call('cadflow.partStudio.parts')) as { id: string; name: string }[]).find((p) => p.name === 'Part 1');
  assert.ok(part, 'The Part Studio has Part 1.');
  const block = (await call('cadflow.partStudio.partGeometry', { part: part.id })) as PartGeometry;
  const top = block.faces.find((face) => face.surface === 'plane' && same(face.normal, [0, 0, 1]) && face.origin?.[2] === 25);
  assert.ok(top, `The block has a top: ${JSON.stringify(block.faces)}`);
  assert.deepEqual(top.loops.map((loop) => loop.edges.length), [4, 1]);
  const at = new Map(block.vertices.map((vertex) => [vertex.id, vertex.point]));
  const corners = top.loops[0]!.vertices.map((id) => at.get(id)!);
  const area = corners.reduce((sum, p, i) => sum + (p[0] * corners[(i + 1) % 4]![1] - corners[(i + 1) % 4]![0] * p[1]) / 2, 0);
  assert.equal(area, 800, `The outline runs anticlockwise around 40 by 20 mm: ${JSON.stringify(corners)}`);
  const hole = block.faces.find((face) => face.surface === 'cylinder' && face.hole);
  assert.ok(hole, 'The block has a hole.');
  const rim = block.edges.find((edge) => edge.id === top.loops[1]!.edges[0]);
  assert.deepEqual([rim?.curve, rim?.faces.toSorted()], ['circle', [top.id, hole.id].toSorted()]);
  console.log(`  the top's loops: ${JSON.stringify(top.loops)}`);

  // A rod a little wider than the hole meets the hole's face along its whole length.
  const down = { through: [20, 10, -10], direction: [0, 0, 1], radius: 5.5 };
  const studioHits = (await call('cadflow.partStudio.alongLine', { line: down })) as { hits: Hit[]; unread: string[] };
  assert.deepEqual(studioHits.hits.filter((hit) => hit.face === hole.id).map((hit) => [hit.from, hit.to]), [[10, 35]]);
  console.log(`  down the hole: ${JSON.stringify(studioHits.hits)}`);

  // In the Assembly, the block twice, one 60 mm above the other.
  await client.call(tabsOpen, { url: app.assembly });
  await poll('the Assembly to answer', async () => {
    const answer = await client.call(functionsCall, { id: 'cadflow.assembly.tree' }).catch(() => null);
    return answer && !answer.error;
  }, 20_000);
  await call('cadflow.assembly.change', {
    changes: [
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'low' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'high', at: [0, 0, 60] } },
    ],
  });
  type Instance = { id: string; path: string[]; position: Point; axes: { x: Point; y: Point; z: Point } };
  const instances = ((await call('cadflow.assembly.tree')) as { instances: Instance[] }).instances.toSorted((a, b) => a.position[2] - b.position[2]);
  assert.deepEqual(instances.map((instance) => [instance.position, instance.axes.z]), [[[0, 0, 0], [0, 0, 1]], [[0, 0, 60], [0, 0, 1]]]);
  const [low, high] = instances as [Instance, Instance];

  // The upper block's hole and top, read where the instance puts them.
  const [placed] = (await call('cadflow.assembly.geometry', { items: [{ path: high.path, id: hole.id }] })) as Face[];
  assert.deepEqual(placed?.ends?.map((end) => end[2]).toSorted((a, b) => a - b), [60, 85]);
  const upper = (await call('cadflow.assembly.partGeometry', { path: high.path })) as PartGeometry;
  const upperTop = upper.faces.find((face) => face.id === top.id);
  assert.deepEqual([upperTop?.origin?.[2], upperTop?.path, upperTop?.loops], [85, high.path, top.loops]);

  // Down both holes: each block's hole, and the 35 mm gap between them.
  const assemblyHits = (await call('cadflow.assembly.alongLine', { line: down })) as { hits: Hit[]; unread: string[][] };
  const holes = assemblyHits.hits.filter((hit) => hit.face === hole.id);
  assert.deepEqual(holes.map((hit) => [hit.path, hit.from, hit.to]), [[low.path, 10, 35], [high.path, 70, 95]]);
  assert.deepEqual(assemblyHits.unread, []);
  console.log(`  down both holes: ${JSON.stringify(holes)}, a gap of ${holes[1]!.from - holes[0]!.to} mm`);
  await call('cadflow.view.fit');
  await app.screenshot('two-blocks');
} finally {
  await app.quit();
}
