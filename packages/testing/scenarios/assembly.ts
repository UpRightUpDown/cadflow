// Changing an Assembly on the scratch document. Its Assembly
// must start empty, and its Part Studio must have Part 1. Acme pairs inserts Part 1 twice and
// fastens one on the other as one step, stacks a third part onto a connector, moves, fixes, hides
// and edits; Onshape refuses a mate that holds a part to itself and a move of a fixed part, and
// each step is taken back whole; Globex limits lifts an insert and stops a step through
// model.changing.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.pairs', 'globex.limits'],
  files: {
    'packages.json': '{ "on": ["acme.pairs"] }\n',
  },
});
const { assembly: assemblyUrl } = app;
const { client } = app;
type Pair = { base: string; top: string; mate: string; third?: string; connector?: string };
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const tree = async () => (await run('acme.pairs.tree')) as string[];
// Every pair the run made, so the end takes away what is left even when a check fails.
const made: Pair[] = [];

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: assemblyUrl });
  await logLine(client, 'acme.pairs: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  assert.deepEqual(await tree(), [], 'The scratch Assembly must start empty.');

  // Two instances and a fastened mate, as one step.
  const pair = (await run('acme.pairs.add')) as Pair;
  made.push(pair);
  // The mate holds the two 25 mm apart; Onshape solves it by moving the base down.
  assert.deepEqual(await tree(), ['Part 1 <1> at 0,0,-25', 'Part 1 <2> at 0,0,0', 'Acme pair: fastened, ok']);
  console.log(`  inserted and fastened ${JSON.stringify(pair)}`);
  await app.screenshot('pair-added');

  // The top part isolated with Onshape's own Isolate, the base faded behind it, and the isolate ended.
  const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.pairs', code })).result;
  const panelOpen = "return [...document.querySelectorAll('*')].some((e) => e.children.length === 0 && e.textContent.trim() === 'Isolate' && e.getBoundingClientRect().width > 0);";
  await evaluate(`await cadflow.view.isolate([${JSON.stringify(pair.top)}], { opacity: 0.3 }); await new Promise((r) => setTimeout(r, 500)); return null;`);
  assert.equal(await evaluate(panelOpen), true, "Onshape's Isolate panel did not open.");
  await app.screenshot('pair-isolated');
  await evaluate('await cadflow.view.isolate([]); await new Promise((r) => setTimeout(r, 500)); return null;');
  assert.equal(await evaluate(panelOpen), false);

  // A connector 50 mm up the base, and a third part onto it.
  const stacked = (await run('acme.pairs.stack', pair)) as { third: string; connector: string; position: number[] };
  Object.assign(pair, { third: stacked.third, connector: stacked.connector });
  assert.deepEqual(stacked.position, [0, 0, 25]);
  console.log(`  stacked onto a connector: ${(await tree()).join(', ')}`);

  assert.deepEqual(await run('acme.pairs.move', pair), { position: [0, 50, 0] });
  assert.deepEqual(await run('acme.pairs.fix', pair), { fixed: true });
  assert.deepEqual(await run('acme.pairs.hide', pair), { hidden: true });
  console.log(`  moved, fixed and hid: ${(await tree()).join(', ')}`);
  await app.screenshot('pair-moved');
  assert.deepEqual(await run('acme.pairs.fix', pair), { fixed: false });
  assert.deepEqual(await run('acme.pairs.hide', pair), { hidden: false });
  const hinge = (await run('acme.pairs.hinge', pair)) as { name: string; type: string; state: string };
  assert.deepEqual([hinge.name, hinge.type, hinge.state], ['Acme hinge', 'revolute', 'ok']);
  const before = await tree();

  // Onshape cannot solve a mate that holds a part to itself: the connector made for it goes too.
  const bad = (await run('acme.pairs.badMate', pair)) as { code: string; message: string };
  assert.equal(bad.code, 'rejected');
  assert.deepEqual(await tree(), before);
  console.log(`  rejected: ${bad.message}`);

  // A fixed part cannot move: the fix is taken back with the move.
  const stuck = (await run('acme.pairs.stuckMove', pair)) as { code: string; message: string };
  assert.equal(stuck.code, 'rejected');
  assert.deepEqual(await tree(), before);
  console.log(`  fixed then moved, taken back: ${stuck.message}`);
  await app.screenshot('after-rejected');

  // Globex limits lifts Acme's inserts before they are sent, then stops a step.
  await client.call(packagesTurnOn, { id: 'globex.limits' });
  await logLine(client, 'globex.limits: Started in a tab', mark);
  await client.call(settingsSet, { id: 'globex.limits.lift', value: '30' });
  const changed = await logMark(client);
  const lifted = (await run('acme.pairs.add')) as Pair;
  made.push(lifted);
  console.log(`  logged: ${await logLine(client, 'globex.limits: Lifted the parts acme.pairs inserts by 30 mm.', changed)}`);
  assert.ok((await tree()).includes('Part 1 <5> at 0,0,30'), 'Globex limits lifted the new pair 30 mm.');
  console.log(`  lifted: ${(await tree()).join(', ')}`);
  await client.call(settingsSet, { id: 'globex.limits.lift', value: '' });
  await client.call(settingsSet, { id: 'globex.limits.stop', value: true });
  await assert.rejects(run('acme.pairs.hinge', lifted), (error: { code: string; message: string }) => {
    assert.equal(error.code, 'failed');
    assert.match(error.message, /globex\.limits stopped this change/);
    console.log(`  stopped: ${error.message}`);
    return true;
  });
  await client.call(settingsSet, { id: 'globex.limits.stop', value: false });
} finally {
  // Leaves the Assembly as it was.
  for (const pair of made.toReversed()) await run('acme.pairs.remove', pair).catch((error: unknown) => console.log(`  could not delete ${JSON.stringify(pair)}: ${String(error)}`));
  console.log(`  left: ${JSON.stringify(await tree().catch(() => 'unknown'))}`);
  await app.quit();
}
