// Parts' properties and folders on the scratch document, whose Assembly, named by
// CADFLOW_SCENARIO_ASSEMBLY, must start empty. Acme finish adds a block of its own, names its part,
// gives it a material and paints it as one step; a material copied from a part that is not
// there is refused; Globex limits stops a step that renames. Acme finish puts the last two features
// in a folder and unpacks it, and in the Assembly puts the two instances Acme pairs inserts in a
// folder and unpacks it. The run leaves the document as it found it.
// Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const assemblyUrl = process.env.CADFLOW_SCENARIO_ASSEMBLY;
if (!assemblyUrl) throw new Error('This scenario needs CADFLOW_SCENARIO_ASSEMBLY: the address of the scratch document’s Assembly.');
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.blocks', 'acme.finish', 'acme.pairs', 'globex.limits'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.blocks", "acme.finish", "acme.pairs"] }\n',
  },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
type Part = { id: string; name: string; material: { name: string } | null; color: string | null; opacity: number };
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const features = async () => (await run('acme.blocks.list')) as string[];
const parts = async () => (await run('acme.finish.parts')) as Part[];
// Onshape fills the feature list a moment after the self-test, and the scratch document has
// features, so the run reads until it sees them before it changes or deletes anything.
const filled = async () => {
  for (let tries = 0; tries < 40 && (await features()).length === 0; tries++) await new Promise((resolve) => setTimeout(resolve, 250));
};
// What the run added, so the end takes it away even when a check fails.
let block: { block: string; sketch: string } | null = null;
let second: { block: string; sketch: string } | null = null;
let pair = false;
let folder: string | null = null;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.finish: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  await filled();
  assert.ok((await features()).length > 0, 'The scratch Part Studio shows its features.');

  // A block of its own, so its part can be changed and then deleted with it.
  const spare = (await run('acme.finish.spare')) as { block: string; sketch: string; part: string | null };
  block = { block: spare.block, sketch: spare.sketch };
  const made = (await parts()).find((part) => part.id === spare.part);
  assert.ok(made, 'The block made a part.');
  const before = await features();
  assert.deepEqual(await run('acme.finish.bracket', { part: made.id, name: 'Acme bracket' }), { part: made.id, name: 'Acme bracket' });
  const bracket = (await parts()).find((part) => part.id === made.id)!;
  assert.deepEqual([bracket.name, bracket.material?.name, bracket.color], ['Acme bracket', 'Aluminium 6061', '#ff0000']);
  console.log(`  named, aluminium and red: ${JSON.stringify(bracket)}`);
  console.log(`  picture: ${await app.screenshot(`bracket-${theme}`)}`);

  // A material given to one part and copied to another in one step: the copy reads it as Onshape shows it.
  const other = (await run('acme.finish.spare', { x: 260 })) as { block: string; sketch: string; part: string | null };
  second = { block: other.block, sketch: other.sketch };
  assert.ok(other.part, 'The second block made a part.');
  assert.deepEqual(await run('acme.finish.match', { from: made.id, to: other.part }), ['Walnut', 'Walnut']);
  console.log('  walnut given and copied in one step');
  await run('acme.blocks.remove', second);
  second = null;

  const bad = (await run('acme.finish.badMaterial')) as { code: string; message: string };
  assert.equal(bad.code, 'invalid-args');
  console.log(`  refused: ${bad.message}`);

  // A folder around the block's sketch and extrude, then unpacked: they stay where they were.
  const folded = (await run('acme.finish.fold')) as { folder: string; holds: string[] };
  folder = folded.folder;
  assert.deepEqual(folded.holds, [block.sketch, block.block]);
  console.log(`  in a folder: ${JSON.stringify(folded)}`);
  console.log(`  picture: ${await app.screenshot(`folder-${theme}`)}`);
  // Renamed, its last feature moved out after it, then back in, last.
  assert.deepEqual(await run('acme.finish.shuffle'), { moved: block.block, out: [block.sketch], back: [block.sketch, block.block] });
  await run('acme.finish.unfold');
  folder = null;
  assert.deepEqual(await features(), before);
  // Onshape still shows each step's entries as cadflow expects, so a refused step is taken back
  // whole: its sketch is made, its extrude fails, and the sketch goes too.
  assert.equal(((await run('acme.blocks.halfBlock')) as { code: string }).code, 'rejected');
  assert.deepEqual(await features(), before);

  // Globex limits keeps names: a step that renames is stopped before anything is sent.
  await client.call(packagesTurnOn, { id: 'globex.limits' });
  await logLine(client, 'globex.limits: Started in a tab', mark);
  await client.call(settingsSet, { id: 'globex.limits.keepNames', value: true });
  await assert.rejects(run('acme.finish.bracket', { part: made.id, name: 'Renamed' }), (error: { code: string; message: string }) => {
    assert.match(error.message, /globex\.limits stopped this change/);
    console.log(`  stopped: ${error.message}`);
    return true;
  });
  await client.call(settingsSet, { id: 'globex.limits.keepNames', value: false });

  // Two instances in a folder in the Assembly, then out again.
  const inAssembly = await logMark(client);
  await client.call(tabsOpen, { url: assemblyUrl });
  await logLine(client, 'acme.finish: Started in a tab', inAssembly);
  await logLine(client, 'toolkit: The self-test found everything', inAssembly);
  await run('acme.pairs.add');
  pair = true;
  const grouped = (await run('acme.finish.group')) as { folder: string; holds: string[] };
  folder = grouped.folder;
  assert.equal(grouped.holds.length, 2);
  console.log(`  instances in a folder: ${JSON.stringify(grouped)}`);
  console.log(`  picture: ${await app.screenshot(`instance-folder-${theme}`)}`);
  const [left, right] = grouped.holds;
  assert.deepEqual(await run('acme.finish.shuffle'), { moved: right, out: [left], back: [left, right], reordered: [right, left] });
  console.log('  renamed, one instance out and back in');
  await run('acme.finish.unfold');
  folder = null;
  console.log('  unpacked');
  // Its connector is made, its mate fails, and the connector goes too.
  const items = await run('acme.pairs.tree');
  assert.equal(((await run('acme.pairs.badMate')) as { code: string }).code, 'rejected');
  assert.deepEqual(await run('acme.pairs.tree'), items);
} finally {
  // Leaves the document as it was: no folder, no pair, no block.
  if (folder) await run('acme.finish.unfold', { folder }).catch((error: unknown) => console.log(`  could not unpack ${folder}: ${String(error)}`));
  if (pair) await run('acme.pairs.remove').catch((error: unknown) => console.log(`  could not delete the pair: ${String(error)}`));
  if (block) {
    const back = await logMark(client);
    await client.call(tabsOpen, { url: document });
    await logLine(client, 'toolkit: The self-test found everything', back);
    await filled();
    if (second) await run('acme.blocks.remove', second).catch((error: unknown) => console.log(`  could not delete ${JSON.stringify(second)}: ${String(error)}`));
    await run('acme.blocks.remove', block).catch((error: unknown) => console.log(`  could not delete ${JSON.stringify(block)}: ${String(error)}`));
  }
  await app.quit();
}
