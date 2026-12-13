// A Drawing is a place. The run adds a Drawing of the scratch Part Studio's part to its branch, with
// Onshape's suggested views. A command acme declares for drawing is offered only there; in the
// Drawing, the toolkit finds every piece of the Drawing's editor, reads its views and commands, runs
// Hatch as its button does, refuses a second run while it is open and an unknown command, and
// cancels it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { logsRead, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { toolkitChecks } from '@cadflow/contracts/package';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { addDrawing } from '../src/scratch-branch.ts';

const manifest = {
  id: 'acme',
  name: 'Acme drawings',
  version: '1.0.0',
  developer: 'Acme',
  description: 'Reads the sheet of a Drawing and runs its commands.',
  page: 'page.js',
  commands: [
    { id: 'acme.sheet', title: 'Read the sheet', places: ['drawing'] },
    { id: 'acme.hatch', title: 'Hatch a region', places: ['drawing'] },
    { id: 'acme.nothing', title: 'Run a command the Drawing does not have', places: ['drawing'] },
    { id: 'acme.cancel', title: 'Cancel the open command', places: ['drawing'] },
  ],
};
const page = `
cadflow.commands.handle('acme.sheet', async () => {
  const entities = await cadflow.drawing.entities();
  const commands = (await cadflow.onshape.commands()).map((c) => c.id);
  return { views: entities.filter((e) => e.type === 'OnshapeViewObject').length, entities: entities.length, selected: await cadflow.drawing.selection(), commands: commands.length, hatch: commands.includes('OSCREATEHATCH'), place: (await cadflow.document.info()).place };
});
cadflow.commands.handle('acme.hatch', () => cadflow.onshape.run('OSCREATEHATCH'));
cadflow.commands.handle('acme.nothing', () => cadflow.onshape.run('NOSUCHCOMMAND'));
cadflow.commands.handle('acme.cancel', () => cadflow.onshape.closeDialog());
`;

const app = await launchOnshape({ files: { 'packages.json': '{ "on": ["acme"] }\n', 'packages/acme/manifest.json': JSON.stringify(manifest), 'packages/acme/page.js': page } });
const { client, document } = app;
const run = async (id: string) => (await client.call(commandsRun, { id })).result;
// Waits for a log line, or fails saying what never came, so the run still ends and cleans up.
const within = async (text: string, after: number, what: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} within two minutes.`)), 120_000)));
  try {
    return await Promise.race([logLine(client, text, after), late]);
  } finally {
    clearTimeout(timer);
  }
};
const offered = async (id: string) => (await client.call(commandsList, {})).commands.find((c) => c.id === id)?.available;

try {
  const drawing = await addDrawing(client, join(app.run, 'profile'), document, 'cadflow drawing');
  console.log(`  added a Drawing to the run's branch: ${drawing}`);

  const mark = await logMark(client);
  const partStudio = (await client.call(tabsOpen, { url: document })).tab.id;
  await within('acme: Started in a tab', mark, 'acme did not start in the Part Studio');
  assert.equal(await offered('acme.sheet'), false, 'A Drawing command must not be offered in a Part Studio.');

  const opened = await logMark(client);
  const tab = (await client.call(tabsOpen, { url: drawing })).tab.id;
  await within('acme: Started in a tab', opened, 'acme did not start in the Drawing');
  // The Drawing's editor loads in its frame after the tab shows; its pieces are tested once it has,
  // found or not. Each new log line is a moment to look again, for as long as the page itself waits.
  const giveUp = Date.now() + 120_000;
  let { place, checks } = await client.call(toolkitChecks, {});
  for (let after = opened; !checks.some((c) => c.piece.startsWith('drawing')) && Date.now() < giveUp; ({ place, checks } = await client.call(toolkitChecks, {}))) {
    after = (await client.call(logsRead, { after, wait: true })).next;
  }
  assert.ok(checks.some((c) => c.piece.startsWith('drawing')), `The Drawing's editor was never tested. Last checks: ${JSON.stringify(checks)}`);
  assert.equal(place, 'drawing');
  const pieces = checks.filter((c) => c.piece.startsWith('drawing'));
  assert.deepEqual(pieces.filter((c) => !c.ok), [], "Every piece of the Drawing's editor must be found.");
  assert.ok(pieces.length >= 5, `The frame's pieces are tested: ${JSON.stringify(pieces)}`);
  assert.equal(await offered('acme.sheet'), true, 'A Drawing command must be offered in a Drawing.');

  const sheet = (await run('acme.sheet')) as { views: number; entities: number; selected: string[]; commands: number; hatch: boolean; place: string };
  console.log(`  acme.sheet: ${JSON.stringify(sheet)}`);
  assert.equal(sheet.place, 'drawing');
  assert.ok(sheet.views >= 1, 'The suggested views must be on the sheet.');
  assert.deepEqual(sheet.selected, []);
  assert.ok(sheet.hatch && sheet.commands > 100, "The Drawing's own commands must be listed.");
  await app.screenshot('drawing');

  assert.deepEqual(await run('acme.hatch'), { dialog: true });
  await app.screenshot('drawing-hatch-open');
  await assert.rejects(run('acme.hatch'), (error: Error) => (console.log(`  second run: ${error.message}`), error.message.includes('A command is open in the Drawing')));
  assert.deepEqual(await run('acme.cancel'), { closed: true });
  assert.deepEqual(await run('acme.cancel'), { closed: false });
  await assert.rejects(run('acme.nothing'), (error: Error) => (console.log(`  unknown: ${error.message}`), error.message.includes('offers no command NOSUCHCOMMAND')));
  await app.screenshot('drawing-hatch-cancelled');

  // Back in the Part Studio, the place follows and the Drawing's command is not offered.
  await client.call(tabsSwitch, { id: partStudio });
  assert.equal(await offered('acme.sheet'), false);
  await client.call(tabsSwitch, { id: tab });
  assert.equal(await offered('acme.sheet'), true);
} finally {
  await app.quit();
}
