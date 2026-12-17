// Onshape's own commands on the scratch document, through Acme dialogs. It lists the Part Studio's
// commands, again after a reload; opens Fillet, a sketch with Line in it, and an Extrude, and closes
// each without a change; checks the error for an unknown id; and opens a fastened mate in the
// Assembly, and closes it.
import assert from 'node:assert/strict';
import { tabsNavigate, tabsOpen } from '@cadflow/contracts/operations';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.dialogs'],
  files: {
    'packages.json': '{ "on": ["acme.dialogs"] }\n',
  },
});
const { document, assembly: assemblyUrl } = app;
const { client, runCommand: run } = app;
type Feature = { id: string; name: string; type: string };
const features = async () => (await run('acme.dialogs.features')) as Feature[];
const names = async () => (await features()).map((feature) => feature.name);
const opened = async (mark: number) => {
  await logLine(client, 'acme.dialogs: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
};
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
  await app.screenshot('fillet-open');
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

  // Extrude's own dialog.
  assert.deepEqual(await run('acme.dialogs.run', { id: 'extrude' }), { dialog: true });
  await app.screenshot('extrude-open');
  assert.deepEqual(await run('acme.dialogs.close'), { closed: true });
  assert.deepEqual(await names(), before);
  console.log('  opened Extrude and closed it');

  // An id Onshape does not offer.
  const unknown = (await run('acme.dialogs.run', { id: 'nope' })) as { code: string; message: string };
  assert.equal(unknown.code, 'not-found');
  console.log(`  unknown id: ${unknown.code}: ${unknown.message}`);

  // The Assembly's tools, and a fastened mate, closed again.
  mark = await logMark(client);
  await client.call(tabsOpen, { url: assemblyUrl });
  await opened(mark);
  const tools = (await run('acme.dialogs.list')) as string[];
  assert.ok(tools.includes('mate:FASTENED'), `mate:FASTENED is not in ${tools.join(', ')}`);
  assert.deepEqual(await run('acme.dialogs.run', { id: 'mate:FASTENED' }), { dialog: true });
  await app.screenshot('mate-open');
  assert.deepEqual(await run('acme.dialogs.close'), { closed: true });
  console.log(`  the Assembly offers ${tools.length} commands; opened a fastened mate and closed it`);
} finally {
  await app.quit();
}
