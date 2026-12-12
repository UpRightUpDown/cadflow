// Stopping a step of changes partway, on the scratch document's Part Studio. An outside program
// adds twelve variables as one step; while it runs, the bars say how far it has got and Stop the
// change in progress can run. Running it stops the step before its next change and takes back what
// the step made, so the Part Studio is as it was and the answer says how far it got.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';

const app = await launchOnshape();
const { client, document } = app;
const features = async () => (await client.call(functionsCall, { id: 'cadflow.partStudio.features' })).result as { id: string }[] | undefined;
const stoppable = async () => (await client.call(commandsList, {})).commands.find((command) => command.id === 'toolkit.stop')?.available === true;
// Waits for something Onshape or cadflow shows a moment after it is asked.
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  const end = Date.now() + 30_000;
  for (;;) {
    const value = await read().catch(() => undefined as T);
    if (done(value)) return value;
    if (Date.now() > end) throw new Error(`${what} did not happen; last read ${JSON.stringify(value)}.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

try {
  await client.call(tabsOpen, { url: document });
  // A Part Studio's feature list is empty for a moment after its tab opens.
  const before = (await until(features, (list) => (list?.length ?? 0) > 0, 'the Part Studio showing its features')) ?? [];
  assert.equal(await stoppable(), false, 'Stop the change in progress can run with no step running.');

  const changes = Array.from({ length: 12 }, (_, i) => ({ addVariable: { name: `stop${i + 1}`, expression: `${i + 1} mm` } }));
  const step = client.call(functionsCall, { id: 'cadflow.partStudio.change', args: { changes } });
  await until(stoppable, Boolean, 'Stop the change in progress becoming available');
  await app.windowShot('step-running');
  await client.call(commandsRun, { id: 'toolkit.stop' });
  const answer = await step;
  console.log(`  answer: ${JSON.stringify(answer)}`);
  assert.equal(answer.error?.code, 'cancelled', JSON.stringify(answer));
  assert.match(answer.error.message, /^Stopped (after \d+ of 12 changes\. cadflow took them back\.|before the first change, so nothing was changed\.)$/);

  // Taken back: the features are as they were, and nothing is left to stop.
  const after = await until(features, (list) => list?.length === before.length, 'the Part Studio showing the step taken back');
  assert.deepEqual(after?.map((f) => f.id), before.map((f) => f.id));
  assert.equal(await stoppable(), false);
  await app.windowShot('step-stopped');
  console.log(`  ${before.length} features before and after`);
} finally {
  await app.quit();
}
