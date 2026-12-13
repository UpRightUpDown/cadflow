// Replacing instances and inserting many of one part, on the scratch document's empty Assembly. A
// package inserts a base, a motor and an ISO cap screw, mated to the base, then swaps the screw for
// a longer one and the motor for the Large Part 1: each keeps its id and its mate, and one undo
// takes the step back. Then it puts 40 screws in one step, and the step reads standard content
// from Onshape no more often than for one screw, counted through DevTools.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { tabAt } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.pairs'],
  files: {
    'packages.json': '{ "on": ["acme.pairs"] }\n',
  },
});
const { client } = app;
// Runs code in Acme pairs' world and answers what it returns, or the code of the error it threw.
const evaluate = async (code: string) => (await client.call(packagesEval, { id: 'acme.pairs', code: `try { ${code} } catch (error) { return { code: error.code, message: error.message }; }` })).result;
const screw = JSON.stringify({ standard: 'ISO', category: 'Bolts & screws', type: 'Socket head screws', component: 'Hex socket head cap screw ISO 4762' });
type Tree = { instances: { id: string; name: string }[]; mates: { id: string; name: string; state: string; instances: string[] }[] };
const tree = async () => (await evaluate('return await cadflow.assembly.tree();')) as Tree;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: app.assembly });
  await logLine(client, 'acme.pairs: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  assert.deepEqual((await tree()).instances, [], 'The scratch Assembly must start empty.');
  // Every read of standard content the tab makes, as Onshape's server sees it.
  const page = await tabAt(join(app.run, 'profile'), app.assembly);
  const reads: string[] = [];
  (page as unknown as { socket: WebSocket }).socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as { method?: string; params?: { request?: { url?: string } } };
    if (message.method === 'Network.requestWillBeSent' && message.params?.request?.url?.includes('/standardcontent')) reads.push(message.params.request.url);
  });
  await page.send('Network.enable');

  const made = (await evaluate(`return await cadflow.assembly.change([
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'base' } },
    { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'motor', at: [0, 0, 50] } },
    { insert: { from: ${screw}, configuration: { Size: 'M5', Length: '12' }, ref: 'screw', at: [0, 0, -30] } },
    { mate: { type: 'fastened', between: [{ origin: 'screw' }, { origin: 'base' }], ref: 'held' } },
    { mate: { type: 'revolute', between: [{ origin: 'motor' }, { origin: 'base' }], ref: 'turns' } },
  ]);`)) as { refs: Record<string, string> };
  const { motor, screw: bolt, held, turns } = made.refs as Record<string, string>;
  assert.ok(motor && bolt && held && turns, JSON.stringify(made));
  const before = await tree();
  assert.match(before.instances.find((i) => i.id === bolt)!.name, /M5x0\.80 x 12/);
  console.log(`  inserted ${before.instances.map((i) => i.name).join(', ')}; one screw read standard content ${reads.length} times`);
  const oneScrew = reads.length;
  await evaluate('await cadflow.view.fit(); return null;');
  await app.screenshot('inserted');

  // A longer screw and the Large motor, in their places, with their mates.
  await app.record('replace', () => evaluate(`return await cadflow.assembly.change([
    { replace: '${bolt}', with: { from: ${screw}, configuration: { Size: 'M5', Length: '20' } } },
    { replace: '${motor}', with: { from: 'Part Studio 1', part: 'Part 1', configuration: { Size: 'Large' } } },
  ]);`));
  const after = await tree();
  assert.deepEqual(after.instances.map((i) => i.id), before.instances.map((i) => i.id), 'Each instance keeps its id.');
  assert.match(after.instances.find((i) => i.id === bolt)!.name, /M5x0\.80 x 20/);
  assert.deepEqual(((await evaluate(`return (await cadflow.assembly.configuration('${motor}')).values;`)) as Record<string, string>), { List_cadflowSize: 'Large' });
  assert.deepEqual(after.mates.map((m) => [m.id, m.state, m.instances]), before.mates.map((m) => [m.id, 'ok', m.instances]), 'Both mates stay, on the same instances, and solve.');
  console.log(`  replaced: ${after.instances.map((i) => i.name).join(', ')}; mates ${after.mates.map((m) => `${m.name} ${m.state}`).join(', ')}`);
  await evaluate('await cadflow.view.fit(); return null;');
  await app.screenshot('replaced');

  // One undo takes back both replaces.
  await evaluate('return await cadflow.onshape.undo();');
  assert.match((await tree()).instances.find((i) => i.id === bolt)!.name, /M5x0\.80 x 12/);
  assert.deepEqual(((await evaluate(`return (await cadflow.assembly.configuration('${motor}')).values;`)) as Record<string, string>), { List_cadflowSize: 'Default' });
  await evaluate('return await cadflow.onshape.redo();');
  console.log('  one undo took the replaces back, and one redo put them back');

  // Forty screws in one step read standard content as often as one.
  reads.length = 0;
  const started = Date.now();
  const forty = (await evaluate(`return await cadflow.assembly.change(Array.from({ length: 40 }, (_, i) => ({ insert: { from: ${screw}, configuration: { Size: 'M5', Length: '12' }, at: [(i % 8) * 20, Math.floor(i / 8) * 20, 100] } })));`)) as { added: string[] };
  assert.equal(forty.added?.length, 40, JSON.stringify(forty));
  // Five levels of the hierarchy, the component, each of its two parameters, and the screw made.
  assert.ok(reads.length <= 9, `Forty screws read standard content ${reads.length} times, one read it ${oneScrew} times.`);
  console.log(`  40 screws in one step in ${((Date.now() - started) / 1000).toFixed(1)} s, reading standard content ${reads.length} times`);
  await evaluate('await cadflow.view.fit(); return null;');
  await app.screenshot('forty-screws');
  page.close();
  console.log('assembly-instances: passed');
} finally {
  await app.quit();
}
