// A package's host uses a file the person picked, shows how far it has got, and stops when asked,
// with no Onshape sign-in. Acme import's host reads a parts list picked in its dialog and saves an
// upper-case copy where the person says, but is refused another file by its path and a change to
// the list it only opened. Its count shows a note at the bottom of the page, named for the package,
// with a bar; Stop what is running, from outside control, stops it and the note goes.
// Turning the package off mid-count takes the note away too. The system dialog cannot be driven
// from outside, so CADFLOW_PICK answers it with the paths a person would pick.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall, packagesTurnOff } from '@cadflow/contracts/package';
import { commandsList, commandsRun, shellShow } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const folder = mkdtempSync(join(tmpdir(), 'cadflow-picked-'));
const list = join(folder, 'parts.csv');
writeFileSync(list, 'bolt,4\nnut,8\n');
const copy = join(folder, 'copy.csv');
const other = join(folder, 'other.csv');
writeFileSync(other, 'not picked');

const app = await launchApp({
  packages: ['acme.import'],
  files: { 'packages.json': '{ "on": ["acme.import"], "outside": ["acme.import"] }\n' },
  env: { CADFLOW_PICK: JSON.stringify([list, copy]) },
});
const { client } = app;
const run = async (id: string) => (await client.call(commandsRun, { id })).result;
const cancelAvailable = async () => (await client.call(commandsList, {})).commands.find((c) => c.id === 'app.stop')?.available;

try {
  await client.call(tabsOpen, { url: 'https://example.com/' });

  assert.deepEqual(await run('acme.import.open'), { picked: true, name: 'parts.csv', lines: 2 });
  console.log('  opened parts.csv through its dialog and read it');
  assert.deepEqual(await run('acme.import.save'), { saved: true, name: 'copy.csv', text: 'BOLT,4\nNUT,8\n' });
  assert.equal(readFileSync(copy, 'utf8'), 'BOLT,4\nNUT,8\n');
  console.log('  saved an upper-case copy where the person said');

  const reached = (await client.call(functionsCall, { id: 'acme.import.reach', args: { path: other } })).result as Record<string, { ok: boolean; code?: string; message?: string }>;
  assert.deepEqual([reached.byPath?.code, reached.changeOpened?.code], ['not-allowed', 'not-allowed'], JSON.stringify(reached));
  assert.equal(readFileSync(list, 'utf8'), 'bolt,4\nnut,8\n');
  console.log(`  refused another file by its path: ${reached.byPath?.message}`);
  console.log(`  refused a change to the list it only opened: ${reached.changeOpened?.message}`);

  // Waits for the count's log line, but fails at once if the count ends first.
  const untilCounted = (line: string, from: number, run: Promise<unknown>) =>
    Promise.race([logLine(client, line, from), run.then((ended) => Promise.reject(new Error(`The count ended before ${line}: ${String(ended)}`)))]);

  // The count shows its note; the command cancels it from outside control.
  assert.equal(await cancelAvailable(), false);
  let mark = await logMark(client);
  let counting = client.call(commandsRun, { id: 'acme.import.count' }).catch((error: unknown) => error);
  await untilCounted('Counted 5', mark, counting);
  assert.equal(await cancelAvailable(), true);
  await app.screenshot('counting');
  await client.call(commandsRun, { id: 'app.stop' });
  const stopped = ((await counting) as { result: { cancelled: boolean; at: number } }).result;
  assert.equal(stopped.cancelled, true);
  assert.ok(stopped.at >= 5, String(stopped.at));
  assert.equal(await cancelAvailable(), false);
  console.log(`  Stop what is running stopped the count at ${stopped.at}`);

  // The palette lists the command while something can be cancelled.
  mark = await logMark(client);
  counting = client.call(commandsRun, { id: 'acme.import.count' }).catch((error: unknown) => error);
  await untilCounted('Counted 2', mark, counting);
  await client.call(shellShow, { screen: 'palette', search: 'Stop what' });
  await app.windowShot('palette');
  await client.call(shellShow, { screen: null });
  // Turning the package off stops its host, and its note goes with it.
  await client.call(packagesTurnOff, { id: 'acme.import' });
  assert.match(String(((await counting) as Error).message), /its package stopped running/);
  assert.equal(await cancelAvailable(), false);
  await app.screenshot('turned-off');
  console.log('  turning Acme import off took its note away');
} finally {
  await app.quit();
}
