// A package's host is refused a file it was not given, shows how far it has got, and stops when
// asked, with no Onshape sign-in. Acme import's host is refused a file by its path. Its count shows
// a note at the bottom of the page, named for the package, with a bar; Stop what is running, from
// outside control, stops it and the note goes. Turning the package off mid-count takes the note away
// too. Its commands that pick a file wait on the person in the system's dialog, which nothing outside
// can answer, so the run leaves them out; host-pick.test.ts and hosts.test.ts cover the pick.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall, packagesTurnOff } from '@cadflow/contracts/package';
import { commandsList, commandsRun, shellShow } from '@cadflow/contracts/shell';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const other = join(mkdtempSync(join(tmpdir(), 'cadflow-not-picked-')), 'other.csv');
writeFileSync(other, 'not picked');

const app = await launchApp({
  packages: ['acme.import'],
  files: { 'packages.json': '{ "on": ["acme.import"], "outside": ["acme.import"] }\n' },
});
const { client } = app;
const cancelAvailable = async () => (await client.call(commandsList, {})).commands.find((c) => c.id === 'app.stop')?.available;

try {
  await client.call(tabsOpen, { url: 'https://example.com/' });

  const reached = (await client.call(functionsCall, { id: 'acme.import.reach', args: { path: other } })).result as Record<
    string,
    { ok: boolean; code?: string; message?: string }
  >;
  assert.equal(reached.byPath?.code, 'not-allowed', JSON.stringify(reached));
  saw(`refused another file by its path: ${reached.byPath?.message}`);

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
  const stopped = ((await counting) as { result: { canceled: boolean; at: number } }).result;
  assert.equal(stopped.canceled, true);
  assert.ok(stopped.at >= 5, String(stopped.at));
  assert.equal(await cancelAvailable(), false);
  saw(`Stop what is running stopped the count at ${stopped.at}`);

  // The palette lists the command while something can be canceled.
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
  saw('turning Acme import off took its note away');
} finally {
  await app.quit();
}
