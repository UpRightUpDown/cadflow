// Stopping a step of changes partway, on the scratch document's Part Studio. An outside program
// adds twelve variables as one step; while it runs, the bars say how far it has got and Stop the
// change in progress can run. Running it stops the step before its next change and takes back what
// the step made, so the Part Studio is as it was and the answer says how far it got. A call into
// a package that never answers has no time limit, and Stop ends it too. With another page on screen,
// the bars say that a program changes another tab, and Stop takes that back as well.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { ControlError } from '@cadflow/control/client';
import { findPage, isShellPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchOnshape } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({ packages: ['acme.measure'], files: { 'packages.json': '{ "on": ["acme.measure"] }\n' } });
const { client, document } = app;
const features = async (tab?: number) =>
  ((await client.call(functionsCall, { id: 'cadflow.partStudio.features', ...(tab === undefined ? {} : { tab }) })).result ?? []) as { id: string }[];
const stoppable = async () => (await client.call(commandsList, {})).commands.find((command) => command.id === 'app.stop')?.available === true;

try {
  await client.call(tabsOpen, { url: document });
  const before = await features();
  assert.ok(before.length > 0, 'The branch starts with features.');
  assert.equal(await stoppable(), false, 'Stop what is running can run with no step running.');

  const changes = Array.from({ length: 12 }, (_, i) => ({ add: { type: 'assignVariable', parameters: { name: `stop${i + 1}`, lengthValue: `${i + 1} mm` } } }));
  // Stop can run once the call has run a moment, which may be before its step starts, and would
  // end only the call then. The step runs once its first change shows.
  let seen = (await client.call(eventsRead, {})).next;
  const step = client.call(functionsCall, { id: 'cadflow.partStudio.change', args: { changes } });
  for (let reads = 0; ; reads++) {
    assert.ok(reads < 8, 'The step made no change.');
    const read = await client.call(eventsRead, { after: seen, wait: true });
    seen = read.next;
    if (read.events.some((event) => event.name === 'model.changed')) break;
  }
  await app.windowShot('step-running');
  await client.call(commandsRun, { id: 'app.stop' });
  const answer = await step;
  saw(`answer: ${JSON.stringify(answer)}`);
  assert.equal(answer.error?.code, 'canceled', JSON.stringify(answer));
  assert.match(answer.error.message, /^Stopped (after \d+ of 12 changes\. cadflow took them back\.|before the first change\. Nothing was changed\.)$/);

  // Taken back: the step answers once the model shows it, so the features read right after are as
  // they were, and nothing is left to stop.
  const after = await features();
  assert.deepEqual(
    after.map((f) => f.id),
    before.map((f) => f.id),
  );
  assert.equal(await stoppable(), false);
  await app.windowShot('step-stopped');
  saw(`${before.length} features before and after`);

  // Code that never finishes waits with no time limit, until Stop ends the call.
  const hanging = client.call(packagesEval, { id: 'acme.measure', code: 'await new Promise(() => {});' }).catch((error: unknown) => error);
  await poll('Stop what is running becoming available for the call', stoppable, 30_000);
  await app.windowShot('call-running');
  await client.call(commandsRun, { id: 'app.stop' });
  const ended = await hanging;
  assert.ok(ended instanceof ControlError && ended.code === 'canceled', String(ended));
  assert.equal(await stoppable(), false);
  saw(`a call that never answered: ${ended.code}: ${ended.message}`);

  // The same step in a tab out of sight, while the person looks at another page.
  const tab = (await client.call(tabsList, {})).tabs.find(({ active }) => active)!.id;
  await client.call(tabsOpen, { url: 'https://example.com/' });
  const shell = await findPage(join(app.run, 'profile'), 'the shell page', isShellPage);
  try {
    const says = () =>
      shell.read<string | null>(`/In another tab, an outside program is changing [^:]*: [1-9]\\d* of 12/.exec(document.body.innerText)?.[0] ?? null`);
    const unseen = client.call(functionsCall, { id: 'cadflow.partStudio.change', args: { changes }, tab });
    const said = await poll('the bars to say that another tab changes', says);
    await app.windowShot('step-in-another-tab');
    await client.call(commandsRun, { id: 'app.stop' });
    const stopped = await unseen;
    assert.equal(stopped.error?.code, 'canceled', JSON.stringify(stopped));
    assert.match(stopped.error.message, /^Stopped after \d+ of 12 changes\. cadflow took them back\.$/);
    assert.deepEqual(
      (await features(tab)).map((f) => f.id),
      before.map((f) => f.id),
    );
    assert.equal(await stoppable(), false);
    saw(`in a tab out of sight, "${said}", then: ${stopped.error.message} ${before.length} features before and after`);
  } finally {
    shell.close();
  }
} finally {
  await app.quit();
}
