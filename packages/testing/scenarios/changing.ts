// Changing the model in the run's branch of the scratch document, after the features the branch
// starts with. Acme blocks adds a block as one step, edits, renames, suppresses and deletes it;
// Onshape rejects an extrude of nothing and a step is taken back whole; it inserts a part from the
// version the branch was made from; Globex limits changes a
// depth and stops a step through model.changing.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { parseAddress } from '../src/scratch-branch.ts';

const app = await launchOnshape({
  packages: ['acme.blocks', 'globex.limits'],
  files: {
    'packages.json': '{ "on": ["acme.blocks"] }\n',
  },
});
const { document } = app;
const { client } = app;
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const all = async () => (await run('acme.blocks.list')) as string[];
// The features the run added, after those the branch starts with. A block that meets the branch's
// own part builds with a note from Onshape, shown as info: it is built all the same.
let start: string[] = [];
const features = async () => (await all()).slice(start.length).map((feature) => feature.replace(/: info$/, ': ok'));
// Every block the run added, so the end takes away what is left even when a check fails.
const added: { block: string; sketch: string }[] = [];
// Every part the run inserted, likewise.
const inserted: string[] = [];

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.blocks: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  // The feature list fills in after the tab opens: the branch starts with features of its own.
  for (let tries = 0; tries < 40 && (await all()).length === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 250));
  start = await all();
  assert.ok(start.length > 0, 'The scratch Part Studio shows its features.');
  console.log(`  the branch starts with: ${start.join(', ')}`);

  // A sketch with a rectangle and two dimensions, then its extrude, as one step.
  const block = (await run('acme.blocks.add')) as { block: string; sketch: string };
  added.push(block);
  // Onshape numbers a new feature after those already there.
  const [sketch, extrude] = await features();
  assert.match(sketch ?? '', /^Sketch \d+: ok$/);
  assert.match(extrude ?? '', /^Extrude \d+: ok$/);
  console.log(`  added ${JSON.stringify(block)}: ${(await features()).join(', ')}`);
  await app.screenshot('block-added');

  assert.deepEqual(await run('acme.blocks.deepen'), { depth: '50 mm' });
  assert.deepEqual(await run('acme.blocks.rename'), { name: 'Acme block' });
  assert.deepEqual(await features(), [sketch, 'Acme block: ok']);
  console.log(`  deepened and renamed: ${(await features()).join(', ')}`);
  await app.screenshot('block-deeper');
  assert.deepEqual(await run('acme.blocks.suppress'), { suppressed: true });
  assert.deepEqual(await features(), [sketch, 'Acme block: suppressed']);
  assert.deepEqual(await run('acme.blocks.suppress'), { suppressed: false });
  console.log('  suppressed and unsuppressed');

  // Onshape rejects an extrude of a face that is not there, with its own message.
  const bad = (await run('acme.blocks.badReference')) as { code: string; message: string };
  assert.equal(bad.code, 'rejected');
  assert.deepEqual(await features(), [sketch, 'Acme block: ok']);
  console.log(`  rejected: ${bad.message}`);

  // The sketch is made, the extrude of nothing fails, and the whole step is taken back.
  const half = (await run('acme.blocks.halfBlock')) as { code: string; message: string };
  assert.equal(half.code, 'rejected');
  assert.deepEqual(await features(), [sketch, 'Acme block: ok']);
  console.log(`  half a block, taken back: ${half.message}`);
  await app.screenshot('after-rejected');

  // A rename, then a move above the sketch, which leaves the block failing: both are taken back.
  const misorder = (await run('acme.blocks.misorder')) as { code: string; message: string };
  assert.equal(misorder.code, 'rejected');
  assert.deepEqual(await features(), [sketch, 'Acme block: ok']);
  console.log(`  renamed and moved above its sketch, taken back: ${misorder.message}`);

  assert.deepEqual(await run('acme.blocks.remove'), { deleted: [block.block, block.sketch] });
  added.pop();
  assert.deepEqual(await features(), []);
  console.log('  deleted the block and its sketch');

  // Part 1 from the version this branch was made from, by Onshape's ids, as from another document:
  // a Derived feature, as the Insert dialog makes. Its input is given by id, which is all the
  // socket offers.
  const { document: documentId, element: elementId } = parseAddress(document);
  const from = { documentId, versionId: app.startVersion, elementId };
  const part = (await run('acme.blocks.insert', { from, part: 'Part 1', configuration: { List_cadflowSize: 'Large' } })) as { id: string };
  inserted.push(part.id);
  const derived = await features();
  assert.equal(derived.length, 1, `One feature was added: ${derived.join(', ')}`);
  assert.match(derived[0]!, /: ok$/);
  console.log(`  inserted from a version: ${derived[0]}`);
  await app.screenshot('derived-from-version');
  const unconfigured = (await run('acme.blocks.insert', { from, part: 'Part 1' })) as { code: string; message: string };
  assert.equal(unconfigured.code, 'invalid-args');
  console.log(`  refused with no configuration: ${unconfigured.message}`);
  await run('acme.blocks.delete', { id: inserted.pop() });
  assert.deepEqual(await features(), []);

  // Globex limits changes the depth of Acme's extrude before it is sent, then stops a step.
  await client.call(packagesTurnOn, { id: 'globex.limits' });
  await logLine(client, 'globex.limits: Started in a tab', mark);
  await client.call(settingsSet, { id: 'globex.limits.depth', value: '10 mm' });
  const changed = await logMark(client);
  const shallow = (await run('acme.blocks.add')) as { block: string; sketch: string };
  added.push(shallow);
  console.log(`  logged: ${await logLine(client, 'globex.limits: Set the depth of the extrudes acme.blocks adds to 10 mm.', changed)}`);
  await app.screenshot('block-shallow');
  await client.call(settingsSet, { id: 'globex.limits.stop', value: true });
  await assert.rejects(run('acme.blocks.deepen'), (error: { code: string; message: string }) => {
    assert.equal(error.code, 'failed');
    assert.match(error.message, /globex\.limits stopped this change/);
    console.log(`  stopped: ${error.message}`);
    return true;
  });
  await client.call(settingsSet, { id: 'globex.limits.stop', value: false });
} finally {
  // Leaves the Part Studio as it was.
  for (const id of inserted) await run('acme.blocks.delete', { id }).catch((error: unknown) => console.log(`  could not delete ${id}: ${String(error)}`));
  for (const ids of added.toReversed()) await run('acme.blocks.remove', ids).catch((error: unknown) => console.log(`  could not delete ${JSON.stringify(ids)}: ${String(error)}`));
  console.log(`  left: ${JSON.stringify(await features().catch(() => 'unknown'))}`);
  await app.quit();
}
