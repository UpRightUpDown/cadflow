// Onshape's own commands on the scratch document, through Acme dialogs. It lists the Part Studio's
// commands, again after a reload; opens Fillet, a sketch with Line in it, and an Extrude with a depth filled in and closes each
// without a change; checks the errors for an unknown id, a refused value and a parameter that is not
// there; commits an extrude of the last sketch as one step and deletes it; and opens a fastened
// mate with its offset on in the Assembly, named by CADFLOW_SCENARIO_ASSEMBLY, and closes it. The run
// leaves the document as it found it. Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { tabsNavigate, tabsOpen } from '@cadflow/contracts/operations';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const assemblyUrl = process.env.CADFLOW_SCENARIO_ASSEMBLY;
if (!assemblyUrl) throw new Error('This scenario needs CADFLOW_SCENARIO_ASSEMBLY: the address of the scratch document’s Assembly.');
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.dialogs'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.dialogs"] }\n',
  },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
type Feature = { id: string; name: string; type: string };
const features = async () => (await run('acme.dialogs.features')) as Feature[];
const names = async () => (await features()).map((feature) => feature.name);
const opened = async (mark: number) => {
  await logLine(client, 'acme.dialogs: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
};
// What the run added, so the end takes it out even when a check fails.
let added: string | null = null;

try {
  let mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await opened(mark);
  // The list, with ids that stay the same across a reload.
  const listed = (await run('acme.dialogs.list')) as string[];
  for (const id of ['newSketch', 'extrude', 'fillet']) assert.ok(listed.includes(id), `${id} is not in ${listed.join(', ')}`);
  mark = await logMark(client);
  await client.call(tabsNavigate, { to: document });
  await opened(mark);
  assert.deepEqual(await run('acme.dialogs.list'), listed);
  console.log(`  ${listed.length} commands, the same after a reload, starting ${listed.slice(0, 6).join(', ')}`);
  // Read once listing has waited for Onshape to load the Part Studio.
  const before = await names();
  console.log(`  the Part Studio holds: ${before.join(', ')}`);

  // Fillet's own dialog, closed again without a change.
  assert.deepEqual(await run('acme.dialogs.run', { id: 'fillet' }), { dialog: true });
  console.log(`  picture: ${await app.screenshot(`fillet-open-${theme}`)}`);
  assert.deepEqual(await run('acme.dialogs.close'), { closed: true });
  assert.deepEqual(await names(), before);
  console.log('  opened Fillet and closed it, and the model is as it was');

  // A new sketch, whose own tools then take the list's place, and one of them run inside it.
  assert.deepEqual(await run('acme.dialogs.run', { id: 'newSketch' }), { dialog: true });
  const inSketch = (await run('acme.dialogs.list')) as string[];
  assert.ok(inSketch.includes('LINESEGMENT'), `LINESEGMENT is not in ${inSketch.join(', ')}`);
  assert.deepEqual(await run('acme.dialogs.run', { id: 'LINESEGMENT' }), { dialog: false });
  const finishing = (await run('acme.dialogs.run', { id: 'extrude' })) as { code: string };
  assert.equal(finishing.code, 'busy');
  assert.deepEqual(await run('acme.dialogs.close'), { closed: true });
  assert.deepEqual(await names(), before);
  console.log(`  opened a sketch, ran Line in it, was refused Extrude there, and closed it: ${inSketch.length} commands in a sketch`);

  // Extrude with the depth from the package's setting, by its key's command.
  assert.deepEqual(await run('acme.dialogs.extrude'), { dialog: true });
  console.log(`  picture: ${await app.screenshot(`extrude-25mm-${theme}`)}`);
  assert.deepEqual(await run('acme.dialogs.close'), { closed: true });
  assert.deepEqual(await names(), before);
  console.log('  opened Extrude with 25 mm in it and closed it');

  // Errors: an id Onshape does not offer, a value it refuses, and a parameter that is not there.
  const unknown = (await run('acme.dialogs.run', { id: 'nope' })) as { code: string; message: string };
  assert.equal(unknown.code, 'command-not-found');
  console.log(`  unknown id: ${unknown.code}: ${unknown.message}`);
  const refused = (await run('acme.dialogs.run', { id: 'extrude', values: { depth: '5 kg' } })) as { code: string; message: string };
  assert.equal(refused.code, 'rejected');
  assert.deepEqual(await run('acme.dialogs.close'), { closed: false });
  console.log(`  refused value: ${refused.code}: ${refused.message}, and no dialog is left open`);
  const missing = (await run('acme.dialogs.run', { id: 'extrude', values: { height: '5 mm' } })) as { code: string; message: string };
  assert.equal(missing.code, 'invalid-args');
  assert.deepEqual(await run('acme.dialogs.close'), { closed: false });
  console.log(`  no such parameter: ${missing.code}: ${missing.message}`);
  assert.deepEqual(await names(), before);

  // A committed extrude of the last sketch, which has regions: one step, which the run then deletes.
  const sketch = (await features()).findLast((feature) => feature.type === 'newSketch');
  assert.ok(sketch, 'The scratch Part Studio needs a sketch.');
  const committed = (await run('acme.dialogs.commit', { id: 'extrude', values: { entities: [{ sketchRegions: sketch.id }], depth: '5 mm', operationType: 'NEW' } })) as { added?: string[]; code?: string; message?: string };
  assert.ok(committed.added, `commit failed: ${committed.code}: ${committed.message}`);
  added = committed.added[0]!;
  console.log(`  committed an extrude of ${sketch.name}: ${(await names()).join(', ')}`);
  console.log(`  picture: ${await app.screenshot(`committed-${theme}`)}`);
  await run('acme.dialogs.remove', { id: added });
  added = null;
  assert.deepEqual(await names(), before);
  console.log('  deleted it again');
  const wrong = (await run('acme.dialogs.commit', { id: 'extrude', values: { depth: 25 } })) as { code: string; message: string };
  assert.equal(wrong.code, 'invalid-args');
  console.log(`  commit with a number for a depth: ${wrong.code}: ${wrong.message}`);

  // The Assembly's tools, and a fastened mate with its offset on, closed again.
  mark = await logMark(client);
  await client.call(tabsOpen, { url: assemblyUrl });
  await opened(mark);
  const tools = (await run('acme.dialogs.list')) as string[];
  assert.ok(tools.includes('mate:FASTENED'), `mate:FASTENED is not in ${tools.join(', ')}`);
  assert.deepEqual(await run('acme.dialogs.run', { id: 'mate:FASTENED', values: { mateOffsetEnabled: true } }), { dialog: true });
  console.log(`  picture: ${await app.screenshot(`mate-open-${theme}`)}`);
  assert.deepEqual(await run('acme.dialogs.close'), { closed: true });
  console.log(`  the Assembly offers ${tools.length} commands; opened a fastened mate with its offset on and closed it`);
} finally {
  // Leaves the Part Studio as it was.
  if (added) await run('acme.dialogs.remove', { id: added }).catch((error: unknown) => console.log(`  could not delete ${added}: ${String(error)}`));
  await app.quit();
}
