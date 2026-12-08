// Variables and configurations on the scratch document. Its Part Studio must have an extrude and no
// variables, and its Assembly, named by CADFLOW_SCENARIO_ASSEMBLY, must start empty. Acme variables
// drives the first extrude's depth from #width as one step, which one Ctrl+Z takes back and one
// Ctrl+Y puts back; Onshape refuses an expression it cannot read; Globex limits keeps a variable
// as it is through model.changing. If the Part Studio has a list configuration input, Acme pairs
// inserts a pair in the Assembly and Acme variables switches one to its next option, which Ctrl+Z
// takes back. The run leaves both tabs as it found them.
// Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { tabsInput, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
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
  packages: ['acme.variables', 'acme.pairs', 'globex.limits'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.variables", "acme.pairs"] }\n',
  },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
type Variable = { name: string; type: string; expression: string; feature: string };
type Listed = { variables: Variable[]; inputs: { id: string; type: string; options?: { id: string }[] }[]; values: Record<string, string> };
const run = async (id: string, args?: Record<string, unknown>) => (await client.call(commandsRun, { id, ...(args ? { args: args as Record<string, never> } : {}) })).result;
const listed = async () => (await run('acme.variables.list')) as Listed;
const expressions = async () => (await listed()).variables.map((v) => `#${v.name} = ${v.expression}`);
// Ctrl+Z and Ctrl+Y as the person's keyboard sends them, through Electron's input path.
const press = (key: string) => client.call(tabsInput, { events: [{ type: 'key', key, modifiers: ['control'] }] });
// Onshape shows an undo a moment after the key: wait for the model to show it.
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  const end = Date.now() + 15_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > end) throw new Error(`${what} did not happen; last read ${JSON.stringify(value)}.`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
// The Part Studio's tab, whose undo list holds the run's steps there.
let partStudio: number | null = null;
let partStudioChanged = false;
let pair: Record<string, string> | null = null;

try {
  const mark = await logMark(client);
  partStudio = (await client.call(tabsOpen, { url: document })).tab.id;
  await logLine(client, 'acme.variables: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const start = await listed();
  assert.deepEqual(start.variables, [], 'The scratch Part Studio must start with no variables.');

  // #width = 40 mm before every feature, the first extrude's depth on it, then #width = 60 mm.
  partStudioChanged = true;
  const driven = (await run('acme.variables.width')) as { extrude: string; variables: Variable[] };
  assert.deepEqual(driven.variables.map((v) => [v.name, v.type, v.expression]), [['width', 'length', '60 mm']]);
  console.log(`  driven: ${JSON.stringify(driven)}`);
  console.log(`  picture: ${await app.screenshot(`width-60-${theme}`)}`);

  // One Ctrl+Z takes the whole step back; one Ctrl+Y puts it back.
  await press('z');
  await until(expressions, (now) => now.length === 0, 'Ctrl+Z taking back the step');
  console.log(`  after one Ctrl+Z: ${JSON.stringify(await expressions())}`);
  console.log(`  picture: ${await app.screenshot(`after-ctrl-z-${theme}`)}`);
  await press('y');
  await until(expressions, (now) => now.join() === '#width = 60 mm', 'Ctrl+Y putting back the step');
  console.log(`  after one Ctrl+Y: ${JSON.stringify(await expressions())}`);
  console.log(`  picture: ${await app.screenshot(`after-ctrl-y-${theme}`)}`);

  // An expression Onshape cannot read is refused with its own message, and nothing changes.
  const typo = (await run('acme.variables.typo')) as { code: string; message: string };
  assert.equal(typo.code, 'rejected', JSON.stringify(typo));
  assert.deepEqual(await expressions(), ['#width = 60 mm']);
  console.log(`  refused: ${typo.message}`);
  console.log(`  picture: ${await app.screenshot(`after-typo-${theme}`)}`);

  // Globex limits keeps variables as they are through model.changing.
  await client.call(packagesTurnOn, { id: 'globex.limits' });
  await logLine(client, 'globex.limits: Started in a tab', mark);
  await client.call(settingsSet, { id: 'globex.limits.variables', value: true });
  const kept = (await run('acme.variables.set', { expression: '50 mm' })) as { code: string; message: string };
  assert.deepEqual(kept, { code: 'cancelled', message: 'globex.limits stopped this change.' });
  console.log(`  kept: ${kept.message}`);
  await client.call(settingsSet, { id: 'globex.limits.variables', value: false });
  assert.deepEqual(((await run('acme.variables.set', { expression: '50 mm' })) as { variables: Variable[] }).variables.map((v) => v.expression), ['50 mm']);

  // The configuration inputs of the Part Studio; switching an instance needs a list among them.
  const { inputs, values } = await listed();
  console.log(`  configuration: ${JSON.stringify({ inputs, values })}`);
  if (inputs.some((input) => input.type === 'list')) {
    await client.call(tabsOpen, { url: assemblyUrl });
    await until(async () => (await client.call(commandsRun, { id: 'acme.pairs.tree' }).catch(() => ({ result: null }))).result, (tree) => Array.isArray(tree), 'Acme pairs starting in the Assembly');
    assert.deepEqual(await run('acme.pairs.tree'), [], 'The scratch Assembly must start empty.');
    pair = (await run('acme.pairs.add')) as Record<string, string>;
    const before = (await run('acme.variables.instances')) as Record<string, string>[];
    console.log(`  inserted from the configured Part Studio: ${JSON.stringify(before)}`);
    const switched = (await run('acme.variables.next')) as Record<string, string>;
    const after = (await run('acme.variables.instances')) as Record<string, string>[];
    assert.notDeepEqual(after, before);
    console.log(`  switched ${JSON.stringify(switched)}: ${JSON.stringify(after)}, ${(await run('acme.pairs.tree') as string[]).join(', ')}`);
    console.log(`  picture: ${await app.screenshot(`configured-${theme}`)}`);
    await press('z');
    await until(async () => (await run('acme.variables.instances')) as Record<string, string>[], (now) => JSON.stringify(now) === JSON.stringify(before), 'Ctrl+Z taking back the configuration');
    console.log('  one Ctrl+Z took the configuration back');
  } else {
    console.log('  skipped the Assembly: the Part Studio has no list configuration input');
  }
} finally {
  // Leaves the Assembly empty and the Part Studio with no variables and its extrude as it was:
  // each Ctrl+Z takes back the newest of this run's steps in that tab.
  if (pair) await run('acme.pairs.remove', pair).catch((error: unknown) => console.log(`  could not delete the pair: ${String(error)}`));
  if (partStudioChanged && partStudio !== null) {
    await client.call(tabsSwitch, { id: partStudio });
    for (let presses = 0; presses < 8 && (await expressions().catch(() => [])).length > 0; presses++) {
      await press('z');
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    console.log(`  left: ${JSON.stringify(await expressions().catch(() => 'unknown'))}`);
  }
  await app.quit();
}
