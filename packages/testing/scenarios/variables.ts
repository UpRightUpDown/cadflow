// Variables and configurations on the scratch document. Its Part Studio's first extrude must have
// the depth `25 mm`, and no variables; its Assembly must start empty. Acme variables
// drives the first extrude's depth from #width as one step; Onshape refuses an expression it cannot
// read; Globex limits keeps a variable as it is through model.changing; a variable reads back the
// description set on its Variable feature. The Part Studio must have a
// list configuration input: Acme pairs inserts a pair from it in the Assembly and Acme variables
// switches one to its next option. Acme variables' undo and redo send Onshape's own, as Ctrl+Z and
// Ctrl+Y do: one undo takes each step back whole, and one redo puts the first back. The run puts
// the extrude back to 25 mm and deletes #width.
import assert from 'node:assert/strict';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({
  packages: ['acme.variables', 'acme.pairs', 'globex.limits'],
  files: {
    'packages.json': '{ "on": ["acme.variables", "acme.pairs"] }\n',
  },
});
const { document, assembly: assemblyUrl } = app;
const { client } = app;
type Variable = { name: string; type: string; expression: string; feature: string };
type Listed = { variables: Variable[]; inputs: { id: string; type: string; options?: { id: string }[] }[]; values: Record<string, string>; features: number };
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const listed = async () => (await run('acme.variables.list')) as Listed;
const expressions = async () => (await listed()).variables.map((v) => `#${v.name} = ${v.expression}`);
// Waits for something Onshape shows a moment after it is asked.
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  let last: T | undefined;
  const shown = await poll(() => `${what}; last read ${JSON.stringify(last)}`, async () => ((last = await read()), done(last) && { value: last }), 15_000);
  return shown.value;
}
// The Part Studio's tab, where the run's variable is.
let partStudio: number | null = null;
let partStudioChanged = false;
let pair: Record<string, string> | null = null;

try {
  const mark = await logMark(client);
  partStudio = (await client.call(tabsOpen, { url: document })).tab.id;
  await logLine(client, 'acme.variables: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  // A Part Studio's feature list is empty for a moment after its tab opens.
  const start = await until(listed, (now) => now.features > 0, 'the Part Studio showing its features');
  assert.deepEqual(start.variables, [], 'The scratch Part Studio must start with no variables.');

  // #width = 40 mm before every feature, the first extrude's depth on it, then #width = 60 mm.
  partStudioChanged = true;
  const driven = (await run('acme.variables.width')) as { extrude: string; variables: Variable[] };
  assert.deepEqual(driven.variables.map((v) => [v.name, v.type, v.expression]), [['width', 'length', '60 mm']]);
  console.log(`  driven: ${JSON.stringify(driven)}`);
  await app.screenshot('width-60');

  // One undo takes the whole step back; one redo puts it back.
  const undid = (await run('acme.variables.undo')) as { entries: string[] };
  await until(expressions, (now) => now.length === 0, 'one undo taking back the step');
  console.log(`  one undo took back ${undid.entries.length} entries: ${JSON.stringify(await expressions())}`);
  await app.screenshot('after-undo');
  await run('acme.variables.redo');
  await until(expressions, (now) => now.join() === '#width = 60 mm', 'one redo putting back the step');
  console.log(`  one redo put it back: ${JSON.stringify(await expressions())}`);

  // An expression Onshape cannot read is refused with its own message, and nothing changes.
  const typo = (await run('acme.variables.typo')) as { code: string; message: string };
  assert.equal(typo.code, 'rejected', JSON.stringify(typo));
  assert.deepEqual(await expressions(), ['#width = 60 mm']);
  console.log(`  refused: ${typo.message}`);
  await app.screenshot('after-typo');

  // Globex limits keeps variables as they are through model.changing.
  await client.call(packagesTurnOn, { id: 'globex.limits' });
  await logLine(client, 'globex.limits: Started in a tab', mark);
  await client.call(settingsSet, { id: 'globex.limits.variables', value: true });
  const kept = (await run('acme.variables.set', { expression: '50 mm' })) as { code: string; message: string };
  assert.deepEqual(kept, { code: 'cancelled', message: 'globex.limits stopped this change.' });
  console.log(`  kept: ${kept.message}`);
  await client.call(settingsSet, { id: 'globex.limits.variables', value: false });
  assert.deepEqual(((await run('acme.variables.set', { expression: '50 mm' })) as { variables: Variable[] }).variables.map((v) => v.expression), ['50 mm']);

  // A variable's description is its Variable feature's own parameter, read back as Onshape keeps it.
  const describe = `const width = (await cadflow.partStudio.variables()).find((v) => v.name === 'width');
    await cadflow.partStudio.change([{ edit: width.feature, parameters: { description: 'Across the base' } }]);
    return (await cadflow.partStudio.variables()).find((v) => v.name === 'width').description;`;
  assert.equal((await client.call(packagesEval, { id: 'acme.variables', code: describe })).result, 'Across the base');
  console.log('  #width reads back its description: Across the base');

  // The configuration inputs of the Part Studio; switching an instance needs a list among them.
  const { inputs, values } = await listed();
  console.log(`  configuration: ${JSON.stringify({ inputs, values })}`);
  assert.ok(inputs.some((input) => input.type === 'list'), 'The scratch Part Studio must have a list configuration input.');
  const assemblyMark = await logMark(client);
  await client.call(tabsOpen, { url: assemblyUrl });
  await logLine(client, 'acme.pairs: Started in a tab', assemblyMark);
  await logLine(client, 'toolkit: The self-test found everything', assemblyMark);
  assert.deepEqual(await run('acme.pairs.tree'), [], 'The scratch Assembly must start empty.');
  pair = (await run('acme.pairs.add')) as Record<string, string>;
  const before = (await run('acme.variables.instances')) as Record<string, string>[];
  console.log(`  inserted from the configured Part Studio: ${JSON.stringify(before)}`);
  const switched = (await run('acme.variables.next')) as Record<string, string>;
  const after = (await run('acme.variables.instances')) as Record<string, string>[];
  assert.notDeepEqual(after, before);
  console.log(`  switched ${JSON.stringify(switched)}: ${JSON.stringify(after)}, ${(await run('acme.pairs.tree') as string[]).join(', ')}`);
  await app.screenshot('configured');
  await run('acme.variables.undo');
  await until(async () => (await run('acme.variables.instances')) as Record<string, string>[], (now) => JSON.stringify(now) === JSON.stringify(before), 'one undo taking back the configuration');
  console.log('  one undo took the configuration back');
} finally {
  try {
    if (pair) await run('acme.pairs.remove', pair).catch((error: unknown) => console.log(`  could not delete the pair: ${String(error)}`));
    if (partStudioChanged && partStudio !== null) {
      await client.call(tabsSwitch, { id: partStudio });
      // Deleting #width is part of what this run checks.
      const left = await until(
        async () => (await run('acme.variables.unwidth', { depth: '25 mm' }).catch(() => null)) as { variables: Variable[] } | null,
        (now) => now !== null && now.variables.length === 0,
        'Acme variables deleting #width',
      );
      console.log(`  left: ${JSON.stringify(left?.variables)}`);
    }
  } finally {
    await app.quit();
  }
}
