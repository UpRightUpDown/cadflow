// Mate relations and mate values on the scratch document. Its Assembly must start empty, and its
// Part Studio must have Part 1. Acme gears hinges two wheels on a fixed base and gears them, the
// second turning twice as far, as one step; it turns the first wheel and reads where both are, and
// slides a third part along the base.
// Onshape refuses to replicate from a mate that holds no face, and a revolute mate cannot be lifted:
// neither leaves anything behind.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.gears'],
  files: { 'packages.json': '{ "on": ["acme.gears"] }\n' },
});
const { client } = app;
type Values = { x: number; y: number; z: number; angle: number };
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const tree = async () => (await run('acme.gears.tree')) as string[];
const values = async (gears: unknown) => (await run('acme.gears.values', gears as Record<string, unknown>)) as { first: Values; second: Values };

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: app.assembly });
  await logLine(client, 'acme.gears: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  assert.deepEqual(await tree(), [], 'The scratch Assembly must start empty.');

  // Two hinges and a gear between them, as one step.
  const gears = (await run('acme.gears.add')) as Record<string, string>;
  assert.deepEqual(await tree(), ['Acme first: revolute, ok', 'Acme second: revolute, ok', 'Acme gear: gear of 2, ok']);
  console.log(`  geared: ${(await tree()).join(', ')}`);
  const start = await values(gears);
  console.log(`  at the start: ${JSON.stringify(start)}`);

  // The second wheel turns twice as far the other way: -180 degrees, which reads as 180.
  assert.deepEqual(await run('acme.gears.turn', { ...gears, angle: 90 }), { turned: true });
  const turned = await values(gears);
  console.log(`  turned the first 90 degrees: ${JSON.stringify(turned)}`);
  assert.equal(turned.first.angle, 90);
  assert.equal(Math.abs(turned.second.angle), 180);
  await app.screenshot('gears-turned');

  // 30 degrees: the second is at -60.
  await run('acme.gears.turn', { ...gears, angle: 30 });
  const again = await values(gears);
  assert.equal(again.first.angle, 30);
  assert.equal(again.second.angle, -60);
  console.log(`  turned to 30 degrees: ${JSON.stringify(again)}`);

  // A slider moves by distance: 15 mm along, read back as it was sent.
  assert.deepEqual(await run('acme.gears.slide', gears), { z: 15 });
  console.log(`  slid 15 mm: ${(await tree()).join(', ')}`);
  const before = await tree();

  const copy = (await run('acme.gears.copy', gears)) as { code: string; message: string };
  assert.equal(copy.code, 'rejected');
  assert.deepEqual(await tree(), before);
  console.log(`  replicate refused: ${copy.message}`);

  const lift = (await run('acme.gears.lift', gears)) as { code: string; message: string };
  assert.equal(lift.code, 'invalid-args');
  assert.deepEqual(await values(gears), again);
  console.log(`  lift refused: ${lift.message}`);
  await app.screenshot('after-refused');
} finally {
  await app.quit();
}
